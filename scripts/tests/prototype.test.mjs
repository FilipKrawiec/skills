import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { check } from '../../plugins/common/workflow/hooks/prototype.mjs';

const HOOK = resolve('plugins/common/workflow/hooks/prototype.mjs');

function scratch(t, branch) {
  const dir = mkdtempSync(join(tmpdir(), 'prototype-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', '-b', branch], { cwd: dir });
  mkdirSync(join(dir, 'app'));
  mkdirSync(join(dir, '.agents'));
  const send = (input, cwd = dir) => spawnSync('node', [HOOK], { input: JSON.stringify({ cwd, ...input }), encoding: 'utf8' });
  return { dir, send, bash: (command, cwd) => send({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }, cwd) };
}

test('a prototype runs no tests, and the refusal says how the owner can have them', t => {
  const s = scratch(t, 'proto/home');
  const refused = s.bash('cd app && flutter test test/home_test.dart');
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /`flutter test` is not run on a prototype.*OWNER_ASKED=1/s);
  assert.equal(s.bash('OWNER_ASKED=1 flutter test test/home_test.dart').status, 0);
  assert.equal(s.bash('flutter run -d phone').status, 0);
});

test('any other branch runs what it likes, also when the session stands in the prototype', t => {
  const work = scratch(t, 'fix/title'), proto = scratch(t, 'proto/home');
  assert.equal(work.bash('flutter test').status, 0);
  assert.equal(proto.bash(`cd ${work.dir} && flutter test`).status, 0);
  assert.equal(proto.bash(`R=${work.dir}; cd $R\n(cd app; flutter test)`).status, 0);
  assert.equal(work.bash(`cd "${proto.dir}" && flutter test`).status, 2);
});

test('a project names its own checks', t => {
  const s = scratch(t, 'proto/home');
  assert.equal(s.bash('just quick').status, 0);
  writeFileSync(join(s.dir, '.agents/prototype-checks'), '# ours\njust quick  # static checks\n');
  assert.equal(s.bash('just quick test/a').status, 2);
  assert.equal(s.bash('just quicken').status, 0);
});

test('a check is found where the shell would run it', () => {
  for (const command of ['flutter test', 'cp a b; (cd x && flutter test b)', 'timeout 300 flutter test a', 'CI=1 npm test', 'npm run test:unit', 'npx vitest run',
    'node --test a.mjs', 'python3 -m pytest -q', 'go test ./...', './gradlew check', 'xcodebuild -scheme App test', 'bash -c "flutter test a"',
    'for f in a b; do flutter test $f; done', 'out=$(flutter test a)', '~/tools/flutter/bin/flutter test a', 'just verify', "(cd a && perl -e 'alarm 100; exec @ARGV' flutter test b)"]) assert.ok(check(command), command);
});

test('tests started through a script are found, on disk or written by the same command', t => {
  const s = scratch(t, 'proto/home');
  writeFileSync(join(s.dir, 'sweep.sh'), 'cd app\n(cd shared && flutter test --no-pub $H > home.log 2>&1) &\nwait\n');
  writeFileSync(join(s.dir, 'shots.sh'), 'xcrun simctl io booted screenshot a.png # not flutter test\n');
  for (const command of [`S=${s.dir}; time $S/sweep.sh`, `S=${s.dir}; (dart analyze lib | tail -5)& (zsh $S/sweep.sh 2>&1 | tail -20)& wait`, './sweep.sh',
    "cat > new.sh <<'E'\n(cd app && perl -e 'alarm 75; exec @ARGV' flutter test a)\nE\nbash new.sh"]) {
    const refused = s.bash(command);
    assert.equal(refused.status, 2, command);
    assert.match(refused.stderr, /`flutter test` in `.*sh`/);
  }
  for (const command of ['cat sweep.sh', 'sed -n 1,80p sweep.sh', 'chmod +x sweep.sh', 'bash shots.sh', 'bash missing.sh', 'OWNER_ASKED=1 bash sweep.sh']) assert.equal(s.bash(command).status, 0, command);
});

test('naming a test runs none', () => {
  for (const command of ['git add test/a_test.dart', 'grep -rn "flutter test" docs', "git commit -m 'flutter test'", 'rm test/a', 'cat > a <<EOF\nflutter test\nEOF\nls',
    'dart format test', 'make checkout', 'npm run build', 'flutter analyze', 'git log -- test', 'pgrep -fl "just verify"',
    'grep -n A a_test.dart test/b_test.dart', 'git push origin HEAD:refs/heads/proto/home']) assert.equal(check(command), null, command);
});

test('after a compaction a prototype hears its rules again in the skill\'s words, and no other branch does', t => {
  const compact = { hook_event_name: 'SessionStart', source: 'compact' };
  const said = scratch(t, 'proto/home').send(compact);
  assert.equal(said.status, 0);
  assert.match(said.stdout, /Only what was asked[^]*No tests and no checks, of any kind/);
  assert.doesNotMatch(said.stdout, /The owner ends it/);
  assert.match(scratch(t, 'proto/live-dial').send(compact).stdout, /is a live session[^]*No tests and no checks, of any kind[^]*The owner ends it/);
  assert.equal(scratch(t, 'work').send(compact).stdout, '');
});

test('a session that ends on a prototype puts its card back, and any other branch asks GitHub nothing', async t => {
  const asked = async branch => {
    const s = scratch(t, branch), log = join(s.dir, 'log');
    writeFileSync(join(s.dir, 'gh'), `#!/bin/sh\necho asked >> "${log}"\n`, { mode: 0o755 });
    execFileSync('git', ['config', `branch.${branch}.issue`, '3'], { cwd: s.dir });
    const path = process.env.PATH; process.env.PATH = `${s.dir}:${path}`;
    s.send({ hook_event_name: 'SessionEnd' }); process.env.PATH = path;
    for (let i = 0; i < (branch.startsWith('proto/') ? 100 : 10) && !existsSync(log); i++) await new Promise(done => setTimeout(done, 50));
    return existsSync(log);
  };
  assert.equal(await asked('proto/home'), true);
  assert.equal(await asked('work'), false);
});

test('input it cannot read blocks nothing', () => {
  assert.equal(spawnSync('node', [HOOK], { input: 'x', encoding: 'utf8' }).status, 0);
});
