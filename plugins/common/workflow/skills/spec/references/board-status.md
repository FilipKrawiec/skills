# Board status

With a board, every issue is on it (`spec` adds it at creation; add a missing one with `gh project item-add`) and status is:

- Todo for ready work;
- In progress for active work and draft PRs;
- Review once its PR is ready (a milestone issue stays here until deployed acceptance);
- Done for verified slices, delivered epics or accepted milestones.

Draft epics and approved ones waiting their turn stay in Backlog; active ones are In progress. Without a board use priority labels; status grants no authority.

Done cards stay visible until the owner archives them by hand, after reviewing what is done. No session or automation archives or unarchives a card, and the project's auto-archive workflow stays off.
