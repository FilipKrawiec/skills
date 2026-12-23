# Portable engineering skills

A compact skill library for a team that delivers approved product outcomes through GitHub. Canonical instructions live in `plugins/common/`; host manifests are generated from package metadata.

```text
GitHub milestone approval → local implementation + independent review
             → GitHub PR → test delivery → owner demo/release approval
             → production acceptance
```

You approve milestone direction and production candidates. The team owns refinement, routine engineering decisions and reviewed test delivery within those constraints. New interactions need lightweight prototype direction. Useful out-of-scope ideas become proposals rather than interruptions.

## Packages

| Package | Skills |
| --- | --- |
| Core | `architecture` |
| Workflow | `spec`, `build`, `prototype` |

The implementer and the reviewer are two fresh agent sessions the `just` loop starts for each slice; the host assigns the models, and the library adds no role registry of its own.

## Setup

Works on any GitHub repository, in any language, with any agent that reads a prompt on stdin. You need `gh` (logged in), `jq`, `just` and `git`. The implementer's task holds the text of `build` and `architecture`, so a session that isn't allowed to call skills still follows them.

### 1. Install the plugin

In Claude Code, add this repository as a marketplace and install both packages:

```text
/plugin marketplace add FilipKrawiec/skills
/plugin install core@skills
/plugin install workflow@skills
```

An agent session cannot type slash commands; the same two installs run from a shell:

```bash
claude plugin marketplace add FilipKrawiec/skills
claude plugin install core@skills
claude plugin install workflow@skills
```

A third-party marketplace does not update itself unless told to. Declare it with `autoUpdate` in the project's `.claude/settings.json`:

```json
{ "extraKnownMarketplaces": { "skills": { "source": { "source": "github", "repo": "FilipKrawiec/skills" }, "autoUpdate": true } } }
```

A session loads plugin versions when it starts, so restart it (or run `/reload-plugins`) after an update. Plugins added on claude.ai load beside these in the desktop app: remove any older or renamed copy there, or its skills can be picked instead.

Then check out this repository once, anywhere, for the loop files; the later steps call that checkout `$LIB`:

```bash
git clone https://github.com/FilipKrawiec/skills "$HOME/.skills" && export LIB="$HOME/.skills"
```

For another host, point it at `$LIB/plugins/common/core/skills` and `$LIB/plugins/common/workflow/skills`; the skills are plain Markdown.

### 2. Add an `AGENTS.md`

Create `AGENTS.md` at the root of your repository. Every agent reads it; the loop and `build` take the project's commands from it and never from a default. Replace each placeholder:

````markdown
# Agent Guidance

## Commands

- Verify: `<verify command>`
- Fix: `<fix command>` applies every formatter and autofixable lint that Verify checks. Build runs it before Verify; never hand-edit formatting.
- Architecture lint: `<architecture lint command>`

## Layout

<layout: where code, tests and docs live, one line per directory>

## Exemplar

<exemplar: the path of one well-made module and its test, to copy the style from>
````

`Verify` must exit non-zero on any failure and be the same command your CI runs. If you have no CI yet, add `.github/workflows/verify.yml` with a job named `verify` (the step 3 check name) that runs it:

```yaml
name: ci
on: { pull_request: {}, push: { branches: [main] } }
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: <verify command>   # install its tools first, for example with extractions/setup-just@v2
```

### 3. Set branch protection

One identity writes the code: whoever runs the loop, by default your own `gh` login, or optionally one bot account. The AI review is the fresh-context verify session the loop runs, not a GitHub approval, so GitHub requires a pull request with zero approvals and the `verify` check: nobody pushes straight to the default branch, and no second account has to approve. `check-protection.sh` reports which of two modes the repository is in. **Protected**: GitHub requires the `verify` check on the server. **Fallback**: the plan has no branch protection (a private repository on a free plan answers HTTP 403 "Upgrade to GitHub Pro or make this repository public"), so the committed `pre-push` hook is the gate. The fallback is not enforced server-side: anyone with write access, or a tool that ignores the hook, can still push past it. Use protected mode when you can. Try it first; set this on the default branch (here `main`), with one required status check named `verify` that runs your Verify command in CI:

