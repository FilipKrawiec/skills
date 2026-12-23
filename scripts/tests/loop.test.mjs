import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const loopDir = resolve(new URL('../../plugins/common/workflow/loop/', import.meta.url).pathname);
const recipe = join(loopDir, 'loop.just');
const hook = join(loopDir, 'pre-push');

// An in-memory GitHub: the fake `gh` keeps repository state in $GH_STATE and answers the calls the loop makes.
const FAKE_GH = `#!/usr/bin/env node
const fs = require('fs'); const { spawnSync } = require('child_process');
const file = process.env.GH_STATE; const s = JSON.parse(fs.readFileSync(file, 'utf8'));
const a = process.argv.slice(2); const flag = n => { const i = a.indexOf(n); return i < 0 ? undefined : a[i + 1]; };
const pos = a.filter((x, i) => !x.startsWith('-') && !(i > 0 && a[i - 1].startsWith('--') && !['--draft','--paginate','--name-only','--watch','--required'].includes(a[i - 1])));
const save = () => fs.writeFileSync(file, JSON.stringify(s));
const out = json => { const jq = flag('--jq'); if (!jq) return console.log(JSON.stringify(json)); const r = spawnSync('jq', ['-r', jq], { input: JSON.stringify(json), encoding: 'utf8' }); process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exit(r.status); };
const login = process.env.GH_LOGIN || 'solo';
const pr = n => s.prs.find(p => p.number === Number(n));
const [c1, c2] = pos;
if (c1 === 'repo') out({ nameWithOwner: 'o/r', owner: { login: 'repo-owner' }, defaultBranchRef: { name: 'main' }, visibility: s.visibility || 'PRIVATE', projectsV2: { Nodes: s.projects || [] } });
else if (c1 === 'project') { // a board: item-add puts the issue's card on it, item-edit sets its Status by option name
  s.projectCalls = (s.projectCalls || 0) + 1; save();
  const board = (s.projects || []).find(p => p.number === Number(pos[2]) && p.resourcePath.split('/')[2] === flag('--owner')); const url = flag('--url'); const cards = s.cards = s.cards || {};
  if (!board || s.boardFails) process.exit(1);
  if (c2 === 'item-add') { cards[url] = cards[url] || []; save(); }
  else if (c2 === 'item-edit' && cards[url] && flag('--field') === 'Status') { cards[url].push(flag('--value')); save(); }
  else process.exit(1); }
else if (c1 === 'label') {}
else if (c1 === 'api' && pos[1] === 'user') out({ login });
else if (c1 === 'api' && pos[1] === 'graphql') { // like gh: {owner}/{repo} are replaced in the endpoint and -F values, never inside a -f query string
  if (a.some(x => x.startsWith('query=') && /\\{(owner|repo)\\}/.test(x))) { console.log('{"data":{"repository":null},"errors":[{"type":"NOT_FOUND"}]}'); process.exit(1); }
  out({ data: { repository: { issue: { userContentEdits: { nodes: (s.edits || {})[a.find(x => /^n=\\d+$/.test(x)).slice(2)] || [] } } } } }); }
else if (c1 === 'api' && pos[1].endsWith('/timeline')) out((s.timeline || {})[pos[1].split('/')[4]] || []);
else if (c1 === 'api' && pos[1].endsWith('/protection')) { if (s.plan403) console.error('Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)'); process.exit(1); }
else if (c1 === 'api' && pos[1].includes('/contents/')) process.exit(1);
else if (c1 === 'api' && pos[1].endsWith('/sub_issues')) s.subIssuesFail ? process.exit(1) : out(s.subIssues.map(n => s.issues[n]));
else if (c1 === 'api' && pos[1].endsWith('/blocked_by')) out((s.blockedBy[pos[1].split('/')[4]] || []).map(n => s.issues[n]));
else if (c1 === 'api' && pos[1].endsWith('/required_status_checks')) { if (s.plan403) { console.log('{"message":"Upgrade to GitHub Pro or make this repository public to enable this feature.","status":"403"}'); process.exit(1); } if (s.noProtection) process.exit(1); out({ contexts: s.requiredChecks }); }
else if (c1 === 'api' && pos[1].includes('/rules/branches/')) out(s.rules || []);
else if (c1 === 'api' && /\\/issues\\/\\d+$/.test(pos[1])) out(s.issues[pos[1].split('/').pop()]);
else if (c1 === 'issue') out({ url: 'https://github.com/o/r/issues/' + pos[2], ...s.issues[pos[2]] });
else if (c1 === 'pr' && c2 === 'list' && /isDraft|labels/.test(flag('--json') || '')) { s.reviewPolls = (s.reviewPolls || 0) + 1; save(); if (s.inReviewFails) process.exit(1); out(s.inReview || s.prs.filter(p => !p.merged).map(p => ({ number: p.number, isDraft: !p.ready, headRefName: p.head, labels: p.labels.map(name => ({ name })) }))); }
else if (c1 === 'pr' && c2 === 'list' && /mergeStateStatus/.test(flag('--json') || '')) { const l = s.autoPrs || []; s.autoPrs = l.filter(p => p.mergeStateStatus !== 'BLOCKED'); save(); out(l); } // a PR just updated is in checks for one poll, then merges
else if (c1 === 'api' && pos.some(x => x.endsWith('/update-branch'))) { const n = Number(pos.find(x => x.endsWith('/update-branch')).split('/')[4]); (s.updates = s.updates || []).push({ pr: n, waiting: (s.autoPrs || []).filter(p => p.mergeStateStatus !== 'BEHIND').length }); const p = (s.autoPrs || []).find(x => x.number === n); if (p) p.mergeStateStatus = 'BLOCKED'; save(); }
else if (c1 === 'pr' && c2 === 'list' && !flag('--head')) { const k = (s.inCi || []).length ? s.inCi.shift() : 0; s.ciPolls = (s.ciPolls || 0) + 1; save(); out(Array.from({ length: k }, (_, i) => ({ number: 900 + i, statusCheckRollup: [{ name: 'lint', status: 'IN_PROGRESS' }, { name: 'verify', status: i % 2 ? 'QUEUED' : 'IN_PROGRESS' }] })).concat([{ number: 999, statusCheckRollup: [{ name: 'verify', status: 'COMPLETED' }] }])); }
else if (c1 === 'pr' && c2 === 'list') out(s.prs.filter(p => p.head === flag('--head')));
else if (c1 === 'pr' && c2 === 'create') { const p = { number: 301 + s.prs.length, head: flag('--head'), body: flag('--body'), labels: [], comments: [], files: [], ready: false }; s.prs.push(p); (s.events = s.events || []).push('created ' + p.number); save(); console.log('https://example.test/o/r/pull/' + p.number); }
else if (c1 === 'pr' && c2 === 'view') s.viewFails && flag('--json') === 'body' ? process.exit(1) : out({ body: pr(pos[2]).body, comments: pr(pos[2]).comments.map(c => ({ body: c.body, author: { login: c.author } })), labels: pr(pos[2]).labels.map(name => ({ name })) });
else if (c1 === 'pr' && c2 === 'diff') console.log(pr(pos[2]).files.join('\\n'));
else if (c1 === 'pr' && c2 === 'checks') { if (a.includes('--json')) { // until call pendingFor a 'build' check that is not required is still running
  s.checkCalls = (s.checkCalls || 0) + 1; save(); const req = a.includes('--required'); const building = !req && s.checkCalls <= (s.pendingFor || 0) ? [{ name: 'build', bucket: 'pending' }] : [];
  out(building.concat(s.checkCalls <= (s.appearAfter || 0) || (req && s.plan403) ? [] : s.requiredChecks.map(name => ({ name, bucket: (s.buckets || {})[name] || (s.checksFail ? 'fail' : 'pass'), link: (s.runs || {})[name] ? \`https://github.com/o/r/actions/runs/\${s.runs[name]}/job/9\` : '' })))); } else { s.watches = (s.watches || 0) + 1; save(); process.exit(s.checksFail || s.watches <= (s.failWatches || 0) ? 1 : 0); } }
else if (c1 === 'run' && c2 === 'view' && a.includes('--log-failed')) { const log = (s.runLogs || {})[pos[2]]; if (log === undefined) process.exit(1); process.stdout.write(log); }
else if (c1 === 'pr' && c2 === 'comment') { pr(pos[2]).comments.push({ body: flag('--body'), author: login }); save(); }
else if (c1 === 'pr' && c2 === 'edit') { if (s.labelFails && flag('--add-label')) process.exit(1); if (flag('--add-label')) pr(pos[2]).labels.push(flag('--add-label')); if (s.editFails && flag('--body')) process.exit(1); if (flag('--body')) pr(pos[2]).body = flag('--body'); if (flag('--add-assignee')) pr(pos[2]).assignee = flag('--add-assignee'); save(); }
else if (c1 === 'pr' && c2 === 'merge') { (s.merges = s.merges || []).push({ pr: Number(pos[2]), head: flag('--match-head-commit') }); save(); }
else if (c1 === 'pr' && c2 === 'ready') { pr(pos[2]).ready = true; (s.events = s.events || []).push('ready ' + pos[2]); save(); }
else { s.unexpected = (s.unexpected || []).concat([a.join(' ')]); save(); process.exit(1); }
`;

