# Release tag protection

Part of [github-safety.md](github-safety.md), Repository and deployment.

- Restrict `v*` and `rc/*` tag creation, updates and deletion to admins and the versioning automation: a dedicated app whose key lives in an environment only the base branch deploys. Never let GitHub Actions bypass: its bypass serves every workflow run, a branch's included. The test environment deploys release candidates from the base branch and test channels take `v*` test release tags. At most one app may bypass, and the ruleset has no exclusions. With `RELEASE_APP_ID` set, `check` accepts only that app and `apply` includes it when it creates the ruleset. Tag deployment policies stay within `v*` or `rc/*` (no `/` past the prefix, no `**`).
