# Thin delivery loop: `just loop <epic>` takes each open slice of an epic, in blocked-by order, through an implementer session and a fresh reviewer session ($AGENT_CMD
# reads the prompt on stdin) to a PR marked ready, then enables squash auto-merge on it: GitHub merges once the required checks pass. AUTO_MERGE=0, or the OWNER_LABEL
# put on a slice while it is built, leaves the PR ready for the owner to merge. A slice that carries it already is skipped: its next step is the owner's. After the last slice, a PR of its own that has auto-merge on and fell behind the default branch gets it merged in, one PR at a time, for up to DRAIN_SECS. ASSIGNEE (default: nobody) is assigned each PR it opens; the owner reviews only what waits for them. VERIFY_CMD (the verify command in the project's AGENTS.md) is required; FIX_CMD (its fix command) is
# optional and run before the gate. CHECK_CMD (optional, else the focused tests) is the implementer's gate where CI runs VERIFY_CMD; only REQUIRED_CHECKS=none runs it
# locally. While no required check is reported the loop waits as long as any PR check is pending, up to CHECK_WAIT_SECS (3600); CHECK_POLLS (60) counts only polls with
# nothing pending. A required check never reported stops the slice (`no required check reported`) with its PR a draft and unlabelled, so a rerun resumes it. `just loop
# <epic> <pr>` is a dry run: it prints the reviewer arguments chosen for that PR. Harness flags live in the *_ARGS variables; REVIEWER_ARGS (standard tier, R0 and R1) and REVIEWER_ARGS_STRONG (gated paths) also read the older *_SONNET and *_OPUS names. A `.loop-pause` file in the working
# directory stops the run before its next slice. While the owner prototypes (prototyping.sh) no slice starts, and the run goes on by itself afterwards. MAX_IN_CI (0, off, by default) holds each push while that many open PRs have their $VERIFY_CHECK check queued or
# running. MAX_OPEN_PRS (0, off, by default) starts no new slice while that many PRs are open, drafts included: a slice whose PR is already open, then a `type:bug`
# slice, goes first, and with neither it runs QUEUE_CMD every POLL_SECS until enough have merged, or ends the run after DRAIN_SECS. PRs under OWNER_LABEL don't count.
# QUEUE_CMD (the queue command in the project's AGENTS.md; off when empty) queues every approved PR as a draft under QUEUE_LABEL, its approved head in a comment, and
# merges it: it runs before each slice, on approval and, after the last slice, every POLL_SECS until no open PR is queued, .loop-pause appears or DRAIN_SECS pass. QUEUE_OWNS_REVIEW=1 (off by default) is for a project whose merge queue reviews and verifies a PR itself, in its turn: the loop marks each slice's PR ready once it is pushed (labelled OWNER_LABEL first where the merge is the owner's) and goes on, with no check wait, reviewer or fix round of its own; a slice whose blocker has not merged is not started, and the run reports it as not delivered. A rerun leaves a slice alone whose PR is already ready: that queue reviews and fixes it.
# REVIEW_CMD (the review command in the project's AGENTS.md; off when empty) replaces the reviewer session: run with the PR number, under its own time limit, it posts the same verdict comment; only with exit 0 does an approval count. Each session releases what it started: before and after each session, even one that failed or hit its cap, the loop lists running resources (RESOURCES_CMD, one `<kind> <id>` per line; by default booted or booting iOS simulators and Android emulators, from xcrun and a running adb server) and stops each new one with RELEASE_CMD (run with kind and id as $1 and $2; by default simctl shutdown, adb emu kill), logging it. The diff is machine-wide: one started meanwhile by anyone is stopped too, so containers, often the owner's own, are left to a project's RESOURCES_CMD. REVIEW_CMD runs are covered too. RESOURCES_CMD=: turns this off.
export AGENT_CMD := env('AGENT_CMD', 'claude -p')
export IMPLEMENTER_ARGS := env('IMPLEMENTER_ARGS', '--model sonnet --effort medium --output-format json')
export REVIEWER_ARGS := env('REVIEWER_ARGS', env('REVIEWER_ARGS_SONNET', '--model sonnet --effort medium --output-format json'))
export REVIEWER_ARGS_STRONG := env('REVIEWER_ARGS_STRONG', env('REVIEWER_ARGS_OPUS', '--model opus --effort medium --output-format json'))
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
export MAX_OPEN_PRS := env('MAX_OPEN_PRS', '0')
export QUEUE_LABEL := env('QUEUE_LABEL', 'review:queued')
export QUEUE_CMD := env('QUEUE_CMD', '')
export REVIEW_CMD := env('REVIEW_CMD', '')
export DRAIN_SECS := env('DRAIN_SECS', '3600')
loop epic dry='':
    #!/usr/bin/env bash
    set -uo pipefail
    [ -n "$VERIFY_CMD" ] || { echo 'VERIFY_CMD is not set: export the verify command from the project AGENTS.md (for example VERIFY_CMD="<verify command>")' >&2; exit 2; }
    case $MAX_OPEN_PRS in ''|*[!0-9]*) echo "MAX_OPEN_PRS must be a number, not '$MAX_OPEN_PRS'" >&2; exit 2;; esac
    PROMPTS='{{source_directory()}}/../agents'; R=$(gh repo view --json nameWithOwner --jq .nameWithOwner); DEF=$(gh repo view --json defaultBranchRef --jq .defaultBranchRef.name)
    REQUIRED_CHECKS=${REQUIRED_CHECKS:-}; REQ="${REQUIRED_CHECKS//none/} $(gh api "repos/$R/branches/$DEF/protection/required_status_checks" --jq '.contexts[]' 2>/dev/null | grep -v "^{") $(gh api "repos/$R/rules/branches/$DEF" --jq '.[]|select(.type=="required_status_checks")|.parameters.required_status_checks[].context' 2>/dev/null | grep -v "^{")" # protection, rulesets, config # an error body printed on stdout (HTTP 403/404) is not a check name
    export PUB=$(gh repo view --json visibility --jq '.visibility=="PUBLIC"') TRUST=" ${R%%/*} $TRUSTED_AUTHORS " # public repo: only these accounts' issues and verdicts count (#732)
    trusted() { [[ $TRUST == *" $1 "* ]]; }; local_gate() { [ -z "${REQ//[$' \n']/}" ] && [ "${REQUIRED_CHECKS:-}" = none ]; } # no CI: VERIFY_CMD is the gate, run here
    owner_approved() { local t; t=$(gh api "repos/$R/issues/$1/timeline" --paginate --jq '[.[]|select(.event=="labeled" and .label.name=="owner:approved" and ((" "+.actor.login+" ")|inside(env.TRUST)))|.created_at]|last // empty'); [ -n "$t" ] || return 1
      local ed; ed=$(gh api graphql -F o='{owner}' -F r='{repo}' -F n="$1" -f query='query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){issue(number:$n){userContentEdits(first:50){nodes{editor{login}createdAt}}}}}' --jq ".data.repository.issue.userContentEdits.nodes[]|select(.createdAt>\"$t\")|.editor.login") || return 1 # fail closed: an error body is not a list of editors
      for e in $ed; do trusted "$e" || return 1; done; }
    reviewer_args() { local f p # the strong tier for a path in the gated-paths file, else the standard tier
      for f in $(gh pr diff "$1" --name-only); do for p in $(grep -v '^#' "$GATED_PATHS_FILE" 2>/dev/null); do [[ $f == $p* ]] && { echo "$REVIEWER_ARGS_STRONG"; return; }; done; done; echo "$REVIEWER_ARGS"; }
    [ -n '{{dry}}' ] && { reviewer_args '{{dry}}'; exit; }; COSTS=(); LOG=''; PR=''; say() { echo "$*"; LOG+="- $*"$'\n'; }; budget() { local r left reset; r=$(gh api rate_limit --jq '[.resources.core,.resources.graphql]|min_by(.remaining)|"\(.remaining) \(.reset)"' 2>/dev/null) || return 0; read -r left reset <<<"$r"; [[ $left =~ ^[0-9]+$ && $reset =~ ^[0-9]+$ ]] || return 0; [ "$left" -ge "${API_FLOOR:-300}" ] && return 0; say "API budget down to $left: waiting for its reset"; left=$((reset - $(date +%s) + 5)); sleep $((left > 5 ? left : 5)); }; nap() { budget; sleep "${POLL_SECS:-30}"; }
    read -r BN BO < <(gh repo view --json projectsV2 --jq '.projectsV2.Nodes[0]|select(.)|"\(.number) \(.resourcePath|split("/")[2])"' 2>/dev/null) # the first linked board, if any
    card() { local u; [ -n "${BN:-}" ] || return 0; u=$(gh issue view "$n" --json url --jq .url) && gh project item-add "$BN" --owner "$BO" --url "$u" >/dev/null 2>&1 \
      && gh project item-edit "$BN" --owner "$BO" --url "$u" --field Status --value "$1" >/dev/null 2>&1 || say "board: card #$n not moved to $1"; } # never stops the loop
    post() { local c role usd i o r w b; [ -n "$PR" ] || return 0; for c in ${COSTS[@]+"${COSTS[@]}"}; do
      read -r role usd i o r w <<<"$c"; b="cost: $usd"; [ -z "$i" ] || b+=$'\n'"tokens: input $i, output $o, cache-read $r, cache-write $w"
      gh pr comment "$PR" --body "$b"$'\n'"<!-- loop:cost $role -->" >/dev/null; done; COSTS=(); }
    stop() { say "stopped on #$n: $1"; post # a technical stop is never the owner's: the PR stays unlabelled for the next session
      [ -z "$PR" ] || gh pr comment "$PR" --body "loop run log"$'\n'"$LOG" >/dev/null; exit 1; }
    task() { TASK=$(mktemp); OUT=$(mktemp); local c='Loop contract (it overrides any brief, CLI or review-post step above): commit with plain `git commit` in this checkout; never push.'
      [ "$1" = reviewer ] && c='Loop contract (it overrides any brief, CLI or review-post step above): post your verdict only as the PR comment named below, not through review-post and with no agent-review marker; never edit or push.'
      { cat "$PROMPTS/$1.md"; printf '\n## Task\n%s\n\n%s\n' "$2" "$c"
        [ -n "$FIX_CMD" ] && printf 'Fix: run `%s` before the gate; never hand-edit formatting.\n' "$FIX_CMD"
        { local_gate && printf 'Gate: `%s`.' "$VERIFY_CMD" || printf 'Gate: %s; never run `%s` here: CI'"'"'s %s check runs it after the push.' "$([ -n "$CHECK_CMD" ] && echo "\`$CHECK_CMD\`" || echo 'the focused tests the change touches')" "$VERIFY_CMD" "$VERIFY_CHECK"; printf ' The loop pushes, opens the PR and posts the cost comment; you do not.\n'; }; local usd; usd=$(grep -oE 'budget[a-z-]*[= ][0-9.]+' <<<"${3:-}" | grep -oE '[0-9.]+$' | tail -1) ; printf 'Limits: started %s; this session is stopped after %s%s. Use that time to finish and check the work: never stop early to save budget, but still stop at an owner gate; at a limit, hand back what is done and what is left. If the task or environment is broken (a missing file, a credential that fails, a tool that fails silently), add a line `problem: <what>` to your hand-back; the loop posts it in the run log.\n' "$(date -u +%H:%MZ)" "$( ((CAP_SECS % 60)) && echo "$CAP_SECS seconds" || echo "$((CAP_SECS / 60)) minutes")" "${usd:+ or at \$$usd spent}"; } >"$TASK"; }
    run() { local pid dog rc c snap # role args: a fresh session in the worktree, stopped at CAP_SECS; what it started is released after it
      snap=$(resources); (cd "$WT" && exec $AGENT_CMD $2) <"$TASK" >"$OUT" 2>&1 & pid=$!
      (sleep "$CAP_SECS"; kill $pid) >/dev/null 2>&1 & dog=$!; wait $pid; rc=$?; pkill -P $dog 2>/dev/null; kill $dog 2>/dev/null; reap "$1" "$snap"
      c=$(jq -rs 'last|select(type=="object" and (.total_cost_usd//0)>0)|"\(.total_cost_usd) \(.usage.input_tokens//0) \(.usage.output_tokens//0) \(.usage.cache_read_input_tokens//0) \(.usage.cache_creation_input_tokens//0)"' "$OUT" 2>/dev/null) # the agent's JSON result
      [ -n "$c" ] || c=$(grep -oiE 'cost[a-z_]*["=: $]+[0-9]+(\.[0-9]+)?' "$OUT" | tail -1 | grep -oE '[0-9.]+$' | grep -vE '^0+(\.0*)?$') # a zero is no cost; text fallback, for another agent command
      COSTS+=("$1 ${c:-unreported}"); while read -r c; do say "$1 reported $c"; done < <(grep -oE '(^|\\n)problem: [^"\\]+' "$OUT" | sed 's/^\\n//' | grep -v '<what>' | sort -u); return $rc; } # a broken task or environment, from text or JSON output
    verdict() { gh pr view "$PR" --json comments --jq "[.comments[]|select(.body|startswith(\"<!-- loop:verdict head=$1 \"))|select(env.PUB!=\"true\" or ((\" \"+.author.login+\" \")|inside(env.TRUST)))]|last // empty|$2"; }
    approved() { local tok # the verdict for this head
      read -r _ _ _ tok _ < <(verdict "$1" '.body|split("\n")[0]'); [ "${tok:-}" = approved ]; }; busy() { [ "$(gh pr checks "$PR" --json bucket --jq 'any(.[]; .bucket=="pending")' 2>/dev/null)" = true ]; } # any PR check queued or running
    checks() { local i b n=${CHECK_POLLS:-60} end=$((SECONDS+${CHECK_WAIT_SECS:-3600})) # 0 passed, 1 failed, 2 none reported; a required check is watched; with none known only the $VERIFY_CHECK check counts
      if [ -z "${REQ//[$' \n']/}" ]; then local_gate && { (cd "$WT" && $VERIFY_CMD) >/dev/null 2>&1; return; } # REQUIRED_CHECKS=none: no CI, the local gate
        for ((i=0; i<n; )); do b=$(gh pr checks "$PR" --json name,bucket --jq '.[]|select(.name==env.VERIFY_CHECK)|.bucket' 2>/dev/null | head -1)
          case $b in pass) return 0;; fail|cancel) return 1;; pending) ;; *) [ "$SECONDS" -lt "$end" ] || return 2; busy || i=$((i+1));; esac; nap; done; return 2; fi
      for ((i=0; ; )); do [ "$(gh pr checks "$PR" --required --json name --jq length 2>/dev/null || echo 0)" != 0 ] && break; busy || i=$((i+1)); [ "$i" -lt "$n" ] && [ "$SECONDS" -lt "$end" ] || return 2; nap; done
      gh pr checks "$PR" --required --watch --interval "${WATCH_SECS:-60}" >/dev/null 2>&1; }
    in_ci() { gh pr list --state open --limit 200 --json number,statusCheckRollup --jq '[.[]|select(any(.statusCheckRollup[]?; (.name // .context)==env.VERIFY_CHECK and ((.status // .state) | IN("QUEUED","IN_PROGRESS","PENDING","WAITING","REQUESTED"))))]|length' 2>/dev/null || echo 0; }; resources() { [ -z "${RESOURCES_CMD:-}" ] || { bash -c "$RESOURCES_CMD" 2>/dev/null; return 0; }; ! command -v xcrun >/dev/null || xcrun simctl list devices 2>/dev/null | grep -E '\((Booted|Booting)\)' | grep -oE '[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}' | sed 's/^/simulator /'; ! pgrep -x adb >/dev/null || adb devices 2>/dev/null | awk '/^emulator-[0-9]+/{print "emulator " $1}'; } # `<kind> <id>` per running simulator or emulator; adb is asked only if its server runs, so listing starts none
    trim() { sed -E $'s/\x1b\\[[0-9;?]*[A-Za-z]//g' | tail -n "${FAILURE_LOG_LINES:-150}"; }; faillog() { local r l q='' # for the fix task, as the implementer may have no gh: the failed check's log, then FAILURE_LOG_CMD's pointer (run here with PR set)
      [ -z "${REQ//[$' \n']/}" ] || q=--required; l=$(for r in $(Q=$q gh pr checks "$PR" $q --json name,bucket,link --jq '.[]|select((.bucket=="fail" or .bucket=="cancel") and (env.Q!="" or .name==env.VERIFY_CHECK))|.link' 2>/dev/null | grep -oE 'runs/[0-9]+' | cut -d/ -f2 | sort -u); do gh run view "$r" --log-failed 2>/dev/null; done | trim); [ -z "$l" ] || printf '\n\nThe failed job log (gh run view --log-failed), last %s lines:\n```\n%s\n```' "${FAILURE_LOG_LINES:-150}" "$l"
      [ -z "${FAILURE_LOG_CMD:-}" ] || { l=$(PR=$PR bash -c "$FAILURE_LOG_CMD" 2>&1 | trim); [ -z "$l" ] || printf '\n\nFAILURE_LOG_CMD (`%s`) printed:\n```\n%s\n```' "$FAILURE_LOG_CMD" "$l"; }; }
    ci_slot() { local c w='' # MAX_IN_CI > 0: wait until fewer than MAX_IN_CI open PRs have the $VERIFY_CHECK check queued or running
      [ "${MAX_IN_CI:-0}" -gt 0 ] 2>/dev/null || return 0
      while c=$(in_ci); [ "${c:-0}" -ge "$MAX_IN_CI" ]; do [ -n "$w" ] || { say "waiting: $c PRs in CI (MAX_IN_CI=$MAX_IN_CI)"; w=1; }; nap; done; }
    queue() { [ -z "$QUEUE_CMD" ] || bash -c "$QUEUE_CMD" || say "queue: QUEUE_CMD failed (exit $?)"; }; release() { [ -z "${RELEASE_CMD:-}" ] || { bash -c "$RELEASE_CMD" _ "$1" "$2"; return; }; case $1 in simulator) xcrun simctl shutdown "$2";; emulator) adb -s "$2" emu kill;; *) return 1;; esac >/dev/null 2>&1; }; reap() { local k i; while read -r k i; do [ -n "$i" ] || continue; release "$k" "$i" </dev/null && say "$1 left $k $i running; the loop stopped it" || say "$1 left $k $i running; the loop could not stop it"; done < <(comm -13 <(printf '%s\n' "$2" | sort -u) <(resources | sort -u)); } # queue: in the project directory, as this gh identity; a failure is only logged; release: stop one resource; reap: what session $1 left running: absent from the snapshot $2
    own() { gh label create "$OWNER_LABEL" >/dev/null 2>&1; gh pr edit "$PR" --add-label "$OWNER_LABEL" >/dev/null; } # the PR waits for the owner
    queued() { [ -n "$QUEUE_CMD" ] || return 1 # the approved PR stays a draft until the queue command merges it
      owner_lane && { own || { say "PR #$PR stays a draft: it could not be labelled $OWNER_LABEL, so it is not queued"; return 0; }; } # the queue never merges it
      gh label create "$QUEUE_LABEL" >/dev/null 2>&1; card Review
      gh pr edit "$PR" --add-label "$QUEUE_LABEL" >/dev/null || { say "PR #$PR stays a draft but could not be labelled $QUEUE_LABEL: label it so the queue finds it"; return 0; }
      gh pr comment "$PR" --body "Approved head: $1. It stays a draft labelled $QUEUE_LABEL until the queue command takes it." >/dev/null
      say "reviewer approved ${1:0:8}; PR #$PR is queued"; queue; }
    room() { local c # MAX_OPEN_PRS > 0: may slice $1 start, with $OPEN the open PRs? A resumed slice and a bug always may; an unreadable list is no room (fail closed)
      [ "$MAX_OPEN_PRS" -gt 0 ] || return 0
      c=$(BR=loop/$1 jq -r 'if any(.[]; .headRefName==env.BR) then 0 else [.[]|select(all(.labels[]?; .name!=env.OWNER_LABEL))]|length end' <<<"$OPEN" 2>/dev/null); [ "${c:-$MAX_OPEN_PRS}" -lt "$MAX_OPEN_PRS" ] && return 0
      gh issue view "$1" --json labels --jq '.labels[]?.name' | grep -qxF type:bug; }
    drain() { local c end # QUEUE_CMD, after the last slice: until no open PR is labelled QUEUE_LABEL
      [ -n "$QUEUE_CMD" ] || return 0; end=$((SECONDS+DRAIN_SECS)); while [ ! -e .loop-pause ]; do queue; c=$(gh pr list --state open --limit 200 --json number,labels --jq '[.[]|select(any(.labels[]?; .name==env.QUEUE_LABEL))]|length' 2>/dev/null || echo unknown)
        [ "$c" = 0 ] && return; [ "$SECONDS" -ge "$end" ] && { say "queue: $c PRs still queued after DRAIN_SECS=$DRAIN_SECS"; return; }; nap; done; }
    settle() { local end a; case $DRAIN_SECS in ''|*[!0-9]*) return 0;; esac; end=$((SECONDS+DRAIN_SECS)); [ "$AUTO_MERGE" = 1 ] || return 0; while [ ! -e .loop-pause ] && [ "$SECONDS" -lt "$end" ]; do a=$(gh pr list --state open --limit 200 --json number,headRefName,mergeStateStatus,autoMergeRequest --jq '[.[]|select(.autoMergeRequest!=null and (.headRefName|startswith("loop/")))] as $p|if any($p[]; .mergeStateStatus!="BEHIND" and .mergeStateStatus!="DIRTY") then "wait" elif any($p[]; .mergeStateStatus=="BEHIND") then "update \(first($p[]|select(.mergeStateStatus=="BEHIND")).number)" else "done" end' 2>/dev/null) || return 0; case $a in "update "*) gh api -X PUT "repos/$R/pulls/${a#update }/update-branch" >/dev/null 2>&1 && say "PR #${a#update } was behind $DEF; merged $DEF into it" || { say "PR #${a#update } is behind $DEF and could not be updated; it waits for the owner"; return 0; };; wait) ;; *) return 0;; esac; nap; done; }
    owner_lane() { [ "$AUTO_MERGE" != 1 ] || gh issue view "$n" --json labels --jq '.labels[]?.name' | grep -qxF "$OWNER_LABEL"; } # it waits for the owner's merge
    merge_pr() { # squash auto-merge pinned to the approved head; an owner-lane slice or AUTO_MERGE=0 waits for the owner
      if owner_lane; then own; say "PR #$PR waits for the owner to merge"
      elif gh pr merge "$PR" --auto --squash --match-head-commit "$1" >/dev/null; then say "auto-merge enabled on PR #$PR at ${1:0:8}"
      else say "auto-merge refused on PR #$PR; it waits for the owner"; fi; }
    theirs=''; [ "${QUEUE_OWNS_REVIEW:-}" != 1 ] || theirs=$(gh pr list --state open --limit 200 --json headRefName,isDraft --jq '.[]|select(.isDraft|not)|.headRefName') || exit 1; slices=''; DONE=(); for s in $(gh api "repos/$R/issues/{{epic}}/sub_issues" --paginate --jq '.[]|select(.state=="open")|"\(.number):\(.user.login):\(any(.labels[]?; .name==env.OWNER_LABEL))"'); do
      [ "${s##*:}" = true ] && { echo "skipped #${s%%:*}: $OWNER_LABEL, its next step is the owner's"; continue; }; s=${s%:*}
      [ "$PUB" = true ] && ! trusted "${s#*:}" && ! owner_approved "${s%%:*}" && { echo "skipped #${s%%:*}: untrusted author (public repository)"; continue; }; [[ $'\n'$theirs$'\n' == *$'\n'"loop/${s%%:*}"$'\n'* ]] && { echo "skipped #${s%%:*}: its PR is with the merge queue"; continue; }; slices+=" ${s%%:*}"; done
    until=''; proto=''; while :; do [ -e .loop-pause ] && { echo "paused: .loop-pause is present; remove it and run again to resume"; break; }
      if '{{source_directory()}}/prototyping.sh'; then [ -n "$proto" ] || echo 'waiting: the owner is prototyping (a proto/ branch is in use)'; proto=1; nap; continue; fi; proto=''; n=''; held=''; [ "$MAX_OPEN_PRS" = 0 ] || OPEN=$(gh pr list --state open --limit 200 --json number,headRefName,labels 2>/dev/null) || OPEN=''
      for s in $slices; do [ -n "${DONE[$s]:-}" ] && continue; ok=1; base=''
        for b in $(gh api "repos/$R/issues/$s/dependencies/blocked_by" --jq '.[]|select(.state=="open")|.number'); do [ -n "${DONE[$b]:-}" ] && [ "${QUEUE_OWNS_REVIEW:-}" != 1 ] && base=loop/$b || ok=0; done
        [ $ok = 1 ] && { room "$s" && { n=$s; break; }; held=$s; }; done
      [ -z "$n" ] && [ -n "$held" ] && { [ -n "$until" ] || { until=$((SECONDS+DRAIN_SECS)); echo "waiting before #$held: MAX_OPEN_PRS=$MAX_OPEN_PRS PRs are open"; }
        [ "$SECONDS" -lt "$until" ] || { echo "stopped before #$held: MAX_OPEN_PRS=$MAX_OPEN_PRS PRs are still open after DRAIN_SECS=$DRAIN_SECS; review, fix or merge them, then run again"; break; }
        nap; queue; continue; } # then choose again: what merged meanwhile changes the slice and its base
      [ -z "$n" ] && break; until=''; queue; PR=''; LOG=''; prev=''; WT=${LOOP_WORKTREES:-.worktrees}/loop-$n; BR=loop/$n; src=${base:-origin/$DEF}
      git fetch -q origin || exit 1 # resume: an existing worktree, local branch or pushed branch is reused, and so is its PR
      if [ -d "$WT" ]; then :; elif git show-ref -q --verify "refs/heads/$BR"; then git worktree add -q "$WT" "$BR" || exit 1
      else git show-ref -q --verify "refs/remotes/origin/$BR" && src=origin/$BR; git worktree add -q -b "$BR" "$WT" "$src" || exit 1; fi
      iss=$(gh issue view "$n" --json number,title,body --jq '"Issue #\(.number): \(.title)\n\n\(.body)"'); fb=$iss; git config "branch.$BR.issue" "$n"; say "slice #$n: implementer on $BR"; card 'In progress'
      reviews=0; for round in 1 2 3; do bad=''; task implementer "$fb" "$IMPLEMENTER_ARGS"; run implementer "$IMPLEMENTER_ARGS" || { rc=$?; post; stop "implementer failed or hit its cap (exit $rc)"; }
        [ "$(git -C "$WT" rev-list --count "${base:-origin/$DEF}..HEAD")" -gt 0 ] || stop "the implementer made no commit"
        head=$(git -C "$WT" rev-parse HEAD); [ "$head" != "$prev" ] || stop "no fix commit on ${head:0:8}"; prev=$head
        ci_slot; git -C "$WT" push -q -u origin "HEAD:refs/heads/$BR" || stop "push refused" # explicit refspec: push.default=upstream would send a branch cut from main to main
        [ -n "$PR" ] || PR=$(gh pr list --head "$BR" --json number --jq '.[0].number // empty')
        [ -n "$PR" ] || PR=$(gh pr create --draft --head "$BR" --base "$DEF" --title "$(gh issue view "$n" --json title --jq .title)" --body "Closes #$n" | grep -oE '[0-9]+$'); [ -z "${ASSIGNEE:-}" ] || gh pr edit "$PR" --add-assignee "$ASSIGNEE" >/dev/null 2>&1 || true
        post; [ "${QUEUE_OWNS_REVIEW:-}" != 1 ] || { ! owner_lane || own || stop "PR #$PR stays a draft: it could not be labelled $OWNER_LABEL"; gh pr ready "$PR" >/dev/null || stop "PR #$PR could not be marked ready"; say "PR #$PR is ready: the queue reviews, verifies and merges it"; card Review; DONE[$n]=1; break; }; checks; case $? in 0) say "round $round: required check passed on ${head:0:8}";; 2) stop "no required check reported on ${head:0:8}; rerun once CI reports it";; *) say "round $round: required check failed on ${head:0:8}"; fb="$iss"$'\n\n'"The required check failed on this head; fix it.$(faillog)"; bad=1;; esac
        rc=0; if [ -z "$bad" ] && [ -n "$REVIEW_CMD" ]; then say "reviewer: $REVIEW_CMD $PR"; snap=$(resources); bash -c "$REVIEW_CMD $PR" || { rc=$?; say "REVIEW_CMD approved nothing (exit $rc)"; }; reap REVIEW_CMD "$snap"; [ -n "$(verdict "$head" .body)" ] || stop "REVIEW_CMD posted no verdict on ${head:0:8}; rerun to review it again"
        elif [ -z "$bad" ]; then args=$(reviewer_args "$PR"); task reviewer "Review PR #$PR at head $head (this checkout). Post exactly one PR comment whose first line is <!-- loop:verdict head=$head approved|changes --> then your findings." "$args"; say "reviewer: $args"; run reviewer "$args" || say "reviewer failed or hit its cap (exit $?)"; post; fi; if [ -z "$bad" ]; then
          [ $rc = 0 ] && approved "$head" && checks && { queued "$head" || { gh pr ready "$PR" && say "reviewer approved ${head:0:8}; PR #$PR is ready"; card Review; merge_pr "$head"; }; DONE[$n]=1; break; }
          fb="$iss"$'\n\n'"Fix every Blocker and Important finding; also fix each Nit the review says belongs in this PR, and judge the other Nits (fix it if cheap and in scope, else file a follow-up issue):"$'\n'"$(verdict "$head" .body)"; fi
        [ -n "$bad" ] || reviews=$((reviews+1)); [ $round = 1 ] || { [ $round = 2 ] && [ -z "$bad" ] && [ $reviews = 1 ] && ! approved "$head"; } || stop "not approved after one fix round"; done # a check fix before the first verdict does not use up the review's fix round
      gh pr comment "$PR" --body "loop run log"$'\n'"$LOG" >/dev/null; done
    settle; drain; for s in $slices; do [ -n "${DONE[$s]:-}" ] || echo "not delivered: #$s"; done; exit 0
