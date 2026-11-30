# Transitions and records

Read when changing labels, ownership or an issue after creation.

## Transition

Add a fenced `scope` JSON packet (see the example; a trailing `/` covers a subtree) when the changed paths are known. The `devops` assessor judges risk from the change, with the packet's paths as evidence (`review`'s `references/risk.md`); set an issue's `risk:R*` only as the owner's floor. A follow-up to an unmerged PR joins its next round or lists it in `dependencies`. `issue create` is the only path to a new issue, never raw `gh`, and refuses a `type:bug` slice ("Part of epic #N", "Split from #N") with no observed failure: file a `type:story`; `--distinct-from N --reason "..."` marks a separate one. Re-read, then replace conflicting family labels; keep others and owner holds.

The owner's session is where the owner runs `drive`.

| Actor | Transition | Condition and consequence |
| --- | --- | --- |
| Owner's session | add `lane:owner` | Owner participation required; record what agents can prepare. |
| Owner's session | remove `lane:owner` | Participation resolved and authority covers the rest; ready and unblocked goes to Todo. |
| Planner | one `type:*` | Actual outcome changes type; an epic is never claimed. |
| `drive` | add `state:started` | Exclusive assignment; In Progress. |
| `drive` | remove `state:started` | PR marked ready (Review; the open PR still excludes reassignment), or work completed, returned or reverted (record evidence or replan). |
| `drive` | one `risk:R*` on a PR | Set from the `devops` assessment when the draft opens, reason in one PR comment; reassessed when a later head touches unseen files; never below the owner's floor. |
| Reviewer | add/remove own `review:owner` | An approval with `verdict=owner` needs the owner, or that gate clears; never erase an explicit owner hold. |
| Owner's session | close a slice | Merged evidence proves its criteria; Done. |
| Owner's session | close an epic | Closed slices delivered to test cover every criterion; Done. |
| Owner's session | close a product milestone | Release evidence proves deployed acceptance; Done. |

Temporary dependency, CI, capability or owner waits keep the labels, milestone and assignment: record cause, actor, resume condition and evidence, and never overwrite active claims. With a board, status follows [board-status.md](board-status.md).

**Exit gate:** one type and milestone, `lane:owner` only where the owner takes part, with waits and actors explicit.

## Record

Preserve template markers; link merged evidence per criterion. Withdrawn scope needs its decision; close unstarted duplicates per [split.md](split.md), no owner. Re-read the saved issue.

**Exit gate/output:** at most 5 lines: **Summary:** issue, criteria, labels and waits. **Decision:** next action/actor or reserved options and recommendation.