// A scripted agent: as the reviewer it posts $FAKE_VERDICT for the head it was asked about; as the implementer it commits one file.
const FAKE_AGENT = `#!/bin/sh
prompt=$(cat)
case "$prompt" in
  *"Review PR #"*)
    pr=$(echo "$prompt" | sed -n 's/.*Review PR #\\([0-9]*\\) at head.*/\\1/p' | head -1)
    head=$(echo "$prompt" | sed -n 's/.*at head \\([0-9a-f]*\\) .*/\\1/p' | head -1)
    printf '%s' "$prompt" > "$AGENT_LOG.reviewer-prompt"
    echo "reviewer pr=$pr token=\${GH_TOKEN:-none} args=$*" >> "$AGENT_LOG"
    gh pr comment "$pr" --body "<!-- loop:verdict head=$head $FAKE_VERDICT -->
findings" ;;
  *)
    issue=$(echo "$prompt" | sed -n 's/^Issue #\\([0-9]*\\):.*/\\1/p' | head -1)
    printf '%s' "$prompt" > "$AGENT_LOG.implementer-prompt"
    echo "implementer issue=$issue args=$*" >> "$AGENT_LOG"
    [ -n "$FAKE_LEAK" ] && printf 'simulator SIM-%s\\nemulator emulator-%s\\n' "$issue" "$issue" >> "$FAKE_LEAK"
    [ -n "$FAKE_OWNER_MERGE" ] && { jq --arg i "$issue" '.issues[$i].labels += [{name: "lane:owner"}]' "$GH_STATE" > "$GH_STATE.new" && mv "$GH_STATE.new" "$GH_STATE"; }
    [ -n "$FAKE_SLEEP" ] && sleep "$FAKE_SLEEP"
    [ -n "$FAKE_ONCE" ] && [ -e "$AGENT_LOG.once" ] && { echo "cost: 0.25"; exit 0; }
    touch "$AGENT_LOG.once"
    [ -n "$FAKE_NO_COMMIT" ] || [ "$issue" = "$FAKE_NO_COMMIT_ISSUE" ] || { echo "$issue" > "slice-$issue-$(date +%s)-$$.txt"; git add .; git -c user.name=t -c user.email=t@example.com commit -qm "work on $issue"; }
    [ "$issue" != "$FAKE_PROOF_NOT" ] || FAKE_PROOF=
    case "$FAKE_PROOF" in always) ;; retry) case "$prompt" in *"would be refused"*) ;; *) FAKE_PROOF=;; esac ;; *) FAKE_PROOF=;; esac
    [ -z "$FAKE_PROOF" ] || git -c user.name=t -c user.email=t@example.com commit -q --allow-empty -F "$FAKE_PROOF_FILE"
    [ -z "$FAKE_PROOF_EXIT" ] || case "$prompt" in *"would be refused"*) exit "$FAKE_PROOF_EXIT" ;; esac ;;
esac
if [ -n "$FAKE_JSON" ]; then printf '%s\\n' "$FAKE_JSON"; elif [ -n "$FAKE_TEXT" ]; then echo "$FAKE_TEXT"; elif [ -z "$FAKE_SILENT" ]; then echo "cost: 0.25"; fi
`;

// A project queue command: the PR in review merges (its auto-merge completes) unless it waits for the owner; with none left in review, the approved review:queued draft that has waited longest is marked ready and loses that label.
const FAKE_QUEUE = `#!/usr/bin/env node
const fs = require('fs'); const file = process.env.GH_STATE; const s = JSON.parse(fs.readFileSync(file, 'utf8'));
const ev = e => (s.events = s.events || []).push(e);
s.queueRuns = (s.queueRuns || 0) + 1; s.queueCwd = process.cwd();
for (const p of s.prs) if (p.ready && !p.merged && !p.labels.includes('lane:owner')) { p.merged = true; ev('merged ' + p.number); }
const next = s.prs.some(p => p.ready && !p.merged) ? undefined : s.prs.filter(p => !p.ready && p.labels.includes('review:queued') && p.comments.some(c => /^Approved head: [0-9a-f]{40}/.test(c.body))).sort((x, y) => x.number - y.number)[0];
if (next) { next.ready = true; next.labels = next.labels.filter(l => l !== 'review:queued'); ev('promoted ' + next.number); }
fs.writeFileSync(file, JSON.stringify(s));
`;

function git(cwd, ...args) {
  const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

function scratch(t, state = {}) {
  const root = mkdtempSync(join(tmpdir(), 'loop-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const origin = join(root, 'origin.git'); const work = join(root, 'work'); const bin = join(root, 'bin');
  assert.equal(spawnSync('git', ['init', '-q', '--bare', '-b', 'main', origin]).status, 0);
  assert.equal(spawnSync('git', ['init', '-q', '-b', 'main', work]).status, 0);
  git(work, 'remote', 'add', 'origin', origin);
  writeFileSync(join(work, 'README.md'), 'scratch\n');
  git(work, 'add', '.'); git(work, 'commit', '-qm', 'base'); git(work, 'push', '-q', 'origin', 'main');
  git(work, 'remote', 'set-head', 'origin', 'main');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), FAKE_GH, { mode: 0o755 });
  writeFileSync(join(bin, 'fake-agent'), FAKE_AGENT, { mode: 0o755 });
  writeFileSync(join(bin, 'fake-queue'), FAKE_QUEUE, { mode: 0o755 });
  const file = join(root, 'gh-state.json');
  const issue = (number, title) => ({ number, title, body: `Do ${title}`, state: 'open' });
  const initial = { issues: { 100: issue(100, 'epic'), 201: issue(201, 'first'), 202: issue(202, 'second') }, subIssues: [201, 202], blockedBy: { 202: [201] }, prs: [], requiredChecks: [], checksFail: false, ...state };
  writeFileSync(file, JSON.stringify(initial));
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, GH_STATE: file, AGENT_LOG: join(root, 'agent.log'), AGENT_CMD: 'fake-agent', IMPLEMENTER_ARGS: 'impl-args', REVIEWER_ARGS: 'standard-args', REVIEWER_ARGS_STRONG: 'strong-args', FAKE_VERDICT: 'approved', VERIFY_CMD: 'true', REQUIRED_CHECKS: 'none', RESOURCES_CMD: ':' };
  delete env.GH_TOKEN; delete env.GITHUB_TOKEN;
  const run = (args = ['100'], extra = {}, opts = {}) => spawnSync('just', ['--justfile', recipe, '--working-directory', work, 'loop', ...args], { env: Object.fromEntries(Object.entries({ ...env, ...extra }).filter(([, v]) => v !== undefined)), encoding: 'utf8', ...opts });
  const gh = () => JSON.parse(readFileSync(file, 'utf8'));
  const prompt = role => readFileSync(`${env.AGENT_LOG}.${role}-prompt`, 'utf8');
  const log = () => (existsSync(env.AGENT_LOG) ? readFileSync(env.AGENT_LOG, 'utf8').trim().split('\n') : []);
  return { work, bin, run, gh, log, prompt };
}

