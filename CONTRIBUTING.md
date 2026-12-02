# Contributing

Keep this public library compact and portable. Put procedures in skills and use existing platform/project tools for enforcement. Add a helper only when a demonstrated boundary cannot be enforced by tools already available; do not grow a scheduler, role registry or generic contract framework here.

## Authoring

Before editing skills, agent rules or manifests, name the observed failure or owner correction, place the rule with its procedure owner and delete instructions the agent would follow untold.

```text
plugins/common/<package>/skills/<skill>/
  SKILL.md          always-needed procedure
  references/       conditional branches only
  assets/           data/templates, not injected instructions
```

Descriptions start with “Use when” and stay within 300 characters; skill bodies within 800 words and references within 600. Use numbered phases, checkable exit gates and compact output envelopes. Another skill invokes the procedure owner; it does not link to its private files. Required session instructions travel in the loop's task.

## Change and verify

Use an isolated worktree on a short-lived branch from the fetched base. Preserve the main checkout and unrelated work. Before editing, name the targeted test or validator; run focused checks while working.

```bash
just verify
```

Run `just verify` once on completed changes. It validates the plugin manifests and the marketplace catalog and checks that every package and plugin file carries one version; it is a recipe in the `justfile`, with no script file. CI runs it, checks tracked/untracked hygiene, then scans secrets, and GitHub requires only that `verify` check.

Each package's `package-metadata.json` and `.claude-plugin/plugin.json` carry its name, description and version, and `.claude-plugin/marketplace.json` lists the packages. Edit them by hand and keep them equal; the release recipe is the only thing that changes a version.

Deliver through the loop (`just loop <epic>`): an implementer session builds each slice, CI runs, a fresh reviewer session reviews the head, the loop marks the PR ready for the owner and stops. The owner merges, then `ship` finalizes. Review findings are fixed in the PR, never filed as follow-ups; merge approval is not production approval.

## Releases

Every verified push to `main` is released: `.github/workflows/release.yml` runs `just release`, which picks the bump from the conventional commits since the last `v*` tag (`type!:` or `BREAKING CHANGE:` major, `feat:` minor, else patch), writes it into every manifest, commits them on `main` and tags that commit, so `main`'s manifests always equal the newest tag. The workflow pushes `main` and the tag atomically with `RELEASE_TOKEN`, fast-forward only and never forced: a release whose `main` moved meanwhile publishes nothing and exits cleanly, and the next verified push releases. The bump commit's own run finds the tag at HEAD and releases nothing. The workflow then publishes the GitHub Release and moves the `release` branch to the newest tag for consumers that still follow it. The owner's skills-main refresh on the Mac may track `origin/main` or `origin/release`. Commit types decide the version, so title PRs accordingly.