---
name: tdd
description: Use when implementing, refactoring or fixing behavior through focused regression tests and Red-Green-Refactor.
allowed-tools: Skill Read Edit Bash
---

# Test-Driven Development

Name the focused test before changing code, and run only focused tests while you work. Never weaken a coverage, mutation, security or other gate. Given a plan, execute its steps in order; return a material contradiction as `replan: <step, evidence, recommendation>`.

1. **Red first.** Write the test through the public interface with real domain objects, expecting what the requirement says, not what the code does. Run it and confirm it fails for the intended reason, then implement and rerun. A test must go red when its criterion's code alone is removed. A fix written with its test: reverse-apply the fix, capture red, restore it. A documentation or golden update needs no invented test.
2. **Cover the rejected case.** A gate's test has the allowed case and a rejected input; test failure paths and documented boundaries.
3. **Fakes, not mocks.** An outbound port gets a hand-written in-memory fake; assert the resulting state, never which calls were made. Stub host binaries and devices. Never assert elapsed time without a fake clock.
4. **Observable tests.** No private-state access, test-only production APIs or tests of a fake alone.
5. **Gate once.** When the change is complete, run the full gate once through `node <this-skill-directory>/../../scripts/workflow.mjs check --worktree <worktree-path>`; rerun it only after fixing a failure. A timeout or skip is not a pass.

Report each step's red run, then green and the check: see [report.md](references/report.md). For the test level read [test-levels.md](references/test-levels.md), for a regression [bug-fixes.md](references/bug-fixes.md), for a suite audit [mutation-testing.md](references/mutation-testing.md), and `references/languages/<language>.md` for the language.
