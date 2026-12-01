# Contributing

Keep this public library compact and portable. Put procedures in skills and use existing platform/project tools for enforcement. Add a helper only when a demonstrated boundary cannot be enforced by tools already available; do not grow a scheduler, role registry or generic contract framework here.

## Authoring

Before editing skills, agent rules or manifests, name the observed failure or owner correction, place the rule with its procedure owner and delete instructions the agent would follow untold.

```text
plugins/common/<package>/skills/<skill>/
  SKILL.md          always-needed procedure
  references/       conditional branches only
  scripts/          necessary non-interactive helpers
  assets/           data/templates, not injected instructions
```

Descriptions start with “Use when” and stay within 300 characters; skill bodies within 800 words and references within 600. Use numbered phases, checkable exit gates and compact output envelopes. Another skill invokes the procedure owner; it does not link to its private files. Required worker instructions travel in the complete dispatch brief.

## Change and verify

Use an isolated worktree on a short-lived branch from the fetched base. Preserve the main checkout and unrelated work. Before editing, name the targeted test or validator; run focused checks while working. Use meaningful valid/broken behavior fixtures, not tests that freeze recipe names or workflow spelling.

```bash
just unit
just verify
just sync-manifests
```

Run `just verify` once on completed changes. CI runs the same unit fixtures and plugin validation once, checks tracked/untracked hygiene, then scans secrets. Use `node plugins/common/workflow/scripts/workflow.mjs project status` to inspect the nearest `AGENTS.md` when needed.

The workflow CLI entry `plugins/common/workflow/scripts/workflow.mjs` only parses commands and takes locks. Its modules in `scripts/lib/` import downward only: `core` (process, Git, config, GitHub metadata, flags, the implementer check) ← `board` (scope packets, PR records, Reviewer approval, board status) ← `pr` ← `state` ← `drive`; `issues` builds on `board`, `vcs` (commit, push, review context) on `issues`, and `worktrees` on `core`. Tests import each name on its own line from the module that defines it.

Every package's `package-metadata.json` owns its identity/version. `just sync-manifests` generates the Claude manifests and marketplace catalog. Keep versions unified; do not hand-edit generated manifests.

Deliver through `drive <issue>` as the `deliver` skill describes: it opens the draft PR, one reviewer runs `review` in one pass, the implementer fixes Blocker and Important findings, and `drive` marks the PR ready and turns on squash auto-merge. Optional suggestions may remain follow-ups; merge approval is not production approval.

## Releases

Every verified push to `main` is released: `.github/workflows/release.yml` runs `node plugins/common/workflow/scripts/workflow.mjs release`, which picks the bump from the conventional commits since the last `v*` tag (`type!:` or `BREAKING CHANGE:` major, `feat:` minor, else patch), syncs every manifest, commits them on `main` and tags that commit, so `main`'s manifests always equal the newest tag. The workflow pushes `main` and the tag atomically with `RELEASE_TOKEN`, fast-forward only and never forced: a release whose `main` moved meanwhile publishes nothing and exits cleanly, and the next verified push releases. The bump commit's own run finds the tag at HEAD and releases nothing. The workflow then publishes the GitHub Release and moves the `release` branch to the newest tag for consumers that still follow it. The owner's skills-main refresh on the Mac may track `origin/main` or `origin/release`. Commit types decide the version, so title PRs accordingly. Preview with `node plugins/common/workflow/scripts/workflow.mjs release --dry-run`.
