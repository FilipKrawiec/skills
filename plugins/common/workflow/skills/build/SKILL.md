---
name: build
description: Use when building an issue: plan it, implement it test-first, then verify it as a fresh reviewer before the PR is ready and set to auto-merge.
allowed-tools: Skill Read Edit Write Bash(gh:*,git:*,just:*,node:*)
---

# Build

## 1. Plan

Read the issue (`spec` form) and the code it touches. Search the whole repository for each unit a criterion needs and reuse it; lift it to a shared home first, never copy. Each plan step names its criterion, paths, and the failing test to write first. Before an epic is sliced, post a design note: a comment starting `<!-- workflow:design-note -->` with the module map (`architecture`), the units each criterion reuses by path, and what is lifted first. The Reviewer answers with `<!-- workflow:design-gate verdict=approved -->` or `<!-- workflow:design-gate verdict=changes -->`; slice only once approved. A slice that builds a second copy of a unit the note names is a Blocker.

## 2. Implement

Work test-first through `tdd` and `architecture`; run focused tests while working. Run the project's fix command (named in `AGENTS.md`) before the gate. Never hand-edit formatting or autofixable lint findings: a formatting failure in CI is fixed by running that command, and a failure it does not resolve is reported, not hand-edited. Run the gate once when complete. Add nothing the issue did not ask for.

## 3. Verify

A fresh session reviews the head, never its committer, in one pass:

1. Trace each criterion to code that runs in production and to a test that fails without it.
2. Check correctness: edge cases, failure paths, security, data loss, callers outside the diff.
3. Check fit against the repository's rules, citing `file:line`.
4. Report verified defects only. Tag each finding Blocker, Important or Nit. Only Blocker and Important block; Nits never do.

Assess risk by failure and recovery: R0 is trivially reverted, R1 is recoverable with a revert, R2 loses data, money or access, or cannot be undone. Review R0 and R1 on Sonnet at medium effort; R2 and gated paths (auth, payments, data migrations, release) on Opus at medium effort. Look for slow patterns in UI and loops: work repeated per item or per render, queries inside loops, unbounded lists.

Fix every finding once in this PR, Nits included, then re-check only the delta; file none as a follow-up. The build ends when the Reviewer approves: the session marks the PR ready and enables squash auto-merge pinned to the approved head (`gh pr merge <pr> --auto --squash --match-head-commit <sha>`), so GitHub merges it once `verify` passes. A slice labelled `lane:owner` stays ready for the owner's merge. Never merge with `--admin` or bypass protections.
