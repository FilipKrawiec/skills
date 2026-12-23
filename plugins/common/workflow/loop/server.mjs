#!/usr/bin/env node
// Keeps a set number of builders busy: `node server.mjs` in a checkout. Each builder is one command for one issue; when it ends, the next
// ready issue starts. `--dry-run` prints what it would start and stops. Settings: `.agents/server.json` in the checkout, all optional:
//   sessions 3          builders at once
//   maxOpenPrs 10       start nothing while so many PRs are open; those under a `skip` label don't count
//   run                 the builder, ["just", "loop", "{issue}"] by default; env: extra environment for it (the loop's own MAX_OPEN_PRS is 0: this server holds the limit)
//   strong              { "match": [regexes], "env": {} }: that env too for an issue whose title or text matches one
//   stagger 10          seconds between two starts
//   skip                labels that keep an issue out: lane:owner, check:manual, review:hold
//   only                labels: a new issue starts only with one of them; every label by default. A draft to finish starts all the same
//   board               { "owner": "...", "number": 5 }: its order, highest priority first, Todo before Backlog; a Backlog issue under an epic waits its turn, and no other card starts
// While an open issue has the label `line:stopped`, which a project's CI sets when the default branch is red, that issue goes first, and only `type:bug` issues and drafts to finish start beside it.
// Run it in a checkout of its own, on a detached HEAD: it moves that to the default branch before each start. A builder gets no ANTHROPIC_* or
// CLAUDE* variable of the server's, so it uses the stored login. It ends when this file changes, for launchd or systemd to start the new one.
// It keeps its state in <git dir>/builder-server/, so a restart finds the builders that still run. A builder that leaves no PR is tried three
// times, then its issue waits until someone edits it. One that ends within two minutes without a PR says the machine or the account is at fault,
// not the issue: nothing starts for a while (a minute, doubling to 10), and no try is counted.
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TRIES = 3;
const MINUTE = 60e3;
const PRIORITY = [/P0|urgent/i, /P1|high/i, /P2|medium/i, /P3|low/i];
const STARTS = ['Todo', 'Backlog'];
const place = (list, matches) => { const at = list.findIndex(matches); return at < 0 ? list.length : at; };

/** A draft the loop left behind when a check or the proof failed: running its issue again finishes it. */
const unfinished = pr => pr.draft && /^loop\/\d+$/.test(pr.head) && !pr.labels.length;

