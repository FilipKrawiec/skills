#!/usr/bin/env bash
# Exits 0 while the owner prototypes in this repository, else 1: a worktree on a `proto/<slug>` branch (the `prototype` skill) was
# created, committed to or edited in the last PROTO_QUIET_MINS minutes (60; 0 always says no). The loop starts no slice meanwhile;
# anything else that starts work by itself can ask the same.
set -u
mins=${PROTO_QUIET_MINS:-60}
[ "$mins" -gt 0 ] || exit 1
tree=''
while read -r key value; do
  case $key in
    worktree) tree=$value ;;
    branch)
      [[ $value == refs/heads/proto/* && -d $tree ]] || continue
      [ $(($(date +%s) - $(git -C "$tree" log -1 --format=%ct))) -lt $((mins * 60)) ] && exit 0
      # The worktree's own .git file dates from its creation.
      used=$(cd "$tree" && { printf '.git\0'; git ls-files -mo --exclude-standard -z; } | xargs -0 -I{} find {} -prune -mmin "-$mins" 2>/dev/null)
      [ -n "$used" ] && exit 0 ;;
  esac
done < <(git worktree list --porcelain)
exit 1
