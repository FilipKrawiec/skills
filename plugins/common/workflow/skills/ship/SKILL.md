---
name: ship
description: Use when a ready PR has merged (by auto-merge or the owner), to confirm its deploy, close its issues and the epic, and update the board.
allowed-tools: Read Bash(gh:*,git:*,node:*,just:*)
---

# Ship

## 1. Merged

GitHub's auto-merge, once `verify` passes, or the owner's merge of a `lane:owner` PR is the merge. Never merge a PR yourself, merge with `--admin` or bypass protections. Confirm CI on the default branch is green; a skipped check is not a pass. Report a red base with its culprit.

Only one PR in a repository is in review (open and not a draft) at a time, and GitHub refuses auto-merge on a draft. A merge frees the slot. Where the project names a queue command, run it again after the merge: it marks the next `review:queued` draft ready and enables its auto-merge. Otherwise mark the draft that has waited longest ready and enable squash auto-merge on it pinned to the head its review approved (the build's `Approved head:` comment). Either way a `lane:owner` draft is marked ready in turn, but its auto-merge stays off for the owner's merge. A head pushed after that approval goes back through Build's verify step.

## 2. Deploy

Use the project's delivery controls; invent no pipeline. Observe the merged artifact deployed: green CI is not a deployment. Production needs the owner's exact approval of that artifact.

## 3. Finalize

Once the artifact is deployed and accepted:

- Close the issues and the epic when every criterion holds, with the merge commit, run links and deployment as evidence.
- Move each card on the board to its final column.
- Comment `## Shipped #N` on each closed issue.

Missing evidence stays pending.

## Output

At most 5 lines: **Summary:** merge confirmed, deployed and closed, with links. **Decision:** next action and actor, or "Nothing needed."
