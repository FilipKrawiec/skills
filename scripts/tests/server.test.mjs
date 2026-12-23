import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pass, ready } from '../../plugins/common/workflow/loop/server.mjs';

const server = resolve(new URL('../../plugins/common/workflow/loop/server.mjs', import.meta.url).pathname);
const issue = (number, more = {}) => ({ number, title: `issue ${number}`, body: '', updated: 'a', labels: [], slices: 0, blockers: 0, ...more });
const pr = (number, more = {}) => ({ number, head: `x/${number}`, body: '', labels: [], ...more });
const MINUTE = 60e3;

// A world whose builders run until `end` is called.
function world(issues, pulls = [], cards) {
  const w = { issues, pulls, cards, dead: new Set(), said: [], reads: 0, time: 0, state: { running: {}, failed: {} } };
  const io = { now: () => w.time, alive: b => !w.dead.has(b.pid), github: () => { w.reads++; return { issues: w.issues, pulls: w.pulls, cards: w.cards }; },
    fresh: () => { w.fresh = (w.fresh ?? 0) + 1; }, build: each => ({ pid: `${each.number}@${w.time}`, command: '' }), save: s => { w.saved = structuredClone(s); }, say: line => w.said.push(line) };
  w.pass = (settings = {}) => pass(io, settings, w.state);
  w.end = (number, minutes = 10) => { w.time += minutes * MINUTE; w.dead.add(w.state.running[number].pid); };
  return w;
}

test('it fills every session, and the next ready issue starts as soon as one builder ends', () => {
  const w = world([1, 2, 3, 4, 5].map(n => issue(n)));
  assert.deepEqual(w.pass(), [1, 2, 3]);
  assert.deepEqual(w.pass(), []);
  assert.equal(w.reads, 1, 'a full server asks GitHub nothing');
  w.pulls.push(pr(90, { head: 'loop/2' }));
  w.end(2);
  assert.deepEqual(w.pass(), [4]);
  assert.deepEqual(Object.keys(w.saved.running), ['1', '3', '4']);
  assert.deepEqual(world([1, 2, 3].map(n => issue(n))).pass({ sessions: 1 }), [1]);
});

