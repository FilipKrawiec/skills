import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deliveryWriters, isCloudSession, roleLogins, writer, writerSet } from '../../plugins/common/workflow/scripts/lib/identity.mjs';
import { boardStatusNames } from '../../plugins/common/workflow/scripts/lib/board.mjs';
import { safetyFindings } from '../../plugins/common/workflow/scripts/safety.mjs';

const lanes = { repo: 'acme/app', owner: 'Owner', implementer: 'Builder', reviewer: 'reviewer' };

test('the Mac adapter resolves the implementer account and its trusted marker authors', () => {
  const mac = writer(lanes);
  assert.equal(mac.login, 'Builder');
  assert.equal(mac.adapter, 'mac');
  assert.equal(mac.credentialLogin, 'Builder');
  assert.deepEqual([...deliveryWriters(lanes)], ['builder']);
});

test('the owner-bootstrap adapter borrows the configured owner credential and keeps the implementer login', () => {
  const bootstrap = writer(lanes, { ownerBootstrap: true });
  assert.equal(bootstrap.adapter, 'owner-bootstrap');
  assert.equal(bootstrap.credentialLogin, 'Owner');
  assert.equal(bootstrap.login, 'Builder');
});

test('the owner-bootstrap commit identity is the owner and asks for no implementer token', t => {
  const dir = mkdtempSync(join(tmpdir(), 'identity-gh-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = join(dir, 'asked.log');
  mkdirSync(join(dir, 'bin'));
  // A fake gh: it answers for the owner and records every account asked for.
  writeFileSync(join(dir, 'bin', 'gh'), `#!/bin/sh\necho "$@" >> '${log}'\ncase "$*" in\n  *"auth token"*) echo "token-for-owner" ;;\n  *"users/Owner"*) echo '{"id":77}' ;;\n  *) exit 1 ;;\nesac\n`);
  chmodSync(join(dir, 'bin', 'gh'), 0o755);
  const saved = process.env.PATH;
  process.env.PATH = `${join(dir, 'bin')}${delimiter}${saved}`;
  t.after(() => { process.env.PATH = saved; });
  const env = writer(lanes, { ownerBootstrap: true }).commitEnv(dir);
  assert.equal(env.GIT_AUTHOR_NAME, 'Owner');
  assert.equal(env.GIT_COMMITTER_EMAIL, '77+Owner@users.noreply.github.com');
  const asked = readFileSync(log, 'utf8');
  assert.ok(asked.includes('--user Owner'));
  assert.ok(!asked.includes('Builder'), 'the implementer bot credential is never read');
});

test('the writer rejects an actor other than the configured implementer', () => {
  assert.doesNotThrow(() => writer(lanes).assertAuthenticated('builder'));
  assert.throws(() => writer(lanes).assertAuthenticated('reviewer'), /Authenticated as reviewer; workflow writes require Builder/);
  assert.throws(() => writer({}).assertAuthenticated(undefined), /Authenticated as unknown; workflow writes require a configured implementer/);
});

const cloudEnv = { CLAUDE_CODE_REMOTE: 'true' };
const sessionAccount = login => () => ({ login, id: 4242 });

test('a cloud session is recognised from CLAUDE_CODE_REMOTE alone', () => {
  assert.equal(isCloudSession(cloudEnv), true);
  assert.equal(isCloudSession({ CLAUDE_CODE_REMOTE: 'false' }), false);
  assert.equal(isCloudSession({}), false);
});

test('the cloud adapter resolves the session account as the delivery actor, with its noreply commit identity', () => {
  const cloud = writer(lanes, { env: cloudEnv, account: sessionAccount('Owner') });
  assert.equal(cloud.adapter, 'cloud');
  assert.equal(cloud.login, 'Owner');
  assert.equal(cloud.credentialLogin, 'Owner');
  assert.deepEqual(cloud.commitEnv('/unused'), { GIT_AUTHOR_NAME: 'Owner', GIT_AUTHOR_EMAIL: '4242+Owner@users.noreply.github.com', GIT_COMMITTER_NAME: 'Owner', GIT_COMMITTER_EMAIL: '4242+Owner@users.noreply.github.com' });
  assert.doesNotThrow(() => cloud.assertAuthenticated('owner'));
});

test('the cloud push uses the session credential path, never a token read from another account', () => {
  const credential = writer(lanes, { env: { ...cloudEnv, PATH: '/bin' }, account: sessionAccount('Owner') }).pushCredential('/unused');
  assert.equal(credential.actor, 'Owner');
  assert.equal(credential.token, null);
  assert.equal(credential.env.PATH, '/bin');
});

test('the cloud delivery actor is never the Reviewer', () => {
  assert.throws(() => writer(lanes, { env: cloudEnv, account: sessionAccount('Reviewer') }), /Reviewer/);
  assert.throws(() => writer(lanes, { env: cloudEnv, account: sessionAccount('owner') }).assertAuthenticated('reviewer'), /Authenticated as reviewer/);
});

test('deliveryWriters adds the cloud actor to the implementer, de-duplicated and lower-cased, and never the Reviewer', () => {
  assert.deepEqual([...deliveryWriters(lanes, { env: cloudEnv, account: sessionAccount('Owner') })].sort(), ['builder', 'owner']);
  assert.deepEqual([...deliveryWriters(lanes, { env: cloudEnv, account: sessionAccount('BUILDER') })], ['builder']);
  assert.deepEqual([...deliveryWriters(lanes, { env: cloudEnv, account: sessionAccount('Reviewer') })], ['builder']);
  assert.deepEqual([...deliveryWriters(lanes, { env: {}, account: sessionAccount('Owner') })], ['builder']);
});

test('the three role logins come from one place', () => {
  assert.deepEqual(roleLogins(lanes), { owner: 'Owner', implementer: 'Builder', reviewer: 'reviewer' });
});

test('writer sets accept one login or a set, case-insensitively, and no writers means no filter', () => {
  assert.deepEqual([...writerSet('Bot')], ['bot']);
  assert.deepEqual([...writerSet(new Set(['A', 'b']))], ['a', 'b']);
  assert.equal(writerSet(undefined), null);
  assert.equal(writerSet(new Set()), null);
});

test('the board names its Status columns in one exported list', () => {
  assert.deepEqual(boardStatusNames, { BACKLOG: 'Backlog', TODO: 'Todo', PROGRESS: 'In progress', BLOCKED: 'Blocked', REVIEW: 'Review', DONE: 'Done' });
});

const goodFacts = () => ({
  base: 'main',
  settings: { allow_squash_merge: true, allow_merge_commit: false, allow_rebase_merge: false, allow_auto_merge: true, delete_branch_on_merge: true },
  actions: { default_workflow_permissions: 'read', can_approve_pull_request_reviews: false },
  tags: true,
  ownerRole: 'admin',
  roles: { builder: 'write', reviewer: 'write' },
  rulesets: [],
  policy: { reviews: [1, true, true, true], checks: ['verify'], strictChecks: ['verify'], linearHistory: true, conversationResolution: true, forcePushesBlocked: true, deletionsBlocked: true, enforceAdmins: false },
  secrets: 0,
  environments: [],
  codeownerErrors: { errors: [] },
  codeowners: '* @reviewer\n/.github/ @owner\n',
});
const cfg = { repo: 'acme/app', owner: 'owner', implementer: 'builder', reviewer: 'reviewer', requiredChecks: ['verify'] };

test('safetyFindings reports every check as name, actual, expected, ok and a fix', () => {
  const findings = safetyFindings(goodFacts(), cfg);
  assert.ok(findings.length > 10);
  assert.ok(findings.every(finding => finding.ok === true));
  const builder = findings.find(finding => finding.name === 'builder role');
  assert.deepEqual({ ...builder, fix: typeof builder.fix }, { name: 'builder role', actual: 'write', expected: 'write', ok: true, fix: 'string' });
});

test('safetyFindings flags drift with the observed and wanted values', () => {
  const facts = goodFacts();
  facts.policy.strictChecks = [];
  facts.roles.builder = 'none';
  facts.secrets = 2;
  const bad = safetyFindings(facts, cfg).filter(finding => !finding.ok);
  assert.deepEqual(bad.map(finding => [finding.name, finding.actual, finding.expected]), [
    ['builder role', 'none', 'write'],
    ['main up-to-date status checks', '', 'verify'],
    ['repository secrets', '2', '0'],
  ]);
});

test('no workflow script reads the implementer login outside the identity module', () => {
  const root = fileURLToPath(new URL('../../plugins/common/workflow/scripts/', import.meta.url));
  const files = readdirSync(root, { recursive: true }).filter(name => name.endsWith('.mjs') && name !== join('lib', 'identity.mjs'));
  const readers = files.filter(name => /\b(?:lanes|cfg|config\(\)\.lanes)\??\.implementer\b/.test(readFileSync(join(root, name), 'utf8')));
  assert.deepEqual(readers, []);
});
