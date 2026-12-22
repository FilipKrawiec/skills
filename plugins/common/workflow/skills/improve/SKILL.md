---
name: improve
description: Use when a repeated failure, rework or review finding should become a lasting rule, gotcha or lint.
allowed-tools: Skill Read Edit Bash(gh:*,git:*,just:*,node:*)
---

# Improve

Run once per delivered epic, never per PR. Read its merged PRs: review threads, fix rounds and CI failures.

A lesson needs two linked occurrences or the owner's request; a revert needs one. Otherwise observe only.

When a lesson is shallow work (a skipped case, a thin review) rather than a missing rule, first raise the role's effort or tier in the project's agent arguments and observe the next epic: a capable model told more often only spends more.

Otherwise turn each lesson into one change, the cheapest preventing it; prefer removing what caused it over adding beside it, and simplify from understanding the problem, not by trimming words:

1. A **lint** or existing gate, when a tool can catch it.
2. A **gotcha** line in the project's rules, when only people can.
3. A **rule** in the owning skill, sharpening a line, never adding beside it.
   When the owner asks that something (starter data, demo data, docs) always follow new features, make it a test, not a note: derive the list of features from the source (for example the model classes' declared fields), so a new one fails until it is shown or left out with a stated reason. The test also fails on a stale exemption, and existing gaps point at one follow-up issue.

At that run, when CI slowed or failed often during the epic, audit its gates: merge duplicates, and propose to the owner dropping each gate that caught no real defect or review finding (a weakened gate is the owner's call, `spec`).

A lesson about a skill becomes a follow-up issue in the skills' origin repository (`spec` type rule). Build the change like any other, then comment `## Lessons` on the epic, with the lessons or `no lessons`.
