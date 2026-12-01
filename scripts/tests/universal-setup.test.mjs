import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(new URL('../../', import.meta.url).pathname);
const read = path => readFileSync(resolve(root, path), 'utf8');
const tracked = () => spawnSync('git', ['-C', root, 'ls-files', 'README.md', 'plugins'], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean);

// The documented check: grep -rniE 'filipkrawiec|stagely|acostrava|ostrava' over every tracked file under plugins/ and the README.
// Each exclusion is removed by #878 (rename of the marketplace and plugin IDs and the CLI's own defaults).
const excluded = [
  /^plugins\/common\/workflow\/scripts\//, // removed by #878
  /^plugins\/common\/[^/]+\/\.claude-plugin\/plugin\.json$/, // removed by #878
  /^plugins\/common\/[^/]+\/package-metadata\.json$/, // removed by #878
];
const installLine = /FilipKrawiec\/skills|filipkrawiec-(core|workflow)@filipkrawiec/; // README install lines, removed by #878

test('no tracked README, loop, skill, agent or hook file names the author, a bot, a product, a local path or a machine', () => {
  const hits = [];
  for (const file of tracked().filter(f => !excluded.some(x => x.test(f)))) {
    read(file).split('\n').forEach((line, i) => {
      if (file === 'README.md' && installLine.test(line)) return;
      if (/filipkrawiec|stagely|acostrava|ostrava/i.test(line) || line.includes('/Users/')) hits.push(`${file}:${i + 1}`);
    });
  }
  assert.deepEqual(hits, []);
});

const readme = read('README.md');
const section = (text, from, to) => text.slice(text.indexOf(from), to ? text.indexOf(to) : undefined);

test('the README setup section has the four steps in order', () => {
  const at = ['1. Install the plugin', '2. Add an `AGENTS.md`', '3. Set branch protection', '4. Run the loop'].map(h => readme.indexOf(`### ${h}`));
  assert.ok(at.every(i => i >= 0), `missing step heading: ${at}`);
  assert.deepEqual([...at].sort((a, b) => a - b), at);
  const steps = [section(readme, '### 1.', '### 2.'), section(readme, '### 2.', '### 3.'), section(readme, '### 3.', '### 4.'), section(readme, '### 4.', '## Reviewer')];
  assert.match(steps[0], /\/plugin marketplace add/);
  assert.match(steps[0], /\/plugin install filipkrawiec-workflow@filipkrawiec/);
  assert.match(steps[0], /\/plugin install filipkrawiec-core@filipkrawiec/);
  assert.match(steps[0], /#878/);
  for (const placeholder of ['<verify command>', '<fix command>', '<architecture lint command>', '<layout', '<exemplar']) assert.ok(steps[1].includes(placeholder), placeholder);
  assert.match(steps[2], /check-protection\.sh/);
  assert.match(steps[3], /AGENT_CMD/);
  assert.match(steps[3], /VERIFY_CMD/);
  assert.match(steps[3], /IMPLEMENTER_ARGS/);
  assert.match(steps[3], /codex exec/);
  assert.match(steps[3], /`ship` skill/);
});

test('the README documents the optional Reviewer bot and the fallback without a second account', () => {
  const s = section(readme, '## Reviewer', '## Optional editor hook');
  assert.match(s, /optional/i);
  assert.match(s, /REVIEWER_LOGIN/);
  assert.match(s, /Claude GitHub Action/);
  assert.match(s, /required review-check workflow/i);
});

test('the README states that protected mode merges only with a Reviewer account that is not the author, and that --admin is a bypass', () => {
  const s = section(readme, '## Reviewer', '## Optional editor hook');
  assert.match(s, /different account from the PR author and the repository owner/);
  assert.match(s, /bypass, not an enforced gate/);
});

test('the README documents an optional editor hook that runs the AGENTS.md fix command and names no formatter', () => {
  const s = section(readme, '## Optional editor hook');
  assert.match(s, /PostToolUse/);
  assert.match(s, /fix command/);
  assert.doesNotMatch(s, /prettier|eslint|black|rustfmt|gofmt|ruff|biome/i);
});

test('the README documents an agent-runnable install, both protection modes, who merges, and the public-repository trust rule', () => {
  const steps = [section(readme, '### 1.', '### 2.'), section(readme, '### 3.', '### 4.'), section(readme, '### 4.', '## Reviewer')];
  assert.match(steps[0], /^claude plugin install filipkrawiec-workflow@filipkrawiec$/m);
  assert.match(steps[1], /`protected` or `fallback`/);
  assert.match(steps[1], /not enforced server-side/);
  assert.match(steps[2], /gh pr merge/);
  assert.match(steps[2], /TRUSTED_AUTHORS/);
  assert.match(steps[2], /owner:approved/);
});
