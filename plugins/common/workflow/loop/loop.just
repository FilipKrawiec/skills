# Thin delivery loop: `just loop <epic>` takes each open slice of an epic, in blocked-by order, through an implementer
# session and a fresh reviewer session ($AGENT_CMD reads the prompt on stdin) to a PR marked ready for the owner. It merges only in fallback mode (below).
# VERIFY_CMD (the verify command in the project's AGENTS.md) is required; FIX_CMD (its fix command) is optional and run before the gate.
# `just loop <epic> <pr>` is a dry run: it prints the reviewer arguments chosen for that PR. Claude-only flags live in the *_ARGS variables.
export AGENT_CMD := env('AGENT_CMD', 'claude -p')
export IMPLEMENTER_ARGS := env('IMPLEMENTER_ARGS', '--model sonnet --effort medium --max-budget-usd 5')
export REVIEWER_ARGS_SONNET := env('REVIEWER_ARGS_SONNET', '--model sonnet --effort medium --max-budget-usd 3')
export REVIEWER_ARGS_OPUS := env('REVIEWER_ARGS_OPUS', '--model opus --effort medium --max-budget-usd 6')
export VERIFY_CMD := env('VERIFY_CMD', '')
export FIX_CMD := env('FIX_CMD', '')
export CAP_SECS := env('CAP_SECS', '3600')
export GATED_PATHS_FILE := env('GATED_PATHS_FILE', '.agents/gated-paths')
export OWNER_LABEL := env('OWNER_LABEL', 'lane:owner')
export REVIEWER_TOKEN := env('REVIEWER_TOKEN', '')
export REVIEWER_USER := env('REVIEWER_USER', '')
export TRUSTED_AUTHORS := env('TRUSTED_AUTHORS', '')