test('with `only` set, an issue without such a label waits, and a draft to finish still starts', () => {
  const w = world([issue(1), issue(2, { labels: ['type:bug'] }), issue(3, { labels: ['type:story'] }), issue(4)], [pr(90, { head: 'loop/4', draft: true })]);
  assert.deepEqual(w.pass({ only: ['type:bug'] }), [2, 4]);
  assert.match(w.said.join('\n'), /#1 not labelled type:bug, #3 not labelled type:bug/);
  assert.deepEqual(world([issue(1)]).pass(), [1]);
});

test('with a free place it asks GitHub once a minute, and at once when a builder ends', () => {
  const w = world([issue(1)]);
  w.pass();
  for (let second = 10; second < 3600; second += 10) { w.time = second * 1000; w.pass(); }
  assert.equal(w.reads, 60);
  w.end(1, 0);
  w.pass();
  assert.equal(w.reads, 61);
});

test('an issue is ready in an epic or on its own, and never while something holds it', () => {
  const issues = [issue(1), issue(2, { labels: ['type:epic'] }), issue(3, { slices: 2 }), issue(4, { blockers: 1 }), issue(5, { labels: ['lane:owner'] }), issue(6), issue(7), issue(8), issue(9), issue(10), issue(11, { parent: true })];
  const pulls = [pr(90, { body: 'Closes #6' }), pr(91, { head: 'loop/7' })];
  const cards = [{ number: 1, status: 'Todo' }, { number: 8, status: 'Blocked' }, { number: 9, status: 'In progress' }, { number: 11, status: 'Backlog' }];
  const { start, left } = ready({ issues, pulls, cards, state: { running: { 10: {} }, failed: {} }, skip: ['lane:owner'] });
  assert.deepEqual(start.map(i => i.number), [1]);
  assert.deepEqual(left.map(l => l.reason), ['type:epic', 'has sub-issues', 'blocked by an open issue', 'lane:owner', 'has an open PR', 'has an open PR', 'card in Blocked', 'card in In progress', 'being built', 'waits its turn in Backlog']);
});

test('while the default branch is red its issue goes first, and only bugs and drafts to finish start beside it', () => {
  const issues = [issue(1), issue(2, { labels: ['type:bug'] }), issue(3), issue(4, { labels: ['line:stopped'] })];
  const pulls = [pr(90, { head: 'loop/3', draft: true })];
  const given = { pulls, state: { running: {}, failed: {} }, skip: [] };
  const { start, left } = ready({ issues, ...given });
  assert.deepEqual(start.map(i => i.number), [4, 2, 3]);
  assert.deepEqual(left, [{ number: 1, reason: 'waits for #4: the default branch is red' }]);
  assert.deepEqual(ready({ issues: issues.slice(0, 3), ...given }).start.map(i => i.number), [1, 2, 3], 'and all go on once it is closed');
});

test('board priority goes first, then Todo before Backlog, then board order, then issues not on the board', () => {
  const cards = [{ number: 6, status: 'Backlog' }, { number: 4, status: 'Todo' }, { number: 3, status: 'Todo' }, { number: 2, status: 'Todo', priority: 'P1' }, { number: 5, status: 'Todo', priority: 'P0' }];
  const order = state => ready({ issues: [1, 2, 3, 4, 5, 6].map(n => issue(n)), pulls: [], cards, state, skip: [] }).start.map(i => i.number);
  assert.deepEqual(order({ running: {}, failed: {} }), [5, 2, 4, 3, 6, 1]);
  assert.deepEqual(order({ running: {}, failed: { 5: { times: 1, updated: 'a' } } }), [2, 4, 3, 6, 1, 5], 'one that failed goes last');
});

test('a builder that leaves no PR is tried three times, then its issue waits for an edit', () => {
  const w = world([issue(1)], [], [{ number: 1, status: 'Todo' }]);
  for (let i = 0; i < 3; i++) { assert.deepEqual(w.pass(), [1], `try ${i + 1}`); w.cards[0].status = 'In progress'; w.end(1); }
  assert.deepEqual(w.pass(), []);
  assert.match(w.said.at(-1), /nothing ready: #1 failed 3 times/);
  w.issues[0].updated = 'b'; w.time += MINUTE;
  assert.deepEqual(w.pass(), [1]);
});

test('a builder that ends at once pauses everything, longer each time, and uses up no try', () => {
  const w = world([issue(1), issue(2)]);
  for (const minutes of [1, 2, 4, 8, 10, 10]) {
    assert.equal(w.pass({ sessions: 1 }).length, 1);
    w.end(Object.keys(w.state.running)[0], 0);
    assert.deepEqual(w.pass({ sessions: 1 }), []);
    w.time += minutes * MINUTE - 1;
    assert.deepEqual(w.pass({ sessions: 1 }), [], `${minutes} minutes`);
    w.time += 1;
  }
  assert.equal(w.state.failed[1].times, 0);
});

test('issues whose builders always end at once do not keep the others waiting', () => {
  const w = world([1, 2, 3, 4].map(n => issue(n)));
  w.pass(); for (const n of [1, 2, 3]) w.end(n, 0);
  w.pass(); w.time += MINUTE;
  assert.equal(w.pass()[0], 4);
});

test('a draft the loop left unfinished is built on, and holds no place among the open PRs', () => {
  const draft = more => pr(90, { head: 'loop/1', body: 'Closes #1', draft: true, ...more });
  assert.deepEqual(world([issue(1)], [draft()]).pass({ maxOpenPrs: 1 }), [1]);
  assert.deepEqual(world([issue(1)], [draft({ labels: ['review:queued'] })]).pass(), []);
  assert.deepEqual(world([issue(1)], [draft({ head: 'claude/x' })]).pass(), [], "somebody's draft");
});

test('each builder is saved before the next one starts', () => {
  const w = world([issue(1), issue(2)]), saved = [];
  pass({ now: () => 0, alive: () => true, github: () => w, fresh() {}, say() {}, save: s => saved.push(Object.keys(s.running)), build: () => ({ pid: 1 }) }, {}, w.state);
  assert.deepEqual(saved.slice(0, 2), [['1'], ['1', '2']]);
});

test('no builder starts while too many PRs are open; a PR that waits for the owner does not count', () => {
  const w = world([issue(1), issue(2)], [pr(90), pr(91), pr(92, { labels: ['lane:owner'] })]);
  assert.deepEqual(w.pass({ maxOpenPrs: 2 }), []);
  assert.match(w.said.at(-1), /waiting: 2 PRs are open, the limit is 2/);
  w.time += MINUTE;
  assert.deepEqual(w.pass({ maxOpenPrs: 3 }), [1, 2], 'a builder at work is not an open PR yet');
});

// The real process against a fake `gh` and a fake builder.
function checkout(t, settings, issues) {
  const root = mkdtempSync(join(tmpdir(), 'server-')); const bin = join(root, 'bin');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(bin); mkdirSync(join(root, '.agents'));
  assert.equal(spawnSync('git', ['init', '-q', root]).status, 0);
  writeFileSync(join(root, '.agents/server.json'), JSON.stringify(settings));
  writeFileSync(join(root, 'issues.json'), JSON.stringify([issues.map(n => ({ number: n, title: `(engine) ${n}`, body: null, updated_at: 'a', labels: [] }))]));
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncase "$*" in *issues*) cat "${root}/issues.json" ;; *pulls*) echo '[[]]' ;; *) exit 1 ;; esac\n`);
  writeFileSync(join(bin, 'builder'), `#!/bin/sh\necho "$1 $MODEL$ANTHROPIC_API_KEY$CLAUDE_CODE_X$MAX_OPEN_PRS" >> "${root}/built"\nsleep 30\n`);
  for (const f of ['gh', 'builder']) chmodSync(join(bin, f), 0o755);
  return { root, env: { ...process.env, ANTHROPIC_API_KEY: 'key', CLAUDE_CODE_X: 'x', PATH: `${bin}:${process.env.PATH}` } };
}
const until = async check => { for (let i = 0; i < 100; i++) { if (check()) return; await new Promise(done => setTimeout(done, 100)); } assert.fail('timed out'); };

