# Report

Return at most 8 lines: changed behaviour and paths, then one of:

- `done`, with each criterion beside its test or named evidence, the changed lines the coverage gate counts that are still untested (none, or why), any other test added, the focused test command and its result, and the `verify` check's result once CI reports it (the local gate only where the project has no CI).
- `replan: <step, evidence, recommendation>` when the plan contradicts the code.
- A named blocker with the next action.

Then name configured confidence evidence, pending checks or failures, and the next action. For a plan that moved or renamed files, re-run its old-path search before reporting `done`. Start no agent.

```text
Changed: `Accounts.changeEmail` rejects an address already taken; src/accounts/accounts.ts, src/accounts/accounts.test.ts.
done
criteria: 1 taken email is refused -> "rejects an email already taken"; 2 free email is saved -> "accepts a free email"; both in src/accounts/accounts.test.ts
focused: `node --test src/accounts/accounts.test.ts` -> 2 tests pass, no changed line missed
gate: CI's `verify` check pending; no mutation tool configured
next: open the PR
```
