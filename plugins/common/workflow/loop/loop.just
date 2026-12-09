# Thin delivery loop: `just loop <epic>` takes each open slice of an epic, in blocked-by order, through an implementer session and a fresh reviewer session ($AGENT_CMD
# reads the prompt on stdin) to a PR marked ready, then enables squash auto-merge on it: GitHub merges once the required checks pass. AUTO_MERGE=0, or the OWNER_LABEL
# on the slice, leaves the PR ready for the owner to merge. VERIFY_CMD (the verify command in the project's AGENTS.md) is required; FIX_CMD (its fix command) is
# optional and run before the gate. CHECK_CMD (optional, else the focused tests) is the implementer's gate where CI runs VERIFY_CMD; only REQUIRED_CHECKS=none runs it
# locally. While no required check is reported the loop waits as long as any PR check is pending, up to CHECK_WAIT_SECS (3600); CHECK_POLLS (60) counts only polls with
# nothing pending. A required check never reported stops the slice (`no required check reported`) with its PR a draft and unlabelled, so a rerun resumes it. `just loop
# <epic> <pr>` is a dry run: it prints the reviewer arguments chosen for that PR. Claude-only flags live in the *_ARGS variables. A `.loop-pause` file in the working
# directory stops the run before its next slice. MAX_IN_CI (0, off, by default) holds each push while that many open PRs have their $VERIFY_CHECK check queued or
# running. MAX_IN_REVIEW (0, off, by default) leaves an approved PR a draft labelled QUEUE_LABEL, its approved head in a comment, while that many other PRs are in
# review; the repository's queue promotes it. MAX_OPEN_PRS (0, off, by default) starts no new slice while that many other PRs are open, drafts included: it runs
# QUEUE_CMD every POLL_SECS until enough have merged, or ends the run after DRAIN_SECS. A `type:bug` slice, one whose PR is already open, and PRs under OWNER_LABEL
# are exempt. QUEUE_CMD (the queue command in the project's AGENTS.md; off when empty) queues every approved PR and lets it promote
# them in order: it runs before each slice, on approval and, after the last slice, every POLL_SECS until no open PR is queued, .loop-pause appears or DRAIN_SECS pass.
export AGENT_CMD := env('AGENT_CMD', 'claude -p')
export IMPLEMENTER_ARGS := env('IMPLEMENTER_ARGS', '--model sonnet --effort medium --max-budget-usd 5 --output-format json')
export REVIEWER_ARGS_SONNET := env('REVIEWER_ARGS_SONNET', '--model sonnet --effort medium --max-budget-usd 3 --output-format json')
export REVIEWER_ARGS_OPUS := env('REVIEWER_ARGS_OPUS', '--model opus --effort medium --max-budget-usd 6 --output-format json')
export VERIFY_CMD := env('VERIFY_CMD', '')
export VERIFY_CHECK := env('VERIFY_CHECK', 'verify')
export FIX_CMD := env('FIX_CMD', '')
export CHECK_CMD := env('CHECK_CMD', '')
export CAP_SECS := env('CAP_SECS', '3600')
export GATED_PATHS_FILE := env('GATED_PATHS_FILE', '.agents/gated-paths')
export OWNER_LABEL := env('OWNER_LABEL', 'lane:owner')
export TRUSTED_AUTHORS := env('TRUSTED_AUTHORS', '')
export AUTO_MERGE := env('AUTO_MERGE', '1')
export MAX_IN_CI := env('MAX_IN_CI', '0')
export MAX_IN_REVIEW := env('MAX_IN_REVIEW', '0')
export MAX_OPEN_PRS := env('MAX_OPEN_PRS', '0')
export QUEUE_LABEL := env('QUEUE_LABEL', 'review:queued')
export QUEUE_CMD := env('QUEUE_CMD', '')
export DRAIN_SECS := env('DRAIN_SECS', '3600')

