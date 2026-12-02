# Transitions and records

Read when changing labels, ownership or an issue after creation.

## Transition

Add a fenced `scope` JSON packet (see the example; a trailing `/` covers a subtree) when the changed paths are known. A follow-up to an unmerged PR is its own issue and PR from the default branch, and lists that PR in `dependencies` only when it builds on its code. It joins the open PR only before that PR's first review verdict and while the diff stays under the project's PR size cap (`build`). A `type:bug` needs an observed failure; a slice ("Part of epic #N", "Split from #N") with none is a `type:story`. Re-read, then replace conflicting family labels; keep others and owner holds.

| Actor | Transition | Condition and consequence |
| --- | --- | --- |
| Owner's session | add `lane:owner` | Owner participation required; record what agents can prepare. |
| Owner's session | remove `lane:owner` | Participation resolved and authority covers the rest; ready and unblocked goes to Todo. |
| Loop | add `state:started` | Exclusive assignment; In Progress. |
| Loop | remove `state:started` | PR marked ready (Review; the open PR still excludes reassignment), or work completed, returned or reverted (record evidence or replan). |
| Owner's session | close a slice | Merged evidence proves its criteria; Done. |
| Owner's session | close an epic | Closed slices delivered to test cover every criterion; Done. |
| Owner's session | close a product milestone | Release evidence proves deployed acceptance; Done. |

Temporary dependency, CI, capability or owner waits keep the labels, milestone and assignment: record cause, actor, resume condition and evidence, and never overwrite active claims. With a board, status follows [board-status.md](board-status.md).

**Exit gate:** one type and milestone, `lane:owner` only where the owner takes part, with waits and actors explicit.

## Record

Preserve template markers; link merged evidence per criterion. Withdrawn scope needs its decision; close unstarted duplicates per [split.md](split.md), no owner. Re-read the saved issue.

**Exit gate/output:** at most 5 lines: **Summary:** issue, criteria, labels and waits. **Decision:** next action/actor or reserved options and recommendation.
