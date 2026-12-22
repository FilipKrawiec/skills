import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const GATE = resolve('plugins/common/workflow/hooks/issue-gate.mjs');

// A gated repository on branch `work`, and a `gh` answering from `state`, logging its project calls.
function scratch(t, state = {}, { gated = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'issue-gate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'repo'), bin = join(dir, 'bin'), log = join(dir, 'log');
  mkdirSync(join(repo, '.agents'), { recursive: true }); mkdirSync(bin); writeFileSync(log, '');
  const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'work');
  if (gated) writeFileSync(join(repo, '.agents/issue-gate'), '');
  writeFileSync(join(repo, '.gitignore'), 'ignored.txt\n');
  const s = { state: 'OPEN', board: '7 o', items: [{}], ...state };
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
const a = process.argv.slice(2), s = ${JSON.stringify(s)};
if (a[0] === 'project' && s.cardFails) process.exit(1);
else if (a[0] === 'project') require('fs').appendFileSync(${JSON.stringify(log)}, a.join(' ') + '\\n');
else if (a[0] === 'repo') console.log(s.board);
else if (s.fails || (a[0] === 'pr' && !s.pr)) process.exit(1);
else if (a[0] === 'pr') console.log(s.pr);
else console.log(JSON.stringify({ state: s.state, url: s.url ?? 'https://github.com/o/r/issues/3', projectItems: s.items }));
`);
  chmodSync(join(bin, 'gh'), 0o755);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  const hook = (tool_name, tool_input) => spawnSync('node', [GATE], { cwd: repo, env, input: JSON.stringify({ tool_name, tool_input, cwd: repo }), encoding: 'utf8' });
  const start = n => spawnSync('node', [GATE, 'start', n], { cwd: repo, env, encoding: 'utf8' });
  const edit = (path = 'a.txt') => hook('Edit', { file_path: join(repo, path) }).status;
  const pr = command => hook('Bash', { command }).status;
  return { repo, git, hook, start, edit, pr, log: () => readFileSync(log, 'utf8') };
}

test('an edit on a branch with no issue is refused; `start` records the issue, moves its card and lets it through', t => {
  const s = scratch(t);
  assert.equal(s.edit(), 2);
  assert.equal(s.edit('new/dir/a.txt'), 2);
  assert.equal(s.start('12').status, 0);
  assert.equal(s.git('config', 'branch.work.issue'), '12');
  assert.match(s.log(), /item-add 7 --owner o[^]*item-edit 7 .*--value In progress/);
  assert.equal(s.edit(), 0);
});

test('a closed issue starts nothing', t => {
  const s = scratch(t, { state: 'CLOSED' });
  assert.equal(s.start('12').status, 2);
  assert.equal(s.edit(), 2);
});

test('ignored files and repositories without the marker are left alone', t => {
  assert.equal(scratch(t).edit('ignored.txt'), 0);
  const open = scratch(t, {}, { gated: false });
  assert.equal(open.edit(), 0);
  assert.equal(open.pr('gh pr create --fill'), 0);
});

test('a PR whose body closes no issue is refused', t => {
  const s = scratch(t);
  assert.equal(s.pr('gh pr create --draft --fill'), 2);
  assert.equal(s.pr('git push && GH_TOKEN=x gh pr create --body "Part of #3"'), 2);
  assert.equal(s.hook('mcp__github__create_pull_request', { body: 'none' }).status, 2);
  assert.equal(s.pr('gh pr create --body "Closes #3"'), 0);
  writeFileSync(join(s.repo, 'body.md'), 'Fixes #3\n');
  assert.equal(s.pr('gh pr create --body-file body.md'), 0);
  assert.equal(s.pr('grep -r "gh pr create" .'), 0);
});

test('a PR for an issue that is not on the board is refused; an unreadable issue is not', t => {
  assert.equal(scratch(t, { items: [] }).pr('gh pr create --body "Closes #3"'), 2);
  assert.equal(scratch(t, { fails: true }).pr('gh pr create --body "Closes #3"'), 0);
});

test('`start` records the issue though the card or `gh` fails, never on the default branch or for a PR number', t => {
  for (const state of [{ cardFails: true }, { fails: true }]) {
    const s = scratch(t, state);
    assert.equal(s.start('12').status, 0);
    assert.equal(s.edit(), 0);
  }
  assert.equal(scratch(t, { url: 'https://github.com/o/r/pull/12' }).start('12').status, 2);
  const main = scratch(t);
  main.git('symbolic-ref', 'HEAD', 'refs/heads/main');
  assert.equal(main.start('12').status, 2);
});

test('a branch checked out afresh takes the issue its PR closes', t => {
  const s = scratch(t, { pr: '8' });
  assert.equal(s.edit(), 0);
  assert.equal(s.git('config', 'branch.work.issue'), '8');
});

test('the command is read as the shell would run it', t => {
  const s = scratch(t);
  for (const refused of ['gh pr new --fill', 'gh -R o/r pr create --fill', 'if true; then gh pr create --fill; fi', 'timeout 60 gh pr create --fill']) {
    assert.equal(s.pr(refused), 2, refused);
  }
  writeFileSync(join(s.repo, 'b b.md'), 'Closes #3\n');
  for (const allowed of ['gh pr comment 5 --body "usage (gh pr create) fails"', 'echo "a | gh pr create"',
    'git commit -F msg.txt && gh pr create --body-file "b b.md"', 'gh pr create --body-file "$B"',
    'gh pr create --body "Closes https://github.com/o/r/issues/3"']) {
    assert.equal(s.pr(allowed), 0, allowed);
  }
});
