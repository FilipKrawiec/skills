---
name: build
description: Use when building an issue: plan it, implement it with its tests, then verify it as a fresh reviewer before the PR is ready and set to auto-merge.
allowed-tools: Skill Read Edit Write Bash(gh:*,git:*,just:*,node:*)
---

# Build

Goal: each issue lands as one right-sized PR, every criterion running in production, proven by a test. Working is not done: the result must be great or it is cut.

## 1. Plan

**No work starts without an issue on the board.** Any change, however it arises, first gets its issue (`spec` form, under its epic or parent story): find or file it before the first edit. Where `.agents/issue-gate` is committed, record the issue for the branch with the command the gate prints; edits are refused until then. That file may also limit open PRs and a PR's changed lines; the gate names a limit it holds you to.

Finish the open PR nearest to merging first, within any `AGENTS.md` open-PR limit; leave another session's PR to it, but review a head with no verdict. A PR handed back unfinished (the gate names it) has no session: continue it on its own branch, never in a second PR. [Priority](../spec/references/epics.md#priority) orders the rest.

Read the issue and its code. Reuse each unit a criterion needs, lifted to a shared home first: copies cause rework. Each plan step names its criterion, paths, tests. **Prove each platform assumption first:** what the plan expects of a host, CI service or API (an event, a permission, a name, which run counts) gets the smallest real run that could show it false, before anything is built on it; documentation and memory are not proof.

Before slicing an epic, comment `<!-- workflow:design-note -->` with the module map (`architecture`), the units each criterion reuses by path, what is lifted first, and a link to the epic's [inventory](../spec/references/inventory.md) where it delivers a reference. Slice only after the Reviewer answers `<!-- workflow:design-gate verdict=approved -->` (else `verdict=changes`). Copying a named unit is a Blocker.

Move cards per [board status](../spec/references/board-status.md).

## 2. Implement

Follow `tdd` and `architecture`, then the fix command (`AGENTS.md`), then commit.

- **A turn ends only when done or blocked** on a named person or step. While work on this issue remains, keep working.
- **One issue per session.** Every step and every message rereads the whole conversation, so a second issue pays for the first one's again and again. Once this issue's PR is handed over, act only on that PR; the next issue starts in a fresh session or thread, and what it needs from this one goes into its issue first. Where you can't start one, name the next issue and stop. Message a finished session only when its own PR needs it.
- **CI is the gate.** Where CI runs verify, don't run it or its affected tests locally (`tdd` Gate); without CI, run it once.
- **The fix command owns formatting and autofixable lint;** report what it can't resolve.
- **One PR per finished outcome.** Each push restarts CI, so push once the outcome is complete and its focused tests pass; split only where `spec` says. File anything beyond it as a follow-up issue.
- **Wait on CI cheaply.** The API quota is shared by every session on the token; one watcher per PR, never `gh run watch` (it polls every 3 s), `gh pr checks <pr> --watch --interval 60` or a long background wait instead of a short sleep loop; read `gh api rate_limit` (free) before a long wait and sleep to its reset when under 300 calls remain.
- **A finished slice users can't have yet merges switched off.** Where the project has feature flags, a slice that waits for later slices or a check on hardware merges behind a flag that is off: a PR held open drifts from the default branch and stops what builds on it. Off, nothing a user sees or stores changes; test it off and on. Help, copy and samples come in the PR that makes it ready to switch on.
- **A PR under check takes only its fixes,** in one push; a new ask gets a new PR.
- **Every PR closes its own issue** with `Closes #<N>` first in the body; a PR delivering one part closes a sub-issue. Exceptions: an epic, an issue closed as not planned or a duplicate, a prototype branch (`prototype`).
- **Use only the issue's named device.** Run, install or test on the hardware or simulator its Device field names, never another, and never replace a build the owner is using on hardware; if hardware is named and held by the owner, stop and report instead of using it.
- **Shut down what the session booted.** A session that boots or attaches a simulator or emulator (a build-and-run check, a live-view panel) shuts down that device before it ends its turn with no run left on it, and never one a dev run of the owner's or another session's run still uses; list booted devices first (`xcrun simctl list devices booted`) and stop only your own. Only the loop cleans up after a session, so an interactive session that skips this leaves idle devices holding memory and CPU for days.
- **Fix a flaky test now** in its own PR; a rerun is never the fix.

### Hand over

