import './support/host-stubs.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  gitFailureLine,
} from '../../plugins/common/workflow/scripts/lib/core.mjs';
import { configPath, json, config, run, runCliAsync, fixture, commitFixture, changeConfig, pushRecord, nativeRemote, hookPath, assertNoPush } from './support/workflow-cli-fixture.mjs';

test('a successful push updates the tracking ref for drive', t => {
  const f = fixture(t);
  const remote = nativeRemote(f);
  writeFileSync(join(f.repo, 'new.txt'), 'change');
  assert.equal(f.linkedGit('add', 'new.txt').status, 0);
  assert.equal(f.linkedGit('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'feat: change').status, 0);
  const head = f.linkedGit('rev-parse', 'HEAD').stdout.trim();
  const result = f.cliRun('push');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(run(f.env.REAL_GIT, ['--git-dir', remote, 'rev-parse', 'refs/heads/feature/test']).stdout.trim(), head);
  assert.equal(f.linkedGit('rev-parse', 'refs/remotes/origin/feature/test').stdout.trim(), head);
  assert.equal(f.linkedGit('log', '--oneline', 'HEAD', '--not', '--remotes').stdout.trim(), '');
});

test('push preserves a tracking ref changed concurrently', t => {
  const f = fixture(t);
  const remote = nativeRemote(f);
  writeFileSync(join(f.repo, 'new.txt'), 'change');
  assert.equal(f.linkedGit('add', 'new.txt').status, 0);
  assert.equal(f.linkedGit('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'feat: change').status, 0);
  const head = f.linkedGit('rev-parse', 'HEAD').stdout.trim();
  const hook = hookPath(f);
  writeFileSync(hook, '#!/bin/sh\n"$REAL_GIT" update-ref refs/remotes/origin/feature/test "$REMOTE_BASE_SHA"\n');
  chmodSync(hook, 0o755);
  const result = f.cliRun('push');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Push succeeded, but the tracking ref changed/);
  assert.equal(f.linkedGit('rev-parse', 'refs/remotes/origin/feature/test').stdout.trim(), f.env.REMOTE_BASE_SHA);
  assert.equal(run(f.env.REAL_GIT, ['--git-dir', remote, 'rev-parse', 'refs/heads/feature/test']).stdout.trim(), head);
});

test('push ignores uncommitted identity configuration', t => {
  const f = fixture(t);
  writeFileSync(join(f.repo, configPath), json(config({ repo: 'acme/app', implementer: 'reviewer', reviewer: 'builder', owner: 'owner' })));
  const result = f.cliRun('push');
  assert.equal(result.status, 0, result.stderr); assert.equal(JSON.parse(result.stdout).actor, 'builder');
});

test('push ignores replacement refs for base roles', t => {
  const f = fixture(t); const original = f.linkedGit('rev-parse', 'HEAD').stdout.trim();
  writeFileSync(join(f.repo, configPath), json(config({ repo: 'acme/app', implementer: 'reviewer', reviewer: 'builder', owner: 'owner' })));
  f.linkedGit('add', configPath); f.linkedGit('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'replacement');
  const replacement = f.linkedGit('rev-parse', 'HEAD').stdout.trim();
  f.linkedGit('reset', '--hard', '-q', original); f.linkedGit('replace', original, replacement);
  const result = f.cliRun('push');
  assert.equal(result.status, 0, result.stderr); assert.equal(JSON.parse(result.stdout).actor, 'builder');
});

test('push refuses owner as implementer', t => {
  const f = fixture(t); changeConfig(f, { repo: 'acme/app', implementer: 'owner', reviewer: 'reviewer', owner: 'owner' });
  assert.notEqual(f.cliRun('push').status, 0); assertNoPush(f);
});

test('repo, base, owner and reviewer are derived from origin, CODEOWNERS and the config', t => {
  const f = fixture(t);
  const result = f.cliRun('push');
  assert.equal(result.status, 0, result.stderr); assert.equal(JSON.parse(result.stdout).repository, 'acme/app');
});

test('push refuses when auto-merge is enabled', t => {
  const f = fixture(t); f.env.AUTO_MERGE = '1';
  assert.notEqual(f.cliRun('push').status, 0); assertNoPush(f);
});

test('stale base configuration is rejected', t => {
  const f = fixture(t); f.env.REMOTE_BASE_SHA = 'f'.repeat(40);
  assert.notEqual(f.cliRun('push').status, 0); assertNoPush(f);
});

test('push ignores inherited GitHub actor and host', t => {
  const f = fixture(t); f.env.GH_TOKEN = 'WRONG_REVIEWER_TOKEN'; f.env.GH_HOST = 'invalid.example';
  const result = f.cliRun('push');
  assert.equal(result.status, 0, result.stderr); assert.equal(pushRecord(f).secret, 'SECRET_TOKEN');
  assert.ok(!`${result.stdout}${result.stderr}`.includes('WRONG_REVIEWER_TOKEN'));
});

test('push isolates URL-scoped credential helpers', t => {
  const f = fixture(t); const marker = join(f.root, 'helper-ran');
  f.linkedGit('config', 'credential.https://github.com.helper', `!touch ${marker}`);
  const result = f.cliRun('push');
  assert.equal(result.status, 0, result.stderr); assert.equal(existsSync(marker), false); assert.equal(pushRecord(f).secret, 'SECRET_TOKEN');
});

test('push refuses sending token to a non-GitHub host', async t => {
  const f = fixture(t); const received = [];
  const server = createServer((request, response) => {
    received.push(request.headers.authorization || null);
    response.statusCode = received.at(-1) ? 403 : 401;
    response.setHeader('Connection', 'close');
    if (!received.at(-1)) response.setHeader('WWW-Authenticate', 'Basic realm="fixture"');
    response.end();
  });
  try { await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); }); }
  catch (error) { if (error.code === 'EPERM') { t.skip('sandbox denies localhost sockets; hosted CI runs this credential-boundary fixture'); return; } throw error; }
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const marker = join(f.root, 'unsafe-helper'); const helper = `!touch ${marker}; echo username=reviewer; echo password=WRONG`;
  f.linkedGit('config', 'credential.https://github.com.helper', helper);
  f.linkedGit('config', 'credential.https://github.com/acme/app.git.helper', helper);
  f.env.TEST_PUSH_URL = `http://127.0.0.1:${server.address().port}/acme/app.git`;
  const result = await runCliAsync(f, 'push');
  assert.notEqual(result.status, 0); assert.equal(result.timedOut, false); assert.equal(existsSync(marker), false);
  const leaked = `Basic ${Buffer.from('x-access-token:SECRET_TOKEN').toString('base64')}`;
  assert.ok(!received.includes(leaked)); assert.ok(!`${result.stdout}${result.stderr}`.includes('SECRET_TOKEN'));
});

test('push refuses scoped authorization headers', t => {
  const f = fixture(t); f.linkedGit('config', 'http.https://github.com/.extraheader', 'Authorization: secret');
  const result = f.cliRun('push');
  assert.notEqual(result.status, 0); assertNoPush(f); assert.ok(!result.stderr.includes('Authorization: secret'));
});

test('installed hooks run normally without receiving credential environment', t => {
  const f = fixture(t); const remote = nativeRemote(f); const hook = hookPath(f);
  f.env.HOOK_RECORD = join(f.root, 'hook.json');
  writeFileSync(hook, `#!/bin/sh
case "$GH_TOKEN$GITHUB_TOKEN$WORKFLOW_CREDENTIAL_SOCKET" in "") token=false;; *) token=true;; esac
printf '{"token":%s}\\n' "$token" > "$HOOK_RECORD"
`); chmodSync(hook, 0o755);
  const result = f.cliRun('push');
  assert.equal(result.status, 0, result.stderr); assert.equal(JSON.parse(readFileSync(f.env.HOOK_RECORD, 'utf8')).token, false);
  assert.equal(run(f.env.REAL_GIT, ['--git-dir', remote, 'rev-parse', 'refs/heads/feature/test']).stdout.trim(), f.env.REMOTE_BASE_SHA);
});

test('installed hook failure stops push', t => {
  const f = fixture(t); const remote = nativeRemote(f); const hook = hookPath(f);
  writeFileSync(hook, `#!/bin/sh
exit 13
`); chmodSync(hook, 0o755);
  assert.notEqual(f.cliRun('push').status, 0);
  assert.notEqual(run(f.env.REAL_GIT, ['--git-dir', remote, 'rev-parse', '--verify', 'refs/heads/feature/test']).status, 0);
});

test('installed hooks run with SSH origin', t => {
  const f = fixture(t); const remote = nativeRemote(f); const hook = hookPath(f);
  f.linkedGit('remote', 'set-url', 'origin', 'git@github.com:acme/app.git');
  f.env.HOOK_RECORD = join(f.root, 'hook.txt'); writeFileSync(hook, `#!/bin/sh
printf ran > "$HOOK_RECORD"
`); chmodSync(hook, 0o755);
  const result = f.cliRun('push');
  assert.equal(result.status, 0, result.stderr); assert.equal(readFileSync(f.env.HOOK_RECORD, 'utf8'), 'ran');
  assert.equal(run(f.env.REAL_GIT, ['--git-dir', remote, 'rev-parse', 'refs/heads/feature/test']).stdout.trim(), f.env.REMOTE_BASE_SHA);
});

test('push failure reports safe classification without diagnostics', t => {
  const f = fixture(t); f.env.TEST_PUSH_FAILURE = '1'; f.env.FAKE_PUSH_STDERR = 'rejected non-fast-forward SECRET_TOKEN private-detail';
  const result = f.cliRun('push');
  assert.match(result.stderr, /remote branch changed or is ahead/); assert.ok(!result.stderr.includes('SECRET_TOKEN')); assert.ok(!result.stderr.includes('private-detail'));
});

function commitLinked(f, message) {
  assert.equal(f.linkedGit('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--allow-empty', '-qm', message).status, 0);
  return f.linkedGit('rev-parse', 'HEAD').stdout.trim();
}

test('push names a rewritten local head when the fetched branch tip left local history', t => {
  const f = fixture(t); f.env.TEST_PUSH_FAILURE = '1'; f.env.FAKE_PUSH_STDERR = 'rejected non-fast-forward SECRET_TOKEN private-detail';
  const pushed = commitLinked(f, 'pushed');
  f.linkedGit('update-ref', 'refs/remotes/origin/feature/test', pushed);
  f.linkedGit('reset', '--hard', '-q', 'HEAD~1'); commitLinked(f, 'rebased');
  const result = f.cliRun('push');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /local history was rewritten/); assert.match(result.stderr, /git merge --no-ff --no-commit origin\/main/);
  assert.doesNotMatch(result.stderr, /remote branch changed/);
  assert.ok(!result.stderr.includes('SECRET_TOKEN')); assert.ok(!result.stderr.includes('private-detail'));
});

