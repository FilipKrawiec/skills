---
name: teach-me
description: Use when the owner asks to be taught or to understand something delivered (what was built, how, why) or a product-engineering concept, and wants a readable HTML lesson.
allowed-tools: Read Bash Write Grep
---

# Teach me

Goal: leave the owner able to explain the thing and decide better next time, not just informed. The completion check is a lesson page the owner can read in one sitting and answer its closing questions from.

## 1. Ground

Find what the owner asked about in the real record: merged PRs, issues, ADRs, specs and the code itself. Teach what exists, never from memory of how such systems usually work. When the evidence is missing or the question is a general concept, say so and teach the concept with the nearest real example from the repository.

## 2. Teach

Write for a capable engineer new to this area. Rules, each because a lesson that skips it fails to teach:

- **Why before how.** Open with the problem and the constraints that forced the design, then the decision and the alternatives rejected. A fact without its reason does not transfer.
- **Name the concept.** Give each underlying idea (a pattern, trade-off or principle) its standard name and one plain definition, so the owner can look it up and reuse it elsewhere.
- **Anchor in the code.** Link real files, lines and PRs. Show one small excerpt or diagram per idea, not whole files.
- **Product lens.** For each decision, state the user or business effect, the cost and what would make you revisit it. Teaching better product engineering means connecting code to outcomes.
- **Close with practice.** End with 3 to 5 questions that test the idea on a new case, each with a short answer hidden behind a disclosure element, and one suggested next thing to read or try.

Length follows the question: a narrow question gets a short page. Do not pad or restate the owner's question.

## 3. Publish

Write one self-contained HTML file: inline CSS, no external requests, semantic headings, readable in light and dark, usable on a phone, diagrams as inline SVG or text. Save it where the project keeps shared files (or `docs/lessons/<slug>.html` when it should live in the repository) and attach or link it. Open it once and check it renders and its links resolve.

Report a **Summary** (the lesson's link and the three ideas it teaches) and a **Decision** ("Nothing needed." unless the lesson exposed a gap worth an issue, then name it and file it through `spec`).
