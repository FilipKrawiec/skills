---
name: build
description: Use when building an issue: plan it, implement it with its tests, then verify it as a fresh reviewer before the PR is ready and set to auto-merge.
allowed-tools: Skill Read Edit Write Bash(gh:*,git:*,just:*,node:*)
---

# Build

Goal: each issue lands as one small PR, every criterion running in production and proven by a test. Done when the PR is approved at its head and queued or set to auto-merge, or waits for the owner for a named reason.

## 1. Plan

Finish before starting: at the project's open-PR limit (`AGENTS.md`; drafts count, PRs waiting for the owner don't) start no story, except an urgent bug; move the open PR nearest to merging. Leave a PR another session works on to it, but review a head with no verdict.

Read the issue and its code. Search the whole repository for each unit a criterion needs and reuse it, lifted to a shared home first: copies are rework. Each plan step names its criterion, paths and tests.

Before an epic is sliced, post a design note: a comment starting `<!-- workflow:design-note -->` with the module map (`architecture`), the units each criterion reuses by path, and what is lifted first. Slice once the Reviewer answers `<!-- workflow:design-gate verdict=approved -->` (or `verdict=changes`). A slice that copies a unit the note names is a Blocker.

With a board, the slice's card goes to In progress at start and Review when its PR is ready; the epic's goes to In progress when active, never Review ([board status](../spec/references/board-status.md)).

## 2. Implement

Follow `tdd` and `architecture`, in this order: tests with the code, focused tests, refactor, the fix command (`AGENTS.md`), the check command or focused tests again, commit, push.

- **CI is the gate.** Where CI runs the verify command, don't run it locally: it only competes with CI. Without CI, run it once before review. After a review fix, run only the tests it touches.
- **The fix command owns formatting.** Report a failure it can't resolve; hand edits drift from it.
- **One ask, one PR.** Add nothing unasked. A new ask gets its own issue and PR from the default branch: joining an open PR restarts review and CI and breaks the size cap.
- **Push finished pieces at once.** Commit and push when an ask's focused tests pass; open a draft PR on the first push so a lost session can resume. Batch a round's fixes into one push, since each push restarts CI. Carry no unpushed commits into the next ask; held work dies with its session.
- **Every PR closes its own issue**, prototypes included. Without one, file it first (`spec` form, under its epic, on the board); the body starts `Closes #<N>`.
- **Fix a flaky test now**, deterministically, in its own PR from the default branch, then rerun the blocked check.

## 3. Verify

Where `AGENTS.md` names a review command, run it once checks pass; it picks the reviewer and posts the verdict, so start none yourself. Check each finding against the code, and answer a wrong one in a comment. Elsewhere a fresh session, never the committer, reviews the head in one pass:

1. Trace each criterion to production code and a test that fails without it; when in doubt, remove the code and run that test. New behaviour with a missing or vacuous test is a Blocker.
2. Check correctness: edge cases, failure paths, security, data loss, callers outside the diff, slow patterns (per-item work, queries in loops, unbounded lists).
3. Check fit with the repository's rules, citing `file:line`.
4. Report verified defects only, tagged Blocker, Important or Nit; Nits never block. A metadata-only finding (body, title, labels, links) is a Nit with the corrected text, applied before the PR is ready.

Risk: R0 is trivially reverted, R1 recoverable by revert, R2 loses data, money or access, or can't be undone. R0 and R1 get the standard tier, R2 and gated paths (auth, payments, migrations, release) the strong tier; the project maps tiers to models. The reviewer reads CI's results and re-runs nothing CI ran.

Fix every finding in the PR, Nits included, and re-check only the delta. If a second round still leaves a Blocker or Important, narrow the issue to the passing criteria and move the rest to a sibling issue.

Once approved: with a queue command, label `review:queued` (plus `lane:owner` for an owner slice), comment `Approved head: <sha>` and run it. Otherwise mark the PR ready with squash auto-merge pinned to that head (`gh pr merge <pr> --auto --squash --match-head-commit <sha>`). Never use `--admin` or bypass protections.

A PR waits for the owner only for an owner gate (`lane:owner`, an owner-reserved gated path) or a Blocker or Important still open after the loop's one fix round. When a session, not the loop, owns an open PR, read [pr-follow-up.md](references/pr-follow-up.md).
