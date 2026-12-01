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

const classicFull = { required_status_checks: { contexts: ['verify'] } };
const rulesFull = [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'verify' }] } }];

test('classic protection requiring verify reports protected and exits 0', t => {
  const r = run(t, { classic: classicFull });
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /^protected/);
});

test('a ruleset requiring verify, or a check list entry, reports protected', t => {
  assert.match(run(t, { classic: null, rules: rulesFull }).stdout, /^protected/);
  assert.match(run(t, { classic: { required_status_checks: { checks: [{ context: 'verify' }] } } }).stdout, /^protected/);
});

test('no approving review, code-owner rule or CODEOWNERS file is required for protected', t => {
  const r = run(t, { classic: classicFull, codeowners: undefined });
  assert.match(r.stdout, /^protected/);
  assert.equal(r.status, 0);
});

test('an unprotected repository, a plan without protection, and a missing verify check all report fallback and exit 0', t => {
  for (const f of [{ classic: null }, { classic: null, plan403: true }, { classic: { required_status_checks: { contexts: ['lint'] } } }, { classic: { required_pull_request_reviews: { required_approving_review_count: 1 } } }]) {
    const r = run(t, f);
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.stdout, /^fallback: .*pre-push hook/);
  }
});

test('VERIFY_CHECK names a different required check', t => {
  assert.match(run(t, { classic: classicFull }, { VERIFY_CHECK: 'build' }).stdout, /^fallback/);
  assert.match(run(t, { classic: classicFull }, { VERIFY_CHECK: 'verify' }).stdout, /^protected/);
});

test('a reviewer variable is ignored: nothing in the script reads REVIEWER_LOGIN', t => {
  assert.doesNotMatch(readFileSync(script, 'utf8'), /REVIEWER_|CODEOWNERS|code.owner/i);
  assert.match(run(t, { classic: classicFull }, { REVIEWER_LOGIN: 'rev(' }).stdout, /^protected/);
});

test('a failing jq fails closed instead of passing', t => {
  const r = run(t, { classic: classicFull }, {}, ['o/r'], true);
  assert.equal(r.status, 2);
  assert.doesNotMatch(r.stdout, /^(protected|fallback)/m);
});

test('the script stays within 35 lines', () => {
  assert.ok(readFileSync(script, 'utf8').split('\n').length - 1 <= 35);
});
