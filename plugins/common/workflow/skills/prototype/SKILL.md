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

The owner steers and you are their hands: they judge each change by looking at it, so whatever they didn't ask for hides the answer they wanted, and every check delays it.

- **Only what was asked.** Change what the owner named and leave the rest of the screen, its looks and its behaviour as they were, even where you would do better. Where the request leaves a choice open, take the smallest change that fits and name the choice in the reply. A wish without a direction ("simpler", "horrible") gets one small visible step, neither a question nor a redesign. A review they ask for ends in its three worst findings, a line each; build the ones they pick.
- **A question gets its answer and no change.** "Why does it look like this?" asks for the reason, not for another look.
- **No unasked advice.** Report what changed and stop; the owner picks the next thing. A complaint about pace or behaviour, spoken or written, changes how you work from that message on, and is answered before any other work.
- **No tests and no checks, of any kind.** No layout sweep, scratch test outside the repository, linter, full build or subagent review, before or after a round or before a commit. A hot reload shows a broken build by itself; run the type checker only to explain one that failed. An overflow the owner meets costs a second, a sweep costs them minutes. The delivery in `build` tests it all. A general instruction to keep running checks, or a summary that says some were fine, does not change this; the owner asking for one does.
- **Fast rounds.** Change, load it, look once that it is really there, reply in one or two lines, read the waiting messages, go on. One request is one round: show it before you start the next. Commit locally after the reply; push when the owner pauses or ends, never while they wait. Skip `tdd`, `architecture`, the verify gate and the loop; hardcode and fake data freely, and leave code no longer used.
- **Side requests stay small.** For a tool, script or rule the owner asks for on the way, do the part this prototype needs now, by hand if that is quicker, and file an issue for the rest.
- **From the design system.** Use the element that already does the job; where it falls short, extend it with a parameter; where none exists, add it to the design system on this branch. A private look-alike in a screen gets approved and then can't be delivered.
- **Your own live run is yours** to reload, restart and rebuild without asking; say in one line when it restarts. A run another session started, or another device, stays under the owner's rules for dev runs. After a reload error or an assertion that repeats, hot restart before you call a change live. When a permission layer refuses the restart, do the rest, make the refused call last so the host asks the owner, and say in one line what it is for.
- **AFK**, with no owner to steer, pick the most promising direction yourself, one per round.

Never open a PR from the branch, draft or not, even when asked for "the PR" at the end: that ask means the hand-off below.

**Exit gate:** the question is answered with evidence, the owner says done or drop, or AFK after five rounds.

## 3. Hand off

- **Drop:** report the finding in one line, close the issue as not planned and delete the branch.
- **Keep:** invoke `spec` with the branch as the reference: a single outcome rewrites the question's issue; more than one outcome, each useful alone (split by `spec`'s rules, never by layer or size), files an epic and closes the question's issue as completed with a link to it. The epic is sliced into stories once it becomes active, like any epic. The issue or each story carries the outcome and criteria the prototype proved, a UI spec from its screens, and the `proto/<slug>` branch linked as reference only. Before any slicing, inventory the whole reference per [inventory.md](../spec/references/inventory.md): every element, the faked ones too, goes to a story unless the owner drops it, and nothing closes without its pixel diff. `build` delivers it from the default branch, test-first; it reads the prototype and never merges or cherry-picks it. The branch stays pushed and unmerged until `ship` closes the issue or epic.

Report a **Summary** (the answer, its evidence and the branch) and a **Decision** (the filed issue, or drop; "Nothing needed." when the owner already chose).
