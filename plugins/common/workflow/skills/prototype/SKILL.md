---
name: prototype
description: Use when the owner wants to prototype, spike or try an idea fast: skip tests, review and phases, iterate fast with cheap subagents, then hand the result to `spec` and `build` for real delivery.
allowed-tools: Skill Agent Read Edit Write Bash
---

# Prototype

Speed of feedback beats rigour here. A prototype is evidence for a decision, never the product: its code never merges.

## 1. Frame

State in one line the question it answers (does this interaction feel right, can this approach work, A or B). Branch `proto/<slug>` from the default branch in its own worktree. No issue, PR or board card yet.

**Exit gate:** the question is written down.

## 2. Iterate

- Skip `tdd`, `architecture`, the verify gate, review and the loop. Hardcode, fake data and copy freely. Run a test only when it is the fastest way to see the result.
- Delegate the work to subagents: the cheapest tier for search, scaffolding, mechanical edits and running the app; the standard tier for real code and judgement calls. Run independent tries in parallel. Use a stronger tier only when the owner asks for one. The main session only steers and decides.
- Each round: change, run it, show the result in one or two lines (a screenshot, output or URL), then take the next direction. Attended, the owner picks it; AFK, pick the most promising one yourself.
- After each round that works, commit and push the branch so a lost session can resume. Never open a PR from it.

**Exit gate:** the question is answered with evidence, the owner says done or drop, or AFK after five rounds.

## 3. Hand off

- **Drop:** report the finding in one line and delete the branch.
- **Keep:** invoke `spec` to file the issue, or the epic for a larger outcome: the outcome and criteria the prototype proved, a UI spec from its screens, non-goals for what it faked, and the `proto/<slug>` branch linked as reference only. `build` then delivers it from the default branch, test-first; it reads the prototype and never merges or cherry-picks it. Delete the branch once `ship` closes the issue.

Report a **Summary** (the answer, its evidence and the branch) and a **Decision** (the filed issue, or drop; "Nothing needed." when the owner already chose).
