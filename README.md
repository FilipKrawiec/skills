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

## Load the library

Generated manifests target the Claude Code plugin format; validate loading and execution in your configured host. Common instructions are provider-neutral, but role definitions, tool permissions and hooks are host-specific. Discovery does not prove reviewer credentials, safe concurrency or production approval.

`main` always carries the latest released version, so install from it (the `release` branch still mirrors the newest tag):

- Claude Code: `/plugin marketplace add FilipKrawiec/skills`

For local Claude Code development, load this checkout directly:

```bash
claude \
  --plugin-dir plugins/common/core \
  --plugin-dir plugins/common/workflow
```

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
