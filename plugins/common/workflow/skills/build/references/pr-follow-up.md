# PR follow-up

Read this when a session, not the loop, opened the PR and it is still open.

The session that opened a PR owns it until it merges or closes. A host's PR auto-fix may be refused or absent: a cloud one runs only in that host's cloud sessions, and a desktop host refuses it when its own `gh` account is not the PR's author. A session never ends a turn waiting on a host's auto-fix or CI-monitor event, never retries or asks the owner to turn it on when refused, and never reports a PR as merging before `verify` has passed. It does the same job itself:

1. Watch the checks: whenever the turn ends with the PR open, keep `gh pr checks <pr> --watch --fail-fast` running as a harness-tracked background command, so its exit resumes the session, and start it again after each push. Leave out `--required`: it exits at once where the required checks come from a ruleset `gh` does not report. When it exits, read the result and act on it. Where the harness cannot run a background command, end the turn by saying the PR's check state and that nobody is watching it. On a failure, read its log (`gh run view <run> --log-failed`), fix it on the branch, run the focused tests and push. A formatting or autofixable lint failure is fixed by the project's fix command. A failure unrelated to the change is a flaky test: fix it in its own PR (Implement).
2. Read new review comments: `gh pr view <pr> --comments`, and `gh api repos/{owner}/{repo}/pulls/<pr>/comments` for inline ones. Fix each finding in this PR and reply on its thread with the fix commit. A new ask gets its own issue and PR (Implement).
3. On a conflict (`gh pr view <pr> --json mergeable` reads `CONFLICTING`), merge the default branch into the branch, resolve, run the focused tests and push. Never rebase or force-push: it detaches review threads, and the pre-push hook refuses it.
4. A head pushed after the Reviewer's approval goes back through Verify; then queue it again where the project names a queue command, or else enable auto-merge again on the new approved head.

The loop (`just loop`) runs step 1 and fixes its own Reviewer's findings in its fix round, reads no other review comments, and stops watching once it enables auto-merge; a later failure or conflict falls to the session that ran it.

**Exit gate:** `gh pr view <pr> --json state` reads `MERGED` or `CLOSED`, or the owner has been told of a blocker the session cannot clear (an owner gate, or a failure after its fix).
