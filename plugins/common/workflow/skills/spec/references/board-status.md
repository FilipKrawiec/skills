# Board status

With a board, every issue is on it (`spec` adds it at creation; add a missing one with `gh project item-add`) and status is:

- Todo for ready work;
- In progress for active work and draft PRs;
- Review once its PR is ready (a milestone issue stays here until deployed acceptance);
- Done for verified slices, delivered epics or accepted milestones.

Draft epics and approved ones waiting their turn stay in Backlog; active ones are In progress. Without a board use priority labels; status grants no authority.

Done cards stay on the board: never archive them, and keep the project's auto-archive workflow off, since an archived card reads as missing work.
