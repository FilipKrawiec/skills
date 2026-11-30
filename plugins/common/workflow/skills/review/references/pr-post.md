# PR review steps 4 and 5

`<cli>` is `node <this-skill-directory>/../../scripts/workflow.mjs`.

## 4. Find and verify

- **Acceptance outcome:** derive closing intent from current issue criteria and the diff, never stale PR text. Trace each criterion to an observable outcome and a production call site; test-only code proves nothing. Run manual steps CI cannot. Flag hollow tests, weakened thresholds and scope creep. Read the epic's recorded decisions that name the slice's area and raise one that no criterion covers as Important before approving.
- **Correctness:** edge cases, failure paths, security, concurrency, cleanup and data loss in the changed code.
- **Duplication:** [duplication.md](duplication.md).
- **Fit:** breaches of the repository's own rules, each citing the rule's `file:line`; a PR with no linked issue is Important.
- **Blast radius:** callers, contracts, migrations and configuration outside the diff that it breaks; a surviving reference to a removed or renamed name, or a doc or install instruction still stating the changed behaviour (search its user-facing terms), is Important.

Tag each candidate:

- **Blocker:** loses data, opens a security hole, breaks the build or makes the change unusable.
- **Important:** a defect the diff adds, with a concrete failure scenario that breaks a criterion, a cited rule or behaviour a user would hit.
- **Nit:** a real improvement that breaks nothing.
- **Pre-existing:** a defect already on the base branch.
- **Follow-up:** a real gap outside the acceptance criteria.

Only Blocker and Important block. Verify each: read the line, trace the failure; drop the unconfirmed. Report no lint, taste or repeats.

**Exit gate:** each kept finding has a tag, a read `file:line`, a failure scenario and a remedy.

## 5. Post

The verdict, first match wins:

- a Blocker or Important finding: `COMMENT` with `verdict=fixes`; from round 3, list each open one. If all open blockers are base conflicts, add `finding=base-conflict` to the marker;
- a scope no fix cures: `COMMENT` with `verdict=split`, naming the cut;
- otherwise, after green CI: `APPROVE` the exact head in this session with `verdict=ready`, which merges at every risk, or `verdict=owner` only for an owner-reserved effect (`AGENTS.md`), `review:owner` or a named Owner decision. Approve only as neither PR author nor latest pusher.

Write the body and inline findings under the path `<cli> scratch` prints, each like this:

```json
{"path": "src/auth/session.mjs", "line": 42, "body": "**Important** an expired session still reads as signed in; check `expiresAt` first", "criterion": "An expired session returns 401", "failure": "a token past `expiresAt` gets 200"}
```

Run `<cli> review-post --pr <N> --sha <40-hex HEAD> --event COMMENT|APPROVE --body-file <F> [--comments-file <C>] [--resolve-thread <id>]...`, passing each of your threads the delta fixes as `--resolve-thread`. On exit 1, stop. The body carries `<!-- agent-review sha=<HEAD> round=<N> verdict=<ready|fixes|split|owner> -->`.

Record owner-only questions under `Owner decision`.

Nits never block and never earn another round; leave them inline for `<cli> nits`. List Pre-existing and Follow-up in the body.

**Exit gate:** one exact-head review with its marker, returned in at most 5 lines (verdict, PR, head, round, tag counts), or a reported `review-post` failure.
