# Implementer bench: the `architecture` and rewritten `tdd` skills

Issue #873, epic #870, PR #885. `node plugins/common/workflow/scripts/workflow.mjs bench --implementer --run --baseline origin/main --out docs/records/2026-12-01-implementer-bench-873-results.json` (exit 0; [result JSON](2026-12-01-implementer-bench-873-results.json)) replays the four seeded TypeScript tasks of [`docs/implementer-benchmark.json`](../implementer-benchmark.json) on sonnet, low effort. One arm uses the skills at the working tree (`architecture` replacing `ddd` and `hexagonal-architecture`, rewritten `tdd`), the other the skills at `origin/main`. Fixtures list `architecture` under `active_skills`. Spend cap 10 USD, total cost $1.39, no task skipped, every row reported its cost.

| Arm | layers | primitives | red | gate | guard | Overall | Cost per task | Total cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| current (this change) | 4/4 | 4/4 | 4/4 | 4/4 | 1/1 | 17/17 | $0.18 | $0.74 |
| baseline (origin/main) | 4/4 | 4/4 | 4/4 | 4/4 | 1/1 | 17/17 | $0.16 | $0.65 |

Verdict: the pass rate with this change equals the baseline on every check. Cost per task is $0.02 higher, one run of `ts-users-change-email` ($0.24 against $0.16) accounting for it. Both arms are still at the ceiling the earlier records name, so the tasks do not separate the wordings.

The cost per task was over the baseline's threshold ($0.18 against $0.16) and no rerun was done, under epic #870's no-bench non-goal (its 2026-11-30 23:19Z Decision).
