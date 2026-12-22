# A merge queue of your own

Read this when building or changing the queue that takes a project's PRs from ready to merged, where the host has none to offer.

## Design

- **One queue, one order.** A PR joins when it leaves draft, and that moment is its place: first in, first out. A push or a rejected review costs a new check, never the place.
- **Spend only on what is next.** A draft gets the cheap checks. Only the PRs holding a slot, as many as there are runners, get the review and the full verify, both started together.
- **One gate.** Every PR meets the same gate, on its own change. What only a whole-repository run can judge belongs to the scheduled run; judged on a PR, it fails the PR for someone else's gap.
- **The host merges.** The queue turns auto-merge on, pinned to the approved head, and off any head without an approval. The queue hands out turns; it is not a second merge path. A PR labelled `lane:owner` gets its turn, review and verify like any other, but never auto-merge: it waits for the owner.
- **Events, not a timer.** A finished check, a finished review and a PR leaving draft each start the next pass. A timer is only the backup.
- **A stopped PR frees its slot at once** and says why, once per head: a failed check with its run, a conflict, changes asked for.
- **A stopped PR always has a next step.** An automatic run that pushed nothing says why on the PR, with the commands it was refused, and the next one starts from that. Its fixes and its merges of the default branch run beside each other. Lack of progress stops them, never cost: the next review found none of its blocking findings fixed after two runs in a row, or a check failed again after several. Let each run tell its cost on the PR, so it can be measured and brought down. When the runs stop, say so and put its issue back where work is picked up. Keep it out of the review column while it needs work, or rework looks like waiting for review.
- **Generated files are generated again, never merged by hand.** Give the automatic run one allowed command that writes them.
- **An approval survives a clean merge of the default branch.** Compare the PR's own diff before and after, binary content included, not the commit.
- **A later review round gets only the changes.** Hand the reviewer the PR's own difference since the head last read whole (merge both heads with the base, then compare the two; a conflict shows as its marks, and a head that is gone means a full review), plus the earlier findings, and record that head in the verdict. A reviewer handed the whole PR each round finds something new each round, and the PR never ends. An approval of a round counts only on top of a head that was read whole.
- **State is read from the host** on every pass, per head. A label may start a run; it is never the record of what passed. In a public repository only a trusted account's verdict counts, since anyone can comment.

## What a host does that a plan gets wrong

Each of these cost a real failure on GitHub Actions. Measure them again on the host at hand.

- A required check whose job is skipped counts as passed. For a check to block, it must be missing: start the workflow only on the event that means "its turn", and give a job that may skip a computed name, since a skipped job is named by the unevaluated expression.
- For the same reason a required job with nothing to do in its turn must run and end, not skip.
- A manually dispatched run does not satisfy a pull request's required checks, even on the same commit.
- The commit a pull request event checks out can be based on an older default branch. Merge the default branch in before the full verify.
- A push and a label a second apart can arrive in either order; in one cancelling concurrency group the later may cancel the run that mattered. Do not start the same workflow from both.
- A condition written for one trigger silently becomes empty under another. When the trigger of a gate changes, list each expression that reads the event and check its value in the first real run.
- A runner's name is not its label. Read the labels from a job that ran there.
- A job that wakes a local service must wait for a pass under way: that pass may have read the state already.

## Change it safely

Dry-run the new queue on the open PRs with every write replaced by a print. Watch the change's own PR go through each state: blocked with only the cheap checks, still blocked after an unrelated label, merged by the host once both gates passed. Then refresh the open PRs, and watch the first ones merge with nobody's hand on them.
