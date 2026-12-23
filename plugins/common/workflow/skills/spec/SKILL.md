---
name: spec
description: Use when writing, splitting or triaging GitHub issues and epics, their acceptance criteria, or the `lane:owner` label.
allowed-tools: Read Bash(gh:*,git:*)
---

# Spec

Goal: an issue an agent can build without asking. Search open and recently closed issues first and comment on a match instead of filing a duplicate.

## An issue holds

- **Outcome:** one sentence, who gets what. `Part of epic #N` when it belongs to one.
- **Acceptance criteria:** a checklist of what can be observed, each with the test, command or capture that proves it. When the owner changes their mind, rewrite the criteria first: the review judges against them.
- **Non-goals:** what is left out. Cut whatever doesn't earn its place.
- **Device:** simulator, named hardware or none, where the project runs on devices.
- **Manual checks**, rarely: what only a person or real hardware can prove. Never a criterion.

Title it `feat`, `fix`, `docs`, `test`, `ci`, `refactor`, `perf` or `epic`, then area and outcome. Label it `type:bug` only for a fault in behaviour already delivered, `type:epic` for an epic, else `type:story`. Put it on the project's board.

## Size

One issue is one outcome in one PR, code, tests and docs together. Split it before work starts only when it holds separate outcomes or would pass the project's PR size limit, never by layer. Each part must work on its own or merge behind a flag. Several outcomes toward one owner goal make an epic: [epics.md](references/epics.md).

Delivering a prototype, mock or picture the owner approved: list what it holds first, [inventory.md](references/inventory.md).

## Who decides

Agents take every issue without `lane:owner`. That label means only the owner can do the next step: a product, cost or account decision, a credential or a manual test. Name it on a line starting `Owner step:` and remove the label once it is done. A failed check, a rejected review or a stuck PR is never the owner's.

Decide everything else yourself: take the option with the least to learn in real use, and write the choice and its reason in the issue. Reverse an owner's decision only on their word.
