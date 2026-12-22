# Epics

An epic groups logical changes, each useful alone, toward one owner-approved outcome and is never started. It carries `lane:owner` only while it waits on the owner. The body holds what native sub-issue progress cannot show.

## Body

```markdown
## Outcome
Who gets what, and why it matters now.

### Acceptance criteria
- [ ] Observable outcome, covered by at least one slice before the epic closes.

### Non-goals
### Decisions
- 2026-11-02: Exports stay CSV-only (owner, <comment link>).
### Open questions
- Which roles may export? Recommendation: admins only.
### Status
Waiting: #14 on the payment sandbox; next: #15.
```

## Craft

- With the owner: draft the body first. Then settle each open question one at a time, giving two to four options and a recommendation, and record each answer under Decisions while the next question waits. When no question is left, the owner's last answer approves the epic: remove `lane:owner` and leave it in Backlog until its turn (Slice).
- Without the owner: an epic is for several outcomes toward one owner goal, never for one outcome that needs several PRs (that stays one issue) or for a standalone story. When work needs a new owner goal and no open epic authorizes it, create the epic with `lane:owner`, at least one open question and the recommendation, in Backlog; it waits for the owner. Never slice a draft. Work that an active epic's criteria need becomes a slice under that epic instead; work that only resembles it waits (Finish).

## Priority

No number caps the active epics; priority says what gets free capacity, and started work is finished before new work starts. Take the first of these that has work an agent can do now:

1. A broken default branch or an urgent bug.
2. An open PR no other session is working on that needs work: a failed check, a conflict, blocking findings or a head with no verdict, the one nearest to merging first.
3. The next unblocked slice of an active epic, or other started work.
4. New work: the next standalone story or bug, or the next approved epic in Backlog, which then becomes active.

Within a step, the board's priority field (without a board, the priority label) goes first, highest before lowest and unset last; board order settles the rest. The project's `AGENTS.md` may replace this order, and its limit on open PRs still holds.

## Slice

An approved epic waits in Backlog with no sub-issues until it becomes active: when Priority reaches it, set it to In progress and slice it yourself; no slice needs the owner's agreement. An epic delivering a prototype, mock or design is inventoried first ([inventory.md](inventory.md)). Create only the slices that can start now or wait on one of those, and the rest as those land. Bugs need no active epic. Create one sub-issue per logical change, never per layer, linked to the epic as a native sub-issue and to its blockers as native dependencies, each with a type, its milestone, criteria, a scope packet and `lane:owner` only where the next step is the owner's. Each slice's criteria carry the epic's and linked issues' owner decisions and decision records bearing on its scope paths, or name the slice delivering them; by the last one they cover every epic criterion. When the body leaves a reserved question open, put `lane:owner` back on the epic and comment it.

## Finish

An active epic's scope is fixed: a short list of outcomes, its criteria, that only the owner changes. New ideas and leftover polish go to a later epic; a failure in delivered behaviour is a bug. Prefer the slice that closes a criterion.

## Update

Re-read the body; edit it with `gh issue edit --body-file` only on a meaningful change:

- A binding decision or a new design: record it under Decisions. Re-check each open slice: amend criteria within approved intent, record substantive contradictions for replanning, and comment on started slices. Each slice names the designs that bind it, or says none do.
- An outcome the owner changed, a split, or a new or withdrawn slice: update Acceptance criteria so the slices still cover them.
- A wait on an owner or a dependency: update Status.

A merged or closed slice needs no edit.

## Close

`ship` closes an epic once every sub-issue is closed; verify delivery first. Nobody is in a session when a queue or auto-merge lands the last slice, so closing is not left to chance: whichever actor next sees an open epic whose sub-issues are all closed (the sweep, the loop, a coordinator, any session that merges or audits) runs this Close at once. An epic delivering a reference also needs the evidence for every [inventory](inventory.md) row. An epic left open with every slice closed is a defect to fix, not a wait; it stays open only for a named reason (an uncovered criterion, a slice still to be cut, an owner step), recorded in a comment on the epic. The epic is delivered once every epic criterion is covered by a closed slice whose closing merge is in a candidate the test environment successfully deployed. Without a configured test delivery, a closing merge on a base with green required checks counts.

1. Delivered: tick each criterion and link its slice, the candidate and the deployment run. Comment `## Delivered` with that list, close it with `gh issue close`, and confirm the card is in Done.
2. No slice covers a criterion or inventory row, or the base, beside its binding design, lacks it: create the missing slice, for that criterion or row only. A delivered row without its evidence: make the evidence, and fix in a new slice what it shows.
3. The test deployment is pending: comment the wait without editing the body and check again after the next base merge. If it failed, tell the owner and wait the same way.
4. A criterion needs the owner: keep the epic open, put `lane:owner` back on it and comment the question.
