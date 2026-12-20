---
name: build
description: Use when building an issue: plan it, implement it with its tests, then verify it as a fresh reviewer before the PR is ready and set to auto-merge.
allowed-tools: Skill Read Edit Write Bash(gh:*,git:*,just:*,node:*)
---

# Build

Goal: each issue lands as one PR sized to what the change needs, every criterion running in production, proven by a test.

## 1. Plan

**No work starts without an issue on the board.** Any change, whether asked in chat, handed to another session or noticed on the way, first gets its issue (`spec` form, under its epic or parent story): find it or file it before the first edit. Where the repository commits `.agents/issue-gate`, record it for the branch with the command the gate prints; it refuses edits until then, and a PR that closes no issue.

Prefer finishing the open PR nearest to merging over starting new work, and respect any open-PR limit in `AGENTS.md`. Leave another session's PR to it, but review a head with no verdict. [Priority](../spec/references/epics.md#priority) orders the rest.

Read the issue (`spec` form) and its code. Search the whole repository for each unit a criterion needs and reuse it, lifted to a shared home first: copies cause rework. Each plan step names its criterion, paths and tests.

Before slicing an epic, post a design note: a comment starting `<!-- workflow:design-note -->` with the module map (`architecture`), the units each criterion reuses by path, what is lifted first, and for a prototype or mock its [inventory](../spec/references/inventory.md). The Reviewer answers `<!-- workflow:design-gate verdict=approved -->` or `verdict=changes`; slice only on approved. Copying a named unit is a Blocker.

Move board cards per [board status](../spec/references/board-status.md).

## 2. Implement

Follow `tdd` and `architecture` in order: tests with the code, focused tests, refactor, the fix command (`AGENTS.md`), the check command or focused tests again, commit, and push as below.

- **A turn ends only when done or blocked.** While work the session can do itself remains, it posts progress as a status line mid-turn and keeps working; it ends the turn only when the task is done or blocked on a named person or step (an owner decision, or a running check whose exit wakes it). Otherwise the owner has to prompt a stalled session to go on.
- **CI is the gate.** Where CI runs the verify command, don't run it locally: it only competes with CI. Without CI, run it once before review.
- **The fix command owns formatting.** Fix formatting and autofixable lint only by running it; report what it can't resolve, since hand edits drift from it.
- **One PR per finished outcome.** Each push restarts CI, which every PR waits for. Commit finished pieces locally and push once the outcome is complete and its focused tests pass, so related changes ship in one PR, not a chain of small ones; split only where `spec` says an outcome needs several. Keep the outcome's needs in it and file anything else as a follow-up issue.
- **A PR under check takes only its fixes.** Once its checks start, push only fixes for its failures, conflicts and review findings, batched into one push; a new ask goes to a new PR from the default branch.
- **Every PR closes its own issue**, attended work included; a prototype's branch never gets one (`prototype`). A PR delivering one part of an issue closes a sub-issue for that part; the body starts `Closes #<N>` (a non-epic issue closed without a closing PR fails `ship`; only an epic, closed once its slices merge, or an issue closed as not planned or a duplicate, goes without).
- **Fix a flaky test now.** Make it deterministic in its own PR from the default branch; a rerun is never the fix.

## 3. Verify

Where `AGENTS.md` names a review command, run it once checks pass; it picks the reviewer and posts the verdict, so start none; its reviewer never runs it again. Check each finding against the code; answer wrong ones in a comment. Elsewhere a fresh session, never the committer, reviews the head. Either way, in one pass:

1. Trace each criterion to code that runs in production and to a test, read against it, that fails without it; when in doubt, remove the code and run that test. A slice with [inventory](../spec/references/inventory.md) rows shows their reference, build and pixel diff images; a row not at zero and not accepted by the owner is a Blocker. New behaviour with a missing or vacuous test is a Blocker.
2. Check correctness: edge cases, failure paths, security, data loss, outside callers, slow patterns (per-item work, queries in loops, unbounded lists).
3. Check fit with the repository's rules, citing `file:line`.
4. Report verified defects only, tagged Blocker, Important or Nit. A Blocker or Important means `changes`; so does, on the PR's first verdict only, a Nit whose fix belongs in this PR, so it lands before the PR can merge. A metadata-only finding (body, title, labels, links) is a Nit with the corrected text, applied by the PR's owner before marking it ready and never a reason for `changes`; a body closing no issue gets one naming the issue.

Risk: R0 reverts trivially, R1 by revert, R2 loses data, money or access, or can't be undone. R0 and R1 get the standard tier, R2 and gated paths (auth, payments, migrations, release) the strong tier, each tier mapped by the project to a model and effort. The reviewer reads CI's results, re-running nothing.

Fix every Blocker and Important finding in the PR, running only the tests each fix touches and re-checking only the delta. Fix each Nit the review says belongs in this PR, before the PR is approved or queued. Judge each other Nit and any finding beyond the PR's ask: fix it when it is cheap and belongs here, otherwise file it as a follow-up issue (`spec` form) and say so in the PR. If a second round still leaves a Blocker or Important, narrow the issue to the passing criteria; move the rest to a sibling issue.

Once approved: with a queue command, label `review:queued` (plus `lane:owner` for an owner slice), comment `Approved head: <sha>` and run it. Otherwise mark the PR ready with squash auto-merge pinned to that head (`gh pr merge <pr> --auto --squash --match-head-commit <sha>`). Review different PRs in parallel. A `lane:owner` slice gets no auto-merge: it waits for the owner's merge. Never use `--admin` or bypass protections.

A PR waits for the owner only for an owner gate (`lane:owner`, an owner-reserved gated path) or a Blocker or Important code finding still open, after the loop's one review fix round, in the criteria it keeps. When a session, not the loop, owns the PR, read [pr-follow-up.md](references/pr-follow-up.md).