The same gaps come back in review: a criterion nothing in the product reaches or no test proves, another reader of the changed state left behind, text left untrue. Find them before the PR leaves draft, and write what you found in its body (at the end of your last commit's message when the loop opens the PR); with `require_proof=1` in `.agents/issue-gate` the gate refuses to mark it ready without:

```markdown
## Proof
| Criterion | Reached from | Fails without it |
| --- | --- | --- |
| <the issue's words, one row each> | <the screen, command or call where the running product gets there> | <the test, and the line it printed when you took the change out and ran it; only where no test can reach it, why not and what you saw instead> |

Also reads this: <each other caller, screen, saved state, undo or restart that meets what you changed, and what it does now>
Text about it: <each help, guide, comment or tool description that names it, found by search and true now>
```

Quote each criterion whole: a reworded one hides the half that is missing. A test that passes with the change taken out, or whose fake does the changed code's job, proves nothing: make one that fails, then put the change back. Keep each row on one line. A row you can't fill is work left, not a row to word around: finish it, or return the criterion to `spec`.

## 3. Verify

Where `AGENTS.md` says the project's queue reviews and merges, label a PR whose merge is the owner's own step `lane:owner`, then mark the finished PR ready and stop there: leaving draft is what queues it, so start no review or auto-merge and set no queue label yourself, and act on what the queue reports ([merge-queue.md](references/merge-queue.md) for building or changing such a queue). Where it names only a review command, run it once checks pass; it picks the reviewer and posts the verdict, so start none. Elsewhere a fresh session, never the committer, reviews the head, in one pass:

The author's `## Proof` is a claim, not evidence, and no list of what to look at: judge the change itself.

1. Run the result and judge it against the outcome as the user experiences it, plainly and specifically, with the internals held to the standard of the surface; then trace each criterion to production code and to a test that fails without it (when in doubt, remove the code and run that test). New behaviour without a real test is a Blocker; so is an [inventory](../spec/references/inventory.md) row this PR delivers without passing evidence, or a settled row's test expectation changed without the owner's quoted word.
2. Check correctness: edge cases, failure paths, security, data loss, outside callers, slow patterns.
3. Check fit with the repository's rules, citing `file:line`.
4. An outstanding manual test (rare: only what no fake, simulator, recording or capture can prove) never blocks, even one an older issue lists as a criterion, once its code is there and automated tests prove what they can. List it under `## Manual checks` in the PR. Behind a feature flag, don't report a part the issue leaves for a later PR; do report anything a user sees or stores that changes while the flag is off.
5. On a later round, judge only what changed since the last head read whole, and settle its findings.
6. Report verified defects only, each tagged Blocker, Important or Nit with one concrete reason. Blocker or Important means `changes`; so does, on the first verdict only, a Nit whose fix belongs in this PR. A metadata-only finding (body, title, labels) is a Nit with the corrected text, never a reason for `changes`.

Risk: R0 reverts trivially, R1 by revert, R2 loses data, money or access, or can't be undone. R0 and R1 get the standard tier; R2 and gated paths (auth, payments, migrations, release) the strong tier. The reviewer reads CI's results without re-running.

Size the fix to the gap: patch small gaps in the PR, running only the tests each fix touches; redo only a wrong approach, and only when that costs less than patching. Fix each Nit the review puts here. Fix any other finding when cheap and in scope; else file a follow-up and say so in the PR. If a second round still leaves a Blocker or Important, stop redoing: narrow the issue to the passing criteria and return the rest to `spec`.

Before opening a PR, the work has a slice issue (never only an epic) on the project board; open or link it first, and write `Closes #<slice>` in the PR body. Request no reviewer and assign nobody unless the PR touches an owner path (`lane:owner`): the owner is not the default reviewer.

A PR stays a draft while its work is in progress. Promotion is automatic and in two steps: when the work is finished and the required checks pass, mark it ready (`gh pr ready <pr>`) and have it reviewed; only when a reviewer other than the implementer approves its head, enable auto-merge on that head (`gh pr merge <pr> --auto --squash --match-head-commit <sha>`). Never enable auto-merge at open or before that approval: the implementer never reviews its own work, so an unreviewed PR must not be able to merge. Never leave an approved PR as a draft or without auto-merge. A `lane:owner` PR, one labelled `review:hold`, and a prototype reference branch are not promoted. A push after approval returns the PR to review (auto-merge off until the new head is approved).

Once approved: with a queue command, label `review:queued` (plus `lane:owner` where the merge is the owner's own step), comment `Approved head: <sha>` and run it. Otherwise promote it as above with `gh pr merge <pr> --auto --squash --match-head-commit <sha>`. A `lane:owner` PR waits for the owner's merge. Never bypass protections.

A PR waits for the owner only for an owner gate (`lane:owner`, a reserved gated path), and says which step is theirs. A failed check, or a Blocker or Important finding still open after the loop's one review fix round, is never the owner's: the PR stays a draft without the label, for the next session to fix or return to `spec`. When a session, not the loop, owns the PR, read [pr-follow-up.md](references/pr-follow-up.md).
