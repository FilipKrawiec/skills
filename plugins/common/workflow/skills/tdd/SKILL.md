---
name: tdd
description: Use when implementing, refactoring or fixing behavior through focused tests written with the implementation, then refactoring with them green.
allowed-tools: Skill Read Edit Bash
---

# Test-Driven Development

Name the focused test before changing code, and run only focused tests while you work. Never weaken a coverage, mutation, security or other gate. Given a plan, execute its steps in order; return a material contradiction as `replan: <step, evidence, recommendation>`.

1. **Tests first.** Every production change adds or changes its tests in the same change, written before or with the code: no production code without a test covering it. Write them through the public interface with real domain objects, mostly unit tests, expecting what the requirement says, not what the code does. Run the focused tests while working, then refactor with them green. Each test must fail when its criterion's code alone is removed; the reviewer enforces this (`build` Verify step 1), so no red run is captured or reverse-applied per step. A documentation or golden update needs no invented test.
2. **Cover the rejected case.** A gate's test has the allowed case and a rejected input; test failure paths and documented boundaries.
3. **Fakes, not mocks.** An outbound port gets a hand-written in-memory fake; assert the resulting state, never which calls were made. Stub host binaries and devices. Never assert elapsed time without a fake clock. A test that fails only on a busy machine is a broken test: wait for the event or state it needs, never for a time budget a loaded machine misses, outside the nightly timings and soaks in [test-levels.md](references/test-levels.md).
4. **Release what a run starts.** A test, demo or verification run that needs a simulator, emulator, app run, dev server or container boots its own and stops it when the run ends, passed, failed or interrupted (the runner's teardown or a shell trap), and hands back none left running: an idle device holds the machine's memory and CPU from every other session long after its session ends. The loop stops any a session leaves behind and logs it. Load made to reproduce such a failure (busy processes, a suite run in a loop) is capped in cores and minutes, and never runs on a machine that is running CI or another session's tests: it fails their timing tests too.
5. **Observable tests.** No private-state access, test-only production APIs or tests of a fake alone.
6. **Gate.** When the change is complete and its focused tests and the static checks (compile, analyze, lint) pass, push. Where CI tests each push, it runs the affected tests: don't run them on the developer's machine as well, where parallel sessions compete for it; `AGENTS.md` may ask for more. Without CI, run once the tests the change can break. The verify gate runs as `build` says. A timeout or skip is not a pass.

Report the changed behaviour, the tests added, the focused test result and the gate result: see [report.md](references/report.md). For the test level read [test-levels.md](references/test-levels.md), for a regression [bug-fixes.md](references/bug-fixes.md), for a suite audit [mutation-testing.md](references/mutation-testing.md), and `references/languages/<language>.md` for the language.
