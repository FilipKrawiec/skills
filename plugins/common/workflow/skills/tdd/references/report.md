# Report

Return at most 8 lines: changed behavior and paths, then one of:

- `done`, with each behavior step's red run (failing command, failing test name, failure line, and why that is the intended failure) captured before its fix, one line per step.
- `stuck: <step, evidence>` when a step's test was never seen failing.
- `replan: <step, evidence, recommendation>` when the plan contradicts the code.
- A named blocker with the next action.

A fix written with its test leaves no red run: reverse-apply the fix, capture red, restore it; report `stuck` only when red still does not appear. Then name green evidence or why red does not apply, checks and exits, configured confidence evidence, pending checks or failures, and the next action. For a plan that moved or renamed files, re-run its old-path search before reporting `done`. Start no agent.

```text
Changed: `Users.changeEmail` rejects an address already taken; src/users/users.ts, src/users/users.test.ts.
done
red: `node --test src/users/users.test.ts` -> "rejects an email already taken": expected EmailTaken, got no error (the check is missing, not a typo)
green: same command, 1 test passes; check exit 0; no mutation tool configured
next: open the PR
```
