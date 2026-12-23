#!/usr/bin/env node
// Delivery scorecard: speed and stability of one repository over a window, from GitHub data alone (`gh api`, REST only).
//   REPO=owner/name node scorecard.mjs        prints Markdown; REPO defaults to GITHUB_REPOSITORY
//   DAYS=7        window length, ending at TO (default: now, an ISO time)
//   BUG_LABEL     the label of a reported fault (default type:bug)
// Speed: merges a day, time from a PR's opening to its merge. Stability: fix PRs and bugs that name a PR merged in the 7 days
// before them, and how long each scheduled workflow stood red. Rework: first-review approvals, rounds and reported cost,
// read from the loop's verdict and cost comments (docs/measurement.md).
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const WEEK = 7 * 864e5;
const at = stamp => Date.parse(stamp);
const isFix = pull => /^(fix|revert)(\(.*\))?!?:/.test(pull.title);
const named = text => [...(text || '').matchAll(/#(\d+)/g)].map(match => Number(match[1]));
const median = sorted => sorted.length ? (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2 : null;
const slowest = (sorted, share) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] : null;
const failed = run => ['failure', 'timed_out', 'startup_failure'].includes(run.conclusion); // a run cancelled or skipped says nothing either way

// Each reviewed head's last verdict, in the order the heads were first reviewed.
export function verdicts(comments) {
  const heads = new Map();
  for (const body of comments) {
    const found = /^<!-- (?:agent-review sha=|loop:verdict head=)(\w+) (?:round=\d+ verdict=)?([a-z]+)/.exec(body);
    if (found) heads.set(found[1], found[2]);
  }
  return [...heads.values()];
}

export function cost(comments) {
  const figures = comments.flatMap(body => [...body.matchAll(/^cost: \$?(\d+(?:\.\d+)?)\s*$/gm)].map(match => Number(match[1])));
  return { usd: figures.reduce((sum, usd) => sum + usd, 0), reported: figures.length > 0, unreported: comments.filter(body => /^cost: unreported\s*$/m.test(body)).length };
}

// Hours inside [from, to] during which a workflow's latest scheduled run to pass or fail had failed (timed out and never started count as failed). `runs` may start before `from`.
export function redHours(runs, from, to) {
  let red = 0, since = null;
  for (const run of [...runs].filter(run => run.conclusion === 'success' || failed(run)).sort((a, b) => at(a.updated_at) - at(b.updated_at))) {
    const ended = Math.min(Math.max(at(run.updated_at), from), to);
    if (failed(run)) since ??= ended;
    else if (since !== null) { red += ended - since; since = null; }
  }
  return { hours: (red + (since === null ? 0 : to - since)) / 36e5, redNow: since !== null };
}

// pulls: merged PRs from 7 days before `from` on, each {number, title, body, created_at, merged_at, comments: [body]}.
// bugs: issues opened in the window, {number, title, body, created_at}. runs: scheduled workflow runs from 7 days before `from` on.
export function score({ pulls, bugs, runs, from, to }) {
  const merged = pulls.filter(pull => at(pull.merged_at) >= from && at(pull.merged_at) <= to);
  const byNumber = new Map(pulls.map(pull => [pull.number, pull]));
  const recent = (text, when, self, origin = () => true) => named(text).some(number => { const pull = byNumber.get(number); // a fix of a fix is no quick fix (docs/measurement.md); a bug in one is still a bug
    return pull && number !== self && origin(pull) && at(pull.merged_at) <= when && when - at(pull.merged_at) <= WEEK; });
  const hours = merged.map(pull => (at(pull.merged_at) - at(pull.created_at)) / 36e5).sort((a, b) => a - b);
  const reviewed = merged.map(pull => verdicts(pull.comments)).filter(heads => heads.length);
  const costs = merged.map(pull => cost(pull.comments));
  const workflows = {};
  for (const run of runs) (workflows[run.name] ??= []).push(run);
  return {
    days: (to - from) / 864e5, merged: merged.length, medianHours: median(hours), slowHours: slowest(hours, 0.9),
    fixes: merged.filter(isFix).length,
    quickFixes: merged.filter(pull => isFix(pull) && recent(`${pull.title} ${pull.body}`, at(pull.merged_at), pull.number, origin => !isFix(origin))).length,
    bugs: bugs.length, tracedBugs: bugs.filter(bug => recent(`${bug.title} ${bug.body}`, at(bug.created_at))).length,
    reviewed: reviewed.length, firstPass: reviewed.filter(heads => heads.length === 1 && /^(approved|ready)$/.test(heads[0])).length,
    rounds: reviewed.reduce((sum, heads) => sum + heads.length, 0),
    usd: costs.reduce((sum, one) => sum + one.usd, 0), withCost: costs.filter(one => one.reported).length, unreported: costs.reduce((sum, one) => sum + one.unreported, 0),
    scheduled: Object.entries(workflows).map(([name, all]) => { const inside = all.filter(run => at(run.created_at) >= from && run.conclusion);
      return { name, runs: inside.length, failed: inside.filter(failed).length, ...redHours(all, from, to) }; }).filter(one => one.runs || one.redNow),
  };
}

const one = number => number === null ? 'n/a' : number < 10 ? number.toFixed(1) : String(Math.round(number));
const share = (part, whole) => whole ? `${part} of ${whole} (${Math.round(100 * part / whole)}%)` : 'none';

export function render(repo, s, to) {
  const rows = [
    ['Merged PRs', `${s.merged}, ${one(s.merged / s.days)} a day`],
    ['Opening to merge', `median ${one(s.medianHours)} h, slowest tenth over ${one(s.slowHours)} h`],
    ['Fix PRs', `${share(s.fixes, s.merged)}; ${s.quickFixes} name a PR merged in the 7 days before`],
    ['Bugs opened', `${s.bugs}; ${s.tracedBugs} name a PR merged in the 7 days before (${one(s.merged ? 100 * s.tracedBugs / s.merged : null)} per 100 merged PRs)`],
    ...s.scheduled.map(w => [`Scheduled \`${w.name}\``, `${w.failed} of ${w.runs} runs failed; red ${one(w.hours)} h of ${Math.round(s.days * 24)}${w.redNow ? '; red now' : ''}`]),
    ['First review approved', share(s.firstPass, s.reviewed)],
    ['Review rounds per PR', s.reviewed ? (s.rounds / s.reviewed).toFixed(2) : 'n/a'],
    ['Reported cost', `$${s.usd.toFixed(2)}; $${(s.merged ? s.usd / s.merged : 0).toFixed(2)} per merged PR; ${s.withCost} PRs report one, ${s.unreported} sessions reported none`],
  ];
  return [`## Delivery scorecard: ${repo}, ${s.days} days to ${new Date(to).toISOString().slice(0, 10)}`, '', '| Measure | Value |', '| --- | --- |', ...rows.map(([name, value]) => `| ${name} | ${value} |`), ''].join('\n');
}

function gh(path, pick = '.') {
  return JSON.parse(execFileSync('gh', ['api', '-X', 'GET', path, '--jq', pick], { encoding: 'utf8', maxBuffer: 1 << 28 }));
}

function pages(path, pick, list = page => page) {
  const all = [];
  for (let page = 1; ; page++) {
    const got = list(gh(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`, pick));
    all.push(...got);
    if (got.length === 100 && page === 10) console.error(`scorecard: stopped at 1,000 results of ${path.split('?')[0]}; shorten DAYS`); // where the search API ends
    if (got.length < 100 || page === 10) return all;
  }
}

function collect(repo, from, to, bugLabel) {
  const day = time => new Date(time).toISOString().slice(0, 19) + 'Z', q = text => encodeURIComponent(`repo:${repo} ${text}`);
  const found = '[.items[]|{number,title,body,created_at,merged_at:.pull_request.merged_at}]';
  const pulls = pages(`search/issues?q=${q(`is:pr is:merged merged:${day(from - WEEK)}..${day(to)}`)}`, found);
  for (const pull of pulls) pull.comments = at(pull.merged_at) >= from ? pages(`repos/${repo}/issues/${pull.number}/comments`, '[.[].body]') : [];
  const bugs = pages(`search/issues?q=${q(`is:issue label:"${bugLabel}" created:${day(from)}..${day(to)}`)}`, found);
  const runs = pages(`repos/${repo}/actions/runs?event=schedule&created=${encodeURIComponent(`${day(from - WEEK)}..${day(to)}`)}`,
    '[.workflow_runs[]|{name,conclusion,created_at,updated_at}]');
  return { pulls, bugs, runs, from, to };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const repo = process.env.REPO || process.env.GITHUB_REPOSITORY;
  if (!repo) { console.error('scorecard: set REPO=owner/name'); process.exit(2); }
  const to = process.env.TO ? at(process.env.TO) : Date.now(), from = to - Number(process.env.DAYS || 7) * 864e5;
  process.stdout.write(render(repo, score(collect(repo, from, to, process.env.BUG_LABEL || 'type:bug')), to));
}
