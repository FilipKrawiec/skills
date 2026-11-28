#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { config, jsonCommand } from './lib/core.mjs';
import { deliveryWriters, writer } from './lib/identity.mjs';
import { collectSession } from './lib/session-log.mjs';
import { pluginVersion } from './lib/plugin.mjs';
import { commandEffort, commandModel, parseUsage, recordUsage, usageEntry, usageHost, visibleResult } from './lib/usage.mjs';
import { acquireReviewRef, createReviewClaim, localClaimIsDead, releaseSessionClaim, sessionClaim, withReviewTransport } from './lib/review-ref.mjs';

// `--epic N COMMAND...` runs the epic-outcome Reviewer: it has no PR head to claim, only its usage to record on the epic.
const epicMode = process.argv[2] === '--epic';
const [pr, head, ...command] = process.argv.slice(epicMode ? 3 : 2);
if (!/^[1-9]\d*$/.test(pr || '') || (!epicMode && !/^[0-9a-f]{40,64}$/i.test(head || '')) || (epicMode ? !head : !command.length)) throw new Error('Invalid reviewer session');
if (epicMode) command.unshift(head);
const { root, lanes } = config();
const available = epicMode ? { status: 0 } : spawnSync('git', ['cat-file', '-e', `${head}^{commit}`], { cwd: root, stdio: 'ignore' });
if (available.status !== 0) throw new Error(`Reviewer head ${head} is unavailable locally; fetch PR #${pr} with git fetch origin refs/pull/${pr}/head, verify its head, and retry`);
const nonce = randomUUID();
if (!epicMode) mkdirSync(join(root, '.wf'), { recursive: true });
const path = join(root, '.wf', `review-session-${nonce}.json`);
// A host that offers machine-readable output is asked for it: the session's usage is recorded and its visible result printed unchanged.
const usageOf = usageHost(command);
// The session id drive issued sits beside the brief the command names.
let sessionId = null;
try { sessionId = readFileSync(`${/brief at (\S+?)(?:\.md)?\. Return/.exec(command.at(-1))?.[1]}.session`, 'utf8').trim() || null; } catch { /* no session issued */ }
let output = '';
const child = spawn(command[0], command.slice(1), { cwd: root, stdio: ['inherit', usageOf ? 'pipe' : 'inherit', 'inherit'], detached: true, env: { ...process.env, WORKFLOW_REVIEW_NONCE: nonce } });
if (usageOf) child.stdout?.on('data', chunk => { output += chunk; });
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
let oid; let acquired = false;
try {
  if (!child.pid) throw new Error('Reviewer did not start');
  if (!epicMode) {
    const identity = { nonce, pid: child.pid, host: randomUUID(), startedAt: Date.now() };
    const machine = hostname();
    oid = createReviewClaim(root, head, identity);
    writeFileSync(path, JSON.stringify({ ...identity, machine, head, oid, pr, acquired: false }));
    const acquire = () => withReviewTransport(root, lanes.repo, lanes.reviewer, (directory, remote, env) => acquireReviewRef(directory, remote, pr, oid, env));
    let recovered = false;
    if (!acquire()) {
      const prior = sessionClaim(root, lanes.repo, lanes.reviewer, pr);
      if (!prior || !localClaimIsDead(prior, prior.claim?.head) || !releaseSessionClaim(root, lanes.repo, lanes.reviewer, pr, prior.oid) || !acquire()) throw new Error('Reviewer claim is held or unavailable');
      recovered = true;
    }
    acquired = true;
    const current = jsonCommand('gh', ['pr', 'view', pr, '--repo', `github.com/${lanes.repo}`, '--json', 'headRefOid,labels'], { cwd: root });
    if (current.headRefOid !== head || (!recovered && (current.labels || []).some(label => label.name === 'state:reviewing'))) throw new Error('Reviewer head changed or an existing claim is unverified');
    writeFileSync(path, JSON.stringify({ ...identity, machine, head, oid, pr, acquired: true, recovered }));
  }
} catch (error) {
  if (acquired) { try { releaseSessionClaim(root, lanes.repo, lanes.reviewer, pr, oid); } catch { /* retain an unverifiable claim */ } }
  child.kill(); console.error(error.message); process.exitCode = 1;
}
child.on('exit', (code, signal) => { if (!process.exitCode) process.exitCode = code ?? (signal ? 1 : 0); });
child.on('close', code => {
  if (usageOf) process.stdout.write(output ? `${visibleResult(usageOf, output).replace(/\n?$/, '\n')}` : '');
  // A parse failure or a missing field records "unreported"; it never changes the exit code.
  try {
    recordUsage({ repo: lanes.repo, pr, author: writer(lanes).login, writers: deliveryWriters(lanes), entry: usageEntry({ role: 'reviewer', host: usageOf, model: commandModel(command), plugin: pluginVersion(), effort: commandEffort(command), usage: usageOf ? parseUsage(usageOf, output) : null, key: sessionId ? `session-${sessionId}` : undefined }) });
  } catch { /* usage is optional */ }
  // The transcript is collected, redacted and linked from one PR comment; a failure is logged and never changes the exit code.
  if (sessionId) {
    const answer = usageOf ? visibleResult(usageOf, output) : '';
    const verdict = /verdict[:=]\s*([\w-]+)/i.exec(answer)?.[1];
    collectSession({ repo: lanes.repo, pr, author: writer(lanes).login, writers: deliveryWriters(lanes), session: { id: sessionId, role: 'reviewer', outcome: verdict ? `verdict: ${verdict}` : `exit ${code ?? 'signal'}`, model: commandModel(command), effort: commandEffort(command) } });
  }
});
