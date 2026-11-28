import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { blockedGitSubcommand } from '../../plugins/common/workflow/scripts/git-guard.mjs';

const guard = resolve(new URL('../../plugins/common/workflow/scripts/git-guard.mjs', import.meta.url).pathname);

test('git guard finds plain commits and pushes in compound commands', () => {
  for (const command of ['git commit -m x', 'git -C repo -c user.name=x commit -am y', 'cd a && git push -u origin b', 'GIT_AUTHOR_NAME=x git commit', 'env git push', '/usr/bin/git push --force-with-lease', 'git add . ; git commit -q -F - <<EOF', 'git merge origin/main', 'git merge --continue']) {
    assert.ok(blockedGitSubcommand(command), command);
  }
  for (const command of ['git status', 'git log --grep commit', 'git merge --no-commit origin/main', 'git merge --abort', 'git merge --ff-only origin/main', 'node workflow.mjs commit --message x -- a', 'echo git push', 'gh pr create']) {
    assert.equal(blockedGitSubcommand(command), null, command);
  }
});

function runGuard(cwd, command) {
  return spawnSync(process.execPath, [guard], { input: JSON.stringify({ cwd, tool_input: { command } }), encoding: 'utf8' });
}

test('git guard blocks plain commits only in repositories with workflow config', t => {
  const root = mkdtempSync(join(tmpdir(), 'git-guard-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ['governed', 'plain']) assert.equal(spawnSync('git', ['init', '-q', join(root, name)]).status, 0);
  mkdirSync(join(root, 'governed', '.agents'));
  writeFileSync(join(root, 'governed', '.agents', 'config.json'), '{}');
  const blocked = runGuard(join(root, 'governed'), 'git commit -m x');
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /workflow\.mjs commit/);
  assert.equal(runGuard(join(root, 'governed'), 'git status').status, 0);
  assert.equal(runGuard(join(root, 'plain'), 'git push').status, 0);
  assert.match(runGuard(join(root, 'governed'), 'git merge origin/main').stderr, /merge --no-ff --no-commit/);
  assert.equal(spawnSync(process.execPath, [guard], { input: 'null', encoding: 'utf8' }).status, 0);
  assert.equal(runGuard(join(root, 'governed'), `cd ${join(root, 'plain')} && git commit -m x`).status, 0);
  assert.equal(runGuard(join(root, 'governed'), 'git -C ../plain push').status, 0);
  assert.equal(runGuard(join(root, 'plain'), 'cd ../governed && git commit -m x').status, 2);
  assert.equal(runGuard(join(root, 'plain'), `git -C ${join(root, 'governed')} push`).status, 2);
  assert.equal(runGuard(join(root, 'plain'), 'cd "$TARGET" && git push').status, 0);
  const spaced = join(root, 'governed repo');
  assert.equal(spawnSync('git', ['init', '-q', spaced]).status, 0);
  mkdirSync(join(spaced, '.agents'));
  writeFileSync(join(spaced, '.agents', 'config.json'), '{}');
  for (const command of [`cd "${spaced}" && git commit -m x`, `git -C '${spaced}' commit -m x`, 'cd /nonexistent; git commit -m x', 'cd -P . && git commit -m x', 'cd - && git push']) {
    assert.equal(runGuard(spaced, command).status, 2, command);
  }
  assert.equal(runGuard(join(root, 'plain'), `cd "${spaced}" && git commit -m x`).status, 2);
});

test('git guard allows plain commit, push and merge in a cloud session and still blocks them on the Mac', t => {
  const root = mkdtempSync(join(tmpdir(), 'git-guard-cloud-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(spawnSync('git', ['init', '-q', join(root, 'governed')]).status, 0);
  mkdirSync(join(root, 'governed', '.agents'));
  writeFileSync(join(root, 'governed', '.agents', 'config.json'), '{}');
  const cloud = { ...process.env, CLAUDE_CODE_REMOTE: 'true' };
  const mac = { ...process.env, CLAUDE_CODE_REMOTE: '' };
  const guarded = (env, command) => spawnSync(process.execPath, [guard], { input: JSON.stringify({ cwd: join(root, 'governed'), tool_input: { command } }), encoding: 'utf8', env }).status;
  for (const command of ['git commit -m x', 'git push -u origin b', 'git merge origin/main']) {
    assert.equal(guarded(cloud, command), 0, `cloud ${command}`);
    assert.equal(guarded(mac, command), 2, `mac ${command}`);
  }
  assert.equal(blockedGitSubcommand('git commit -m x', join(root, 'governed'), () => true, { CLAUDE_CODE_REMOTE: 'true' }), null);
  assert.equal(blockedGitSubcommand('git commit -m x', join(root, 'governed'), () => true, {}), 'commit');
});
