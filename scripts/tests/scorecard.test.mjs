import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cost, redHours, render, score, verdicts } from '../../plugins/common/workflow/loop/scorecard.mjs';

const at = stamp => Date.parse(stamp), from = at('2026-03-08T00:00:00Z'), to = at('2026-03-15T00:00:00Z');
const pull = (number, title, created_at, merged_at, comments = [], body = '') => ({ number, title, body, created_at, merged_at, comments });
const run = (name, conclusion, updated_at) => ({ name, conclusion, created_at: updated_at, updated_at });

test('a PR passes its first review only when one head was reviewed and approved', () => {
  assert.deepEqual(verdicts(['<!-- loop:verdict head=aaa changes read=2/2 -->\nfix it', 'chat', '<!-- loop:verdict head=bbb approved -->']), ['changes', 'approved']);
  assert.deepEqual(verdicts(['<!-- loop:verdict head=aaa changes -->', '<!-- loop:verdict head=aaa approved -->']), ['approved']);
  assert.deepEqual(verdicts(['<!-- agent-review sha=ccc round=1 verdict=ready -->']), ['ready']);
  assert.deepEqual(verdicts(['see <!-- loop:verdict head=aaa approved --> quoted mid-comment']), []);
});

test('cost sums every reported figure and counts the sessions that reported none', () => {
  assert.deepEqual(cost(['cost: 1.25\ntokens: input 1', 'cost: $0.75\n<!-- loop:cost reviewer -->', 'cost: unreported', 'the cost: 9 is prose']), { usd: 2, reported: true, unreported: 1 });
  assert.deepEqual(cost(['nothing']), { usd: 0, reported: false, unreported: 0 });
});

test('a workflow is red from a failed run until the next that passes, inside the window', () => {
  const runs = [run('nightly', 'failure', '2026-03-06T00:00:00Z'), run('nightly', 'failure', '2026-03-08T12:00:00Z'), run('nightly', 'success', '2026-03-09T00:00:00Z'),
    run('nightly', 'cancelled', '2026-03-10T00:00:00Z'), run('nightly', null, '2026-03-11T00:00:00Z'), run('nightly', 'failure', '2026-03-14T00:00:00Z')];
  assert.deepEqual(redHours(runs, from, to), { hours: 48, redNow: true }); // red at the start through to 9 March, then the last day
  assert.deepEqual(redHours(runs.slice(0, 3), from, to), { hours: 24, redNow: false });
  assert.deepEqual(redHours([], from, to), { hours: 0, redNow: false });
  for (const conclusion of ['timed_out', 'startup_failure']) assert.deepEqual(redHours([run('nightly', conclusion, '2026-03-14T00:00:00Z')], from, to), { hours: 24, redNow: true });
});

test('the scorecard counts the window alone and traces fixes and bugs to recent merges', () => {
  const s = score({ from, to, pulls: [
    pull(1, 'feat: a', '2026-03-05T00:00:00Z', '2026-03-06T00:00:00Z'), // before the window: only an origin
    pull(2, 'feat(ui): b', '2026-03-09T00:00:00Z', '2026-03-09T02:00:00Z', ['<!-- loop:verdict head=a approved -->', 'cost: 2']),
    pull(3, 'fix: what #1 broke', '2026-03-10T00:00:00Z', '2026-03-10T04:00:00Z', ['<!-- loop:verdict head=a changes -->', '<!-- loop:verdict head=b approved -->', 'cost: unreported']),
    pull(4, 'fix: after #3', '2026-03-11T00:00:00Z', '2026-03-11T06:00:00Z', [], 'Closes #4'),
    pull(5, 'docs: c', '2026-03-12T00:00:00Z', '2026-03-12T10:00:00Z'),
    pull(10, 'fix: #1 again, over 7 days after it', '2026-03-13T00:00:00Z', '2026-03-13T00:00:01Z'),
  ], bugs: [{ number: 6, title: 'fix: crash', body: 'since #3', created_at: '2026-03-11T00:00:00Z' }, { number: 7, title: 'fix: old', body: 'seen in #99', created_at: '2026-03-12T00:00:00Z' },
    { number: 8, title: 'fix: early', body: 'names #5 before it merged', created_at: '2026-03-11T00:00:00Z' },
    { number: 9, title: 'fix: late', body: 'from #1, merged over 7 days before', created_at: '2026-03-13T00:00:01Z' }],
  runs: [run('nightly', 'failure', '2026-03-14T00:00:00Z'), run('nightly', 'success', '2026-03-13T00:00:00Z'), run('nightly', 'timed_out', '2026-03-12T00:00:00Z'), run('drift', 'failure', '2026-03-02T00:00:00Z')] });
  assert.deepEqual({ ...s, scheduled: undefined }, { days: 7, merged: 5, medianHours: 4, slowHours: 10, fixes: 3, quickFixes: 1, bugs: 4, tracedBugs: 1, reviewed: 2, firstPass: 1,
    rounds: 3, usd: 2, withCost: 1, unreported: 1, scheduled: undefined });
  assert.deepEqual(s.scheduled, [{ name: 'nightly', runs: 3, failed: 2, hours: 48, redNow: true }, { name: 'drift', runs: 0, failed: 0, hours: 168, redNow: true }]);
  const text = render('o/r', s, to);
  assert.match(text, /Delivery scorecard: o\/r, 7 days to 2026-03-15/);
  assert.match(text, /\| Fix PRs \| 3 of 5 \(60%\); 1 name a PR merged in the 7 days before \|/);
  assert.match(text, /\| Scheduled `drift` \| 0 of 0 runs failed; red 168 h of 168; red now \|/);
  assert.match(text, /\| First review approved \| 1 of 2 \(50%\) \|/);
});

test('an empty window prints without dividing by nothing', () => {
  assert.match(render('o/r', score({ pulls: [], bugs: [], runs: [], from, to }), to), /\| Merged PRs \| 0, 0\.0 a day \|[\s\S]*median n\/a h[\s\S]*First review approved \| none \|/);
});

test('the median of an even count lies between the two middle values', () => {
  const pulls = [2, 4, 6, 10].map((hours, i) => pull(i + 1, 'feat: x', '2026-03-10T00:00:00Z', new Date(at('2026-03-10T00:00:00Z') + hours * 36e5).toISOString()));
  assert.equal(score({ pulls, bugs: [], runs: [], from, to }).medianHours, 5);
});
