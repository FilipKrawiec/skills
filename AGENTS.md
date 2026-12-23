---
active_skills:
  - architecture
  - tdd
  - spec
  - build
  - ship
  - improve
  - prototype
  - teach-me

build_tools:
  just:
    build_script: justfile
    lifecycle_tasks:
      verify: just verify
---

# Agent Guidance

## Workflow

Define, Spec, Build, Ship, Improve. Define is the owner's: the outcome or epic. `spec`, `build`, `ship` and `improve` cover the rest, with `architecture` and `tdd` as their rules. `prototype` is the fast lane before Spec: it skips the gates, never merges, and hands what it proves to `spec`. The `just` loop (`just loop <epic>`) runs Build for each open slice. The AI review is Build's verify step, a fresh session on the PR head. Once the review approves, the loop marks the PR ready and enables squash auto-merge, so GitHub merges it when `verify` passes; `ship` then confirms the deploy and closes the issues. AFK is the default; an issue labelled `lane:owner` waits for a step only the owner can do (`spec`), and a PR with it waits for the owner's merge. Production release and credential changes stay owner gates.

## Verification

- Verify: `just verify`. Fix: none; this repository has no formatter or autofixable lint, so build has no fix step before Verify.
- GitHub requires a pull request with the `verify` check and no approval; CI runs the same command.
- Before editing, name the targeted test or validator; run it while you work. Run a full suite before starting only to reproduce a bug or set a baseline.
- CI's `verify` check is the gate on every push (`build`): run the targeted tests or validators the change touches, then push.
- Read-only analysis, plan-only work and doc edits without runnable scripts need no verification.

## Owner decisions

The owner decides only the `spec` skill's reserved list: changed product or strategy intent (including an unfamiliar interaction direction), a new paid service or a budget increase, a weakened authority, credential, release or quality gate, and exact production approval. Everything else is delegated: slicing, routine engineering, technical ADRs and ready autonomous lanes. Record recommendations and continue.

The owner is asked to act at three gates only: production release (exact production approval), force-push to a protected branch, and credential or permission changes.

## Output

- Every owner message has a **Summary** (the outcome, linking the PR, issue or `file:line`) and a **Decision** (what the owner must decide, with options and a recommendation, or the next action and actor; "Nothing needed." only with no pending action). A session reply is 5 lines or fewer; a run or review report 8 or fewer.
- Start with the action or its evidence, not a preamble. Link changed files instead of pasting them.
- In PRs, logs and agent-to-agent output, give the commands run, their exit codes and the decisions left.
- Add an interface only once two implementations exist (a test fake counts). Verify state, not mock calls.

## Issues and PRs

- Search open issues and those closed in the last 30 days before creating one; comment on a match instead of filing a duplicate.
- Every PR closes an issue of its own; work with no issue gets one first. The body starts with `Closes #<N>`: a board links a PR only by a closing keyword. An earlier PR of a larger outcome, or one under a milestone issue that stays open through production acceptance, closes a sub-issue for its part and adds `Part of #<N>`; the last PR of the outcome closes it. Split only separate outcomes.
- Commit changes within the issue's scope packet.
- Production requires the owner's approval of the demonstrated artifact and configuration, not merely a merge. Hold stable publication until native promotion controls exist.

## Goal and layout

A compact, agent-agnostic skill library. Its workflow skills govern consuming product repositories; maintaining the library does not initiate their product-health or runtime setup. This is a public repository: no proprietary, client or secret material.

- `plugins/common/*/skills/`: canonical portable skills (YAML and Markdown). `plugins/common/workflow/agents/` holds the two session prompts the loop reads; `plugins/common/workflow/loop/` holds the loop, its pre-push hook, the protection check and the delivery scorecard; `plugins/common/workflow/hooks/` holds the issue gate and the prototype guard. These are the only scripts.
- `docs/`: ADRs (`docs/adr/`, baseline `001-provider-neutral-project-verification.md`), measurement and durable records. See `CONTRIBUTING.md` for authoring.
- Diagrams in portable skills and docs use ASCII or Unicode box drawings and Markdown tables; GitHub issue and PR text may use fenced `mermaid` with a text explanation.

## Editing rules

- Update the relevant skill and its references together.
- Keep what every run needs in `SKILL.md`; move to `references/` only a branch some runs skip.
- Preserve existing user changes outside the requested scope.
