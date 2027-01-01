---
name: build
description: Use when building or fixing anything that ends in a PR, from its issue, through code and tests, to a finished PR marked ready.
allowed-tools: Skill Read Edit Write Bash(gh:*,git:*,just:*,node:*)
---

# Build

Goal: one issue becomes one finished PR, each criterion working in the product and proven by a test.

## 1. Start

- While the owner changes the running app live (`prototype`), nothing here applies yet. It starts when they end the session, and the tests are written then.
- Every change has an open issue first (`spec`); where the project has an issue gate, record it with the command the gate prints.
- Unless the loop gave you the issue: one whose card is In progress or Review belongs to someone else; otherwise move its card to In progress before the first edit.
- One issue per session: every step rereads the whole conversation, so the next issue starts in a fresh one.
- Read the issue and the code it touches. Reuse what exists; move it to a shared home rather than copy it.
- A change to a screen: read the project's design rules file first, where its agent rules name one, and check the finished screen against it. The PR names what was reused and each new part, and shows the whole screen.
- When the change adds or moves a module, package, layer, port or aggregate, open the `architecture` skill before writing code: it holds the owner's rules for the layout.
- Try any assumption about a host, CI service or API with the smallest real run before building on it.

## 2. Implement

- Write each criterion's test with its code, through the public interface, expecting what the issue says. It must fail when that code is taken out. A bug starts with a test that reproduces it. Test the refused input and the failure path too, not only the case that works.
- Before the push, test or remove each changed line the project's coverage check counts; missed lines are a common cause of a failed check.
- Use real domain objects, and hand-written fakes only for what is outside (network, database, device). Wait for an event or a state, never for time. Fix a flaky test; a rerun is not a fix.
- Run only the tests you touch, then the project's fix command. CI runs the rest after the push.
- Build only what the issue asks; anything else becomes its own issue.
- Work that users can't have yet merges behind a feature flag that is off, where the project has flags.
- Use only the device the issue names, never one the owner is using, and shut down every simulator, server or app you started.

## 3. Hand over

- Push once the whole outcome is done. The PR body starts with `Closes #<N>`. Where the project's gate asks for a `## Proof` section, it prints the form; a row you can't fill is work left. Tests only a person or real hardware can do go under `## Manual checks`; they never hold the PR.
- Where the project has a merge queue, mark the PR ready when it is finished and stop there: the queue reviews, tests and merges.
- Without a queue, keep the PR a draft while a fresh session reviews it with the `reviewer` agent's brief; once it approves, mark the PR ready and turn on auto-merge for that commit. Never review or approve your own work, and never bypass branch protection.
- A failed check, a conflict or a blocking finding on your PR is yours to fix on the same branch: merge the default branch in, never force-push. It is never the owner's step.

End a turn only when the PR is handed over, or blocked on a named person or step.
