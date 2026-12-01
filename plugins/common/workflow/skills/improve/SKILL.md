---
name: improve
description: Use when a repeated failure, rework or review finding should become a lasting rule, gotcha or lint.
allowed-tools: Skill Read Edit Bash(gh:*,git:*,just:*,node:*)
---

# Improve

Run once per delivered epic, never per PR. Read its merged PRs: review threads, fix rounds and CI failures.

A lesson needs two linked occurrences or the owner's request; a revert needs one. Otherwise observe only.

Turn each lesson into one change, the cheapest preventing it:

1. A **lint** or existing gate, when a tool can catch it.
2. A **gotcha** line in the project's rules, when only people can.
3. A **rule** in the owning skill, sharpening a line, never adding beside it.

A lesson about a skill becomes an `issue create` follow-up in the skills' origin repository (`spec` type rule). Deliver the change like any other, then comment `## Lessons` on the epic, with the lessons or `no lessons`.
