# ADR-001: Portable skills and delegated delivery

## Decision

This is the single current architectural baseline. The public library contains portable procedure skills and generated host manifests under `plugins/common/`; no proprietary, client or secret content.

The owner approves milestone outcomes and design direction, then the team autonomously refines and delivers bounded slices through planning, implementation, independent review and test deployment. Production requires a separate prepared demo and approval of the exact artifact and configuration. Technical decisions and technical ADR changes remain delegated unless they reverse owner strategy or cross a reserved boundary.

Keep authorization, type, milestone and waiting reason distinct. Temporary failure never erases a granted autonomous lane. Bound retries and replan from evidence; escalate concrete reserved decisions, not every technical difficulty. After each product milestone, complete bounded health work with frozen dependency targets and reproducible project-specific confidence gates; record agreed compatibility/outage exceptions explicitly.

GitHub preserves intent, approvals, claims and evidence across sessions. The orchestrator owns phase advancement, native subagent assignments and recovery. Hosts supply model routing, coordination and existing credential mechanisms; skills are not security boundaries. Require fresh independent review judgment, then record it through the configured GitHub reviewer identity and require its approval before merge. Separate context independence, identity and secret isolation: shared-host subagents are supported without claiming inaccessible credentials. Craftsman cannot exercise reviewer authority. A missing posting/protection capability blocks merge, not preparatory work; never substitute an advisory verdict or owner token. Production secrets remain behind native promotion controls. Parallel implementation needs proven coordination that holds each issue once; shared files never block, the later PR resolves conflicts. Resume reconciles records against actual branch/PR/CI state and never fabricates execution.

Use isolated worktrees and short-lived branches from the fetched base. GitHub protections keep protected paths and owner-reserved actions under required approval. Autonomous engineering merge approval is not production approval. The board columns (Backlog, Todo, In progress, Blocked, Review, Done) and existing membership remain unchanged; any change needs coordinated devcontainer support.

Verification uses project-native commands. Here `just verify` validates the plugin manifests and their one version once. Direct project commands, named in the nearest `AGENTS.md`, are the default. Keep policy in its owning skill and use existing platform/build controls before adding a helper.

## Policy correction — 2026-10-19

Issue #184 D11 and the previous baseline required reviewer secrets to be inaccessible to Craftsman even for read-only judgment. Replace that blanket prerequisite with fresh native subagents, exclusive reviewer responsibility and distinct GitHub attribution using the existing authorized credential mechanism. The Product Engineer approved this policy correction on 2026-10-19; it is not evidence of credential isolation. Preserve required approvals, protected paths and production controls. No container, account provisioning or runtime project is authorized.

## Rationale and alternatives

Per-story owner approval and parking every failed fix consume owner attention without resolving engineering work. Unrestricted autonomy would lose product direction and production control. Milestone delegation plus exact-candidate production approval preserves both.

A script for every contract or role would turn this library into another runtime with duplicated host capabilities. Keep procedure guidance portable and enforcement in GitHub, project tools and the host. Package syntax tests alone do not prove credential isolation, release correctness or cross-harness behavior; record those integration capabilities honestly.

## Consequences

- Four skills remain (owner, 2026-12-23): `spec` writes issues, `build` delivers them, `prototype` tries ideas and `architecture` holds the owner's rules for how code is laid out. Review follows the reviewer brief; a project keeps its own test rules.
- Always-needed instructions stay in the owning `SKILL.md`; references are conditional branches, not shared/injected procedures.
- Consuming projects promote exact candidates through their native production controls. This plugin library releases on every verified push to `main` (see `docs/records/2026-10-19-release-on-main.md`), since hosts install only released versions.
- Engineering guidance can improve independently; weakening authority, credentials, release or quality gates requires owner approval by effect, regardless of filename.
- Host integrations and project initialization belong outside common packages. The retired Autonomous SDLC framework stays retired; Git history preserves its history.
