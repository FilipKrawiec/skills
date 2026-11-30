// Epic #870: three skills of about 1,500 words, spec as an issue template, two plain-Markdown session prompts and the freeze.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const text = path => readFileSync(new URL(`../../plugins/common/${path}`, import.meta.url), 'utf8');
const words = path => text(path).split(/\s+/).filter(Boolean).length;

test('architecture replaces ddd and hexagonal-architecture; the three skills and profiles stay near 1,500 words', () => {
  assert.equal(existsSync(new URL('../../plugins/common/core/skills/ddd', import.meta.url)), false);
  assert.equal(existsSync(new URL('../../plugins/common/core/skills/hexagonal-architecture', import.meta.url)), false);
  const files = ['core/skills/architecture/SKILL.md', 'workflow/skills/tdd/SKILL.md', 'workflow/skills/review/SKILL.md', ...['typescript', 'java', 'kotlin', 'dart'].map(language => `core/skills/architecture/references/languages/${language}.md`)];
  const total = files.reduce((sum, path) => sum + words(path), 0);
  assert.ok(total >= 1300 && total <= 1700, `${total} words`);
  assert.ok(words('workflow/skills/tdd/SKILL.md') <= 330, 'tdd is about 300 words');
  for (const path of files) assert.doesNotMatch(text(path), /eslint|checkstyle|detekt|dart analyze|archunit/i, `${path} names no linter`);
});

test('review carries the design-gate markers, the risk models and the blocking rule', () => {
  const review = text('workflow/skills/review/SKILL.md');
  for (const needle of ['<!-- workflow:design-note -->', 'workflow:design-gate verdict=approved', 'workflow:design-gate verdict=changes', 'hot-paths.md', 'risk.md', 'Sonnet', 'Opus', 'Only Blocker and Important block']) assert.ok(review.includes(needle), needle);
  assert.match(review, /R0 and R1 on Sonnet at medium effort/);
  assert.match(review, /R2 and gated paths.* on Opus at medium effort/);
});

test('spec is the issue template and says to search before creating', () => {
  const spec = text('workflow/skills/spec/SKILL.md');
  assert.match(spec, /Search open and recently closed issues before creating one/);
  for (const part of ['Outcome', 'Acceptance criteria', 'Non-goals']) assert.ok(spec.includes(part), part);
});

test('both session prompts hold the rules that lived only in drive', () => {
  for (const role of ['implementer', 'reviewer']) {
    const agent = text(`workflow/agents/${role}.md`);
    for (const needle of ['<!-- workflow:design-note -->', 'workflow:design-gate verdict=approved|changes', 'Nits never block', 'Blocker', 'Important', 'budget cap', 'cost: <usd or unreported>']) assert.ok(agent.includes(needle), `${role}: ${needle}`);
  }
});

test('AGENTS.md states the feature freeze', () => {
  const agents = readFileSync(new URL('../../AGENTS.md', import.meta.url), 'utf8');
  assert.match(agents, /Until epic #870 closes, no new skills-repo issue touches `workflow\.mjs` unless it blocks a product delivery/);
});
