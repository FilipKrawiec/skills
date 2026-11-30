---
name: review
description: Use when reviewing a PR, diff, branch or whole area for whether it delivers its acceptance criteria, fits the system and breaks nothing else, when posting or approving a PR verdict as the Reviewer, or when assigned technical adjudication.
allowed-tools: Skill Read Bash(git:*,gh:*,node:*)
---

# Review

Review at head, in one pass. Run one plain command per Bash call. Never start a subagent, finder or verifier. Never implement, commit or push; refuse a head this session committed or pushed.

1. **Trace each criterion** of the linked issue to code that runs in production and to a test that fails without it. Test-only code proves nothing. A PR with no linked issue is Important.
2. **Check correctness:** edge cases, failure paths, security, data loss, and callers outside the diff that it breaks.
3. **Duplication:** [duplication.md](references/duplication.md).
4. **Fit:** the repository's own rules, each finding citing the rule's `file:line`.
5. **Tag** each candidate, verifying it by reading the line and tracing the failure; drop the unconfirmed:
   - **Blocker:** loses data, opens a security hole, breaks the build or makes the change unusable.
   - **Important:** a defect the diff adds, with a concrete failure scenario that breaks a criterion, a rule or behaviour a user would hit; a red required check.
   - **Nit:** a real improvement that breaks nothing.
   - **Pre-existing** or **Follow-up:** outside the diff or the criteria.

   Only Blocker and Important block. Nits never block and never earn another round. Report no lint, taste or repeats.
6. **Verdict.** A blocking finding gets `fixes`; otherwise `ready`. A later round judges only the delta since your last verdict, your open threads and the criteria. At most one fix round runs; the PR then waits for the owner.

## Design gate

Before an epic is sliced, check its design note, the comment starting `<!-- workflow:design-note -->`: the module map, the existing units each criterion reuses by path (search the repository; none missed), and what is lifted into a shared home first. Post one comment whose first line is `<!-- workflow:design-gate verdict=approved -->` or `<!-- workflow:design-gate verdict=changes -->`, then the reasons. A PR that builds a second copy of a unit the note names is a Blocker. See [design-gate.md](references/design-gate.md).

## Model and risk

Assess risk from the failure and its recovery, not from paths alone ([risk.md](references/risk.md)). Review R0 and R1 on Sonnet at medium effort; review R2 and gated paths (auth, payments, data migrations, release) on Opus at medium effort. Look for the slow patterns in [hot-paths.md](references/hot-paths.md) in UI and loops.

## Driven PRs

For a PR driven by `drive`, follow steps 1 to 5 in [pr-steps.md](references/pr-steps.md) and [pr-post.md](references/pr-post.md). For a technical fork read [assignments.md](references/assignments.md), for an epic outcome [epic-outcome.md](references/epic-outcome.md), for an approval [approval.md](references/approval.md), for a whole area [area-audit.md](references/area-audit.md).