test('two dependent slices are delivered in order, each PR is ready with squash auto-merge pinned to its approved head, and the run log and cost are in the PR', t => {
  const { run, gh, log } = scratch(t);
  const r = run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(log().map(l => l.split(' ').slice(0, 2).join(' ')), ['implementer issue=201', 'reviewer pr=301', 'implementer issue=202', 'reviewer pr=302']);
  const { prs, unexpected } = gh();
  assert.deepEqual(prs.map(p => p.ready), [true, true]);
  assert.equal(unexpected, undefined, 'the loop calls nothing beyond the gh calls the fake models');
  assert.deepEqual(gh().merges.map(m => m.pr), [301, 302], 'auto-merge is enabled on each approved PR');
  for (const m of gh().merges) assert.match(m.head, /^[0-9a-f]{40}$/, 'pinned to the approved head');
  for (const p of prs) {
    assert.equal(p.comments.filter(c => c.body.startsWith('cost: 0.25')).length, 2, 'one cost comment per session');
    assert.match(p.comments.find(c => c.body.startsWith('loop run log')).body, /auto-merge enabled on PR #\d+/);
  }
});

test('an issue with no sub-issues is built alone; an epic not sliced yet, a delivered epic, a closed issue and a pull request build nothing', t => {
  const labels = [{ name: 'type:epic' }];
  const one = scratch(t, { subIssues: [] });
  const r = one.run(['201']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(one.log().map(l => l.split(' ').slice(0, 2).join(' ')), ['implementer issue=201', 'reviewer pr=301']);
  assert.deepEqual(one.gh().prs.map(p => [p.head, p.ready]), [['loop/201', true]]);
  const issue = more => ({ number: 100, title: 'x', body: 'Do x', state: 'open', ...more });
  const closed = { number: 201, title: 'first', body: 'Do first', state: 'closed' };
  for (const [why, state] of Object.entries({
    'not sliced yet': { subIssues: [], issues: { 100: issue({ labels }) } },
    'every slice delivered': { subIssues: [201], issues: { 100: issue(), 201: closed } },
    'closed': { subIssues: [], issues: { 100: issue({ state: 'closed' }) } },
    'a pull request': { subIssues: [], issues: { 100: issue({ pull_request: {} }) } },
  })) {
    const s = scratch(t, state);
    assert.equal(s.run().status, 0, why);
    assert.deepEqual(s.log(), [], why);
  }
});

test('a blocked single issue waits for its blocker, and one waiting for the owner is skipped', t => {
  const blocked = scratch(t, { subIssues: [] });
  const r = blocked.run(['202']);
  assert.match(r.stdout, /not delivered: #202/);
  assert.deepEqual(blocked.log(), []);
  const owner = scratch(t, { subIssues: [], issues: { 100: { number: 100, title: 'x', body: 'Do x', state: 'open', labels: [{ name: 'lane:owner' }] } } });
  assert.match(owner.run().stdout, /skipped #100: lane:owner/);
  assert.deepEqual(owner.log(), []);
});

test('sub-issues that cannot be read stop the run: the epic itself is never built in their place', t => {
  const s = scratch(t, { subIssuesFail: true });
  const r = s.run();
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /#100 or its sub-issues could not be read/);
  assert.deepEqual(s.log(), []);
});

const BOARD = { projects: [{ number: 7, title: 'Board', resourcePath: '/users/o/projects/7' }] };
const card = n => 'https://github.com/o/r/issues/' + n;

test('with a linked board each slice\'s card goes In progress when the implementer starts and Review once its PR is ready; the epic\'s card is left alone', t => {
  const { run, gh } = scratch(t, BOARD);
  const r = run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const { cards, unexpected } = gh();
  assert.equal(unexpected, undefined);
  assert.deepEqual(cards, { [card(201)]: ['In progress', 'Review'], [card(202)]: ['In progress', 'Review'] });
});

test('a repository with no board makes no project calls', t => {
  const { run, gh } = scratch(t);
  assert.equal(run().status, 0);
  assert.equal(gh().projectCalls, undefined);
});

test('a board failure is only a log line: the loop still delivers the slice', t => {
  const { run, gh } = scratch(t, { ...BOARD, subIssues: [201], boardFails: true });
  const r = run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /board: card #201 not moved to In progress/);
  assert.match(r.stdout, /board: card #201 not moved to Review/);
  assert.equal(gh().prs[0].ready, true);
});

const costComments = p => p.comments.filter(c => c.body.startsWith('cost: '));

test('a session that prints the agent JSON result is recorded with its cost and tokens, and the cost line stays first', t => {
  const { run, gh } = scratch(t, { subIssues: [201] });
  const json = JSON.stringify({ type: 'result', total_cost_usd: 1.5, usage: { input_tokens: 12, output_tokens: 34, cache_read_input_tokens: 5600, cache_creation_input_tokens: 78 } });
  const r = run(['100'], { FAKE_JSON: json });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const cs = costComments(gh().prs[0]);
  assert.equal(cs.length, 2);
  for (const c of cs) {
    assert.match(c.body, /^cost: 1\.5\ntokens: input 12, output 34, cache-read 5600, cache-write 78\n<!-- loop:cost (implementer|reviewer) -->$/);
    assert.ok(Number(c.body.split('\n')[0].slice(6)) > 0);
  }
});

test('the default role arguments ask for the JSON result', () => {
  const src = readFileSync(recipe, 'utf8');
  for (const v of ['IMPLEMENTER_ARGS', 'REVIEWER_ARGS', 'REVIEWER_ARGS_STRONG']) assert.match(src, new RegExp(`${v} := env\\('${v}', (env\\('\\w+', )?'[^']*--output-format json`));
});

test('a session whose usage cannot be read is recorded as unreported, never as zero', t => {
  for (const extra of [{ FAKE_SILENT: '1' }, { FAKE_TEXT: 'done, no figure' }, { FAKE_JSON: '{"type":"result","total_cost_usd":0,"usage":{"input_tokens":0}}' }, { FAKE_JSON: '{"type":"resu' }]) {
    const { run, gh } = scratch(t, { subIssues: [201] });
    const r = run(['100'], extra);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const cs = costComments(gh().prs[0]);
    assert.equal(cs.length, 2);
    for (const c of cs) assert.equal(c.body.split('\n')[0], 'cost: unreported', JSON.stringify(extra));
    assert.ok(cs.every(c => !/tokens:/.test(c.body)));
  }
});

test('AUTO_MERGE=0, or the owner label put on the slice while it is built, leaves the ready PR for the owner to merge', t => {
  const off = scratch(t);
  assert.equal(off.run(['100'], { AUTO_MERGE: '0' }).status, 0);
  assert.equal(off.gh().merges, undefined);
  assert.deepEqual(off.gh().prs.map(p => p.ready), [true, true]);
  const lane = scratch(t, { subIssues: [201] });
  const r = lane.run(['100'], { FAKE_OWNER_MERGE: '1' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(lane.gh().merges, undefined);
  assert.match(r.stdout, /PR #301 waits for the owner to merge/);
});

test('a slice labelled lane:owner is skipped: no session, branch or PR, and what it blocks waits while the rest is delivered', t => {
  const issue = (number, labels = []) => ({ number, title: `slice ${number}`, body: 'Do it', state: 'open', labels: labels.map(name => ({ name })) });
  const { run, gh, log } = scratch(t, { subIssues: [201, 202, 203], issues: { 100: issue(100), 201: issue(201, ['lane:owner', 'check:manual']), 202: issue(202), 203: issue(203) }, blockedBy: { 202: [201] } });
  const r = run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /skipped #201: lane:owner, its next step is the owner's/);
  assert.match(r.stdout, /not delivered: #202/);
  assert.deepEqual(log().map(l => l.split(' ').slice(0, 2).join(' ')), ['implementer issue=203', 'reviewer pr=301']);
  assert.deepEqual(gh().prs.map(p => p.head), ['loop/203']);
});

test('the recipe body names no claude-only flag: they live in the per-role argument variables', () => {
  const body = readFileSync(recipe, 'utf8').split('\n').filter(l => !/^export |^#/.test(l)).join('\n');
  assert.doesNotMatch(body, /claude|--model|--effort|--max-budget|--permission/);
});

test('`codex exec` as AGENT_CMD reaches the implementer step', t => {
  const { run, log, work } = scratch(t);
  writeFileSync(join(work, '..', 'bin', 'codex'), '#!/bin/sh\necho "codex-called $*" >> "$AGENT_LOG"\ncat >/dev/null\n', { mode: 0o755 });
  chmodSync(join(work, '..', 'bin', 'codex'), 0o755);
  const r = run(['100'], { AGENT_CMD: 'codex exec', IMPLEMENTER_ARGS: '' });
  assert.notEqual(r.status, 0, 'a codex stand-in that commits nothing stops the loop');
  assert.deepEqual(log(), ['codex-called exec']);
  assert.match(r.stdout, /the implementer made no commit/);
});

const gatedPrs = { prs: [
  { number: 1, labels: [], comments: [], files: ['src/a.mjs'] },
  { number: 2, labels: [], comments: [], files: ['docs/x.md', 'infra/deploy.yml'] },
] };

test('the dry run picks the standard tier by default and the strong tier for a gated path', t => {
  const { run, work } = scratch(t, gatedPrs);
  mkdirSync(join(work, '.agents'));
  writeFileSync(join(work, '.agents', 'gated-paths'), '# gated\ninfra/\n');
  const pick = pr => run(['100', String(pr)]).stdout.trim();
  assert.deepEqual([1, 2].map(pick), ['standard-args', 'strong-args']);
});

test('the older REVIEWER_ARGS_SONNET and REVIEWER_ARGS_OPUS names still set the tiers', t => {
  const { run, work } = scratch(t, gatedPrs);
  mkdirSync(join(work, '.agents'));
  writeFileSync(join(work, '.agents', 'gated-paths'), 'infra/\n');
  const old = { REVIEWER_ARGS: undefined, REVIEWER_ARGS_STRONG: undefined, REVIEWER_ARGS_SONNET: 'sonnet-args', REVIEWER_ARGS_OPUS: 'opus-args' };
  const pick = pr => run(['100', String(pr)], old).stdout.trim();
  assert.deepEqual([1, 2].map(pick), ['sonnet-args', 'opus-args']);
});

test('each session\'s task states its real limits: start time, time cap and, when its arguments set one, the spend cap', t => {
  const { run, prompt } = scratch(t, { subIssues: [201] });
  const r = run(['100'], { CAP_SECS: '1200', IMPLEMENTER_ARGS: '--max-budget-usd 5 --x', REVIEWER_ARGS: 'standard-args' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(prompt('implementer'), /Limits: started \d\d:\d\dZ; this session is stopped after 20 minutes or at \$5 spent\./);
  assert.match(prompt('reviewer'), /Limits: started \d\d:\d\dZ; this session is stopped after 20 minutes\. Use that time/);
  for (const role of ['implementer', 'reviewer']) {
    assert.match(prompt(role), /never stop early to save budget, but still stop at an owner gate/);
    assert.match(prompt(role), /add a line `problem: <what>` to your hand-back/);
  }
});

test('a problem a session reports, as text or inside its JSON result, reaches the PR\'s run log once', t => {
  for (const extra of [{ FAKE_TEXT: 'done\nproblem: the deploy credential is rejected' }, { FAKE_JSON: JSON.stringify({ type: 'result', result: 'done\nproblem: the deploy credential is rejected\nleft: nothing', total_cost_usd: 1 }) }]) {
    const { run, gh } = scratch(t, { subIssues: [201] });
    const r = run(['100'], extra);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const log = gh().prs[0].comments.find(c => c.body.startsWith('loop run log')).body;
    assert.match(log, /implementer reported problem: the deploy credential is rejected$/m, JSON.stringify(extra));
    assert.equal(log.match(/reported problem/g).length, 2, 'once per session: implementer and reviewer print the same output here');
  }
});

test('only a line that starts with problem: is a report: mid-line text and the echoed instruction add none', t => {
  for (const extra of [{}, { FAKE_TEXT: 'no problem: tests pass\nlint problem: unused x' }, { FAKE_TEXT: 'add a line `problem: <what>` to your hand-back' }, { FAKE_JSON: JSON.stringify({ type: 'result', result: 'done, no problem: all green', total_cost_usd: 1 }) }]) {
    const { run, gh } = scratch(t, { subIssues: [201] });
    assert.equal(run(['100'], extra).status, 0);
    assert.doesNotMatch(gh().prs[0].comments.find(c => c.body.startsWith('loop run log')).body, /reported/, JSON.stringify(extra));
  }
});

test('a reviewer that never approves leaves the PR a draft without the owner label after one fix round, and the loop stops on that slice', t => {
  const { run, gh, log } = scratch(t);
  const r = run(['100'], { FAKE_VERDICT: 'changes' });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /stopped on #201: not approved after one fix round/);
  assert.deepEqual(log().map(l => l.split(' ')[0]), ['implementer', 'reviewer', 'implementer', 'reviewer']);
  const [pr, ...rest] = gh().prs;
  assert.deepEqual(rest, [], 'the second slice is never started');
  assert.deepEqual([pr.ready, pr.labels], [false, []]);
});

test('a failing required check blocks the review: the fix round runs, the PR gets no owner label and no reviewer ran', t => {
  const { run, gh, log, prompt } = scratch(t, { requiredChecks: ['verify'], checksFail: true });
  const r = run(['100'], { REQUIRED_CHECKS: '' });
  assert.notEqual(r.status, 0);
  assert.deepEqual(log().map(l => l.split(' ')[0]), ['implementer', 'implementer']);
  assert.match(prompt('implementer'), /The required check failed on this head; fix it\.\n\nLoop contract/, 'with no readable log the fix task is the plain one');
  assert.deepEqual([gh().prs[0].ready, gh().prs[0].labels], [false, []]);
});

test('on a failed required check the fix task carries the tail of the failed job\'s log, without escape codes, and FAILURE_LOG_CMD\'s output', t => {
  const lines = Array.from({ length: 200 }, (_, i) => `build\tTest\t2026-01-01T00:00:00Z \x1b[31mstep ${String(i + 1).padStart(3, '0')}\x1b[0m`).join('\n') + '\n';
  const { run, prompt } = scratch(t, { subIssues: [201], requiredChecks: ['verify', 'web'], checksFail: true, runs: { verify: 77, web: 78 }, runLogs: { 77: lines } });
  const r = run(['100'], { REQUIRED_CHECKS: '', POLL_SECS: '0', FAILURE_LOG_CMD: 'echo "component log for PR $PR"' });
  assert.notEqual(r.status, 0);
  const p = prompt('implementer');
  assert.match(p, /The required check failed on this head; fix it\.\n\nThe failed job log \(gh run view --log-failed\), last 150 lines:\n```\n/);
  assert.match(p, /step 200\n```/, 'the end of the log is kept');
  assert.match(p, /step 051\n/);
  assert.doesNotMatch(p, /step 050\n/, 'only the last 150 lines');
  assert.doesNotMatch(p, /\x1b/, 'ANSI codes are stripped');
  assert.match(p, /FAILURE_LOG_CMD \(`echo "component log for PR \$PR"`\) printed:\n```\ncomponent log for PR 301\n```/);
  const bounded = scratch(t, { subIssues: [201], requiredChecks: ['verify'], checksFail: true, runs: { verify: 77 }, runLogs: { 77: lines } });
  bounded.run(['100'], { REQUIRED_CHECKS: '', POLL_SECS: '0', FAILURE_LOG_LINES: '5' });
  assert.equal(bounded.prompt('implementer').match(/step \d{3}/g).join(' '), 'step 196 step 197 step 198 step 199 step 200', 'FAILURE_LOG_LINES bounds the excerpt');
  const own = scratch(t, { subIssues: [201], noProtection: true, requiredChecks: ['web', 'verify'], buckets: { web: 'fail', verify: 'fail' }, runs: { web: 78, verify: 77 }, runLogs: { 77: 'verify broke\n', 78: 'web broke\n' } });
  own.run(['100'], { REQUIRED_CHECKS: '', POLL_SECS: '0' });
  assert.match(own.prompt('implementer'), /verify broke/);
  assert.doesNotMatch(own.prompt('implementer'), /web broke/, 'with no required check known only the verify check\'s log is read');
});

test('a required check that registers only after the push is waited for, and the local gate does not stand in for it', t => {
  const { run, gh, log } = scratch(t, { requiredChecks: ['verify'], appearAfter: 1 });
  const r = run(['100'], { REQUIRED_CHECKS: 'verify', POLL_SECS: '0', VERIFY_CMD: 'false' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(gh().prs.map(p => p.ready), [true, true]);
  assert.equal(log().filter(l => l.startsWith('implementer')).length, 2, 'no fix round was spent on a check that had not registered yet');
});

test('with a required check, the implementer is told to run CHECK_CMD and never the verify command, which CI runs', t => {
  const { run, prompt } = scratch(t, { requiredChecks: ['verify'] });
  const r = run(['100'], { REQUIRED_CHECKS: 'verify', POLL_SECS: '0', VERIFY_CMD: 'make verify', CHECK_CMD: 'make check' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const gate = prompt('implementer').split('\n').find(l => l.startsWith('Gate:'));
  assert.match(gate, /`make check`/);
  assert.match(gate, /never run `make verify`/);
});

test('with a required check and no CHECK_CMD, the implementer is told to run the focused tests', t => {
  const { run, prompt } = scratch(t, { requiredChecks: ['verify'] });
  assert.equal(run(['100'], { REQUIRED_CHECKS: 'verify', POLL_SECS: '0', VERIFY_CMD: 'make verify' }).status, 0);
  assert.match(prompt('implementer'), /^Gate: the focused tests the change touches; never run `make verify`/m);
});

test('with no CI (REQUIRED_CHECKS=none) the verify command stays the implementer\'s gate', t => {
  const { run, prompt } = scratch(t);
  assert.equal(run(['100'], { VERIFY_CMD: 'true', CHECK_CMD: 'make check' }).status, 0);
  assert.match(prompt('implementer'), /^Gate: `true`\./m);
});

test('a required check reported only after other checks ran past CHECK_POLLS is waited for while they are pending, with no fix round', t => {
  const { run, gh, log } = scratch(t, { requiredChecks: ['verify'], appearAfter: 10, pendingFor: 10 });
  const r = run(['100'], { REQUIRED_CHECKS: 'verify', POLL_SECS: '0', CHECK_POLLS: '2' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(gh().checkCalls > 10, 'it polled past CHECK_POLLS while a check was pending');
  assert.doesNotMatch(r.stdout, /required check failed|no required check reported/);
  assert.equal(log().filter(l => l.startsWith('implementer')).length, 2, 'one implementer session per slice');
  assert.deepEqual(gh().prs.map(p => [p.ready, p.labels]), [[true, []], [true, []]]);
});

test('a required check that never registers, with nothing pending, stops the slice as unreported: no fix round, the PR an unlabelled draft', t => {
  const { run, gh, log } = scratch(t, { requiredChecks: ['verify'], appearAfter: 1000 });
  const r = run(['100'], { REQUIRED_CHECKS: 'verify', POLL_SECS: '0', CHECK_POLLS: '2' });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /stopped on #201: no required check reported on [0-9a-f]{8}/);
  assert.doesNotMatch(r.stdout, /required check failed/);
  assert.deepEqual(log().map(l => l.split(' ')[0]), ['implementer'], 'no implementer is sent to fix a check that never ran');
  assert.deepEqual([gh().prs[0].ready, gh().prs[0].labels], [false, []]);
  assert.match(gh().prs[0].comments.find(c => c.body.startsWith('loop run log')).body, /no required check reported/);
});

test('CHECK_WAIT_SECS caps the wait for a required check while other checks stay pending', t => {
  const { run, gh, log } = scratch(t, { requiredChecks: ['verify'], appearAfter: 1000, pendingFor: 1000 });
  const r = run(['100'], { REQUIRED_CHECKS: 'verify', POLL_SECS: '0', CHECK_WAIT_SECS: '0' }, { timeout: 30000 });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /stopped on #201: no required check reported on [0-9a-f]{8}/);
  assert.equal(log().length, 1);
  assert.deepEqual([gh().prs[0].ready, gh().prs[0].labels], [false, []]);
});

test('required checks set through rulesets alone are waited for, not skipped for the local gate', t => {
  const rules = [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'verify' }] } }, { type: 'deletion' }];
  const { run, gh, log } = scratch(t, { requiredChecks: ['verify'], noProtection: true, rules, appearAfter: 1 });
  const r = run(['100'], { REQUIRED_CHECKS: '', POLL_SECS: '0', VERIFY_CMD: 'false' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(gh().prs.map(p => p.ready), [true, true]);
  assert.equal(log().filter(l => l.startsWith('implementer')).length, 2);
});

test('with no source of required checks the loop fails closed: it waits for the PR\'s own checks and never readies without them', t => {
  const none = scratch(t, { noProtection: true });
  assert.match(none.run(['100'], { REQUIRED_CHECKS: '', POLL_SECS: '0', CHECK_POLLS: '2' }).stdout, /stopped on #201: no required check reported/);
  assert.deepEqual([none.gh().prs[0].ready, none.gh().prs[0].labels], [false, []]);
  const late = scratch(t, { noProtection: true, requiredChecks: ['verify'], appearAfter: 10, pendingFor: 10 });
  assert.equal(late.run(['100'], { REQUIRED_CHECKS: '', POLL_SECS: '0', CHECK_POLLS: '2' }).status, 0, 'a verify check reported once other checks finish is waited for');
  const own = scratch(t, { noProtection: true, requiredChecks: ['verify'], appearAfter: 1 });
  assert.equal(own.run(['100'], { REQUIRED_CHECKS: '', POLL_SECS: '0' }).status, 0, 'the verify check registers and passes');
  const other = scratch(t, { noProtection: true, requiredChecks: ['ci'] });
  assert.notEqual(other.run(['100'], { REQUIRED_CHECKS: '', POLL_SECS: '0', CHECK_POLLS: '2' }).status, 0, 'a check that is not the verify check does not stand in for it');
});

test('with no required check known the loop waits on the verify check alone: a failing other check does not fail the round', t => {
  const { run, gh } = scratch(t, { noProtection: true, requiredChecks: ['web', 'verify'], buckets: { web: 'fail' } });
  assert.equal(run(['100'], { REQUIRED_CHECKS: '', POLL_SECS: '0' }).status, 0);
  assert.deepEqual(gh().prs.map(p => p.ready), [true, true]);
  const red = scratch(t, { noProtection: true, requiredChecks: ['web', 'verify'], buckets: { verify: 'fail' } });
  assert.notEqual(red.run(['100'], { REQUIRED_CHECKS: '', POLL_SECS: '0' }).status, 0, 'a failing verify check still fails it');
});

test('a fix round that makes no new commit stops at once without judging the same head again', t => {
  const { run, gh, log } = scratch(t);
  const r = run(['100'], { FAKE_VERDICT: 'changes', FAKE_ONCE: '1' });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /stopped on #201: no fix commit/);
  assert.deepEqual(log().map(l => l.split(' ')[0]), ['implementer', 'reviewer', 'implementer']);
  assert.deepEqual(gh().prs[0].labels, []);
});

test('rerunning the loop resumes a slice: its worktree, branch and PR are reused', t => {
  const { run, gh, work } = scratch(t);
  assert.notEqual(run(['100'], { FAKE_VERDICT: 'changes' }).status, 0);
  const r = run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(gh().prs.map(p => [p.number, p.ready]), [[301, true], [302, true]], 'slice 201 kept PR 301');
  rmSync(join(work, '.worktrees', 'loop-201'), { recursive: true, force: true });
  git(work, 'worktree', 'prune');
  assert.equal(run().status, 0, 'a branch with no worktree is checked out again');
});

test('the composed prompts state the loop contract over the drive steps they wrap', t => {
  const { run, prompt } = scratch(t);
  assert.equal(run().status, 0);
  assert.match(prompt('implementer'), /plain `git commit`/);
  assert.match(prompt('reviewer'), /<!-- loop:verdict head=[0-9a-f]+ approved\|changes -->/);
  assert.match(prompt('reviewer'), /not through review-post/);
  // A headless session may be refused the skill call, and says nothing about it: the text itself is in its task.
  for (const text of [/^# Build$/m, /^# Architecture$/m, /^- Brand IDs/m]) { assert.match(prompt('implementer'), text); assert.doesNotMatch(prompt('reviewer'), text); }
});

test('an implementer that commits nothing on a dependent slice stops the loop even though its blocker branch has commits', t => {
  const { run, gh } = scratch(t);
  const r = run(['100'], { FAKE_NO_COMMIT_ISSUE: '202' });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /stopped on #202: the implementer made no commit/);
  assert.equal(gh().prs[0].ready, true);
});

test('a session that overruns the cap is stopped', t => {
  const { run, log } = scratch(t);
  const r = run(['100'], { FAKE_SLEEP: '30', CAP_SECS: '1' });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /implementer failed or hit its cap/);
  assert.equal(log().length, 1);
});

// Fake resources: $FAKE_LEAK lists what runs, one `<kind> <id>` per line; releasing one removes it and logs it.
const leaky = (t, root = mkdtempSync(join(tmpdir(), 'res-'))) => {
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const list = join(root, 'running'); const released = join(root, 'released');
  writeFileSync(list, 'simulator USER-OWN\n');
  return { list, released, env: { FAKE_LEAK: list, RESOURCES_CMD: `cat ${list}`, RELEASE_CMD: `cat >/dev/null; echo "$1 $2" >> ${released}; grep -vxF "$1 $2" ${list} > ${list}.t; mv ${list}.t ${list}` } };
};

test('every simulator and emulator an implementer leaves running is stopped after its session and logged, even by a RELEASE_CMD that reads stdin; one running before it is left alone', t => {
  const { run, gh } = scratch(t); const r = leaky(t);
  assert.equal(run(['100'], r.env).status, 0);
  assert.deepEqual(readFileSync(r.released, 'utf8').trim().split('\n'), ['emulator emulator-201', 'simulator SIM-201', 'emulator emulator-202', 'simulator SIM-202']);
  assert.equal(readFileSync(r.list, 'utf8'), 'simulator USER-OWN\n');
  assert.match(gh().prs[0].comments.map(c => c.body).join('\n'), /implementer left simulator SIM-201 running; the loop stopped it/);
});

test('a session stopped at its cap still has what it started released', t => {
  const { run } = scratch(t); const r = leaky(t);
  const out = run(['100'], { ...r.env, FAKE_SLEEP: '30', CAP_SECS: '1' });
  assert.notEqual(out.status, 0);
  assert.equal(readFileSync(r.released, 'utf8').trim(), 'emulator emulator-201\nsimulator SIM-201');
  assert.match(out.stdout, /implementer left simulator SIM-201 running; the loop stopped it/);
});

test('a simulator a REVIEW_CMD leaves running is stopped after it too', t => {
  const { run } = scratch(t, { subIssues: [201] }); const r = leaky(t);
  const out = run(['100'], { ...r.env, REVIEW_CMD: `echo "simulator REVIEW-SIM" >> ${r.list}; ${reviewCommand(['approved'])}` });
  assert.match(out.stdout, /REVIEW_CMD left simulator REVIEW-SIM running; the loop stopped it/);
});

test('a resource the loop cannot stop is reported, not hidden', t => {
  const { run } = scratch(t); const r = leaky(t);
  const out = run(['100'], { ...r.env, RELEASE_CMD: 'exit 1' });
  assert.match(out.stdout, /implementer left simulator SIM-201 running; the loop could not stop it/);
});

test('one identity runs every session: no token is handed to any role, and the loop names no reviewer account variable', t => {
  const { run, log } = scratch(t);
  assert.equal(run().status, 0);
  assert.ok(log().every(l => !l.includes('token=') || l.includes('token=none')));
  assert.doesNotMatch(readFileSync(recipe, 'utf8'), /REVIEWER_(TOKEN|USER|LOGIN)/);
});

const PUB_STATE = { visibility: 'PUBLIC', blockedBy: {}, subIssues: [201, 202, 203, 204, 205], issues: Object.fromEntries([[100, 'o'], [201, 'o'], [202, 'mallory'], [203, 'mallory'], [204, 'mallory'], [205, 'ann']].map(([n, u]) => [n, { number: n, title: `t${n}`, body: `Do ${n}`, state: 'open', user: { login: u } }])),
  timeline: { 203: [{ event: 'labeled', label: { name: 'owner:approved' }, actor: { login: 'o' }, created_at: '2026-01-02' }], 204: [{ event: 'labeled', label: { name: 'owner:approved' }, actor: { login: 'o' }, created_at: '2026-01-02' }], 202: [{ event: 'labeled', label: { name: 'owner:approved' }, actor: { login: 'mallory' }, created_at: '2026-01-02' }] },
  edits: { 203: [{ editor: { login: 'o' }, createdAt: '2026-01-03' }], 204: [{ editor: { login: 'mallory' }, createdAt: '2026-01-03' }] } };

test('in a public repository only owner, trusted-author and owner-approved issues are picked, and a later outsider edit voids the approval', t => {
  const { run, log } = scratch(t, PUB_STATE);
  const r = run(['100'], { GH_LOGIN: 'o', TRUSTED_AUTHORS: 'ann' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(log().filter(l => l.startsWith('implementer')).map(l => l.split(' ')[1]), ['issue=201', 'issue=203', 'issue=205']);
  assert.match(r.stdout, /skipped #202: untrusted author/);
  assert.match(r.stdout, /skipped #204: untrusted author/);
});

test('in a private repository the author of an issue does not matter', t => {
  const { run, log } = scratch(t, { ...PUB_STATE, visibility: 'PRIVATE' });
  assert.equal(run(['100'], { GH_LOGIN: 'o' }).status, 0);
  assert.equal(log().filter(l => l.startsWith('implementer')).length, 5);
});

test('in a public repository a verdict comment from an untrusted author is dropped, so the PR is not approved', t => {
  const { run, gh } = scratch(t, { ...PUB_STATE, subIssues: [201] });
  assert.notEqual(run(['100'], { GH_LOGIN: 'mallory' }).status, 0);
  assert.equal(gh().prs[0].ready, false);
  assert.equal(gh().merges, undefined);
});

test('fallback mode (plan without branch protection) also enables auto-merge, once the verify check has passed', t => {
  const { run, gh } = scratch(t, { plan403: true, requiredChecks: ['verify'] }); // the plan's 403 body on stdout is not a required check name
  const r = run(['100'], { REQUIRED_CHECKS: '', POLL_SECS: '0' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(gh().merges.map(m => m.pr), [301, 302]);
  assert.deepEqual(gh().prs.map(p => p.ready), [true, true]);
});

test('without an approval on the head the PR is neither ready nor merged, in either mode', t => {
  for (const state of [{}, { plan403: true }]) {
    const s = scratch(t, state);
    assert.notEqual(s.run(['100'], { FAKE_VERDICT: 'changes' }).status, 0);
    assert.equal(s.gh().merges, undefined);
    assert.equal(s.gh().prs[0].ready, false);
  }
});

test('the loop and hook carry their line budgets and name no person, account or path of the author', () => {
  const lines = f => readFileSync(f, 'utf8').split('\n').length - 1;
  assert.ok(lines(recipe) + lines(hook) + lines(join(loopDir, 'check-protection.sh')) <= 160, 'loop, hook and check total 160 lines');
  for (const f of [recipe, hook, join(loopDir, 'prototyping.sh')]) assert.doesNotMatch(readFileSync(f, 'utf8'), /filip|krawiec|\/Users\/|--admin/i, f);
});

test('the pre-push hook refuses a push to the default branch and a force-push, and allows a feature branch', t => {
  const { work } = scratch(t);
  git(work, 'config', 'core.hooksPath', loopDir);
  const push = (...args) => spawnSync('git', ['-C', work, 'push', ...args], { encoding: 'utf8' });
  writeFileSync(join(work, 'a.txt'), 'a');
  git(work, 'add', '.'); git(work, 'commit', '-qm', 'a');
  assert.match(push('origin', 'main').stderr, /refusing a push to the default branch/);
  git(work, 'switch', '-q', '-c', 'feature');
  assert.equal(push('-u', 'origin', 'feature').status, 0);
  git(work, 'commit', '-q', '--amend', '-m', 'rewritten');
  const forced = push('--force', 'origin', 'feature');
  assert.notEqual(forced.status, 0);
  assert.match(forced.stderr, /refusing a force-push/);
});

test('with VERIFY_CMD unset the loop fails naming the variable, before any gh call or agent session', t => {
  const { run, log, gh } = scratch(t);
  const r = run(['100'], { VERIFY_CMD: undefined });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /VERIFY_CMD is not set/);
  assert.deepEqual(log(), []);
  assert.deepEqual(gh().prs, []);
});

test('FIX_CMD, when set, is told to the implementer to run before the gate', t => {
  const { run, prompt } = scratch(t);
  assert.equal(run(['100'], { FIX_CMD: 'make fmt' }).status, 0);
  assert.match(prompt('implementer'), /`make fmt`[^\n]*before the gate/);
});

test('a .loop-pause file stops the run before the next slice and leaves the rest undelivered', t => {
  const { work, run, log } = scratch(t);
  writeFileSync(join(work, '.loop-pause'), '');
  const r = run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /paused: \.loop-pause is present/);
  assert.deepEqual(log(), [], 'no session starts while paused');
  assert.match(r.stdout, /not delivered: #201/);
});

test('MAX_IN_CI holds each push while that many open PRs have the verify check queued or running', t => {
  const { run, gh } = scratch(t, { subIssues: [201], inCi: [2, 2, 1] });
  const r = run(['100'], { MAX_IN_CI: '2', POLL_SECS: '0' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /waiting: 2 PRs in CI \(MAX_IN_CI=2\)/);
  assert.equal(r.stdout.match(/waiting:/g).length, 1, 'the wait is reported once');
  assert.equal(gh().ciPolls, 3, 'it pushes once a slot is free');
  assert.deepEqual(gh().prs.map(p => p.ready), [true]);
});

test('MAX_IN_CI defaults to off: the loop never counts PRs in CI', t => {
  const { run, gh } = scratch(t, { subIssues: [201], inCi: [5] });
  const r = run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(gh().ciPolls, undefined);
});

const queuedDraft = number => ({ number, head: `other-${number}`, labels: ['review:queued'], comments: [{ body: `Approved head: ${'a'.repeat(40)}.`, author: 'solo' }], files: [], ready: false });

test('QUEUE_CMD: an approved PR stays a draft labelled review:queued with its approved head, and the queue command, run in the project directory, promotes it behind the drafts that waited longer', t => {
  const { work, run, gh } = scratch(t, { subIssues: [201], prs: [queuedDraft(250), queuedDraft(251)] });
  const r = run(['100'], { QUEUE_CMD: 'fake-queue', POLL_SECS: '0' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const s = gh();
  assert.deepEqual(s.events, ['promoted 250', 'created 303', 'merged 250', 'promoted 251', 'merged 251', 'promoted 303'], 'the loop never moves its PR ahead of older drafts, and the drain runs until no draft is queued');
  const p = s.prs.find(x => x.number === 303);
  assert.match(p.comments.find(c => c.body.startsWith('Approved head:')).body, /^Approved head: [0-9a-f]{40}\./);
  assert.equal(s.merges, undefined, 'the queue command, not the loop, enables auto-merge');
  assert.equal(realpathSync(s.queueCwd), realpathSync(work));
});

test('QUEUE_OWNS_REVIEW: a pushed slice is marked ready for the queue, with no reviewer, label or auto-merge of the loop\'s own', t => {
  const { run, gh, log } = scratch(t, { subIssues: [201] });
  const r = run(['100'], { QUEUE_OWNS_REVIEW: '1' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(log().map(l => l.split(' ')[0]), ['implementer']);
  const p = gh().prs.find(x => x.head === 'loop/201');
  assert.equal(p.ready, true);
  assert.equal((p.labels || []).includes('review:queued'), false);
  assert.equal(gh().merges, undefined);
});

test('QUEUE_OWNS_REVIEW: a slice whose merge is the owner\'s is ready only with its owner label, and stays a draft when the label fails', t => {
  const lane = { subIssues: [201] };
  const labelled = scratch(t, lane);
  assert.equal(labelled.run(['100'], { QUEUE_OWNS_REVIEW: '1', FAKE_OWNER_MERGE: '1' }).status, 0);
  assert.deepEqual([labelled.gh().prs[0].ready, labelled.gh().prs[0].labels], [true, ['lane:owner']]);
  const failing = scratch(t, { ...lane, labelFails: true });
  const r = failing.run(['100'], { QUEUE_OWNS_REVIEW: '1', FAKE_OWNER_MERGE: '1' });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /stays a draft: it could not be labelled lane:owner/);
  assert.equal(failing.gh().prs[0].ready, false);
});

test('QUEUE_OWNS_REVIEW: a rerun leaves a slice whose ready PR the queue has, and resumes one whose PR is a draft', t => {
  const pr = (number, issue, ready) => ({ number, head: `loop/${issue}`, labels: [], comments: [], files: [], ready });
  const { run, log } = scratch(t, { blockedBy: {}, prs: [pr(301, 201, true), pr(302, 202, false)] });
  const r = run(['100'], { QUEUE_OWNS_REVIEW: '1' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /skipped #201: its PR is with the merge queue/);
  assert.deepEqual(log().map(l => l.split(' ')[1]), ['issue=202']);
});

test('QUEUE_OWNS_REVIEW: a slice whose blocker has not merged is not started, and the run says so', t => {
  const { run, gh, log } = scratch(t);
  const r = run(['100'], { QUEUE_OWNS_REVIEW: '1' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(log().map(l => l.split(' ')[0]), ['implementer']);
  assert.deepEqual(gh().prs.map(p => p.head), ['loop/201']);
  assert.match(r.stdout, /not delivered: #202/);
});

// A project review command: it posts the loop's verdict comment on the PR's head, as FAKE_AGENT's reviewer does.
const reviewCommand = verdicts => `node -e '
const fs = require("fs"); const file = process.env.GH_STATE; const s = JSON.parse(fs.readFileSync(file, "utf8"));
const p = s.prs.find(x => x.number === Number(process.argv[1])); const verdicts = ${JSON.stringify(verdicts)};
s.reviewed = (s.reviewed || []).concat(p.number); s.reviewCwd = process.cwd();
const head = require("child_process").execFileSync("git", ["rev-parse", "origin/" + p.head], { encoding: "utf8" }).trim();
p.comments.push({ body: "<!-- loop:verdict head=" + head + " " + verdicts[s.reviewed.length - 1] + " -->\\nFinding one", author: "solo" });
fs.writeFileSync(file, JSON.stringify(s));'`;

test('REVIEW_CMD reviews in place of the reviewer session: run in the project directory with the PR number, its findings go to the fix round and its approval delivers the slice', t => {
  const { work, run, gh, log, prompt } = scratch(t, { subIssues: [201] });
  const r = run(['100'], { REVIEW_CMD: reviewCommand(['changes', 'approved']) });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(log().map(l => l.split(' ')[0]), ['implementer', 'implementer'], 'no reviewer session starts');
  assert.deepEqual(gh().reviewed, [301, 301]);
  assert.equal(realpathSync(gh().reviewCwd), realpathSync(work));
  assert.match(prompt('implementer'), /Fix every Blocker and Important finding;[^]*Finding one/);
  assert.equal(gh().merges.length, 1);
});

test('a failing check before the first verdict does not use up the review\'s fix round: a first verdict of changes still gets one', t => {
  const failOnce = { subIssues: [201], requiredChecks: ['verify'], failWatches: 1 };
  const fixed = scratch(t, failOnce);
  const r = fixed.run(['100'], { REQUIRED_CHECKS: '', REVIEW_CMD: reviewCommand(['changes', 'approved']) });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fixed.log().length, 3, 'the check fix and the review fix each have a session');
  assert.deepEqual([fixed.gh().merges.length, fixed.gh().prs[0].labels], [1, []]);
  const never = scratch(t, failOnce);
  assert.match(never.run(['100'], { REQUIRED_CHECKS: '', REVIEW_CMD: reviewCommand(['changes', 'changes']) }).stdout, /not approved after one fix round/);
  assert.equal(never.log().length, 3, 'the review still gets only one fix round');
});

test('a REVIEW_CMD that posts no verdict on the head stops the slice, whatever it exits with, and starts no fix round', t => {
  const stale = `jq --arg h ${'b'.repeat(40)} '.prs[0].comments += [{body: ("<!-- loop:verdict head=" + $h + " approved -->"), author: "solo"}]' "$GH_STATE" > s.tmp && mv s.tmp "$GH_STATE"; :`;
  for (const REVIEW_CMD of ['false', 'true', stale]) {
    const { run, gh, log } = scratch(t, { subIssues: [201] });
    const r = run(['100'], { REVIEW_CMD });
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /REVIEW_CMD posted no verdict/);
    assert.equal(log().length, 1);
    assert.equal(gh().merges, undefined);
  }
});

test('an approval from a REVIEW_CMD that then fails merges nothing', t => {
  const { run, gh } = scratch(t, { subIssues: [201] });
  const r = run(['100'], { REVIEW_CMD: `failing() { ${reviewCommand(['approved', 'approved'])} "$1"; return 3; }; failing` });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /REVIEW_CMD approved nothing \(exit 3\)/);
  assert.equal(gh().merges, undefined);
});

test('QUEUE_CMD runs before each slice, so a merge frees the slot for the next slice\'s PR', t => {
  const { run, gh } = scratch(t);
  const r = run(['100'], { QUEUE_CMD: 'fake-queue', POLL_SECS: '0' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(gh().events, ['created 301', 'promoted 301', 'merged 301', 'created 302', 'promoted 302', 'merged 302']);
});

const openPr = (number, extra = {}) => ({ number, head: `other-${number}`, labels: [], comments: [], files: [], ready: false, ...extra });

test('MAX_OPEN_PRS starts no new slice until enough open PRs, drafts included, have merged', t => {
  const { run, gh } = scratch(t, { subIssues: [201], prs: [queuedDraft(250), queuedDraft(251)] });
  const r = run(['100'], { MAX_OPEN_PRS: '2', QUEUE_CMD: 'fake-queue', POLL_SECS: '0' }, { timeout: 30000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /waiting before #201: MAX_OPEN_PRS=2 PRs are open/);
  const { events } = gh();
  assert.ok(events.indexOf('merged 250') < events.indexOf('created 303'), events.join(', '));
});

test('MAX_OPEN_PRS ends the run when the open PRs do not land within DRAIN_SECS, or cannot be listed', t => {
  for (const state of [{ prs: [openPr(250), openPr(251)] }, { inReviewFails: true }]) {
    const { run, log } = scratch(t, { subIssues: [201], ...state });
    const r = run(['100'], { MAX_OPEN_PRS: '2', POLL_SECS: '0', DRAIN_SECS: '1' }, { timeout: 30000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /stopped before #201: MAX_OPEN_PRS=2 PRs are still open/);
    assert.match(r.stdout, /not delivered: #201/);
    assert.deepEqual(log(), [], 'no session starts');
  }
});

test('at MAX_OPEN_PRS a bug or a slice whose PR is open goes before a new slice, and PRs that wait for the owner do not count', t => {
  const issue = (number, labels = []) => ({ number, title: `slice ${number}`, body: 'Do it', state: 'open', labels });
  const issues = { 100: issue(100), 201: issue(201), 202: issue(202) }; const two = [openPr(250), openPr(251)];
  const first = { blockedBy: {}, issues, prs: two };
  for (const [state, next] of [
    [{ ...first, issues: { ...issues, 202: issue(202, [{ name: 'type:bug' }]) } }, 202],
    [{ ...first, prs: [...two, openPr(252, { head: 'loop/202' })] }, 202],
    [{ ...first, prs: two.map(p => ({ ...p, labels: ['lane:owner'] })) }, 201]]) {
    const { run, log } = scratch(t, state);
    const r = run(['100'], { MAX_OPEN_PRS: '2', POLL_SECS: '0', DRAIN_SECS: '1' }, { timeout: 30000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(log()[0] ?? '', new RegExp(`^implementer issue=${next} `), r.stdout);
  }
});

// A worktree on a proto/ branch, last committed to and touched `minutes` ago.
function prototype(work, minutes) {
  const tree = join(work, '..', 'proto'); const then = new Date(Date.now() - minutes * 60000);
  git(work, 'worktree', 'add', '-q', '-b', 'proto/dial', tree);
  const r = spawnSync('git', ['-C', tree, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'round'],
    { env: { ...process.env, GIT_COMMITTER_DATE: then.toISOString() } });
  assert.equal(r.status, 0);
  utimesSync(join(tree, '.git'), then, then);
  return tree;
}

test('no slice starts while the owner prototypes: a worktree just created, committed to or edited', t => {
  for (const use of [
    work => prototype(work, 0),
    work => utimesSync(join(prototype(work, 120), '.git'), new Date(), new Date()),
    work => writeFileSync(join(prototype(work, 120), 'new round.txt'), 'x'),
  ]) {
    const { work, bin, run, log } = scratch(t);
    use(work);
    writeFileSync(join(bin, 'sleep'), `#!/bin/sh\ntouch '${join(work, '.loop-pause')}'\n`); chmodSync(join(bin, 'sleep'), 0o755);
    const r = run(['100'], {}, { timeout: 15000 });
    assert.match(r.stdout, /waiting: the owner is prototyping/);
    assert.deepEqual(log(), []);
  }
});

test('a prototype left alone for an hour, or PROTO_QUIET_MINS=0, holds nothing', t => {
  for (const [minutes, env] of [[120, {}], [0, { PROTO_QUIET_MINS: '0' }]]) {
    const { work, run, log } = scratch(t);
    prototype(work, minutes);
    const r = run(['100'], env, { timeout: 30000 });
    assert.doesNotMatch(r.stdout, /prototyping/);
    assert.notDeepEqual(log(), [], r.stdout + r.stderr);
  }
});

test('a .loop-pause that appears while the loop waits for MAX_OPEN_PRS ends the wait', t => {
  const { run, log } = scratch(t, { subIssues: [201], prs: [openPr(250), openPr(251)] });
  const r = run(['100'], { MAX_OPEN_PRS: '2', QUEUE_CMD: 'touch .loop-pause', POLL_SECS: '0', DRAIN_SECS: '20' }, { timeout: 15000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /paused: \.loop-pause is present/);
  assert.deepEqual(log(), []);
});

test('a slice chosen after a wait starts from the default branch that its blocker was merged into', t => {
  const { work, run, gh } = scratch(t);
  const merged = `node -e 'const fs=require("fs"),f=process.env.GH_STATE,s=JSON.parse(fs.readFileSync(f));s.waits=(s.waits||0)+1;const p=s.prs.find(x=>x.number===301);if(p&&s.waits>3){p.merged=true;s.issues[201].state="closed"}fs.writeFileSync(f,JSON.stringify(s))'`;
  const r = run(['100'], { MAX_OPEN_PRS: '1', QUEUE_CMD: merged, POLL_SECS: '0', DRAIN_SECS: '3' }, { timeout: 60000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /waiting before #202/);
  assert.equal(gh().prs.length, 2);
  assert.equal(git(work, 'rev-list', '--count', 'origin/main..loop/202').trim(), '1', 'it carries none of its blocker\'s commits');
});

test('a slice whose merge is the owner\'s is labelled lane:owner on its PR without a QUEUE_CMD too, so it never holds the next slice', t => {
  const { run, gh } = scratch(t, { blockedBy: {} });
  const r = run(['100'], { MAX_OPEN_PRS: '1', AUTO_MERGE: '0', POLL_SECS: '0', DRAIN_SECS: '1' }, { timeout: 30000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(gh().prs.map(p => p.labels), [['lane:owner'], ['lane:owner']]);
});

test('a MAX_OPEN_PRS that is not a number stops the run before any work', t => {
  const { run, log } = scratch(t);
  const r = run(['100'], { MAX_OPEN_PRS: 'two' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /MAX_OPEN_PRS must be a number, not 'two'/);
  assert.deepEqual(log(), []);
});

test('after the last slice the QUEUE_CMD drain stops when .loop-pause appears', t => {
  const { run, gh } = scratch(t, { subIssues: [201] });
  const r = run(['100'], { QUEUE_CMD: 'fake-queue; [ "$(jq .queueRuns "$GH_STATE")" -lt 2 ] || touch .loop-pause', POLL_SECS: '0', DRAIN_SECS: '2' }, { timeout: 30000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(gh().events, ['created 301', 'promoted 301'], 'PR #301 is left in review');
});

test('the QUEUE_CMD drain gives up after DRAIN_SECS while a PR is still queued', t => {
  const { run, gh } = scratch(t, { subIssues: [201] });
  const r = run(['100'], { QUEUE_CMD: 'true', POLL_SECS: '0', DRAIN_SECS: '1' }, { timeout: 30000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /queue: 1 PRs still queued after DRAIN_SECS=1/);
  assert.deepEqual(gh().prs.map(p => [p.ready, p.labels]), [[false, ['review:queued']]]);
});

test('the QUEUE_CMD drain ends at once when no PR is queued, though a lane:owner PR is still ready', t => {
  const { run, gh } = scratch(t, { subIssues: [], issues: { 100: { number: 100, title: 'epic', body: 'x', state: 'open', labels: [{ name: 'type:epic' }] } }, prs: [{ number: 250, head: 'other-250', labels: ['lane:owner'], comments: [], files: [], ready: true }] });
  const r = run(['100'], { QUEUE_CMD: 'fake-queue', POLL_SECS: '0', DRAIN_SECS: '5' }, { timeout: 30000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(gh().queueRuns, 1, 'one queue run finds nothing to promote');
  assert.doesNotMatch(r.stdout, /still/);
  assert.equal(gh().prs[0].merged, undefined, 'the owner-lane PR waits for the owner');
});

test('QUEUE_CMD: a slice whose merge is the owner\'s, or an AUTO_MERGE=0 run, is labelled lane:owner, so the queue promotes it but never merges it', t => {
  for (const [state, extra] of [[{ subIssues: [201] }, { FAKE_OWNER_MERGE: '1' }], [{ subIssues: [201] }, { AUTO_MERGE: '0' }]]) {
    const { run, gh } = scratch(t, state);
    const r = run(['100'], { QUEUE_CMD: 'fake-queue', POLL_SECS: '0', DRAIN_SECS: '5', ...extra }, { timeout: 30000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(gh().events, ['created 301', 'promoted 301'], JSON.stringify(extra));
    assert.deepEqual(gh().prs[0].labels, ['lane:owner']);
  }
});

test('without QUEUE_CMD a DRAIN_SECS that is not a number does not fail the run', t => {
  const { run } = scratch(t, { subIssues: [201] });
  const r = run(['100'], { DRAIN_SECS: '1h' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('a failing QUEUE_CMD is logged, not fatal: every slice is still delivered as a queued draft', t => {
  const { run, gh, log } = scratch(t);
  const r = run(['100'], { QUEUE_CMD: 'exit 3', DRAIN_SECS: '0' }, { timeout: 30000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /queue: QUEUE_CMD failed \(exit 3\)/);
  assert.equal(log().filter(l => l.startsWith('implementer')).length, 2);
  assert.deepEqual(gh().prs.map(p => [p.ready, p.labels]), [[false, ['review:queued']], [false, ['review:queued']]]);
  assert.equal(gh().merges, undefined);
});

test('the loop assigns its PR to ASSIGNEE', t => {
  const { run, gh } = scratch(t, { subIssues: [201] });
  const r = run(['100'], { ASSIGNEE: 'octo' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(gh().prs[0].assignee, 'octo');
});

test('the loop assigns its PR to nobody when ASSIGNEE is unset', t => {
  const { run, gh } = scratch(t, { subIssues: [201] });
  const r = run(['100']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(gh().prs[0].assignee, undefined);
});

test('QUEUE_CMD defaults to off: the loop marks its PR ready itself and never lists the queue', t => {
  const { run, gh } = scratch(t, { subIssues: [201] });
  const r = run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(gh().events, ['created 301', 'ready 301']);
  assert.deepEqual(gh().merges.map(m => m.pr), [301]);
  assert.equal(gh().reviewPolls, undefined);
});

test('after the last slice the loop merges main into each behind auto-merge PR, one at a time', t => {
  const open = number => ({ number, headRefName: `loop/${number}`, mergeStateStatus: 'BEHIND', autoMergeRequest: {} });
  const { run, gh } = scratch(t, { subIssues: [], autoPrs: [open(11), open(12)] });
  const r = run(['100'], { POLL_SECS: '0', DRAIN_SECS: '30' }, { timeout: 30000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(gh().updates, [{ pr: 11, waiting: 0 }, { pr: 12, waiting: 0 }], 'PR 12 is updated only after PR 11 left the list, never while another is in checks');
  assert.deepEqual((gh().unexpected || []).filter(c => !c.startsWith('api rate_limit')), []);
});

test('a behind PR is left alone with AUTO_MERGE=0', t => {
  const { run, gh } = scratch(t, { subIssues: [], autoPrs: [{ number: 11, headRefName: 'loop/11', mergeStateStatus: 'BEHIND', autoMergeRequest: {} }] });
  const r = run(['100'], { AUTO_MERGE: '0', POLL_SECS: '0', DRAIN_SECS: '5' }, { timeout: 30000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(gh().updates, undefined);
});

const PROOF = `work

## Proof
| Criterion | Reached from | Fails without it |
| --- | --- | --- |
| It works | the start screen | \`it works\` |

Also reads this: the settings screen, unchanged
Text about it: none names it, searched the guide

Co-authored-by: A <a@example.com>
Signed-off-by: B <b@example.com>
`;
function proving(t, state, setting = 'require_proof=1\n') {
  const s = scratch(t, { subIssues: [201], ...state });
  mkdirSync(join(s.work, '.agents')); writeFileSync(join(s.work, '.agents/issue-gate'), setting);
  git(s.work, 'add', '.'); git(s.work, 'commit', '-qm', 'gate'); git(s.work, 'push', '-q', 'origin', 'main');
  const file = join(s.work, '..', 'proof.txt'); writeFileSync(file, PROOF);
  const set = change => { const now = s.gh(); change(now); writeFileSync(join(s.work, '..', 'gh-state.json'), JSON.stringify(now)); };
  return { ...s, set, proof: text => writeFileSync(file, text), run: extra => s.run(['100'], { QUEUE_OWNS_REVIEW: '1', FAKE_PROOF_FILE: file, ...extra }), sessions: () => s.log().filter(l => l.startsWith('implementer')).length };
}

test('require_proof: the PR carries the proof of the commit message and is marked ready', t => {
  const s = proving(t); const r = s.run({ FAKE_PROOF: 'always' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const [pr] = s.gh().prs;
  assert.match(pr.body, /^Closes #201\n\n<!-- loop:proof \w+ -->\n## Proof\n[^]*Text about it: none names it/); assert.doesNotMatch(pr.body, /example\.com/);
  assert.equal(pr.ready, true); assert.equal(s.sessions(), 1);
});

test('require_proof: an implementer that left it out is asked once more, with the reason', t => {
  const s = proving(t); const r = s.run({ FAKE_PROOF: 'retry' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(s.prompt('implementer'), /no `## Proof` section[^]*end of a commit's message/);
  assert.equal(s.gh().prs[0].ready, true); assert.equal(s.sessions(), 2);
});

test('require_proof: without it the pushed PR stays a draft with the reason in its log; a rerun completes it', t => {
  const s = proving(t); const r = s.run();
  assert.equal(r.status, 1); assert.equal(s.sessions(), 2);
  assert.equal(s.gh().prs[0].ready, false); assert.match(s.gh().prs[0].comments.at(-1).body, /stays a draft: .*no `## Proof` section/);
  assert.equal(s.run({ FAKE_PROOF: 'always' }).status, 0);
  const { prs } = s.gh(); assert.equal(prs.length, 1); assert.equal(prs[0].ready, true); assert.match(prs[0].body, /^Closes #201\n\n<!-- loop:proof \w+ -->\n## Proof/);
});

test('a project that asks for no proof gets one session and the body it had', t => {
  const s = scratch(t, { subIssues: [201] });
  assert.equal(s.run(['100'], { QUEUE_OWNS_REVIEW: '1' }).status, 0);
  assert.equal(s.gh().prs[0].body, 'Closes #201'); assert.equal(s.gh().prs[0].ready, true);
  assert.equal(s.log().length, 1);
});

test('require_proof: a refused proof on the PR is replaced by the next run\'s, and other text a person wrote is kept', t => {
  const s = proving(t); s.proof(PROOF.replace('the start screen', 'TBD'));
  assert.equal(s.run({ FAKE_PROOF: 'always' }).status, 1); assert.match(s.gh().prs[0].body, /TBD/);
  s.set(now => { now.prs[0].body = now.prs[0].body.replace('Closes #201', 'Closes #201\n\nBy hand.') + '\n\n## Notes\nkept'; });
  s.proof(PROOF); const r = s.run({ FAKE_PROOF: 'always' });
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.equal(s.sessions(), 3);
  const { body, ready } = s.gh().prs[0]; assert.equal(ready, true);
  assert.match(body, /^Closes #201\n\nBy hand\.\n\n<!-- loop:proof \w+ -->\n## Proof\n[^]*the start screen[^]*\n\n## Notes\nkept$/); assert.doesNotMatch(body, /TBD/);
});

test('require_proof: no PR is marked ready when its body cannot be read or written; an empty body is filled', t => {
  for (const [change, ready, sessions] of [[now => { now.viewFails = true; }, false, 3], [now => { now.editFails = true; }, false, 3], [now => { now.prs[0].body = ''; }, true, 3]]) {
    const s = proving(t); assert.equal(s.run().status, 1);
    s.set(change); s.run({ FAKE_PROOF: 'always' });
    const [pr] = s.gh().prs; assert.equal(pr.ready, ready); assert.equal(s.sessions(), sessions);
    if (ready) assert.match(pr.body, /^Closes #201\n\n<!-- loop:proof \w+ -->\n## Proof/);
  }
});

test('require_proof: a session that fails while it adds the proof leaves the PR a draft', t => {
  const s = proving(t); const r = s.run({ FAKE_PROOF: 'retry', FAKE_PROOF_EXIT: '9' });
  assert.equal(r.status, 1); assert.equal(s.gh().prs[0].ready, false); assert.match(r.stdout, /failed or hit its cap \(exit 9\)/);
});

test('require_proof: a slice does not pass with the proof of the blocker it was cut from, once that is squashed', t => {
  const s = proving(t, { subIssues: [201, 202] });
  assert.equal(s.run({ QUEUE_OWNS_REVIEW: '', FAKE_PROOF: 'always', FAKE_NO_COMMIT_ISSUE: '202', FAKE_PROOF_NOT: '202' }).status, 1);
  s.set(now => { now.subIssues = [202]; now.issues[201].state = 'closed'; });
  const r = s.run({ QUEUE_OWNS_REVIEW: '' });
  assert.equal(r.status, 1); assert.match(r.stdout, /asked once more/); assert.equal(s.gh().prs.find(p => p.head === 'loop/202').ready, false);
});

test('require_proof: a fix round\'s proof replaces the first one', t => {
  const s = proving(t); const first = s.run({ QUEUE_OWNS_REVIEW: '', FAKE_PROOF: 'always', FAKE_VERDICT: 'changes' });
  assert.equal(first.status, 1); s.proof(PROOF.replace('the start screen', 'the fixed screen'));
  assert.equal(s.run({ QUEUE_OWNS_REVIEW: '', FAKE_PROOF: 'always' }).status, 0);
  assert.match(s.gh().prs[0].body, /the fixed screen/); assert.doesNotMatch(s.gh().prs[0].body, /the start screen/);
});

test('what a person corrected in the proof, or wrote below it, stays until a newer commit brings a proof', t => {
  for (const setting of ['require_proof=1\n', '']) {
    const s = proving(t, {}, setting); const loop = extra => s.run({ QUEUE_OWNS_REVIEW: '', ...extra });
    assert.equal(loop({ FAKE_PROOF: 'always', FAKE_VERDICT: 'changes' }).status, 1);
    s.set(now => { now.prs[0].body = now.prs[0].body.replace('the start screen', 'Settings, by hand') + '\n\nSize: generated file'; });
    const { body } = s.gh().prs[0];
    assert.equal(loop().status, 0); assert.equal(s.gh().prs[0].body, body);
  }
});

test('a proof goes above a hand-written one the gate refuses and above an open code fence, once', t => {
  for (const rest of ['## Summary\nx\n\n### Proof\nTBD\n\n### Notes\nkept', '```\nleft open']) {
    const s = proving(t); assert.equal(s.run().status, 1);
    s.set(now => { now.prs[0].body = `Closes #201\n\n${rest}`; });
    const r = s.run({ FAKE_PROOF: 'always' }); assert.equal(r.status, 0, r.stdout);
    const { body } = s.gh().prs[0]; assert.ok(body.endsWith(rest)); assert.equal(body.match(/It works/g).length, 1); assert.equal(s.sessions(), 3);
  }
});

test('require_proof: a git that prints signatures does not switch the check off', t => {
  const s = proving(t); git(s.work, 'config', 'log.showSignature', 'true');
  const r = s.run(); assert.equal(r.status, 1); assert.match(r.stdout, /asked once more/); assert.equal(s.gh().prs[0].ready, false);
});

test('a proof script that fails leaves a draft where the project asks for the proof, and changes nothing elsewhere', t => {
  for (const [setting, status] of [['require_proof=1\n', 1], ['', 0]]) {
    const s = proving(t, {}, setting); assert.equal(s.run({ FAKE_NO_COMMIT: '1' }).status, 1);
    git(s.work, 'config', 'branch.loop/201.start', 'f'.repeat(40));
    const r = s.run({ FAKE_PROOF: 'always' }); assert.equal(r.status, status, r.stdout);
    assert.equal(s.gh().prs[0].ready, !status); if (status) assert.match(r.stdout, /could not be put on the PR/);
  }
});

test("the implementer's task shows the proof's form only where the project asks for it, the reviewer's never", t => {
  const form = /in exactly this form[^]*## Proof\n\| Criterion \| Reached from \| Fails without it \|/;
  for (const setting of ['require_proof=1\n', '']) {
    const s = proving(t, {}, setting); const r = s.run({ FAKE_PROOF: 'always', QUEUE_OWNS_REVIEW: '' });
    assert.equal(r.status, 0, r.stdout + r.stderr); assert.equal(form.test(s.prompt('implementer')), setting !== '');
    assert.doesNotMatch(s.prompt('reviewer'), /exactly this form|Reached from/);
  }
});