```bash
R=$(gh repo view --json nameWithOwner --jq .nameWithOwner)
gh api -X PUT "repos/$R/branches/main/protection" --input - <<'JSON'
{
  "required_status_checks": { "strict": true, "contexts": ["verify"] },
  "enforce_admins": false,
  "required_pull_request_reviews": { "required_approving_review_count": 0 },
  "restrictions": null
}
JSON
```

In the web UI this is Settings, Branches, Add rule (or Rules, Rulesets): require a pull request before merging with 0 required approvals, no code-owner review and no approval of the most recent push, and require the status check `verify`. Do not delete the pull request rule: without it, anyone with write access can push to the default branch. Turn on Allow auto-merge (Settings, General, or `gh repo edit --enable-auto-merge`) so the loop can hand each approved PR to GitHub. If the call answers HTTP 403, skip it; the repository is in fallback mode. Either way, install the `pre-push` hook, which refuses pushes to the default branch and force-pushes (in fallback mode it is the gate), then verify:

```bash
git config core.hooksPath "$LIB/plugins/common/workflow/loop"
bash "$LIB/plugins/common/workflow/loop/check-protection.sh" "$R"
```

The first line is `protected` or `fallback`; it exits 0 in both modes. Set `VERIFY_CHECK=<name>` if your check is not called `verify`.

### 4. Run the loop

Create an epic issue whose sub-issues are the slices (each with acceptance criteria; the `spec` skill writes them), and link each slice to the epic:

```bash
gh api "repos/$R/issues/<epic>/sub_issues" -F sub_issue_id="$(gh api "repos/$R/issues/<slice>" --jq .id)"
```

Then import the recipe into your `justfile` and run it:

```bash
echo "import '$LIB/plugins/common/workflow/loop/loop.just'" >> justfile
export VERIFY_CMD='<verify command>'            # required: the loop stops with a message when unset
export FIX_CMD='<fix command>'                  # optional: run before the gate
export CHECK_CMD='<check command>'              # optional: the implementer's local check; where CI runs VERIFY_CMD it never runs it locally
export FAILURE_LOG_CMD='<failure log command>'  # optional: run with PR set on a failed required check; its output joins the fix task
export MAX_OPEN_PRS=2                           # optional, off by default: start no new slice while that many other PRs are open (bugs exempt)
export AGENT_CMD='claude -p'                    # default; any command that reads the prompt on stdin, for example 'codex exec'
export IMPLEMENTER_ARGS='--model sonnet --effort medium --output-format json --permission-mode acceptEdits --allowedTools Bash(git:*),Bash(just:*)'   # role arguments, passed to AGENT_CMD; a headless session cannot ask, so allow the tools it needs
export REVIEWER_ARGS='--model sonnet --effort medium --output-format json --permission-mode acceptEdits --allowedTools Bash(git:*),Bash(gh:*),Bash(just:*)'
export REVIEWER_ARGS_STRONG='--model opus --effort medium --output-format json'   # json: the loop reads each session's cost and tokens from its result; paths listed in .agents/gated-paths
just loop <epic-number>
```