loop epic dry='':
    #!/usr/bin/env bash
    set -uo pipefail
    [ -n "$VERIFY_CMD" ] || { echo 'VERIFY_CMD is not set: export the verify command from the project AGENTS.md (for example VERIFY_CMD="<verify command>")' >&2; exit 2; }
    PROMPTS='{{source_directory()}}/../agents'
    R=$(gh repo view --json nameWithOwner --jq .nameWithOwner); DEF=$(gh repo view --json defaultBranchRef --jq .defaultBranchRef.name)
    RUSER=$REVIEWER_USER; [ -z "$RUSER" ] && [ -n "$REVIEWER_TOKEN" ] && RUSER=$(GH_TOKEN=$REVIEWER_TOKEN gh api user --jq .login)
    REQUIRED_CHECKS=${REQUIRED_CHECKS:-}; REQ="${REQUIRED_CHECKS//none/} $(gh api "repos/$R/branches/$DEF/protection/required_status_checks" --jq '.contexts[]' 2>/dev/null | grep -v "^{") $(gh api "repos/$R/rules/branches/$DEF" --jq '.[]|select(.type=="required_status_checks")|.parameters.required_status_checks[].context' 2>/dev/null | grep -v "^{")" # protection, rulesets, config # an error body printed on stdout (HTTP 403/404) is not a check name
    export PUB=$(gh repo view --json visibility --jq '.visibility=="PUBLIC"') TRUST=" ${R%%/*} $RUSER $TRUSTED_AUTHORS " # public repo: only these accounts' issues and verdicts count (#732)
    MODE=$(bash '{{source_directory()}}/check-protection.sh' "$R" "$DEF" 2>/dev/null | head -1 | cut -d: -f1) # `fallback`: no server-side protection on this plan, so this loop merges, and only after the gate
    trusted() { [[ $TRUST == *" $1 "* ]]; }
    owner_approved() { local t; t=$(gh api "repos/$R/issues/$1/timeline" --paginate --jq '[.[]|select(.event=="labeled" and .label.name=="owner:approved" and ((" "+.actor.login+" ")|inside(env.TRUST)))|.created_at]|last // empty'); [ -n "$t" ] || return 1
      local ed; ed=$(gh api graphql -F o='{owner}' -F r='{repo}' -F n="$1" -f query='query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){issue(number:$n){userContentEdits(first:50){nodes{editor{login}createdAt}}}}}' --jq ".data.repository.issue.userContentEdits.nodes[]|select(.createdAt>\"$t\")|.editor.login") || return 1 # fail closed: an error body is not a list of editors
      for e in $ed; do trusted "$e" || return 1; done; }
    reviewer_args() { # Opus for risk:R2 or a path in the gated-paths file, else Sonnet
      local f p; gh pr view "$1" --json labels --jq '.labels[].name' | grep -qx 'risk:R2' && { echo "$REVIEWER_ARGS_OPUS"; return; }
      for f in $(gh pr diff "$1" --name-only); do for p in $(grep -v '^#' "$GATED_PATHS_FILE" 2>/dev/null); do
        [[ $f == $p* ]] && { echo "$REVIEWER_ARGS_OPUS"; return; }; done; done
      echo "$REVIEWER_ARGS_SONNET"; }
    [ -n '{{dry}}' ] && { reviewer_args '{{dry}}'; exit; }
    COSTS=(); LOG=''; PR=''; say() { echo "$*"; LOG+="- $*"$'\n'; }
    post() { local c; [ -n "$PR" ] || return 0; for c in ${COSTS[@]+"${COSTS[@]}"}; do
      gh pr comment "$PR" --body "cost: ${c#* }"$'\n'"<!-- loop:cost ${c%% *} -->" >/dev/null; done; COSTS=(); }
    stop() { say "stopped on #$n: $1"; post
      [ -n "$PR" ] && { gh label create "$OWNER_LABEL" >/dev/null 2>&1; gh pr edit "$PR" --add-label "$OWNER_LABEL" >/dev/null
        gh pr comment "$PR" --body "loop run log"$'\n'"$LOG" >/dev/null; }; exit 1; }
    task() { TASK=$(mktemp); OUT=$(mktemp); local c='Loop contract (it overrides any drive, brief, CLI or review-post step above): commit with plain `git commit` in this checkout; never push.'
      [ "$1" = reviewer ] && c='Loop contract (it overrides any drive, brief, CLI or review-post step above): post your verdict only as the PR comment named below, not through review-post and with no agent-review marker; never edit or push.'
      { cat "$PROMPTS/$1.md"; printf '\n## Task\n%s\n\n%s\n' "$2" "$c"
        [ -n "$FIX_CMD" ] && printf 'Fix: run `%s` before the gate; never hand-edit formatting.\n' "$FIX_CMD"
        printf 'Gate: `%s`. The loop pushes, opens the PR and posts the cost comment; you do not.\n' "$VERIFY_CMD"; } >"$TASK"; }
    run() { local pid dog rc c # role args [token]: a fresh session in the worktree, stopped at CAP_SECS
      (cd "$WT" && exec env ${3:+GH_TOKEN=$3} $AGENT_CMD $2) <"$TASK" >"$OUT" 2>&1 & pid=$!
      (sleep "$CAP_SECS"; kill $pid) >/dev/null 2>&1 & dog=$!; wait $pid; rc=$?; pkill -P $dog 2>/dev/null; kill $dog 2>/dev/null
      c=$(grep -oiE 'cost[a-z_]*["=: $]+[0-9]+(\.[0-9]+)?' "$OUT" | tail -1 | grep -oE '[0-9.]+$'); COSTS+=("$1 ${c:-unreported}"); return $rc; }
    verdict() { gh pr view "$PR" --json comments --jq "[.comments[]|select(.body|startswith(\"<!-- loop:verdict head=$1 \"))|select(env.PUB!=\"true\" or ((\" \"+.author.login+\" \")|inside(env.TRUST)))]|last // empty|$2"; }
    approved() { local tok # the verdict for this head, from the reviewer account when one is configured
      read -r _ _ _ tok _ < <(verdict "$1" '.body|split("\n")[0]'); [ "${tok:-}" = approved ] || return 1
      [ -z "$RUSER" ] || [ "$(verdict "$1" .author.login)" = "$RUSER" ]; }
    checks() { local i n=${CHECK_POLLS:-60} f=--required; [ -z "${REQ//[$' \n']/}" ] && { [ "${REQUIRED_CHECKS:-}" = none ] && { (cd "$WT" && $VERIFY_CMD) >/dev/null 2>&1; return; }; f=; } # none known: wait for the PR's own checks, unless REQUIRED_CHECKS=none (no CI: the local gate)
      for i in $(seq "$n"); do [ "$(gh pr checks "$PR" $f --json name --jq length 2>/dev/null || echo 0)" != 0 ] && break; [ "$i" = "$n" ] && return 1; sleep "${POLL_SECS:-5}"; done
      gh pr checks "$PR" $f --watch >/dev/null 2>&1; }
    slices=''; DONE=(); for s in $(gh api "repos/$R/issues/{{epic}}/sub_issues" --paginate --jq '.[]|select(.state=="open")|"\(.number):\(.user.login)"'); do
      [ "$PUB" = true ] && ! trusted "${s#*:}" && ! owner_approved "${s%%:*}" && { echo "skipped #${s%%:*}: untrusted author (public repository)"; continue; }; slices+=" ${s%%:*}"; done
    while :; do n=''; for s in $slices; do [ -n "${DONE[$s]:-}" ] && continue; ok=1; base=''
        for b in $(gh api "repos/$R/issues/$s/dependencies/blocked_by" --jq '.[]|select(.state=="open")|.number'); do [ -n "${DONE[$b]:-}" ] && base=loop/$b || ok=0; done
        [ $ok = 1 ] && { n=$s; break; }; done
      [ -z "$n" ] && break; PR=''; LOG=''; WT=${LOOP_WORKTREES:-.worktrees}/loop-$n; BR=loop/$n
      git fetch -q origin && git worktree add -q -B "$BR" "$WT" "${base:-origin/$DEF}" || exit 1
      iss=$(gh issue view "$n" --json number,title,body --jq '"Issue #\(.number): \(.title)\n\n\(.body)"'); fb=$iss; say "slice #$n: implementer on $BR"
      for round in 1 2; do bad=''; task implementer "$fb"; run implementer "$IMPLEMENTER_ARGS" || { rc=$?; post; stop "implementer failed or hit its cap (exit $rc)"; }
        [ "$(git -C "$WT" rev-list --count "${base:-origin/$DEF}..HEAD")" -gt 0 ] || stop "the implementer made no commit"
        git -C "$WT" push -q -u origin "$BR" || stop "push refused"; head=$(git -C "$WT" rev-parse HEAD)
        [ -n "$PR" ] || PR=$(gh pr list --head "$BR" --json number --jq '.[0].number // empty')
        [ -n "$PR" ] || PR=$(gh pr create --draft --head "$BR" --base "$DEF" --title "$(gh issue view "$n" --json title --jq .title)" --body "Closes #$n" | grep -oE '[0-9]+$')
        post; checks && say "round $round: required check passed on ${head:0:8}" || { say "round $round: required check failed on ${head:0:8}"; fb="$iss"$'\n\n'"The required check failed on this head; fix it."; bad=1; }
        if [ -z "$bad" ]; then task reviewer "Review PR #$PR at head $head (this checkout). Post exactly one PR comment whose first line is <!-- loop:verdict head=$head approved|changes --> then your findings."
          args=$(reviewer_args "$PR"); say "reviewer: $args"; run reviewer "$args" "$REVIEWER_TOKEN" || say "reviewer failed or hit its cap (exit $?)"; post
          approved "$head" && checks && { gh pr ready "$PR" && say "reviewer approved ${head:0:8}; PR #$PR is ready for the owner"
            [ "$MODE" = fallback ] && { gh pr merge "$PR" --squash --match-head-commit "$head" >/dev/null && say "merged #$PR at ${head:0:8} (fallback mode)" || stop "merge refused"; }; DONE[$n]=1; break; }
          fb="$iss"$'\n\n'"Fix the Blocker and Important findings:"$'\n'"$(verdict "$head" .body)"; fi
        [ $round = 2 ] && stop "not approved after one fix round"; done
      gh pr comment "$PR" --body "loop run log"$'\n'"$LOG" >/dev/null; done
    for s in $slices; do [ -n "${DONE[$s]:-}" ] || echo "not delivered: #$s"; done; exit 0
