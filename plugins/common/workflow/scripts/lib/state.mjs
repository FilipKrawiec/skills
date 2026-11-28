import { execFileSync } from 'node:child_process';
import { boardStatus, prLinkedIssues, prRecord, sweepBoard } from './board.mjs';
import { cachedGithubMetadata, jsonCommand, quotaPolicy } from './core.mjs';
import { pollSeconds, quotaStatus, sharedRead } from './quota.mjs';
import { droppedReason, findCycle, readDependencies, splitDependencies } from './dependencies.mjs';
import { deliveryWriters, isCloudSession } from './identity.mjs';
import { sessionLogEntries } from './session-log.mjs';
import { usageCost, usageEntries, usageSummary } from './usage.mjs';
import { checkState, failedStates, passedStates, prFields } from './pr.mjs';
import { bugStats, bugsLine } from './issues.mjs';
import { ownerPaths } from './codeowners.mjs';

// One check summary for the head: red wins over pending, pending over green; no checks reads `none`.
export function ciState(checks = []) {
  if (!checks.length) return 'none';
  if (checks.some(check => failedStates.includes(checkState(check)))) return 'red';
  return checks.every(check => passedStates.includes(checkState(check))) ? 'green' : 'pending';
}
const verdictOf = review => /<!-- agent-review\b[^>]*\bverdict=(\w+)/.exec(review?.body || '')?.[1] || null;
// What happens next on an open PR and who does it, first match wins. The owner is asked only on a PR the Reviewer
// approved at its head (a review:owner hold for a reserved effect, a path only the owner may approve, a release); risk,
// line count and review rounds never ask them.
// A ready PR behind its base (a ruleset that requires an up-to-date branch reports `BEHIND`) brings the base in before
// any review, approval, owner step or merge, so neither the Reviewer nor the owner is ever asked about a stale head.
function nextAction(pr, record, ci, verdict, owner) {
  if (pr.state === 'MERGED') return { action: 'done', actor: 'cli' };
  if (pr.state !== 'OPEN') return { action: 'none', actor: 'owner', reason: `PR is ${pr.state.toLowerCase()}` };
  if (!record.issues.length) return { action: 'link-issue', actor: 'planner', reason: 'no linked issue: spec files one and the body links it' };
  if (pr.mergeable === 'CONFLICTING' || pr.mergeStateStatus === 'DIRTY') return { action: 'fix', actor: 'implementer', reason: 'conflicts with its base' };
  if (ci === 'red') return { action: 'fix', actor: 'implementer', reason: 'a check failed' };
  // A draft with no verdict yet also brings the base in first: the review then judges the head that merges.
  if (pr.mergeStateStatus === 'BEHIND' && (!pr.isDraft || !verdict)) return { action: 'update-branch', actor: 'cli', reason: 'behind its base' };
  if (record.awaitingReview) return ci === 'pending' ? { action: 'wait-ci', actor: 'cli' } : { action: 'review', actor: 'reviewer' };
  if (verdict === 'fixes') return { action: 'fix', actor: 'implementer', reason: 'blocking review findings' };
  if (verdict === 'split') return { action: 'split', actor: 'planner' };
  // A draft with a ready verdict or an approved owner verdict is handed off (`pr ready`); owner gates still apply.
  if (record.shipReady) return { action: 'ready', actor: 'cli', reason: 'verdict ready on a draft' };
  if (!record.approved) return { action: 'review', actor: 'reviewer', reason: 'no approval at the head' };
  if (owner.needed && !record.ownerApproved) return { action: 'owner-review', actor: 'owner', reason: owner.reason };
  if (ci === 'pending') return { action: 'wait-ci', actor: 'cli' };
  return { action: 'merge', actor: 'cli' };
}
export function prState(pr, lanes, options = {}) {
  const { cloud = isCloudSession() } = options;
  const labels = (pr.labels || []).map(label => label.name);
  const record = prRecord({ ...pr, labels: pr.labels || [] }, lanes, { cloud });
  const ci = ciState(pr.statusCheckRollup);
  const reviewer = (pr.reviews || []).filter(review => review.author?.login?.toLowerCase() === lanes.reviewer?.toLowerCase() && verdictOf(review));
  const atHead = reviewer.filter(review => review.commit?.oid === pr.headRefOid && review.state !== 'DISMISSED');
  const verdict = verdictOf(atHead.at(-1));
  const risk = labels.find(label => /^risk:R\d$/.test(label))?.slice(5) || null;
  // In a repo whose merge publishes to production (`github.publishOnMerge`), `release` needs the owner's approval of the head first.
  const held = ownerPaths(lanes.codeowners, (pr.files || []).map(file => file.path).filter(Boolean), lanes.reviewer);
  // GitHub refuses the owner's approval of a PR the owner authored (a cloud session delivers as the owner), so the step asks for a recorded decision.
  const ownerReason = cloud && lanes.owner && pr.author?.login?.toLowerCase() === lanes.owner.toLowerCase()
    ? `review:owner: you authored this PR, so record your decision on it with a comment that starts <!-- workflow:owner-decision sha=${pr.headRefOid} -->` : 'review:owner';
  const owner = labels.includes('review:owner') ? { needed: true, reason: ownerReason }
    : held.length ? { needed: true, reason: `code-owner paths only ${lanes.owner || 'the owner'} can approve: ${held.slice(0, 10).join(', ')}${held.length > 10 ? `, and ${held.length - 10} more` : ''}` }
      : lanes.publishOnMerge ? { needed: true, reason: 'merge publishes to production: invoke release' } : { needed: false };
  // A round is one blocking-or-hand-off verdict; the approval posted in the same round and a split never add one.
  const rounds = reviewer.filter(review => review.state !== 'APPROVED' && verdictOf(review) !== 'split').length;
  return {
    kind: 'pr', number: pr.number, url: pr.url, state: pr.state, draft: pr.isDraft, head: pr.headRefOid, ci, verdict,
    round: rounds, labels, mergeable: pr.mergeable, mergeState: pr.mergeStateStatus || null, risk,
    issues: record.issues, next: nextAction(pr, record, ci, verdict, owner),
  };
}
function readPr(repo, number) { return jsonCommand('gh', ['pr', 'view', String(number), '--repo', repo, '--json', `${prFields},headRefName,files,mergeCommit`]); }
// The check runs and commit statuses on one commit, in the shape `ciState` reads.
function readChecksAt(repo, sha) {
  const runs = jsonCommand('gh', ['api', `repos/${repo}/commits/${sha}/check-runs?per_page=100`]).check_runs.map(run => ({ name: run.name, conclusion: run.conclusion, status: run.status }));
  const statuses = jsonCommand('gh', ['api', `repos/${repo}/commits/${sha}/status`]).statuses.map(status => ({ context: status.context, state: status.state === 'pending' ? 'PENDING' : status.state }));
  return [...runs, ...statuses];
}
function issueState(repo, number, lanes, read = args => jsonCommand('gh', args)) {
  const issue = read(['issue', 'view', String(number), '--repo', repo, '--json', 'number,url,state,title,body,labels,milestone']);
  const labels = issue.labels.map(label => label.name);
  const base = { kind: 'issue', number: issue.number, url: issue.url, state: issue.state, labels, milestone: issue.milestone?.title || null };
  if (issue.state !== 'OPEN') return { ...base, next: { action: 'done', actor: 'cli' } };
  const { blockers, dropped } = splitDependencies(readDependencies(repo, issue, read));
  const held = blockers.length ? { blockedBy: blockers } : {};
  if (dropped.length) return { ...base, ...held, next: { action: 'decide', actor: 'owner', reason: droppedReason(issue.number, dropped) } };
  const waiting = { action: 'wait', actor: 'cli', reason: `blocked by ${blockers.map(n => `#${n}`).join(', ')}` };
  const open = read(['pr', 'list', '--repo', repo, '--state', 'open', '--limit', '200', '--json', prFields]);
  const pr = open.find(candidate => prRecord({ ...candidate, labels: candidate.labels || [] }, lanes).issues.includes(issue.number));
  if (pr) { const state = prState(pr, lanes); return { ...base, ...held, pr: state.number, next: blockers.length ? waiting : state.next }; }
  if (blockers.length) return { ...base, ...held, next: waiting };
  return { ...base, next: labels.includes('type:epic') ? { action: 'deliver-epic', actor: 'cli' } : { action: 'start', actor: 'implementer' } };
}
const number = value => { if (!/^[1-9]\d*$/.test(value || '')) throw new Error('Expected a PR or issue number'); return Number(value); };
// Per-PR usage totals by role and model from the PR's usage comment; "unreported" when none, and never a failure.
// `numbers` is the PR plus the issues it closes: rows drive wrote on the issue before the PR existed count toward the PR.
function prUsage(repo, numbers, lanes, read) {
  const entries = prUsageEntries(repo, numbers, lanes, read);
  return { usage: usageSummary(entries), cost: usageCost(entries) };
}
// Rows from the usage comment, plus the per-session log records whose session that comment does not already carry.
function prUsageEntries(repo, numbers, lanes, read) {
  const writers = deliveryWriters(lanes, { account: () => read(['api', 'user']) });
  return numbers.flatMap(n => {
    try {
      const comments = read(['api', '--paginate', '--slurp', `repos/${repo}/issues/${n}/comments?per_page=100`]).flat();
      const entries = usageEntries(comments, writers);
      const keys = new Set(entries.map(entry => entry.key));
      return [...entries, ...sessionLogEntries(comments, writers).filter(entry => !keys.has(entry.key))];
    } catch { return []; }
  });
}
export function statusCommand(args, lanes, read = args => jsonCommand('gh', args), readPullRequest = readPr, now = Date.now()) {
  if (args.length !== 1) throw new Error('Usage: status NUMBER');
  const n = number(args[0]);
  bugsSummary(lanes, read, now);
  const isPr = Boolean(read(['api', `repos/${lanes.repo}/issues/${n}`]).pull_request);
  if (!isPr) { const state = issueState(lanes.repo, n, lanes, read); console.log(JSON.stringify({ ...state, ...prUsage(lanes.repo, [n], lanes, read), ...quotaField() })); return; }
  const state = prState(readPullRequest(lanes.repo, n), lanes);
  console.log(JSON.stringify({ ...state, ...prUsage(lanes.repo, [n, ...(state.issues || [])], lanes, read), ...quotaField() }));
}
// The bug trend as one stderr line, so the JSON on stdout stays one document; a failed read never fails status.
function bugsSummary(lanes, read, now) {
  try { console.error(bugsLine(bugStats(lanes.repo, 14, read, now))); } catch { /* the trend is best effort */ }
}
const quotaField = () => { const quota = quotaStatus(); return quota ? { quota } : {}; };
const sleep = seconds => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);
// Whether the condition holds (true), failed for good (false) or still pending (null). No checks right after a push
// means GitHub has not registered them yet, so `none` settles only in a repo without required checks. `base` is the
// base branch's checks at the merge commit, once the PR has merged.
function settled(until, state, lanes) {
  if (state.state === 'CLOSED' && until !== 'reviewed') return false;
  // Behind or in conflict with its base, auto-merge never fires: exit so the caller runs `drive`, which updates the branch.
  if (until === 'merged') return state.state === 'MERGED' ? true : ['BEHIND', 'DIRTY'].includes(state.mergeState) ? false : null;
  const ci = until === 'base' ? state.base : state.ci;
  if (until === 'ci' || until === 'base') return ci === 'red' ? false : ci === 'green' || (ci === 'none' && !lanes.requiredChecks?.length) ? true : null;
  return state.verdict ? true : null;
}
// Blocks in the CLI, not in an agent: a session runs it in the background and is woken once, when it exits.
const sweepClosedBoard = lanes => sweepBoard({ ...lanes, project: cachedGithubMetadata(lanes.repo).project }, { windowed: true });
// The merged PR's closing issues, moved directly: a late issue close leaves them open for the sweep above (best effort).
const moveClosingCards = (lanes, pr) => {
  const closing = new Set((pr.closingIssuesReferences || []).map(issue => issue.number));
  return prLinkedIssues(pr, lanes.repo).filter(n => closing.has(n) && boardStatus({ ...lanes, project: cachedGithubMetadata(lanes.repo).project }, n, 'DONE', true));
};
// One query per PR per interval for every `wait` on this machine.
const sharedReadPr = (repo, n) => sharedRead(`pr:${repo}#${n}`, 55_000, () => readPr(repo, n));
// The tip of the local branch the PR was pushed from, or null when this checkout has no such branch.
const localBranchHead = name => {
  try { return name ? execFileSync('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`], { encoding: 'utf8' }).trim() || null : null; } catch { return null; }
};
// True when the PR head is a commit this checkout lacks or one that descends from the local tip: GitHub is ahead (update-branch), not behind.
const remoteIsAhead = (tip, remote) => {
  const git = args => { try { execFileSync('git', args, { stdio: 'ignore' }); return true; } catch { return false; } };
  return !git(['cat-file', '-e', `${remote}^{commit}`]) || git(['merge-base', '--is-ancestor', tip, remote]);
};
export function waitCommand(args, lanes, { pause = sleep, now = Date.now, read = sharedReadPr, readFresh = readPr, localHead = localBranchHead, remoteAhead = remoteIsAhead, random = Math.random, checksAt = readChecksAt, sweep = sweepClosedBoard, moveClosing = moveClosingCards } = {}) {
  const usage = 'Usage: wait NUMBER --until ci|reviewed|merged|base [--timeout MINUTES] [--interval SECONDS] | wait NUMBER --until date --at ISO';
  const [value, ...rest] = args;
  const o = {};
  while (rest.length) { const key = rest.shift(); if (!['--until', '--timeout', '--interval', '--at'].includes(key) || !rest.length || Object.hasOwn(o, key)) throw new Error(usage); o[key] = rest.shift(); }
  if (o['--until'] === 'date') {
    // A date gate: sleep until the not-before time; no PR is read.
    const at = Date.parse(o['--at']);
    if (!/^\d+$/.test(value || '') || !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(o['--at'] || '') || !Number.isFinite(at) || Object.keys(o).some(key => !['--until', '--at'].includes(key))) throw new Error(usage);
    for (let left = at - now(); left > 0; left = at - now()) pause(Math.min(60, Math.ceil(left / 1000)));
    return 0;
  }
  if (!['ci', 'reviewed', 'merged', 'base'].includes(o['--until']) || Object.hasOwn(o, '--at')) throw new Error(usage);
  const n = number(value);
  const timeout = Number(o['--timeout'] ?? 120), interval = Number(o['--interval'] ?? 60);
  if (!(timeout > 0) || !(interval >= 1)) throw new Error(usage);
  const deadline = now() + timeout * 60_000;
  // Polling re-reads on purpose, and below the quota floor it sleeps until the reset instead of failing.
  quotaPolicy.memo = false; quotaPolicy.waitWhenExhausted = true;
  let last = '';
  for (;;) {
    let pr = read(lanes.repo, n);
    // A cached read can predate a push or a base merge: bypass the cache once when it shows another head than the local tip.
    const tip = ['ci', 'base'].includes(o['--until']) && pr.state === 'OPEN' ? localHead(pr.headRefName) : null;
    if (tip && pr.headRefOid !== tip) pr = readFresh(lanes.repo, n);
    const state = prState(pr, lanes);
    const stale = Boolean(tip) && pr.headRefOid !== tip && !remoteAhead(tip, pr.headRefOid);
    if (stale) state.ci = 'pending';
    const merge = o['--until'] === 'base' && state.state === 'MERGED' ? pr.mergeCommit?.oid : null;
    if (merge) state.base = ciState(checksAt(lanes.repo, merge));
    const line = JSON.stringify({ number: n, state: state.state, ci: state.ci, verdict: state.verdict, head: state.head, ...(state.state === 'OPEN' && state.mergeState ? { merge_state: state.mergeState } : {}), ...(merge ? { merge, base: state.base } : {}) });
    if (line !== last) { console.log(line); last = line; }
    const done = stale ? null : settled(o['--until'], state, lanes);
    if (done === false && o['--until'] === 'merged' && state.state === 'OPEN') console.error(`workflow: #${n} is ${state.mergeState} against its base; run drive to bring the base in`);
    if (done !== null) {
      // The merge closes the issue; its card moves now, not on some later drive run (best effort).
      if (done && o['--until'] === 'merged' && state.state === 'MERGED') {
        try { moveClosing(lanes, pr); } catch (error) { console.error(`workflow: closing-issue card move skipped: ${error.message}`); }
        try { const moved = sweep(lanes); if (moved.length) console.error(`workflow: moved ${moved.map(m => `#${m}`).join(', ')} to Done`); } catch (error) { console.error(`workflow: board sweep skipped: ${error.message}`); }
      }
      return done ? 0 : 1;
    }
    if (now() >= deadline) { console.error(`workflow: timed out after ${timeout} minutes waiting for ${o['--until']} on #${n}`); return 1; }
    pause(pollSeconds(interval, random));
  }
}
// Issues the owner must unblock: a dropped dependency, or a dependency cycle among an epic's slices.
function dependencyProblems(lanes, read) {
  const issues = read(['issue', 'list', '--repo', lanes.repo, '--state', 'open', '--limit', '200', '--json', 'number,url,body,labels']);
  const items = [];
  for (const issue of issues.filter(candidate => !candidate.labels.some(label => label.name === 'lane:owner'))) {
    const decide = (reason, url = issue.url) => items.push({ kind: 'issue', number: issue.number, url, action: 'decide', actor: 'owner', reason });
    const { dropped } = splitDependencies(readDependencies(lanes.repo, issue, read));
    if (dropped.length) { decide(droppedReason(issue.number, dropped)); continue; }
    if (!issue.labels.some(label => label.name === 'type:epic')) continue;
    const slices = read(['api', `repos/${lanes.repo}/issues/${issue.number}/sub_issues?per_page=100`]).filter(sub => sub.state === 'open')
      .map(sub => ({ number: sub.number, body: sub.body || '', blockers: splitDependencies(readDependencies(lanes.repo, sub, read)) }));
    const slice = slices.find(candidate => candidate.blockers.dropped.length);
    if (slice) { decide(droppedReason(slice.number, slice.blockers.dropped)); continue; }
    const cycle = findCycle(slices.map(candidate => ({ number: candidate.number, blockers: candidate.blockers.blockers })));
    if (cycle) decide(`dependency cycle ${cycle.map(n => `#${n}`).join(' → ')}`);
  }
  return items;
}
// Open PRs with their next action; --owner keeps what only the owner can do, plus draft epics waiting on the owner and
// issues blocked by a dropped dependency or a cycle.
export function nextCommand(args, lanes, read = args => jsonCommand('gh', args)) {
  if (args.length > 1 || (args.length && args[0] !== '--owner')) throw new Error('Usage: next [--owner]');
  const owner = args[0] === '--owner';
  const prs = read(['pr', 'list', '--repo', lanes.repo, '--state', 'open', '--limit', '200', '--json', `${prFields},files`]).map(pr => prState(pr, lanes));
  const items = prs.filter(pr => !owner || pr.next.actor === 'owner').map(pr => ({ kind: 'pr', number: pr.number, url: pr.url, ...pr.next }));
  if (owner) {
    const epics = read(['issue', 'list', '--repo', lanes.repo, '--state', 'open', '--label', 'type:epic', '--label', 'lane:owner', '--json', 'number,url']);
    items.push(...epics.map(epic => ({ kind: 'epic', number: epic.number, url: epic.url, action: 'decide', actor: 'owner', reason: 'draft epic waits on the owner' })));
    items.push(...dependencyProblems(lanes, read));
  }
  console.log(JSON.stringify(items));
}
