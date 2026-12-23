# Epics

An epic groups issues toward one outcome the owner approved. It is never built itself, and epics never nest.

## Body

`## Outcome`, `### Acceptance criteria` (a checklist), `### Non-goals`, `### Decisions` (dated, with who decided) and `### Open questions` (each with a recommendation). It carries `lane:owner` while a question waits for the owner. Only the owner changes its scope: new ideas go to a later epic.

## Priority

Take the first that has work an agent can do now; the board's priority, then its order, settles the rest:

1. A broken default branch or an urgent bug.
2. An open PR nobody is working on that needs work.
3. The next unblocked issue of a started epic.
4. The next story, bug or approved epic.

## Slice

Slice an epic when its turn comes, without asking.

First comment its design on it, opening `<!-- workflow:design-note -->`: the parts that change, what already exists and is reused, by path, and what is moved to a shared home. A fresh session with the `reviewer` agent's brief checks it against the code before any issue is cut, since a wrong plan costs every issue built on it. Fix what it finds until it answers approved; a standalone issue needs none of this.

Create only the issues that can start now, one per outcome a user can observe, as native sub-issues with their blockers linked, each naming the parts of the design note it must reuse, by path: its builder may see only the issue. Create the rest as those land. Together they cover every criterion.

## Close

Whoever sees an open epic whose sub-issues are all closed closes it at once.

1. Every criterion is covered by a closed issue whose PR merged with green checks, and was deployed to the test environment where the project has one; an epic that delivers a reference also has the evidence for every [inventory](inventory.md) row. Tick each criterion with its link, comment `## Delivered` with that list and close the epic.
2. A criterion is not covered: create the missing issue, for that criterion only.
3. The test deployment is pending or failed: comment what it waits for.
4. A criterion needs the owner: put `lane:owner` back with an `Owner step:` line.

Never leave it open without a comment that says why.