loop epic dry='':
    #!/usr/bin/env bash
    set -uo pipefail
    [ -n "$VERIFY_CMD" ] || { echo 'VERIFY_CMD is not set: export the verify command from the project AGENTS.md (for example VERIFY_CMD="<verify command>")' >&2; exit 2; }
    PROMPTS='{{source_directory()}}/../agents'; R=$(gh repo view --json nameWithOwner --jq .nameWithOwner); DEF=$(gh repo view --json defaultBranchRef --jq .defaultBranchRef.name)
    REQUIRED_CHECKS=${REQUIRED_CHECKS:-}; REQ="${REQUIRED_CHECKS//none/} $(gh api "repos/$R/branches/$DEF/protection/required_status_checks" --jq '.contexts[]' 2>/dev/null | grep -v "^{") $(gh api "repos/$R/rules/branches/$DEF" --jq '.[]|select(.type=="required_status_checks")|.parameters.required_status_checks[].context' 2>/dev/null | grep -v "^{")" # protection, rulesets, config # an error body printed on stdout (HTTP 403/404) is not a check name
    export PUB=$(gh repo view --json visibility --jq '.visibility=="PUBLIC"') TRUST=" ${R%%/*} $TRUSTED_AUTHORS " # public repo: only these accounts' issues and verdicts count (#732)
    trusted() { [[ $TRUST == *" $1 "* ]]; }; local_gate() { [ -z "${REQ//[$' \n']/}" ] && [ "${REQUIRED_CHECKS:-}" = none ]; } # no CI: VERIFY_CMD is the gate, run here
    owner_approved() { local t; t=$(gh api "repos/$R/issues/$1/timeline" --paginate --jq '[.[]|select(.event=="labeled" and .label.name=="owner:approved" and ((" "+.actor.login+" ")|inside(env.TRUST)))|.created_at]|last // empty'); [ -n "$t" ] || return 1
      local ed; ed=$(gh api graphql -F o='{owner}' -F r='{repo}' -F n="$1" -f query='query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){issue(number:$n){userContentEdits(first:50){nodes{editor{login}createdAt}}}}}' --jq ".data.repository.issue.userContentEdits.nodes[]|select(.createdAt>\"$t\")|.editor.login") || return 1 # fail closed: an error body is not a list of editors
      for e in $ed; do trusted "$e" || return 1; done; }
    reviewer_args() { local f p # Opus for a path in the gated-paths file, else Sonnet
      for f in $(gh pr diff "$1" --name-only); do for p in $(grep -v '^#' "$GATED_PATHS_FILE" 2>/dev/null); do [[ $f == $p* ]] && { echo "$REVIEWER_ARGS_OPUS"; return; }; done; done; echo "$REVIEWER_ARGS_SONNET"; }
    [ -n '{{dry}}' ] && { reviewer_args '{{dry}}'; exit; }; COSTS=(); LOG=''; PR=''; say() { echo "$*"; LOG+="- $*"$'\n'; }
    read -r BN BO < <(gh repo view --json projectsV2 --jq '.projectsV2.Nodes[0]|select(.)|"\(.number) \(.resourcePath|split("/")[2])"' 2>/dev/null) # the first linked board, if any
    card() { local u; [ -n "${BN:-}" ] || return 0; u=$(gh issue view "$n" --json url --jq .url) && gh project item-add "$BN" --owner "$BO" --url "$u" >/dev/null 2>&1 \
      && gh project item-edit "$BN" --owner "$BO" --url "$u" --field Status --value "$1" >/dev/null 2>&1 || say "board: card #$n not moved to $1"; } # never stops the loop
    post() { local c role usd i o r w b; [ -n "$PR" ] || return 0; for c in ${COSTS[@]+"${COSTS[@]}"}; do
      read -r role usd i o r w <<<"$c"; b="cost: $usd"; [ -z "$i" ] || b+=$'\n'"tokens: input $i, output $o, cache-read $r, cache-write $w"
      gh pr comment "$PR" --body "$b"$'\n'"<!-- loop:cost $role -->" >/dev/null; done; COSTS=(); }
    stop() { say "stopped on #$n: $1"; post # a second argument leaves the PR unlabelled: nothing for the owner to decide
      [ -n "$PR" ] && { [ -n "${2:-}" ] || { gh label create "$OWNER_LABEL" >/dev/null 2>&1; gh pr edit "$PR" --add-label "$OWNER_LABEL" >/dev/null; }
        gh pr comment "$PR" --body "loop run log"$'\n'"$LOG" >/dev/null; }; exit 1; }
    task() { TASK=$(mktemp); OUT=$(mktemp); local c='Loop contract (it overrides any brief, CLI or review-post step above): commit with plain `git commit` in this checkout; never push.'
      [ "$1" = reviewer ] && c='Loop contract (it overrides any brief, CLI or review-post step above): post your verdict only as the PR comment named below, not through review-post and with no agent-review marker; never edit or push.'
      { cat "$PROMPTS/$1.md"; printf '\n## Task\n%s\n\n%s\n' "$2" "$c"
        [ -n "$FIX_CMD" ] && printf 'Fix: run `%s` before the gate; never hand-edit formatting.\n' "$FIX_CMD"
        { local_gate && printf 'Gate: `%s`.' "$VERIFY_CMD" || printf 'Gate: %s; never run `%s` here: CI'"'"'s %s check runs it after the push.' "$([ -n "$CHECK_CMD" ] && echo "\`$CHECK_CMD\`" || echo 'the focused tests the change touches')" "$VERIFY_CMD" "$VERIFY_CHECK"; printf ' The loop pushes, opens the PR and posts the cost comment; you do not.\n'; }; } >"$TASK"; }
    run() { local pid dog rc c # role args: a fresh session in the worktree, stopped at CAP_SECS
      (cd "$WT" && exec $AGENT_CMD $2) <"$TASK" >"$OUT" 2>&1 & pid=$!
      (sleep "$CAP_SECS"; kill $pid) >/dev/null 2>&1 & dog=$!; wait $pid; rc=$?; pkill -P $dog 2>/dev/null; kill $dog 2>/dev/null
      c=$(jq -rs 'last|select(type=="object" and (.total_cost_usd//0)>0)|"\(.total_cost_usd) \(.usage.input_tokens//0) \(.usage.output_tokens//0) \(.usage.cache_read_input_tokens//0) \(.usage.cache_creation_input_tokens//0)"' "$OUT" 2>/dev/null) # the agent's JSON result
      [ -n "$c" ] || c=$(grep -oiE 'cost[a-z_]*["=: $]+[0-9]+(\.[0-9]+)?' "$OUT" | tail -1 | grep -oE '[0-9.]+$' | grep -vE '^0+(\.0*)?$') # a zero is no cost; text fallback, for another agent command
      COSTS+=("$1 ${c:-unreported}"); return $rc; }
    verdict() { gh pr view "$PR" --json comments --jq "[.comments[]|select(.body|startswith(\"<!-- loop:verdict head=$1 \"))|select(env.PUB!=\"true\" or ((\" \"+.author.login+\" \")|inside(env.TRUST)))]|last // empty|$2"; }
    approved() { local tok # the verdict for this head
      read -r _ _ _ tok _ < <(verdict "$1" '.body|split("\n")[0]'); [ "${tok:-}" = approved ]; }; busy() { [ "$(gh pr checks "$PR" --json bucket --jq 'any(.[]; .bucket=="pending")' 2>/dev/null)" = true ]; } # any PR check queued or running
    checks() { local i b n=${CHECK_POLLS:-60} end=$((SECONDS+${CHECK_WAIT_SECS:-3600})) # 0 passed, 1 failed, 2 none reported; a required check is watched; with none known only the $VERIFY_CHECK check counts
      if [ -z "${REQ//[$' \n']/}" ]; then local_gate && { (cd "$WT" && $VERIFY_CMD) >/dev/null 2>&1; return; } # REQUIRED_CHECKS=none: no CI, the local gate
        for ((i=0; i<n; )); do b=$(gh pr checks "$PR" --json name,bucket --jq '.[]|select(.name==env.VERIFY_CHECK)|.bucket' 2>/dev/null | head -1)
          case $b in pass) return 0;; fail|cancel) return 1;; pending) ;; *) [ "$SECONDS" -lt "$end" ] || return 2; busy || i=$((i+1));; esac; sleep "${POLL_SECS:-5}"; done; return 2; fi
      for ((i=0; ; )); do [ "$(gh pr checks "$PR" --required --json name --jq length 2>/dev/null || echo 0)" != 0 ] && break; busy || i=$((i+1)); [ "$i" -lt "$n" ] && [ "$SECONDS" -lt "$end" ] || return 2; sleep "${POLL_SECS:-5}"; done
      gh pr checks "$PR" --required --watch >/dev/null 2>&1; }
    in_ci() { gh pr list --state open --limit 200 --json number,statusCheckRollup --jq '[.[]|select(any(.statusCheckRollup[]?; (.name // .context)==env.VERIFY_CHECK and ((.status // .state) | IN("QUEUED","IN_PROGRESS","PENDING","WAITING","REQUESTED"))))]|length' 2>/dev/null || echo 0; }
    trim() { sed -E $'s/\x1b\\[[0-9;?]*[A-Za-z]//g' | tail -n "${FAILURE_LOG_LINES:-150}"; }; faillog() { local r l q='' # for the fix task, as the implementer may have no gh: the failed check's log, then FAILURE_LOG_CMD's pointer (run here with PR set)
      [ -z "${REQ//[$' \n']/}" ] || q=--required; l=$(for r in $(Q=$q gh pr checks "$PR" $q --json name,bucket,link --jq '.[]|select((.bucket=="fail" or .bucket=="cancel") and (env.Q!="" or .name==env.VERIFY_CHECK))|.link' 2>/dev/null | grep -oE 'runs/[0-9]+' | cut -d/ -f2 | sort -u); do gh run view "$r" --log-failed 2>/dev/null; done | trim); [ -z "$l" ] || printf '\n\nThe failed job log (gh run view --log-failed), last %s lines:\n```\n%s\n```' "${FAILURE_LOG_LINES:-150}" "$l"
      [ -z "${FAILURE_LOG_CMD:-}" ] || { l=$(PR=$PR bash -c "$FAILURE_LOG_CMD" 2>&1 | trim); [ -z "$l" ] || printf '\n\nFAILURE_LOG_CMD (`%s`) printed:\n```\n%s\n```' "$FAILURE_LOG_CMD" "$l"; }; }
    ci_slot() { local c w='' # MAX_IN_CI > 0: wait until fewer than MAX_IN_CI open PRs have the $VERIFY_CHECK check queued or running
      [ "${MAX_IN_CI:-0}" -gt 0 ] 2>/dev/null || return 0
      while c=$(in_ci); [ "${c:-0}" -ge "$MAX_IN_CI" ]; do [ -n "$w" ] || { say "waiting: $c PRs in CI (MAX_IN_CI=$MAX_IN_CI)"; w=1; }; sleep "${POLL_SECS:-5}"; done; }
    in_review() { gh pr list --state open --limit 200 --json number,isDraft --jq "if any(.[]; .number==$PR and (.isDraft|not)) then \"ready\" else [.[]|select((.isDraft|not) and .number!=$PR)]|length end" 2>/dev/null || echo unknown; }
    queue() { [ -z "$QUEUE_CMD" ] || bash -c "$QUEUE_CMD" || say "queue: QUEUE_CMD failed (exit $?)"; } # in the project directory, as this gh identity; a failure is only logged
    queued() { local c='' w='until the queue command marks it ready in turn' # QUEUE_CMD, or MAX_IN_REVIEW > 0 with that many other PRs in review: the approved PR stays a draft; an unreadable count queues it (fail closed)
      if [ -z "$QUEUE_CMD" ]; then [ "${MAX_IN_REVIEW:-0}" -gt 0 ] 2>/dev/null || return 1; c=$(in_review); [ "$c" = ready ] && return 1
        case $c in ''|*[!0-9]*) c=unknown;; *) [ "$c" -ge "$MAX_IN_REVIEW" ] || return 1;; esac; w="while other PRs are in review ($c; MAX_IN_REVIEW=$MAX_IN_REVIEW)"; fi
      [ -n "$QUEUE_CMD" ] && owner_lane && { gh label create "$OWNER_LABEL" >/dev/null 2>&1; gh pr edit "$PR" --add-label "$OWNER_LABEL" >/dev/null || { say "PR #$PR stays a draft: it could not be labelled $OWNER_LABEL, so it is not queued"; return 0; }; } # the queue never merges it
      gh label create "$QUEUE_LABEL" >/dev/null 2>&1; card Review
      gh pr edit "$PR" --add-label "$QUEUE_LABEL" >/dev/null || { say "PR #$PR stays a draft but could not be labelled $QUEUE_LABEL: label it so the queue finds it"; return 0; }
      gh pr comment "$PR" --body "Approved head: $1. It stays a draft labelled $QUEUE_LABEL $w." >/dev/null
      say "reviewer approved ${1:0:8}; PR #$PR is queued${c:+ behind $c PRs in review}"; queue; }
    open_slot() { local c w='' end=$((SECONDS+DRAIN_SECS)) # MAX_OPEN_PRS > 0: wait until fewer than that many PRs are open, so work in progress lands first; an unreadable count waits (fail closed)
      [ "${MAX_OPEN_PRS:-0}" -gt 0 ] 2>/dev/null || return 0
      gh issue view "$n" --json labels --jq '.labels[]?.name' | grep -qxF type:bug && return 0
      while :; do c=$(BR=loop/$n gh pr list --state open --limit 200 --json number,headRefName,labels --jq 'if any(.[]; .headRefName==env.BR) then 0 else [.[]|select(all(.labels[]?; .name!=env.OWNER_LABEL))]|length end' 2>/dev/null || echo unknown)
        case $c in ''|*[!0-9]*) c=unknown;; *) [ "$c" -lt "$MAX_OPEN_PRS" ] && return 0;; esac
        [ -e .loop-pause ] && return 1; [ "$SECONDS" -ge "$end" ] && { echo "stopped before #$n: $c PRs are still open after DRAIN_SECS=$DRAIN_SECS (MAX_OPEN_PRS=$MAX_OPEN_PRS); review, fix or merge them, then run again"; return 1; }
        [ -n "$w" ] || { echo "waiting before #$n: $c PRs are open (MAX_OPEN_PRS=$MAX_OPEN_PRS)"; w=1; }; sleep "${POLL_SECS:-5}"; queue; done; }
    drain() { local c end # QUEUE_CMD, after the last slice: until no open PR is labelled QUEUE_LABEL
      [ -n "$QUEUE_CMD" ] || return 0; end=$((SECONDS+DRAIN_SECS)); while [ ! -e .loop-pause ]; do queue; c=$(gh pr list --state open --limit 200 --json number,labels --jq '[.[]|select(any(.labels[]?; .name==env.QUEUE_LABEL))]|length' 2>/dev/null || echo unknown)
        [ "$c" = 0 ] && return; [ "$SECONDS" -ge "$end" ] && { say "queue: $c PRs still queued after DRAIN_SECS=$DRAIN_SECS"; return; }; sleep "${POLL_SECS:-5}"; done; }
    owner_lane() { [ "$AUTO_MERGE" != 1 ] || gh issue view "$n" --json labels --jq '.labels[]?.name' | grep -qxF "$OWNER_LABEL"; } # it waits for the owner's merge
    merge_pr() { # squash auto-merge pinned to the approved head; an owner-lane slice or AUTO_MERGE=0 waits for the owner
      if owner_lane; then say "PR #$PR waits for the owner to merge"
      elif gh pr merge "$PR" --auto --squash --match-head-commit "$1" >/dev/null; then say "auto-merge enabled on PR #$PR at ${1:0:8}"
      else say "auto-merge refused on PR #$PR; it waits for the owner"; fi; }
    slices=''; DONE=(); for s in $(gh api "repos/$R/issues/{{epic}}/sub_issues" --paginate --jq '.[]|select(.state=="open")|"\(.number):\(.user.login)"'); do
      [ "$PUB" = true ] && ! trusted "${s#*:}" && ! owner_approved "${s%%:*}" && { echo "skipped #${s%%:*}: untrusted author (public repository)"; continue; }; slices+=" ${s%%:*}"; done
    while :; do [ -e .loop-pause ] && { echo "paused: .loop-pause is present; remove it and run again to resume"; break; }
      n=''; for s in $slices; do [ -n "${DONE[$s]:-}" ] && continue; ok=1; base=''
        for b in $(gh api "repos/$R/issues/$s/dependencies/blocked_by" --jq '.[]|select(.state=="open")|.number'); do [ -n "${DONE[$b]:-}" ] && base=loop/$b || ok=0; done
        [ $ok = 1 ] && { n=$s; break; }; done
      [ -z "$n" ] && break; queue; open_slot || break; PR=''; LOG=''; prev=''; WT=${LOOP_WORKTREES:-.worktrees}/loop-$n; BR=loop/$n; src=${base:-origin/$DEF}
      git fetch -q origin || exit 1 # resume: an existing worktree, local branch or pushed branch is reused, and so is its PR
      if [ -d "$WT" ]; then :; elif git show-ref -q --verify "refs/heads/$BR"; then git worktree add -q "$WT" "$BR" || exit 1
      else git show-ref -q --verify "refs/remotes/origin/$BR" && src=origin/$BR; git worktree add -q -b "$BR" "$WT" "$src" || exit 1; fi
      iss=$(gh issue view "$n" --json number,title,body --jq '"Issue #\(.number): \(.title)\n\n\(.body)"'); fb=$iss; say "slice #$n: implementer on $BR"; card 'In progress'
      for round in 1 2; do bad=''; task implementer "$fb"; run implementer "$IMPLEMENTER_ARGS" || { rc=$?; post; stop "implementer failed or hit its cap (exit $rc)"; }
        [ "$(git -C "$WT" rev-list --count "${base:-origin/$DEF}..HEAD")" -gt 0 ] || stop "the implementer made no commit"
        head=$(git -C "$WT" rev-parse HEAD); [ "$head" != "$prev" ] || stop "no fix commit on ${head:0:8}"; prev=$head
        ci_slot; git -C "$WT" push -q -u origin "HEAD:refs/heads/$BR" || stop "push refused" # explicit refspec: push.default=upstream would send a branch cut from main to main
        [ -n "$PR" ] || PR=$(gh pr list --head "$BR" --json number --jq '.[0].number // empty')
        [ -n "$PR" ] || PR=$(gh pr create --draft --head "$BR" --base "$DEF" --title "$(gh issue view "$n" --json title --jq .title)" --body "Closes #$n" | grep -oE '[0-9]+$')
        post; checks; case $? in 0) say "round $round: required check passed on ${head:0:8}";; 2) stop "no required check reported on ${head:0:8}; rerun once CI reports it" unlabelled;; *) say "round $round: required check failed on ${head:0:8}"; fb="$iss"$'\n\n'"The required check failed on this head; fix it.$(faillog)"; bad=1;; esac
        if [ -z "$bad" ]; then task reviewer "Review PR #$PR at head $head (this checkout). Post exactly one PR comment whose first line is <!-- loop:verdict head=$head approved|changes --> then your findings."
          args=$(reviewer_args "$PR"); say "reviewer: $args"; run reviewer "$args" || say "reviewer failed or hit its cap (exit $?)"; post
          approved "$head" && checks && { queued "$head" || { gh pr ready "$PR" && say "reviewer approved ${head:0:8}; PR #$PR is ready"; card Review; merge_pr "$head"; }; DONE[$n]=1; break; }
          fb="$iss"$'\n\n'"Fix every finding, Nits included:"$'\n'"$(verdict "$head" .body)"; fi
        [ $round = 2 ] && stop "not approved after one fix round"; done
      gh pr comment "$PR" --body "loop run log"$'\n'"$LOG" >/dev/null; done
    drain; for s in $slices; do [ -n "${DONE[$s]:-}" ] || echo "not delivered: #$s"; done; exit 0
