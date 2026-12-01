import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const script = resolve(new URL('../../plugins/common/workflow/loop/check-protection.sh', import.meta.url).pathname);

// A fake `gh` serving one repository from $GH_FIXTURE: { classic, rules, codeowners } (classic null = unprotected, 404).
const FAKE_GH = `#!/usr/bin/env node
const f = JSON.parse(require('fs').readFileSync(process.env.GH_FIXTURE, 'utf8'));
const a = process.argv.slice(2); const path = a[1] || '';
if (a[0] === 'repo') console.log('main');
else if (path.endsWith('/protection')) { if (f.plan403) console.error('Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)'); if (!f.classic) process.exit(1); console.log(JSON.stringify(f.classic)); }
else if (path.includes('/rules/branches/')) console.log(JSON.stringify(f.rules || []));
else if (path.endsWith('/CODEOWNERS') && f.codeowners && path.includes('.github')) console.log(Buffer.from(f.codeowners).toString('base64'));
else process.exit(1);
`;

function run(t, fixture, env = {}, args = ['o/r'], brokenJq = false) {
  const dir = mkdtempSync(join(tmpdir(), 'protect-'));
  writeFileSync(join(dir, 'gh'), FAKE_GH); chmodSync(join(dir, 'gh'), 0o755);
  if (brokenJq) { writeFileSync(join(dir, 'jq'), '#!/bin/sh\nexit 127\n'); chmodSync(join(dir, 'jq'), 0o755); }
  writeFileSync(join(dir, 'fixture.json'), JSON.stringify(fixture));
  return spawnSync('bash', [script, ...args], { encoding: 'utf8', env: { PATH: `${dir}:${process.env.PATH}`, GH_FIXTURE: join(dir, 'fixture.json'), ...env } });
}

const classicFull = { required_pull_request_reviews: { required_approving_review_count: 1, dismiss_stale_reviews: true, require_code_owner_reviews: true, require_last_push_approval: true }, required_status_checks: { contexts: ['verify'] } };
const rulesFull = [
  { type: 'pull_request', parameters: { required_approving_review_count: 1, dismiss_stale_reviews_on_push: true, require_code_owner_review: true, require_last_push_approval: true } },
  { type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'verify' }] } },
];

test('an unprotected repository exits non-zero and lists all four settings', t => {
  const r = run(t, { classic: null });
  assert.equal(r.status, 1);
  assert.equal(r.stdout.split('\n').filter(l => l.startsWith('MISSING')).length, 4);
});

test('classic protection with every setting passes', t => {
  const r = run(t, { classic: classicFull });
  assert.equal(r.status, 0, r.stdout);
  assert.equal(r.stdout.split('\n').filter(l => l.startsWith('ok')).length, 4);
});

test('a ruleset with every setting passes', t => {
  const r = run(t, { classic: null, rules: rulesFull });
  assert.equal(r.status, 0, r.stdout);
});

test('settings split across classic protection and a ruleset still count', t => {
  const r = run(t, { classic: { required_status_checks: { checks: [{ context: 'verify' }] } }, rules: [rulesFull[0]] });
  assert.equal(r.status, 0, r.stdout);
});

test('a missing setting is named and fails the check', t => {
  const weak = { ...classicFull, required_pull_request_reviews: { ...classicFull.required_pull_request_reviews, require_last_push_approval: false } };
  const r = run(t, { classic: weak });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^MISSING approval of the latest push required$/m);
  assert.equal(r.stdout.split('\n').filter(l => l.startsWith('MISSING')).length, 1);
});

test('VERIFY_CHECK names a different required check', t => {
  assert.equal(run(t, { classic: classicFull }, { VERIFY_CHECK: 'build' }).status, 1);
  assert.equal(run(t, { classic: classicFull }, { VERIFY_CHECK: 'verify' }).status, 0);
});

test('REVIEWER_LOGIN must be a code owner and code-owner review required', t => {
  assert.equal(run(t, { classic: classicFull, codeowners: '* @rev-bot\n' }, { REVIEWER_LOGIN: 'rev-bot' }).status, 0);
  assert.equal(run(t, { classic: classicFull, codeowners: '* @someone\n' }, { REVIEWER_LOGIN: 'rev-bot' }).status, 1);
  const noOwnerReview = { ...classicFull, required_pull_request_reviews: { ...classicFull.required_pull_request_reviews, require_code_owner_reviews: false } };
  assert.equal(run(t, { classic: noOwnerReview, codeowners: '* @rev-bot\n' }, { REVIEWER_LOGIN: 'rev-bot' }).status, 1);
  assert.equal(run(t, { classic: noOwnerReview }).status, 0, 'unset REVIEWER_LOGIN: any approving review passes');
});

test('a failing jq fails closed instead of passing', t => {
  const bad = run(t, { classic: null }, { REVIEWER_LOGIN: 'rev(' });
  assert.equal(bad.status, 2, 'an invalid REVIEWER_LOGIN regex must not pass');
  assert.doesNotMatch(bad.stdout, /^ok/m);
  const r = run(t, { classic: classicFull }, {}, ['o/r'], true);
  assert.equal(r.status, 2);
});

test('a plan without branch protection reports fallback and passes; with protection it reports protected', t => {
  const f = run(t, { classic: null, plan403: true });
  assert.equal(f.status, 0, f.stdout);
  assert.match(f.stdout, /^fallback: .*not the server/);
  assert.match(run(t, { classic: classicFull }).stdout, /^protected\n/);
  assert.equal(run(t, { classic: null }).status, 1, 'a plain 404 is an unprotected repository, not a fallback');
});

test('the script stays within 35 lines', () => {
  assert.ok(readFileSync(script, 'utf8').split('\n').length - 1 <= 35);
});
