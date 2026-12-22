#!/usr/bin/env bash
# The PR body for a slice: the body given on stdin, with the `## Proof` section of the newest commit in <range> that has one added where the body has none.
#   proof.sh <worktree> <range> <the body for a PR not open yet>
set -uo pipefail
body=$(cat); body=${body:-$3}; proof=''
for commit in $(git -C "$1" log --format=%H "$2"); do
  proof=$(git -C "$1" log -1 --format=%B "$commit" | sed -n '/^## Proof[[:space:]]*$/,$p' | grep -vE '^(Co-Authored-By|Claude-Session):')
  [ -z "$proof" ] || break
done
[ -z "$proof" ] || grep -qE '^## Proof' <<<"$body" || body+=$'\n\n'"$proof"
printf '%s\n' "$body"
