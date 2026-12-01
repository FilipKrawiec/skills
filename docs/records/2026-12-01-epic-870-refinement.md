# Epic #870 refinement (slice #880)

Review of the merged epic against its Outcome, Decisions and architecture rules, on 2026-12-01 at `ca47e2ae`.

## Measured

| Figure | Budget | Measured |
|---|---|---|
| `loop.just` + `pre-push` + `check-protection.sh` (`wc -l`) | 150 lines | 82 + 14 + 13 = 109 |
| `build` + `ship` + `improve` (`wc -w`) | about 700 | 367 + 182 + 150 = 699 |
| Six skills with language profiles | about 2,000 | inside the 1,700-2,300 band that `skills-build-ship.test.mjs` enforces |

## Changed here

- The loop waits on the `$VERIFY_CHECK` check (default `verify`) alone when no required check is known; a fix round with no new commit stops with "no fix commit"; rerunning a slice reuses its worktree, branch and PR. Each has a test in `scripts/tests/loop.test.mjs`.
- `ship` and the README say the owner's merge is the Ship gate: after it, `ship` confirms CI and the deploy, then closes the slice issues and the epic. It never merges.
- Removed `docs/delivery-session-counts.md`, a `drive`-era launch-count note that nothing links to.

## Criteria against merged evidence

| Criterion | Evidence |
|---|---|
| Thin loop, two sessions, trust rule | #887, #900; `loop.test.mjs` |
| Branch-protection check, both modes | #889; `check-protection.test.mjs`; #882 fresh-repository proof (`universal-setup.test.mjs`) |
| Free measurement | #890; `docs/measurement.md` |
| Skills and README, setup for any project | #885, #888, #894, #896 |
| Architecture lints in products | stagely-pro #2122, #2125, #2126 |
| Owner's instruction files | rewritten 2026-12-01; skills `AGENTS.md` (#878) and stagely-pro (#899) are open |
| Removed skills and agents, no workflow CLI | **Open: #878.** `deliver`, `plan`, `review`, four agents, `workflow.mjs`, `scripts/probe-responsibilities.mjs` and the README's `drive` lines (README.md:20, :174) stay until it merges; they are its scope, not dead code left by a merged slice |

## Not changed, with reasons

- `.agents/config.json` still names the `reviewer` identity and `AGENTS.md` still describes the `drive` Reviewer gate. Both are owner paths (policy files) that #878 and #898's follow-up own; raised here, not edited.
- No timing source is configured for the project gate or CI parts: no before figure exists. `just verify` took 1 m 55 s once on this machine (not a baseline). No measured win is claimed.
- No unused-code tool is configured, so nothing was removed by tool. Baselines are unchanged; none gained an entry.

## Delivery flow

Merged epic PRs #885 to #900 took 4 to 69 minutes from open to merge, median about 20 (`gh pr list --state merged`). The 69-minute outlier is #896, the fresh-repository proof. The first real loop run (acostrava PR 205) hit the three loop defects fixed above and one agent merge blocked by auto mode, which is why `ship` no longer merges. Per-PR cost comments exist only for loop runs, so the epic's own cost and review-round counts are not measurable from GitHub data.

Improvements proposed, none filed (the freeze keeps `workflow.mjs` untouched and `issue create` is the owner's step):

1. Post `cost:` comments from every delivery path, not only the loop; evidence: no cost on any of #885 to #900.
2. After #878, delete the `drive`-only README, `AGENTS.md` and `.agents/config.json` text in one PR; evidence: the lines above.
