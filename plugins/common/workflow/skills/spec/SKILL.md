---
name: spec
description: Use when defining GitHub issues, acceptance criteria, the `lane:owner` label or other label transitions, deciding a product question, reviewing an existing UI or flow design, or triaging issues into the standard form.
allowed-tools: Read Bash(gh:*,git:*)
---

# Spec

Search open and recently closed issues before creating one; comment on a match instead of filing a duplicate. Own issue semantics under a trusted direct owner request or matching approved milestone; the owner decides epic outcomes only, and routine refinement needs no per-story approval.

AFK is the default: agents take every issue without the `lane:owner` label (the lane label), and the loop skips the ones with it. The label means the next step can only be done by the owner, and the issue names that step on a line starting `Owner step:`; when you can't name one, the issue is AFK. Remove the label once the step is done.

- **Owner:** a product, cost or account decision, a credential, or a manual test that needs a person. A manual test keeps `check:manual` beside it, which says it blocks nothing.
- **Prototype:** AFK while it is built; owner once there is something to try and one clear question.
- **Never owner:** a technical failure, such as a red check, a rejected review or a stuck PR.

## Product judgment

A product question you decide yourself is judged from the moment of real use, because a choice that reads well in an issue can fail a hurried or interrupted user. Name that moment and what must not fail in it, then take the option with the least to learn and operate that still holds. Where two options work, pick one rather than adding a setting. To critique an existing UI or flow design, read [design-review.md](references/design-review.md).

## Issue template

- **Outcome:** one sentence naming who gets what, written from what the user experiences before how it is built, and `Part of epic #N` for an epic's slice. One owner decides each issue; a decision without one is open.
- **Acceptance criteria:** the owner's latest decision on the issue, in the owner's words, before any review starts: when the owner changes the rule later, rewrite the criteria and the PR description first, because the review judges against the issue text and will block the right behaviour for an outdated one. Observable, each ending with the check that proves it (a test, command or capture). Never write a conditional criterion; test-only work needs behavior criteria.
- **Manual checks**, rare, only for what no fake, simulator, recording or capture can prove and so needs a person or real hardware: what it needs, the steps and the expected result. Never an acceptance criterion, so it holds neither the merge nor the issue; the criteria cover all an automated test can prove. `ship` gives it its own step.
- **Non-goals:** what the issue deliberately leaves out. Saying no is the main job: cut every criterion, slice or option that does not earn its place, so the few things left can be made great; good ideas wait. Specify the whole experience as one thing, internals included, and set the bar past what seems reasonable.
- **Device:** required on every issue that runs or is checked on a device: the real hardware (named, with the owner's current use of it respected) or the simulator. Check the owner's prototyping or device-owner rule first; hardware an owner holds is never taken. No device named means no device is touched.
- **UI spec**, for an issue that adds or reshapes a UI surface, stated with its mock before code (one the owner approved by looking is inventoried first, [inventory.md](references/inventory.md)): the interaction states (for example closed, half and full) and what moves between them; the material (surface, depth, translucency); what persists across screens and personas; and the frame budget it holds on the target device (for example 120 Hz, no frame over 8 ms in a profile build).
- Optional fenced `scope` JSON of the paths it changes and its `dependencies`, as in [issue-example.md](references/issue-example.md).

Titles use `feat`, `fix`, `docs/test/ci/refactor/perf` or `epic`, then area and outcome. Each open issue has a native milestone and one type: an epic, or a story or bug. A story or bug sits under the epic it serves; one that is a whole outcome on its own (tooling, a refactor, a fix, a budget) stands alone with no epic. Epics never nest. The type rule: only a reported failing behaviour (a fault in behaviour already delivered, or a main-red failure) is a `type:bug`; a planned epic slice, a refinement slice, a split of an issue, a refactor, a perf or size budget, a design change, an audit or review follow-up and a gap an outcome review finds in a criterion are `type:story`. Write an epic's stories only when its turn comes ([epics.md](references/epics.md#slice)), so the open list holds work about to start and not a plan. Split per [split.md](references/split.md), never by size; read [epics.md](references/epics.md) before changing an epic.

Reserve for the owner a changed strategy, a new paid service or a budget increase, and a weakened authority, credential, release or quality gate; continue independent work during the wait. Record product choices as [decision records](references/decision-records.md). Label transitions and board status: [transitions.md](references/transitions.md), [board-status.md](references/board-status.md).

Create an issue with `gh issue create` only after that search finds no match. Pass `--assignee <repository owner>` (the account that owns the repository, unless the project names another) so no issue is left unassigned. With a board, pass `--project "<board>"` so every issue, slices and follow-ups included, lands on it; `<board>` is the repository's linked project title (`gh repo view --json projectsV2`), and when it lists more than one, the board the repository's docs name wins, otherwise the first. A board's auto-add filter misses issues, so never rely on it.

**Exit gate:** a grounded issue with outcome, criteria each naming its check, and non-goals; reserved decisions recorded.
