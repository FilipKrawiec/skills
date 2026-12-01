---
name: ship
description: Use when a Reviewer-approved PR needs merging, deploying and finalizing: closing its issues and the epic, and updating the board.
allowed-tools: Read Bash(gh:*,git:*,node:*,just:*)
---

# Ship

## 1. Merge

Merge only an approved PR at the reviewed head with every required check green; a skipped gate is not a pass. Never bypass protections. Report a red base with its culprit.

## 2. Deploy

Use the project's delivery controls; invent no pipeline. Deliver the exact merged artifact through the configured mechanism and observe it: a merge or green CI is not a deployment. Production needs the owner's exact approval of that artifact and configuration.

## 3. Finalize

Once the artifact is deployed and accepted:

- Close the issues and the epic when every criterion holds, with the merge commit, run links and deployment as evidence.
- Move each card on the board to its final column.
- Comment `## Shipped #N` on each closed issue.

Missing evidence stays pending.

## Output

At most 5 lines: **Summary:** merged, deployed and closed, with links. **Decision:** next action and actor, or "Nothing needed."
