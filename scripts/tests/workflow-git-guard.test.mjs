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

// A checkout the workflow governs: .agents/config.json is committed on the base ref (origin/HEAD), as core.config reads it.
function configureBase(dir, { config = true } = {}) {
  mkdirSync(join(dir, '.agents'), { recursive: true });
  writeFileSync(join(dir, '.agents', 'config.json'), '{}');
  const git = (...args) => assert.equal(spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).status, 0, args.join(' '));
  if (config) git('add', '.agents/config.json');
  git('commit', '-q', '--allow-empty', '-m', 'base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
}

function runGuard(cwd, command) {
  return spawnSync(process.execPath, [guard], { input: JSON.stringify({ cwd, tool_input: { command } }), encoding: 'utf8' });
}

test('git guard blocks plain commits only in repositories with workflow config', t => {
  const root = mkdtempSync(join(tmpdir(), 'git-guard-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ['governed', 'plain']) assert.equal(spawnSync('git', ['init', '-q', join(root, name)]).status, 0);
  configureBase(join(root, 'governed'));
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
  configureBase(spaced);
  for (const command of [`cd "${spaced}" && git commit -m x`, `git -C '${spaced}' commit -m x`, 'cd /nonexistent; git commit -m x', 'cd -P . && git commit -m x', 'cd - && git push']) {
    assert.equal(runGuard(spaced, command).status, 2, command);
  }
  assert.equal(runGuard(join(root, 'plain'), `cd "${spaced}" && git commit -m x`).status, 2);
});

test('git guard allows plain commit, push and merge in a cloud session and still blocks them on the Mac', t => {
  const root = mkdtempSync(join(tmpdir(), 'git-guard-cloud-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(spawnSync('git', ['init', '-q', join(root, 'governed')]).status, 0);
  configureBase(join(root, 'governed'));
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

test('git guard governs a checkout only once its base ref holds .agents/config.json', t => {
  const root = mkdtempSync(join(tmpdir(), 'git-guard-bootstrap-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  assert.equal(spawnSync('git', ['init', '-q', repo]).status, 0);
  // Before bootstrap: the base has no config, so a config file in the working tree (the bootstrap branch) does not govern it.
  configureBase(repo, { config: false });
  for (const command of ['git commit -m x', 'git push', 'git merge origin/main']) assert.equal(runGuard(repo, command).status, 0, `ungoverned: ${command}`);
  // A checkout with no origin/HEAD at all is not governed either.
  const lone = join(root, 'lone');
  assert.equal(spawnSync('git', ['init', '-q', lone]).status, 0);
  mkdirSync(join(lone, '.agents'));
  writeFileSync(join(lone, '.agents', 'config.json'), '{}');
  assert.equal(runGuard(lone, 'git commit -m x').status, 0);
  // After the bootstrap pull request merges, the base holds the config and governance is unchanged.
  const merged = join(root, 'merged');
  assert.equal(spawnSync('git', ['init', '-q', merged]).status, 0);
  configureBase(merged);
  assert.equal(runGuard(merged, 'git commit -m x').status, 2);
  assert.equal(runGuard(merged, 'git push').status, 2);
});
