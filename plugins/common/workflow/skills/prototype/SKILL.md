---
name: prototype
description: Use when the owner wants to prototype, spike or try an idea fast: skip tests, review and phases, iterate in fast rounds, then hand the result to `spec` and `build` for real delivery.
allowed-tools: Skill Agent Read Edit Write Bash
---

# Prototype

Speed of feedback beats rigour here. A prototype is evidence for a decision, never the product: its code never merges.

## 1. Frame

State in one line the question it answers (does this interaction feel right, can this approach work, A or B). Branch `proto/<slug>` from the default branch in its own worktree. File a short issue for the question first (on the board, per `build`); no PR. It is AFK while you build; when the owner is away and a round is ready to try, add `lane:owner` with an `Owner step:` line saying what to open and the one question to answer, and remove it when they have answered.

**Exit gate:** the question is written down.

## 2. Iterate

- Skip `tdd`, `architecture`, the verify gate, review and the loop. Hardcode and fake data freely. Write no UI tests and run none, neither before nor after showing a round: not to protect a fix, not to compare with known failures, not before a commit. They come with the delivery in `build`. Code below the UI (domain, application, adapters, engine) may have small unit tests where they help, run alone and never holding back the reply. A type check or analyzer run that catches a broken reload is enough. A project's habit of adding small tests, or a note in a summary that they were fine, does not change this.
- Build what shows from the project's design system. Before drawing an element, look for the one that already does its job and use it; where it falls short, extend it with a parameter. Where none exists, add the element to the design system on the prototype's branch and use it from there. Never duplicate an element or keep a private look-alike in a screen, however fast the round: the owner then approves something delivery can build. A project without a design system uses its existing shared widgets the same way.
- Do the work yourself by default. Delegate only independent tries that can run in parallel, since a subagent repeats the context and lookups you already have: the cheapest tier for search, scaffolding and mechanical edits, the standard tier for real code. Use a stronger tier only when the owner asks for one.
- Each round: change, run it, show the result in one or two lines (a screenshot, output or URL), then take the next direction. Reply as soon as the change is live; commit, push and notes come after the reply. Read the owner's waiting messages before starting the next round, and take related ones together. Attended, the owner picks it; AFK, pick the most promising one yourself.
- A round that changes a layout first sweeps it headless across the sizes it can take (every height and width the app allows, from its least) and extreme values (empty, one, many, long words, out-of-range numbers), in a scratch test kept outside the repository; it fixes every overflow or exception the sweep finds before the owner sees the round. The owner then meets the design, not a crash.
- The session that started the prototype's live run owns it: it hot reloads, hot restarts and natively rebuilds that run on its own device whenever it needs to (a change hot restart cannot load, such as native or engine code), with no approval from the owner or a relay, since the owner asked for the run by asking for the prototype; before a rebuild it tells the owner in one line that the run is restarting. The owner's yes in a call or a relay is enough where a rule still asks. Anything that stops, restarts or signals a run another session started, or uses another device, stays under the owner's rules for dev runs. Repeated hot reloads can leave the framework's state corrupt (for example a layout assertion on every frame), which silently breaks what the owner tests: when the log shows a reload error or such a repeating assertion, hot restart before reporting a change as live, and check the log is clean after it. A permission layer outside the skill can still deny the signal that restarts the run (an auto-mode classifier flags `kill -USR2` as destructive), and no skill text overrides that denial. When it does, do not ask the owner in chat or wait for a relayed yes: do the rest of the work, make the denied call again as the turn's last action so the host asks the owner itself, and tell the owner in one line what the call is for.
- After each round that works, commit and push the branch so a lost session can resume. Never open a PR from it, draft or not, even when asked for "the PR" at the end: that ask means the hand-off below. Untested prototype code meets the merge gates (tests, coverage, size and quality checks) all at once and stalls there.

**Exit gate:** the question is answered with evidence, the owner says done or drop, or AFK after five rounds.

## 3. Hand off

- **Drop:** report the finding in one line, close the issue as not planned and delete the branch.
- **Keep:** the prototype starts the whole delivery process with its branch as the reference. Invoke `spec`: a single outcome rewrites the question's issue; more than one outcome, each useful alone (split by `spec`'s rules, never by layer or size), files an epic and closes the question's issue as completed with a link to it. The epic is sliced into stories once it becomes active, like any epic. The issue or each story carries the outcome and criteria the prototype proved, a UI spec from its screens, and the `proto/<slug>` branch linked as reference only. Before any slicing, inventory the whole reference per [inventory.md](../spec/references/inventory.md): every element, the faked ones too, goes to a story unless the owner drops it, and nothing closes without its pixel diff. `build` delivers it from the default branch, test-first; it reads the prototype and never merges or cherry-picks it. The branch stays pushed and unmerged until `ship` closes the issue or epic.

Report a **Summary** (the answer, its evidence and the branch) and a **Decision** (the filed issue, or drop; "Nothing needed." when the owner already chose).