test('push still reports a moved remote when the fetched branch tip was never local', t => {
  const f = fixture(t); f.env.TEST_PUSH_FAILURE = '1'; f.env.FAKE_PUSH_STDERR = 'rejected non-fast-forward';
  const tree = f.linkedGit('rev-parse', 'HEAD^{tree}').stdout.trim();
  const moved = run(f.env.REAL_GIT, ['-c', 'user.name=Other', '-c', 'user.email=other@example.test', 'commit-tree', tree, '-p', 'HEAD', '-m', 'remote'], { cwd: f.repo }).stdout.trim();
  f.linkedGit('update-ref', 'refs/remotes/origin/feature/test', moved);
  commitLinked(f, 'local');
  const result = f.cliRun('push');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /remote branch changed or is ahead/); assert.doesNotMatch(result.stderr, /rewritten/);
});

test('push reports a moved remote on fetch first even when a stale tracking ref left local history', t => {
  const f = fixture(t); f.env.TEST_PUSH_FAILURE = '1'; f.env.FAKE_PUSH_STDERR = '! [rejected] (fetch first)';
  const pushed = commitLinked(f, 'pushed');
  f.linkedGit('update-ref', 'refs/remotes/origin/feature/test', pushed);
  f.linkedGit('reset', '--hard', '-q', 'HEAD~1'); commitLinked(f, 'rebased');
  const result = f.cliRun('push');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /remote branch changed or is ahead/); assert.doesNotMatch(result.stderr, /rewritten/);
});

