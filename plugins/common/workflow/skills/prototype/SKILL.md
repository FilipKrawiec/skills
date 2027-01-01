---
name: prototype
description: Use when the owner wants to prototype or try an idea fast, or sits at the running app and changes it live. Fast rounds with no tests, checks or reviews until the owner ends them; then `spec` or `build` delivers the result.
allowed-tools: Skill Agent Read Edit Write Bash
---

# Prototype

Speed of feedback beats rigour here. There are two kinds:

- **Prototype**, branch `proto/<slug>`: evidence for a decision, never the product. Its code never merges.
- **Live session**, branch `proto/live-<slug>`: the owner looks at the running app and talks, and the code is kept. Section 2 holds, with section 4 in place of 1 and 3.

Until the owner ends the rounds, this skill wins on pace, tests, checks and delivery over every other skill and rule file, the project's own included; rules on data, devices and owner-only steps hold. The project's design rules file, where its agent rules name one, still says what a screen may look like; its pictures and report wait for the delivery. The project's craft, UX and architecture skills still say how code that is kept gets written; their tests, commands and exit gates wait for the delivery.

## 1. Frame

State in one line the question it answers (does this interaction feel right, can this approach work, A or B). Branch `proto/<slug>` from the default branch in its own worktree. File a short issue for the question first, no PR, and run `node <this plugin>/hooks/issue-gate.mjs start <N>` on the branch, again when you come back to it: the card goes to In progress and the issue gets the label `prototype`, which keeps builders off it. It is AFK while you build; when the owner is away and a round is ready to try, add `lane:owner` with an `Owner step:` line saying what to open and the one question to answer, and remove it when they have answered.

**Exit gate:** the question is written down.

## 2. Iterate

The owner steers and you are their hands: they judge each change by looking at it, so whatever they didn't ask for hides the answer they wanted, and every check delays it.

- **Only what was asked.** Change what the owner named and leave the rest of the screen, its looks and its behaviour as they were, even where you would do better. Where the request leaves a choice open, take the smallest change that fits and name the choice in the reply. A wish without a direction ("simpler", "horrible") gets one small visible step, neither a question nor a redesign. A review they ask for ends in its three worst findings, a line each; build the ones they pick.
- **A question gets its answer and no change.** "Why does it look like this?" asks for the reason, not for another look.
- **No unasked advice.** Report what changed and stop; the owner picks the next thing. A complaint about pace or behaviour, spoken or written, changes how you work from that message on, and is answered before any other work.
- **No tests and no checks, of any kind.** No layout sweep, scratch test outside the repository, linter, full build or subagent review, before or after a round or before a commit. A hot reload shows a broken build by itself; run the type checker only to explain one that failed. An overflow the owner meets costs a second, a sweep costs them minutes. The delivery in `build` tests it all. A general instruction to keep running checks, or a summary that says some were fine, does not change this; the owner asking for one does.
- **Fast rounds.** Change, load it, look once that it is really there, reply in one or two lines, read the waiting messages, go on. One request is one round: show it before you start the next. Commit locally after the reply; push when the owner pauses or ends, never while they wait. Hardcode and fake data freely, and leave code no longer used.
- **Side requests stay small.** For a tool, script or rule the owner asks for on the way, do the part this prototype needs now, by hand if that is quicker, and file an issue for the rest.
- **From the design system.** Use the element that already does the job; where it falls short, extend it with a parameter; where none exists, add it to the design system on this branch. A private look-alike in a screen gets approved and then can't be delivered.
- **Your own live run is yours** to reload, restart and rebuild without asking; say in one line when it restarts. A run another session started, or another device, stays under the owner's rules for dev runs. After a reload error or an assertion that repeats, hot restart before you call a change live. When a permission layer refuses the restart, do the rest, make the refused call last so the host asks the owner, and say in one line what it is for.
- **AFK**, with no owner to steer, pick the most promising direction yourself, one per round.

Never open a PR from the branch, draft or not, even when asked for "the PR" at the end: that ask means the hand-off below.

**Exit gate:** the question is answered with evidence, the owner says done or drop, or AFK after five rounds.

## 3. Hand off

- **Drop:** report the finding in one line, close the issue as not planned and delete the branch.
- **Keep:** use `spec` with the branch as the reference. One outcome rewrites the question's issue and takes its `prototype` label off; several make an epic, and the question's issue closes with a link to it. List everything the reference holds first, the faked parts too ([inventory.md](../spec/references/inventory.md)). `build` then delivers it from the default branch, with tests; it reads the prototype and never merges or cherry-picks it. Delete the branch once the issue or epic is closed.
- **Neither yet:** the prototype isn't finished, so its card goes back to To do and the issue and branch stay. A session that ends does this by itself; when the owner stops and the session stays open, run `issue-gate.mjs park` on the branch.

## 4. Live session

- **Before the owner waits:** record an open issue on the branch as in section 1, have the app running with hot reload, and read the project's craft, UX and architecture skills once. Write by them from the first round, so the end adds tests and not a rewrite.
- **On screen within about a minute.** Show a rough version, then refine it while they look. When a wish takes longer, show its smallest visible part first, or say so in one line and offer to have it prepared beside the session. Do nothing here that the owner isn't looking at.
- **Push as soon as it compiles** when another session runs the app; else as in section 2.
- **Keep one list** of what is faked, rough or left out, in the commit messages as `Left: <what>`.
- **The owner ends it**, in words; a pause doesn't. Then rename the branch to an ordinary one (`git branch -m feat/<slug>`), which switches the tests back on, delete the pushed `proto/live-` branch, take the `prototype` label off the issue and go on with `build`: finish the list, remove code no longer used, write the tests, run the checks and hand over one PR with its normal review.

Report a **Summary** (the answer, its evidence and the branch) and a **Decision** (the filed issue, drop, or back in To do; "Nothing needed." when the owner already chose).
