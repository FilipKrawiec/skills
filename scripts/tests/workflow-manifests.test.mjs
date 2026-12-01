import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { syncManifests, validateRepository } from '../../plugins/common/workflow/scripts/manifests.mjs';

const ROOT = resolve(new URL('../..', import.meta.url).pathname);
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'workflow-manifests-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'plugins/common'), { recursive: true });
  cpSync(join(ROOT, 'plugins/common/workflow'), join(root, 'plugins/common/workflow'), { recursive: true });
  return root;
}

test('manifest validator accepts the current repository definitions', () => {
  assert.doesNotThrow(() => validateRepository(ROOT));
});

test('manifest validator detects metadata drift in a package manifest', t => {
  const root = fixture(t);
  const path = join(root, 'plugins/common/workflow/.claude-plugin/plugin.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  manifest.description = `${manifest.description} drift`;
  writeFileSync(path, JSON.stringify(manifest, null, 2));
  assert.throws(() => validateRepository(root), /must match package description/);
});

test('manifest validator rejects broken relative links', t => {
  const root = fixture(t);
  writeFileSync(join(root, 'plugins/common/workflow/skills/review/references/broken.md'), '[missing](no-file.md)');
  assert.throws(() => validateRepository(root), /contains broken relative link/);
});

test('manifest validator accepts only tool-call guard hooks', t => {
  const root = fixture(t);
  const path = join(root, 'plugins/common/workflow/hooks/hooks.json');
  assert.doesNotThrow(() => validateRepository(root));
  writeFileSync(path, JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'cat rules.md' }] }] } }));
  assert.throws(() => validateRepository(root), /may only guard tool calls/);
});

test('manifest validator rejects an invocation or agent preload of a removed skill', t => {
  const root = fixture(t);
  assert.doesNotThrow(() => validateRepository(root));
  const skill = join(root, 'plugins/common/workflow/skills/improve/SKILL.md');
  writeFileSync(skill, readFileSync(skill, 'utf8').replace('# Improve\n', '# Improve\n\nThen invoke `vcs` to hand it off.\n'));
  assert.throws(() => validateRepository(root), /invokes unknown skill 'vcs'/);
  cpSync(join(ROOT, 'plugins/common/workflow/skills/improve/SKILL.md'), skill);
  const agent = join(root, 'plugins/common/workflow/agents/implementer.md');
  writeFileSync(agent, readFileSync(agent, 'utf8').replace('  - tdd\n', '  - tdd\n  - vcs\n'));
  assert.throws(() => validateRepository(root), /preloads unknown skill 'vcs'/);
});

test('sync writes the Claude manifests only and validation rejects a Codex or Antigravity leftover', t => {
  const root = fixture(t);
  const quiet = console.log; console.log = () => {};
  try { syncManifests(root); } finally { console.log = quiet; }
  for (const path of ['plugins/common/workflow/plugin.json', 'plugins/common/workflow/.codex-plugin', '.agents/plugins.json', '.agents/plugins/marketplace.json']) assert.equal(existsSync(join(root, path)), false, path);
  assert.doesNotThrow(() => validateRepository(root));
  mkdirSync(join(root, 'plugins/common/workflow/.codex-plugin'));
  assert.throws(() => validateRepository(root), /package root may hold only/);
});