test('review context reports identical tree and unresolved threads', t => {
  const f = fixture(t); const base = f.linkedGit('rev-parse', 'HEAD').stdout.trim();
  f.linkedGit('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--allow-empty', '-qm', 'same tree');
  const head = f.linkedGit('rev-parse', 'HEAD').stdout.trim(); f.env.BASE_SHA = base; f.env.HEAD_SHA = head;
  const result = f.cliRun('review-context', '--pr', '1', '--previous', base, '--previous-base', base, '--issue', '1');
  assert.equal(result.status, 0, result.stderr); const data = JSON.parse(result.stdout);
  assert.equal(data.comparison.identicalTree, true); assert.equal(data.comparison.identicalBaseTree, true); assert.equal(data.comparison.treesUnchanged, true);
  assert.equal(data.reviewThreads[0].isResolved, false); assert.match(data.issue.decisions[0].body, /Decision:/); assert.equal(data.issue.decisionsMayBeIncomplete, true);
});

test('identical head without prior base is not carryable evidence', t => {
  const f = fixture(t); const head = f.linkedGit('rev-parse', 'HEAD').stdout.trim(); f.env.BASE_SHA = head; f.env.HEAD_SHA = head;
  const result = f.cliRun('review-context', '--pr', '1', '--previous', head);
  assert.equal(result.status, 0, result.stderr); assert.equal(JSON.parse(result.stdout).comparison.treesUnchanged, false);
});

