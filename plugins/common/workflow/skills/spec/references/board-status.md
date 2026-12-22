# Board status

With a board, every issue is on it (`spec` adds it at creation; add a missing one with `gh project item-add`) and status is:

- Todo for ready work;
- In progress for active work and draft PRs;
- Blocked for work that cannot continue until something outside it happens (an owner decision or step, a dependency, a device, a schedule); the issue carries a comment starting `Blocked:` that names what it waits for and who or what clears it, and the card goes back to Todo or In progress when that is done;
- Review once its PR is ready (a milestone issue stays here until deployed acceptance);
- Done for verified slices, delivered epics or accepted milestones.

An issue never sits in In progress while it waits: with no one working on it, it is Blocked with its reason, or Todo. Draft epics and approved ones waiting their turn stay in Backlog; active ones are In progress. Without a board use priority labels; status grants no authority.

Done cards stay visible until the owner archives them by hand, after reviewing what is done. No session or automation archives or unarchives a card, and the project's auto-archive workflow stays off.