/** The issues a builder may start now, first one first, and why each other one can't. */
export function ready({ issues, pulls, cards, state, skip, only }) {
  const taken = new Set(pulls.filter(pr => !unfinished(pr)).flatMap(pr => [Number(/^loop\/(\d+)$/.exec(pr.head)?.[1]), ...[...(pr.body ?? '').matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+#(\d+)/gi)].map(m => Number(m[1]))]));
  const board = new Map(cards?.map((card, at) => [card.number, { ...card, at }]));
  const red = issues.find(issue => issue.labels.includes('line:stopped'));
  const why = issue => {
    const begun = pulls.some(pr => pr.head === `loop/${issue.number}`);
    const label = issue.labels.find(name => name === 'type:epic' || skip.includes(name));
    const status = board.get(issue.number)?.status;
    const tried = state.failed[issue.number];
    if (label) return label;
    if (issue.slices) return 'has sub-issues';
    if (issue.blockers) return 'blocked by an open issue';
    if (state.running[issue.number]) return 'being built';
    if (taken.has(issue.number)) return 'has an open PR';
    if (red && !issue.labels.some(name => ['type:bug', 'line:stopped'].includes(name)) && !begun) return `waits for #${red.number}: the default branch is red`;
    if (only && !begun && !issue.labels.some(name => only.includes(name))) return `not labelled ${only.join(' or ')}`;
    if (tried?.times >= TRIES && tried.updated === issue.updated) return `failed ${tried.times} times`;
    if (status === 'Backlog' && issue.parent) return 'waits its turn in Backlog';
    if (status && !STARTS.includes(status) && !tried) return `card in ${status}`; // a failed builder's own card stays In progress
    return null;
  };
  const start = [], left = [];
  for (const issue of issues) { const reason = why(issue); if (reason) left.push({ number: issue.number, reason }); else start.push(issue); }
  const key = issue => { const card = board.get(issue.number); return [issue.labels.includes('line:stopped') ? 0 : 1, state.failed[issue.number] ? state.failed[issue.number].times + 1 : 0, place(PRIORITY, name => name.test(card?.priority ?? '')), place(STARTS, name => name === card?.status), card?.at ?? Infinity, issue.number]; };
  start.sort((a, b) => { const x = key(a), y = key(b), at = x.findIndex((v, i) => v !== y[i]); return at < 0 ? 0 : x[at] < y[at] ? -1 : 1; });
  return { start, left };
}

/** One pass: forget the builders that ended, then fill every free place. `io` is the outside world. */
export function pass(io, settings, state) {
  const { sessions = 3, maxOpenPrs = 10, skip = ['lane:owner', 'check:manual', 'review:hold'], only } = settings;
  const ended = Object.entries(state.running).filter(([, builder]) => !io.alive(builder));
  if (!ended.length && (Object.keys(state.running).length >= sessions || io.now() < (state.pause?.until ?? 0) || io.now() < (state.read ?? -Infinity) + MINUTE)) return [];
  state.read = io.now(); // a free place asks GitHub once a minute: builders and the merge queue share its hourly budget
  const world = io.github(settings);
  const before = state.pause?.minutes ?? 0.5;
  for (const [number, builder] of ended) {
    delete state.running[number];
    const issue = world.issues.find(each => each.number === Number(number));
    const built = !issue || ready({ ...world, issues: [issue], state: { running: {}, failed: {} }, skip }).left.some(each => each.reason === 'has an open PR');
    if (built) { delete state.failed[number]; delete state.pause; }
    else if (io.now() - builder.since < 2 * MINUTE) {
      const minutes = Math.min(before * 2, 10);
      state.pause = { minutes, until: io.now() + minutes * MINUTE };
      state.failed[number] ??= { times: 0, updated: issue.updated }; // its card is In progress now, and it stays startable
      io.say(`#${number} ended at once: nothing starts for ${minutes} minutes`);
      continue;
    } else state.failed[number] = { times: (state.failed[number]?.times ?? 0) + 1, updated: issue.updated };
    io.say(`#${number} ended${built ? '' : ` without a PR, ${state.failed[number].times} of ${TRIES}`}`);
  }
  if (io.now() < (state.pause?.until ?? 0)) { io.save(state); return []; }
  const { start, left } = ready({ ...world, state, skip, only });
  const started = [];
  if (start.length) io.fresh();
  const open = world.pulls.filter(pr => !unfinished(pr) && !pr.labels.some(name => skip.includes(name))).length;
  for (const issue of start) {
    if (Object.keys(state.running).length >= sessions) break;
    if (open >= maxOpenPrs) { io.say(`waiting: ${open} PRs are open, the limit is ${maxOpenPrs}`); break; }
    state.running[issue.number] = { ...io.build(issue, settings), since: io.now() };
    io.save(state); // before the next start: a server stopped in between must still know this builder
    started.push(issue.number);
    io.say(`#${issue.number} started: ${issue.title}`);
  }
  const free = sessions - Object.keys(state.running).length;
  if (free && start.length === started.length) io.say(`${free} free, nothing ready: ${left.map(each => `#${each.number} ${each.reason}`).join(', ') || 'no open issue'}`);
  io.save(state);
  return started;
}

// One point of GitHub's 5,000 an hour; `gh project item-list` costs about 100 for the same cards.
const field = name => `fieldValueByName(name: "${name}") { ... on ProjectV2ItemFieldSingleSelectValue { name } }`;
const CARDS = `query($owner: String!, $number: Int!, $endCursor: String) { repositoryOwner(login: $owner) { ... on ProjectV2Owner { projectV2(number: $number) {
  items(first: 100, after: $endCursor, query: "is:issue is:open", orderBy: { field: POSITION, direction: ASC }) {
    pageInfo { hasNextPage endCursor } nodes { status: ${field('Status')} priority: ${field('Priority')} content { ... on Issue { number } } } } } } } }`;

const json = (cmd, args) => JSON.parse(execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64e6, timeout: 120e3, stdio: ['ignore', 'pipe', 'pipe'] }));

function outside(root, dry) {
  const dir = resolve(root, execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: root, encoding: 'utf8' }).trim(), 'builder-server');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'state.json');
  let last = '';
  const pages = (path, jq) => json('gh', ['api', '--paginate', '--slurp', `repos/{owner}/{repo}/${path}&per_page=100`]).flat().map(jq);
  const labels = item => item.labels.map(label => label.name);
  const io = {
    state: existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { running: {}, failed: {} },
    save(state) { if (dry) return; writeFileSync(`${file}.new`, JSON.stringify(state)); renameSync(`${file}.new`, file); },
    say(line) { if (line !== last) console.log(`${new Date().toISOString().slice(0, 19)}Z ${line}`); last = line; },
    now: Date.now,
    alive({ pid, command }) { // the pid may belong to another process by now
      try { return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).includes(command); } catch (error) { if (error.status === 1) return false; throw error; } // only 1 says it is gone
    },
    github({ board }) {
      return {
        issues: pages('issues?state=open', item => ({ number: item.number, title: item.title, body: item.body ?? '', updated: item.updated_at, labels: labels(item), pull: !!item.pull_request,
          parent: !!item.parent_issue_url, slices: item.sub_issues_summary?.total ?? 0, blockers: item.issue_dependencies_summary?.blocked_by ?? 0 })).filter(item => !item.pull),
        pulls: pages('pulls?state=open', item => ({ number: item.number, draft: item.draft, head: item.head.ref, body: item.body, labels: labels(item) })),
        cards: board && json('gh', ['api', 'graphql', '--paginate', '--slurp', '-f', `query=${CARDS}`, '-f', `owner=${board.owner}`, '-F', `number=${board.number}`])
          .flatMap(page => page.data.repositoryOwner.projectV2.items.nodes).filter(item => item.content?.number)
          .map(item => ({ number: item.content.number, status: item.status?.name, priority: item.priority?.name })),
      };
    },
    fresh() { // a checkout of its own only: one on a branch is somebody's work
      const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 120e3, stdio: ['ignore', 'pipe', 'pipe'] });
      if (dry || git('branch', '--show-current').trim()) return;
      git('fetch', '-q', 'origin');
      git('checkout', '-q', '--force', '--detach', 'origin/HEAD');
    },
    build(issue, { run = ['just', 'loop', '{issue}'], env = {}, strong, stagger = 10 }) {
      const [cmd, ...args] = run.map(part => part.replaceAll('{issue}', issue.number));
      if (dry) return { pid: 0, command: '' };
      // Two builders that fetch at the same moment can refuse each other.
      execFileSync('sleep', [String(stagger)]);
      const hard = strong?.match?.some(pattern => new RegExp(pattern, 'i').test(`${issue.title}\n${issue.body}`));
      const log = openSync(join(dir, `${issue.number}.log`), 'a');
      // caffeinate keeps a Mac awake for as long as this builder runs, and no longer.
      const awake = process.platform === 'darwin' ? ['caffeinate', '-i'] : [];
      const [first, ...rest] = [...awake, cmd, ...args];
      const mine = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ANTHROPIC_|CLAUDE)/.test(name)));
      const child = spawn(first, rest, { cwd: root, detached: true, stdio: ['ignore', log, log], env: { ...mine, MAX_OPEN_PRS: '0', ...env, ...(hard ? strong.env : {}) } });
      child.on('error', error => io.say(`#${issue.number} could not start: ${error.message}`));
      child.unref();
      closeSync(log);
      return { pid: child.pid, command: [cmd, ...args].join(' ') };
    },
  };
  return io;
}

const settingsOf = root => { const file = join(root, '.agents/server.json'); return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}; };

async function serve(root, dry) {
  const io = outside(root, dry);
  const self = fileURLToPath(import.meta.url), version = statSync(self).mtimeMs;
  for (let wait = 10; ; ) {
    let stale = false;
    try { pass(io, settingsOf(root), io.state); wait = 10; stale = statSync(self).mtimeMs !== version; } catch (error) { io.say(`failed: ${String(error.stderr || error.message).trim().split('\n')[0]}`); wait = Math.min(wait * 2, 600); }
    if (dry || stale) return;
    await new Promise(done => setTimeout(done, wait * 1000));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await serve(process.cwd(), process.argv.includes('--dry-run'));