test('changed base tree is not carryable evidence', t => {
  const f = fixture(t); const previous = f.linkedGit('rev-parse', 'HEAD').stdout.trim();
  writeFileSync(join(f.repo, 'new-file'), 'change'); f.linkedGit('add', 'new-file');
  f.linkedGit('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'change');
  const base = f.linkedGit('rev-parse', 'HEAD').stdout.trim(); f.env.BASE_SHA = base; f.env.HEAD_SHA = previous;
  const result = f.cliRun('review-context', '--pr', '1', '--previous', previous, '--previous-base', previous);
  assert.equal(result.status, 0, result.stderr); const data = JSON.parse(result.stdout).comparison;
  assert.equal(data.identicalTree, true); assert.equal(data.identicalBaseTree, false); assert.equal(data.treesUnchanged, false);
});

test('review context works without workflow config', t => {
  const f = fixture(t); f.linkedGit('rm', '-q', configPath);
  f.linkedGit('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'no config');
  f.linkedGit('update-ref', 'refs/remotes/origin/main', 'HEAD'); const head = f.linkedGit('rev-parse', 'HEAD').stdout.trim();
  f.env.BASE_SHA = head; f.env.HEAD_SHA = head;
  const result = f.cliRun('review-context', '--pr', '1');
  assert.equal(result.status, 0, result.stderr); const data = JSON.parse(result.stdout);
  assert.equal(data.headRefOid, head); assert.equal(data.baseConfigurationAvailable, false);
});

test('push without base roles fails closed', t => {
  const f = fixture(t); f.linkedGit('rm', '-q', configPath);
  f.linkedGit('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'no config');
  f.linkedGit('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const result = f.cliRun('push');
  assert.notEqual(result.status, 0); assert.match(result.stderr, /identities\.implementer/); assertNoPush(f);
});

test('push requires configured Reviewer even when CODEOWNERS names one', t => {
  const f = fixture(t);
  writeFileSync(join(f.main, configPath), json({ version: 1, identities: { implementer: 'builder', owner: 'owner' } }));
  assert.equal(f.git('add', configPath).status, 0);
  commitFixture(f, f.main);
  f.env.REMOTE_BASE_SHA = f.git('rev-parse', 'HEAD').stdout.trim();
  const result = f.cliRun('push');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /identities\.implementer and identities\.reviewer/);
  assertNoPush(f);
});

test('push rejects a malformed configured Reviewer clearly', t => {
  const f = fixture(t);
  writeFileSync(join(f.main, configPath), json({ version: 1, identities: { implementer: 'builder', reviewer: 42, owner: 'owner' } }));
  assert.equal(f.git('add', configPath).status, 0);
  commitFixture(f, f.main);
  f.env.REMOTE_BASE_SHA = f.git('rev-parse', 'HEAD').stdout.trim();
  const result = f.cliRun('push');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /identities\.reviewer must be a GitHub login/);
  assertNoPush(f);
});

test('push failure reports a safe class and exit', t => {
  const f = fixture(t); f.env.TEST_PUSH_FAILURE = '1';
  const result = f.cliRun('push');
  assert.match(result.stderr, /exit 1/); assert.match(result.stderr, /unclassified Git failure/); assert.ok(!result.stderr.includes('SECRET_TOKEN'));
});

test('remote destination mismatch is rejected', t => {
  const f = fixture(t); f.linkedGit('remote', 'set-url', 'origin', 'https://github.com/other/project.git');
  assert.notEqual(f.cliRun('push').status, 0); assertNoPush(f);
});

test('commit names unmerged paths a merge commit leaves out', t => {
  const f = fixture(t);
  const g = (...args) => run(f.env.REAL_GIT, ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args], { cwd: f.repo });
  writeFileSync(join(f.repo, 'song.txt'), 'base');
  assert.equal(g('add', 'song.txt').status, 0); assert.equal(g('commit', '-qm', 'base').status, 0);
  assert.equal(g('checkout', '-qb', 'other').status, 0);
  writeFileSync(join(f.repo, 'song.txt'), 'theirs'); assert.equal(g('commit', '-qam', 'theirs').status, 0);
  assert.equal(g('checkout', '-q', 'feature/test').status, 0);
  writeFileSync(join(f.repo, 'song.txt'), 'ours'); assert.equal(g('commit', '-qam', 'ours').status, 0);
  assert.notEqual(g('merge', '--no-commit', 'other').status, 0);
  writeFileSync(join(f.repo, 'song.txt'), 'resolved');
  const result = f.cliRun('commit', '--message', 'chore: merge other');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Unmerged paths remain: song\.txt; pass each resolved path after --/);
  const resolved = f.cliRun('commit', '--message', 'chore: merge other', '--', './song.txt');
  assert.equal(resolved.status, 0, resolved.stderr);
  assert.equal(f.linkedGit('show', '-s', '--format=%p', 'HEAD').stdout.trim().split(' ').length, 2);
  assert.notEqual(g('rev-parse', '-q', '--verify', 'MERGE_HEAD').status, 0);
});

