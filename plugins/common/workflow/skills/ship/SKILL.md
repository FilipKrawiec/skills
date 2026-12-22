---
name: ship
description: Use when a ready PR has merged (by auto-merge or the owner), to confirm its deploy, close its issues and the epic, and update the board.
allowed-tools: Read Bash(gh:*,git:*,node:*,just:*)
---

# Ship

## 1. Merged

GitHub's auto-merge, once `verify` passes, or the owner's merge of a `lane:owner` PR is the merge. Never merge a PR yourself, merge with `--admin` or bypass protections. Confirm CI on the default branch is green; a skipped check is not a pass. A red default branch or scheduled run is work, not only a report: fix it ahead of other work without being asked, under a bug issue, unless the project's automation or another open PR already has it, and count it resolved only when that run is green again, since an untaken red run hides every later break behind it. Name its culprit.

Where the project names a queue command, run it again after the merge, so any other approved, green PR merges too. A `lane:owner` PR is marked ready but its merge stays the owner's. A head pushed after its approval goes back through Build's verify step.

## 2. Deploy

Use the project's delivery controls; invent no pipeline. Observe the merged artifact deployed: green CI is not a deployment. Production needs the owner's exact approval of that artifact.

Manual tests have their step here, after the merge. File what the merged PR lists under `## Manual checks` as one issue labelled `check:manual` and, as only a person can do them, `lane:owner` with its `Owner step:` line, unless the project's queue already did, and carry on: it holds no merge, no other issue and no epic. Whoever has the hardware or the ear records each result there; a failure becomes its own bug.

Where the work merged behind a feature flag, a check holds the switch instead of the merge. File one issue to switch the flag on and then remove it, unless one is open, or flags pile up: on for the tester while a check is outstanding, then for everyone once the checks pass and the last slice has merged. Switching it on in production needs the owner's approval. When it has run for everyone without a fault, a clean-up PR removes the flag and the old path and closes that issue.

## 3. Finalize

Once the artifact is deployed and accepted:

- Check each epic of the closed issues: when this merge closed its last open sub-issue, close it by `spec`'s epic Close in this step, not later. A sweep that merges for a session runs this too.
- Close the issues and the epic when every criterion holds, with the merge commit, run links and deployment as evidence.
- Before closing a non-epic issue, confirm a merged PR closes it (`gh issue view <N> --json closedByPullRequestsReferences`). If none does, the PR body lacked `Closes #<N>`: report it as a finding and close the issue only once a merged PR is named as its evidence. An epic, or an issue closed as not planned or a duplicate, needs no closing PR.
- Move each card on the board to its final column.
- Delete a `proto/<slug>` reference branch once no open issue or epic links it.
- Comment `## Shipped #N` on each closed issue.

Missing evidence stays pending.

## Output

At most 5 lines: **Summary:** merge confirmed, deployed and closed, with links. **Decision:** next action and actor, or "Nothing needed."
