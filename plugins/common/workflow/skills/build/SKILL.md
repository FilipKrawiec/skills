---
name: build
description: Use when building an issue: plan it, implement it with its tests, then verify it as a fresh reviewer before the PR is ready and set to auto-merge.
allowed-tools: Skill Read Edit Write Bash(gh:*,git:*,just:*,node:*)
---

# Build

## 1. Plan

Finish before starting. At the project's open-PR limit (named in its `AGENTS.md`; count drafts, not PRs that wait for the owner) start no new story: review, fix or merge an open PR instead, the one nearest to merging first. Leave a PR another session is working on to it, but review it when its head has no verdict. Only an urgent bug is exempt.

Read the issue (`spec` form) and the code it touches. Search the whole repository for each unit a criterion needs and reuse it; lift it to a shared home first, never copy. Each plan step names its criterion, paths, and the tests it adds. Before an epic is sliced, post a design note: a comment starting `<!-- workflow:design-note -->` with the module map (`architecture`), the units each criterion reuses by path, and what is lifted first. The Reviewer answers with `<!-- workflow:design-gate verdict=approved -->` or `<!-- workflow:design-gate verdict=changes -->`; slice only once approved. A slice that builds a second copy of a unit the note names is a Blocker. With a board, the slice's card goes to In progress when work starts and to Review when its PR is ready, and the epic's card goes to In progress when it becomes active, never to Review ([board status](../spec/references/board-status.md)).

## 2. Implement

Work through `tdd` and `architecture`, in this order: write the tests with the implementation, run the focused tests, refactor, run the project's fix command (named in `AGENTS.md`), run its check command (or the focused tests) once more, then commit and push. Never run the full verify command locally where CI runs it: the `verify` check is that gate, and a second run beside CI only competes with it for the machine. Only a project with no CI runs the verify command, once, before review. Never hand-edit formatting or autofixable lint findings: a formatting failure in CI is fixed by running that command, and a failure it does not resolve is reported, not hand-edited. After a review fix, run only the focused tests the fix touches; CI's `verify` covers the rest. Add nothing the issue did not ask for. A new ask that arrives while the PR is open gets its own issue and PR from the default branch. It never joins this PR: a late ask would restart review and CI on a nearly done PR, and push it past the project's PR size cap until it has to be split.

Ship each ask on its own. Once an ask's focused tests pass, commit and push it at once; open the PR as a draft on the first push, so a lost session resumes from the branch. Every PR closes an issue of its own, attended work and prototypes included: an ask with no issue gets one before the first push (`spec` form, a sub-issue of its epic or parent story, on the board), and the PR body starts with `Closes #<N>`. Push again only when the next piece is finished: a push while CI runs restarts or repeats it, so collect a round's fixes into one push. Never carry unpushed commits from one ask into the next: each ask is its own PR from the default branch and lands within about an hour. Held work grows past size limits and dies with an offline session.

Fix a flaky test at once. A test that fails or stalls without a related change gets its own small PR from the default branch: find the cause and make the test deterministic. Rerun the blocked check only once that fix lands; never rerun it unchanged as the fix, and never file a flaky test as a follow-up issue instead.

## 3. Verify

Where the project's `AGENTS.md` names a review command, run it on the PR once its checks pass: it chooses the reviewer and posts the verdict, so start no reviewer session of your own. The reviewer it starts never runs it again: it reviews. Check each finding against the code before you fix it, and answer one that is wrong in a comment. Elsewhere a fresh session reviews the head, never its committer. Either way, in one pass:

1. Trace each criterion to code that runs in production and to a test that fails without it: read the test against the code, and when in doubt remove that code and run the one focused test. New production behaviour with a missing or vacuous test is a Blocker.
2. Check correctness: edge cases, failure paths, security, data loss, callers outside the diff.
3. Check fit against the repository's rules, citing `file:line`.
4. Report verified defects only. Tag each finding Blocker, Important or Nit. Only Blocker and Important block; Nits never do. A finding about the PR description or other metadata alone (body, title, labels, links) is a Nit that gives the corrected text; a PR whose body closes no issue gets that Nit, naming the issue to file or close. The session that owns the PR applies that text before it marks the PR ready.

Assess risk by failure and recovery: R0 is trivially reverted, R1 is recoverable with a revert, R2 loses data, money or access, or cannot be undone. Review R0 and R1 on Sonnet at medium effort; R2 and gated paths (auth, payments, data migrations, release) on Opus at medium effort. Look for slow patterns in UI and loops: work repeated per item or per render, queries inside loops, unbounded lists.

The reviewer reads the code and CI's results and never re-runs a suite CI runs. Fix every finding here, Nits included, then re-check only the delta; file none as a follow-up. When a second fix round still leaves a Blocker or Important finding, the session that owns the PR cuts scope: it narrows the issue to the criteria that pass and moves the rest to a sibling issue. Once the Reviewer approves and the project names a queue command, queue the PR (label `review:queued`, and `lane:owner` for an owner-lane slice; comment `Approved head: <sha>`) and run it: it merges every approved, green PR. Otherwise mark the PR ready and enable squash auto-merge pinned to the approved head (`gh pr merge <pr> --auto --squash --match-head-commit <sha>`). Reviews of different PRs run in parallel; none waits for another. A `lane:owner` slice stays ready for the owner's merge. Never merge with `--admin` or bypass protections.

Read [pr-follow-up.md](references/pr-follow-up.md) when a session, not the loop, owns an open PR: it watches the PR until it merges.

A PR waits for the owner only for an owner gate (`lane:owner` or an owner-reserved gated path) or for a Blocker or Important code finding still open in the criteria it keeps. The loop stops for the owner after its one fix round. A description or metadata finding never sends it there: it is a Nit, and the loop has no such round.
