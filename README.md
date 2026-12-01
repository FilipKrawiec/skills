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
| Workflow | `spec`, `plan`, `build`, `tdd`, `review`, `deliver`, `ship`, `improve` |

The Craftsman, Reviewer and Delivery steward are responsibilities assigned by the host. They use these skills. The workflow package's `drive` command and its background runner deliver issues and epics, and the host still assigns the roles: the library adds no role registry of its own.

## Setup

Works on any GitHub repository, in any language, with any agent that reads a prompt on stdin. You need `gh` (logged in), `jq`, `just` and `git`.

### 1. Install the plugin

In Claude Code, add this repository as a marketplace and install both packages:

```text
/plugin marketplace add FilipKrawiec/skills
/plugin install filipkrawiec-core@filipkrawiec
/plugin install filipkrawiec-workflow@filipkrawiec
```

These IDs are renamed in #878; until then they are the working commands. Then check out this repository once, anywhere, for the loop files; the later steps call that checkout `$LIB`:

```bash
git clone https://github.com/FilipKrawiec/skills "$HOME/.skills" && export LIB="$HOME/.skills"
```

For another host, point it at `$LIB/plugins/common/core/skills` and `$LIB/plugins/common/workflow/skills`; the skills are plain Markdown.

### 2. Add an `AGENTS.md`

Create `AGENTS.md` at the root of your repository. Every agent reads it; the loop, `build` and `ship` take the project's commands from it and never from a default. Replace each placeholder:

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

`Verify` must exit non-zero on any failure and be the same command your CI runs.

### 3. Set branch protection

The loop never merges: it stops at a PR ready for you, and protection makes that true. Set these on the default branch (here `main`), with one required status check named `verify` that runs your Verify command in CI:

```bash
R=$(gh repo view --json nameWithOwner --jq .nameWithOwner)
gh api -X PUT "repos/$R/branches/main/protection" --input - <<'JSON'
{
  "required_status_checks": { "strict": true, "contexts": ["verify"] },
  "enforce_admins": false,
  "required_pull_request_reviews": {
    "required_approving_review_count": 1,
    "dismiss_stale_reviews": true,
    "require_last_push_approval": true
  },
  "restrictions": null
}
JSON
```

In the web UI this is Settings, Branches, Add rule (or Rules, Rulesets): require a pull request with 1 approval, dismiss stale approvals, require approval of the most recent push, and require the status check `verify`. Then verify it:

```bash
bash "$LIB/plugins/common/workflow/loop/check-protection.sh" "$R"
```

It prints `ok` or `MISSING` for four settings (approval required, stale approvals dismissed, latest push approved, required check) and exits 1 if any is missing. Set `VERIFY_CHECK=<name>` if your check is not called `verify`. Add the `pre-push` hook to refuse pushes to the default branch and force-pushes: `git config core.hooksPath "$LIB/plugins/common/workflow/loop"`.

### 4. Run the loop

Create an epic issue whose sub-issues are the slices (each with acceptance criteria; the `spec` skill writes them), then import the recipe into your `justfile` and run it:

```bash
echo "import '$LIB/plugins/common/workflow/loop/loop.just'" >> justfile
export VERIFY_CMD='<verify command>'            # required: the loop stops with a message when unset
export FIX_CMD='<fix command>'                  # optional: run before the gate
export AGENT_CMD='claude -p'                    # default; any command that reads the prompt on stdin, for example 'codex exec'
export IMPLEMENTER_ARGS='--model sonnet --effort medium --max-budget-usd 5'   # role arguments, passed to AGENT_CMD
export REVIEWER_ARGS_SONNET='--model sonnet --effort medium --max-budget-usd 3'
export REVIEWER_ARGS_OPUS='--model opus --effort medium --max-budget-usd 6'   # risk:R2 and paths listed in .agents/gated-paths
just loop <epic-number>
```

With `AGENT_CMD='codex exec'` set the three `*_ARGS` variables to that tool's own flags, or to `''`. The loop takes each open slice in blocked-by order through an implementer session and a fresh reviewer session, pushes a `loop/<n>` branch, opens the PR, waits for the required check, and marks the PR ready once the reviewer approves. Failing that after one fix round, it labels the PR `lane:owner` and stops. `just loop <epic> <pr>` is a dry run that prints the reviewer arguments for that PR. When a PR is ready, review it yourself and ship it: ask your agent to use the `ship` skill on the PR, which merges it, closes the issue and updates the board.

## Reviewer bot (optional)

A separate GitHub account that only reviews gives the strongest guarantee: GitHub refuses an approval from a PR's author or last pusher, so the bot's approval is independent.

- With the bot: add it as a collaborator, list it as the only owner in `.github/CODEOWNERS` (`* @<reviewer-login>`), add `"require_code_owner_reviews": true` to `required_pull_request_reviews` in step 3, and run the loop with `REVIEWER_TOKEN=<the bot's token> REVIEWER_USER=<reviewer-login>`. Check with `REVIEWER_LOGIN=<reviewer-login> bash "$LIB/plugins/common/workflow/loop/check-protection.sh" "$R"`, which then also requires code-owner review and the bot in CODEOWNERS.
- Without a second account: leave `REVIEWER_TOKEN`, `REVIEWER_USER` and `REVIEWER_LOGIN` unset. The reviewer session runs as your own `gh` login and posts its verdict as a PR comment; you are the required approving review, and the step 3 settings (no code-owner rule) pass `check-protection.sh`. Make the review visible to protection with either of these, each also a required status check next to `verify`:
  - the Claude GitHub Action: run `/install-github-app` in Claude Code, which adds a workflow that reviews each PR with the repository's `ANTHROPIC_API_KEY` secret; require its check by name;
  - a required review-check workflow: a job named `review-check` on `issue_comment` and `pull_request` that fails until a PR comment starting `<!-- loop:verdict head=<head sha> approved -->` exists for the current head; require `review-check`.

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
just unit             # focused script unit/integration fixtures
just verify           # unit tests, then one plugin validation
just sync-manifests   # regenerate the Claude manifests from metadata
```

Start a drive session with `claude --model sonnet --effort low "/deliver drive <issue|epic>"`; it stays on Sonnet at low effort. Use focused checks while editing and run the final gate once. `node plugins/common/workflow/scripts/workflow.mjs project status` reads the nearest `AGENTS.md`; the workflow CLI also validates manifests and creates releases without a build step. Model choice, scheduling, credentials, claims and native quality/deployment tools belong to the host or consuming project.

Lanes record implementation authorization, milestones group deliverable outcomes, and types classify work. Temporary waiting reasons do not erase authorization. Parallel implementation requires enforced claims, one run per issue; shared files never block, the later PR resolves conflicts.

Production requires approval of the exact demonstrated artifact and configuration, with acceptance evidence, limitations and rollback readiness. This plugin library itself releases on every verified push to `main`, because release consumers may require released versions; see the [release record](docs/records/2026-10-19-release-on-main.md).

Read [the architectural baseline](docs/adr/001-provider-neutral-project-verification.md), and [contributor guidance](CONTRIBUTING.md). This is a public repository; do not add secrets, proprietary or client material.