With `AGENT_CMD='codex exec'` set the three `*_ARGS` variables to that tool's own flags, or to `''`. The skills name tiers, never models: `REVIEWER_ARGS` is the standard tier and `REVIEWER_ARGS_STRONG` the strong tier for gated paths, so map each to any model your agent command runs, open models included (the older `REVIEWER_ARGS_SONNET` and `REVIEWER_ARGS_OPUS` names still work). Each session's task states its real limits: the start time, `CAP_SECS` and the spend cap from any `*budget*` flag in its arguments. It tells the session to use that time rather than stop early, still stopping at an owner gate, and to report a broken task or environment as a `problem: <what>` line, which the loop adds to the PR's run log. Keep the `import` line uncommitted if you cannot push to the default branch (the hook refuses it); the loop runs from your checkout. Given an issue with no sub-issues, `just loop <issue>` builds that issue alone, which is how the server below runs it; an open `type:epic` issue that is not sliced yet builds nothing. The loop takes each open slice in blocked-by order through an implementer session and a fresh reviewer session, pushes a `loop/<n>` branch, opens the PR, waits for the required check (while any check on the PR is still queued or running, up to `CHECK_WAIT_SECS`, 3600 seconds by default; a required check never reported stops the slice with `no required check reported`, its PR a draft, and rerunning `just loop` resumes it), and marks the PR ready once the reviewer approves, then enables squash auto-merge pinned to that head, so GitHub merges it when the required check passes (the repository setting Allow auto-merge must be on). A failed required check starts the fix round with the tail of the failed job's log in the implementer's task (`gh run view --log-failed`, escape codes stripped, the last `FAILURE_LOG_LINES` lines, 150 by default), so an implementer without `gh` can still fix it; `FAILURE_LOG_CMD`, when set, is a project command run with `PR` set whose output (bounded the same way) is added, for example to point at a per-component log. Failing that after one fix round, it stops and leaves the PR a draft without the owner label: a technical failure is never the owner's. With a linked board it moves the slice's card to In progress when the implementer starts and to Review once the PR is ready; a board error is only logged. With no required check known it waits on the `verify` check alone (`VERIFY_CHECK` renames it), a fix round that makes no new commit stops the loop, and rerunning `just loop` on a slice reuses its `loop/<n>` branch, worktree and PR. The loop never merges directly or bypasses protection, in either mode: GitHub merges through auto-merge, and a slice that gets `lane:owner` while it is built, or any slice with `AUTO_MERGE=0`, waits for your merge. A slice that already carries `lane:owner` is skipped, as its next step is yours. The merge closes the slice's issue; once all are closed, ask your agent to close the epic by the `spec` skill. In a public repository the loop picks only issues written by the repository owner or by a login in `TRUSTED_AUTHORS` (space separated), or carrying an `owner:approved` label added by one of them (voided when anyone else edits the issue body afterwards), and ignores reviewer verdicts from other accounts. Other issues are reported as `skipped`. `just loop <epic> <pr>` is a dry run that prints the reviewer arguments for that PR.

### Keep builders busy

`node $LIB/plugins/common/workflow/loop/server.mjs`, run in a checkout of its own on a detached HEAD, keeps a set number of builders working: each takes one ready issue through `just loop <issue>`, and when one ends the next ready issue starts. While an open issue has the label `line:stopped`, which your CI can set when the default branch is red, that issue goes first, and only bugs and drafts to finish start beside it. Settings go in the project's `.agents/server.json`; the file's head lists them. `--dry-run` prints what it would start.

## Optional editor hook

To run the project's fix command after every edit, add this to `.claude/settings.json`. The hook reads the command from the `Fix:` line of `AGENTS.md`, so it names no tool and changes with the file; it exports the changed files as `$FILES`.

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [{ "type": "command", "command": "cmd=$(sed -n 's/^- Fix: `\\([^`]*\\)`.*/\\1/p' AGENTS.md | head -1); [ -n \"$cmd\" ] && FILES=$(git ls-files -m -o --exclude-standard) sh -c \"$cmd\" || true" }]
      }
    ]
  }
}
```

Without the hook, `build` still runs the fix command before Verify.

## Local development

To load this checkout directly instead of installing:

```bash
claude \
  --plugin-dir plugins/common/core \
  --plugin-dir plugins/common/workflow
```

Generated manifests target the Claude Code plugin format; validate loading and execution in your configured host. Common instructions are provider-neutral, but role definitions, tool permissions and hooks are host-specific. Discovery does not prove reviewer credentials, safe concurrency or production approval.

## Work and verification

```bash
just verify           # validate the manifests, the catalog and the one plugin version
```

Use focused checks while editing, then push: CI's `verify` check runs the gate. `just verify` validates the manifests and their one version, and `just release` cuts a release, with no build step. Model choice, scheduling, credentials, claims and native quality/deployment tools belong to the host or consuming project.

Lanes record implementation authorization, milestones group deliverable outcomes, and types classify work. Temporary waiting reasons do not erase authorization. Parallel implementation requires enforced claims, one run per issue; shared files never block, the later PR resolves conflicts.

Production requires approval of the exact demonstrated artifact and configuration, with acceptance evidence, limitations and rollback readiness. This plugin library itself releases on every verified push to `main`, because release consumers may require released versions; see the [release record](docs/records/2026-10-19-release-on-main.md).

Read [the architectural baseline](docs/adr/001-provider-neutral-project-verification.md), and [contributor guidance](CONTRIBUTING.md). This is a public repository; do not add secrets, proprietary or client material.