test('a commit failure reports git\'s first line without credentials', () => {
  assert.equal(gitFailureLine('\nerror: cannot push https://x:ghp_abc123@github.com/a/b token github_pat_Z9_y\nhint: more'), 'error: cannot push https://[redacted]@github.com/a/b token [redacted]');
  assert.equal(gitFailureLine(''), '');
});

test('push refuses an organization repository whose CODEOWNERS names only the Reviewer', t => {
  const f = fixture(t);
  writeFileSync(join(f.main, '.github', 'CODEOWNERS'), '* @reviewer\n');
  writeFileSync(join(f.main, configPath), json(config({ repo: 'acme/app', implementer: 'builder', reviewer: 'reviewer', owner: null })));
  assert.equal(f.git('add', configPath, '.github/CODEOWNERS').status, 0);
  commitFixture(f, f.main);
  f.env.REMOTE_BASE_SHA = f.git('rev-parse', 'HEAD').stdout.trim();
  const result = f.cliRun('push');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /identities\.owner/);
  assertNoPush(f);
});

// A cloud session delivers as its own account through its own credential path: the owner may be the delivery actor.
const cloudFixture = t => {
  const f = fixture(t);
  Object.assign(f.env, { CLAUDE_CODE_REMOTE: 'true', GH_TOKEN: 'SECRET_TOKEN', FAKE_ACTOR: 'owner' });
  return f;
};

test('in a cloud session commit and push run as the session account, which may be the owner', t => {
  const f = cloudFixture(t);
  const remote = nativeRemote(f);
  writeFileSync(join(f.repo, 'new.txt'), 'change');
  const committed = f.cliRun('commit', '--message', 'feat: cloud change', '--', 'new.txt');
  assert.equal(committed.status, 0, committed.stderr);
  assert.equal(f.linkedGit('show', '-s', '--format=%an <%ae>|%cn <%ce>', 'HEAD').stdout.trim(), 'owner <4242+owner@users.noreply.github.com>|owner <4242+owner@users.noreply.github.com>');
  const head = f.linkedGit('rev-parse', 'HEAD').stdout.trim();
  const pushed = f.cliRun('push');
  assert.equal(pushed.status, 0, pushed.stderr);
  assert.equal(JSON.parse(pushed.stdout).actor, 'owner');
  assert.equal(run(f.env.REAL_GIT, ['--git-dir', remote, 'rev-parse', 'refs/heads/feature/test']).stdout.trim(), head);
  assert.equal(f.linkedGit('rev-parse', 'refs/remotes/origin/feature/test').stdout.trim(), head);
});

test('in a cloud session the delivery actor is never the Reviewer', t => {
  const f = cloudFixture(t);
  f.env.FAKE_ACTOR = 'reviewer';
  nativeRemote(f);
  const result = f.cliRun('push');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Reviewer/);
  assertNoPush(f);
});
