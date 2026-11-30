// Epic #870, slice #886: the build, ship and improve phase skills and their word budgets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const text = path => readFileSync(new URL(`../../plugins/common/${path}`, import.meta.url), 'utf8');
const words = path => text(path).split(/\s+/).filter(Boolean).length;
const skill = name => `workflow/skills/${name}/SKILL.md`;

test('build covers plan, implement and verify with the review rules and the ready-for-owner ending', () => {
  const build = text(skill('build'));
  for (const needle of ['`architecture`', '`tdd`', '`spec`', '<!-- workflow:design-note -->', 'workflow:design-gate verdict=approved', 'workflow:design-gate verdict=changes', 'hot-paths.md', 'risk.md', 'Sonnet', 'Opus', 'Only Blocker and Important block']) assert.ok(build.includes(needle), needle);
  assert.match(build, /R0 and R1 on Sonnet at medium effort/);
  assert.match(build, /R2 and gated paths.* on Opus at medium effort/);
  assert.match(build, /trace each criterion/i);
  assert.match(build, /marks? the PR ready for the owner/i);
  assert.match(build, /never auto-merge/i);
  for (const step of ['## 1. Plan', '## 2. Implement', '## 3. Verify']) assert.ok(build.includes(step), step);
});

test('build runs the fix command before the gate and never hand-edits what it fixes', () => {
  const build = text(skill('build'));
  assert.match(build, /fix command \(named in `AGENTS\.md`\) before the gate/);
  assert.match(build, /never hand-edit formatting or autofixable lint/i);
  assert.match(build, /formatting failure in CI is fixed by running that command/i);
  assert.match(build, /failure it does not resolve is reported, not hand-edited/i);
});

test('ship merges, deploys and finalizes, naming no host, linter, account or product', () => {
  const ship = text(skill('ship'));
  for (const step of [/merge/i, /deploy/i, /close the issues and the epic/i, /board/i]) assert.match(ship, step);
  assert.doesNotMatch(ship, /filipkrawiec|[a-z-]+-bot\b|github\.com|vercel|netlify|eslint|prettier|claude|codex|anthropic/i);
});

test('improve turns a repeated failure into a rule, a gotcha or a lint in 150 words or fewer', () => {
  const improve = text(skill('improve'));
  assert.ok(words(skill('improve')) <= 150, `${words(skill('improve'))} words`);
  for (const needle of [/repeated failure/i, /rule/i, /gotcha/i, /lint/i]) assert.match(improve, needle);
});

test('word budgets: the three phase skills 700 or fewer, the six skills with profiles about 2,000', () => {
  const phases = ['build', 'ship', 'improve'].reduce((sum, name) => sum + words(skill(name)), 0);
  assert.ok(phases <= 700, `${phases} words`);
  const six = [skill('spec'), skill('build'), skill('ship'), skill('improve'), 'core/skills/architecture/SKILL.md', skill('tdd'), 'core/skills/architecture/references/languages/typescript.md', 'workflow/skills/tdd/references/languages/javascript.md'];
  const total = six.reduce((sum, path) => sum + words(path), 0);
  assert.ok(total >= 1700 && total <= 2300, `${total} words`);
});

test('the skills drive still loads stay in place', () => {
  const dirs = readdirSync(new URL('../../plugins/common/workflow/skills', import.meta.url));
  for (const name of ['deliver', 'plan', 'review', 'release', 'health']) assert.ok(dirs.includes(name), name);
});