test('the process starts the builders with their settings, and after a restart keeps those that still run', async t => {
  const { root, env } = checkout(t, { sessions: 2, stagger: 0, run: ['builder', '{issue}'], env: { MODEL: 'plain' }, strong: { match: ['\\(engine\\) 2'], env: { MODEL: 'strong' } } }, [1, 2, 3]);
  const state = join(root, '.git/builder-server/state.json');
  const running = () => (existsSync(state) ? JSON.parse(readFileSync(state, 'utf8')).running : {});
  t.after(() => { for (const { pid } of Object.values(running())) try { process.kill(-pid); } catch {} });
  const start = () => spawn(process.execPath, [server], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] });
  const first = start();
  await until(() => existsSync(join(root, 'built')) && readFileSync(join(root, 'built'), 'utf8').split('\n').length === 3 && Object.keys(running()).length === 2);
  first.kill();
  assert.deepEqual(readFileSync(join(root, 'built'), 'utf8').trim().split('\n').sort(), ['1 plain0', '2 strong0']);
  const before = running();
  process.kill(-before[1].pid);
  const second = start();
  t.after(() => second.kill());
  await until(() => running()[2] && !(running()[1]?.pid === before[1].pid));
  assert.equal(running()[2].pid, before[2].pid, 'the builder that still runs is kept, not started twice');
});

test('a dry run says what it would start, starts nothing and keeps no state', t => {
  const { root, env } = checkout(t, { run: ['builder', '{issue}'] }, [1]);
  const r = spawnSync(process.execPath, [server, '--dry-run'], { cwd: root, env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /#1 started/);
  assert.equal(existsSync(join(root, 'built')), false);
  assert.equal(existsSync(join(root, '.git/builder-server/state.json')), false);
});

test('before a start it moves its own detached checkout to the default branch, and leaves a checkout on a branch alone', t => {
  const git = (cwd, ...args) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  for (const own of [true, false]) {
    const { root, env } = checkout(t, {}, [1]);
    const at = join(root, 'clone');
    const upstream = join(root, 'upstream');
    git(root, 'init', '-q', '-b', 'main', upstream);
    const commit = text => { writeFileSync(join(upstream, 'f'), text); mkdirSync(join(upstream, '.agents'), { recursive: true }); writeFileSync(join(upstream, '.agents/server.json'), JSON.stringify({ stagger: 0, run: ['true'] })); git(upstream, 'add', '.'); git(upstream, 'commit', '-qm', text); };
    commit('old');
    git(root, 'clone', '-q', upstream, at);
    if (own) git(at, 'switch', '-q', '--detach');
    commit('new');
    writeFileSync(join(at, 'f'), 'edited');
    const child = spawnSync(process.execPath, [server], { cwd: at, env, encoding: 'utf8', timeout: 3000 });
    assert.match(child.stdout, /#1 started/, child.stderr);
    assert.equal(readFileSync(join(at, 'f'), 'utf8'), own ? 'new' : 'edited');
  }
});

test('it reads the board: a card in work is left alone, and the highest priority starts first', t => {
  const { root, env } = checkout(t, { sessions: 3, board: { owner: 'o', number: 5 } }, [1, 2, 3]);
  const card = (number, status, priority) => ({ status: { name: status }, priority: priority && { name: priority }, content: { number } });
  const page = nodes => ({ data: { repositoryOwner: { projectV2: { items: { nodes } } } } });
  writeFileSync(join(root, 'board.json'), JSON.stringify([page([card(1, 'In progress'), card(2, 'Todo')]), page([card(3, 'Backlog', 'P0'), { content: {} }])]));
  const gh = join(root, 'bin/gh');
  writeFileSync(gh, readFileSync(gh, 'utf8').replace('case "$*" in', `case "$*" in *graphql*owner=o*number=5*) cat "${root}/board.json" ;;`));
  const r = spawnSync(process.execPath, [server, '--dry-run'], { cwd: root, env, encoding: 'utf8' });
  assert.deepEqual([...r.stdout.matchAll(/#(\d) started/g)].map(m => m[1]), ['3', '2'], r.stdout + r.stderr);
  assert.match(r.stdout, /#1 card in In progress/);
});
