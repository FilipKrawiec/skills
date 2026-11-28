// Owner decisions of epics #409, #560 and #826 that code or skill text implements, one test each, named with its decision and date.
// The owner is notified when this file merges. A decision changes only when the owner records a new one first: never edit,
// weaken or delete a test here to make a change pass; stop and ask the owner. Exception (owner decision on #824): when a
// wording-only change leaves a decision's meaning unchanged, an agent may update that pin's phrase and name the decision.
import './support/host-stubs.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { deliveryAssignment, drive, decideIssue, implementerBrief, modelForStep, reviewerBrief, sessionFor, reviewerCommand } from '../../plugins/common/workflow/scripts/lib/drive.mjs';
import { prState } from '../../plugins/common/workflow/scripts/lib/state.mjs';
import { prAutoMergeRefusal } from '../../plugins/common/workflow/scripts/lib/pr.mjs';
import { blockedGitSubcommand } from '../../plugins/common/workflow/scripts/git-guard.mjs';
import { deliveryWriters, writer } from '../../plugins/common/workflow/scripts/lib/identity.mjs';

const root = new URL('../../', import.meta.url);
const text = path => readFileSync(new URL(path, root), 'utf8');
const head = 'a'.repeat(40);
const lanes = { repo: 'acme/app', base: 'main', implementer: 'builder', reviewer: 'reviewer', owner: 'owner', codeowners: '* @reviewer\n/.github/CODEOWNERS @owner\n' };
const label = name => ({ name });
const verdict = (value, state = 'COMMENTED') => ({ author: { login: 'reviewer' }, state, body: `<!-- agent-review sha=${head} round=1 verdict=${value} -->`, commit: { oid: head } });
const pr = (extra = {}) => ({ number: 5, url: 'https://github.com/acme/app/pull/5', state: 'OPEN', isDraft: false, headRefOid: head, headRefName: '3-x', labels: [label('risk:R1')], mergeable: 'MERGEABLE', statusCheckRollup: [{ name: 'verify', conclusion: 'SUCCESS' }], reviews: [], body: 'Closes #3', closingIssuesReferences: [{ number: 3, repository: { owner: { login: 'acme' }, name: 'app' } }], files: [], ...extra });
const issue = (extra = {}) => ({ number: 3, url: 'https://github.com/acme/app/issues/3', state: 'OPEN', title: 'feat(app): x', body: '', labels: [label('state:started')], ...extra });
const assessed = { risk: 'R1', assessed: 'R1', head, paths: [], reason: 'local' };
const tree = (extra = {}) => ({ path: '/w/3', branch: '3-x', dirty: false, commits: 1, unpushed: false, diffPaths: [], subjects: [], ...extra });
const step = (facts, extra = {}) => decideIssue({ blockers: [], diffPaths: [], handBack: {}, issueAssessment: assessed, prAssessment: assessed, ...facts, ...extra }, lanes);

test('decision 2026-11-16 (#560): a later review round judges only the delta after one full-diff round', () => {
  const brief = round => reviewerBrief({ repo: 'acme/app', pr: pr(), issue: issue(), risk: 'R1', step: { mode: 'review', round }, lanes, base: 'main' });
  assert.doesNotMatch(brief(1), /Later round/);
  assert.match(brief(2), /Later round: judge only the delta/);
  assert.match(text('plugins/common/workflow/skills/review/SKILL.md'), /delta/);
});

test('decision 2026-11-16 (#560): one reviewer per round and it starts no subagent', () => {
  assert.match(text('plugins/common/workflow/skills/review/SKILL.md'), /Never start a subagent, finder or verifier/);
  assert.match(text('plugins/common/workflow/agents/reviewer.md'), /disallowedTools: Agent/);
  assert.match(reviewerBrief({ repo: 'acme/app', pr: pr(), issue: issue(), risk: 'R1', step: { mode: 'review', round: 1 }, lanes, base: 'main' }), /never start an agent/);
  const next = step({ issue: issue(), tree: tree(), pr: pr({ isDraft: true }) });
  assert.deepEqual([next.agent, next.mode], ['reviewer', 'review'], 'a round is one reviewer step');
});

test('decision 2026-11-16 (#409, #560): Nits never block', () => {
  assert.match(text('plugins/common/workflow/skills/review/SKILL.md'), /Only Blocker and Important block/);
  assert.match(text('plugins/common/workflow/skills/review/SKILL.md'), /Nits never block and never earn another round/);
  assert.match(implementerBrief({ issue: issue(), risk: 'R1', model: 'sonnet', base: 'main', tree: tree(), pr: pr(), step: { mode: 'fix', reason: 'blocking review findings' }, round: 1 }), /Nits never block/);
});

test('decision 2026-11-16 (#560): the Reviewer runs Opus at every risk', () => {
  for (const risk of ['R0', 'R1', 'R2']) {
    assert.equal(modelForStep({ agent: 'reviewer' }, risk), 'opus');
    assert.equal(deliveryAssignment(undefined, { agent: 'reviewer' }, risk).model, 'opus');
  }
});

test('decision 2026-11-17 (#610, #613, #614): the Reviewer runs Opus at medium effort at every risk', () => {
  for (const risk of ['R0', 'R1', 'R2']) {
    assert.deepEqual(sessionFor('reviewer', risk), { model: 'opus', effort: 'medium' }, risk);
    assert.equal(deliveryAssignment(undefined, { agent: 'reviewer' }, risk).effort, 'medium', risk);
  }
});

test('decision 2026-11-16 (#466, #467, #560): the Reviewer approval merges every risk except reserved effects and owner code-owner paths', () => {
  const approved = [verdict('ready', 'APPROVED')];
  for (const risk of ['R0', 'R1', 'R2']) assert.equal(prState(pr({ labels: [label(`risk:${risk}`)], reviews: approved }), lanes).next.action, 'merge', risk);
  assert.equal(prState(pr({ labels: [label('review:owner')], reviews: [verdict('owner', 'APPROVED')] }), lanes).next.actor, 'owner', 'a reserved effect');
  assert.equal(prState(pr({ files: [{ path: '.github/CODEOWNERS' }], reviews: approved }), lanes).next.actor, 'owner', 'an owner code-owner path');
  assert.match(text('AGENTS.md'), /a new paid service or a budget increase, a weakened authority, credential, release or quality gate/);
});

test('decision 2026-11-16 (#560): AGY is advisory only and never reviews or implements', () => {
  for (const role of ['reviewer', 'implementer', 'freshImplementer']) {
    assert.throws(() => deliveryAssignment({ orchestrator: 'claude', roles: { [role]: { host: 'agy', model: 'm' } } }, { agent: role === 'freshImplementer' ? 'implementer' : role, fresh: role === 'freshImplementer' }, 'R1'), /advisory only/);
  }
  assert.throws(() => reviewerCommand('m', '/b', 'n', 'agy', 'agy'), /Unsupported reviewer host/);
  assert.equal(existsSync(new URL('plugins/common/workflow/scripts/agy-review.mjs', root)), false);
});

test('decision 2026-11-16 (#560): a diff outside the issue scope is blocked before a PR opens or a review starts', () => {
  const scoped = issue({ body: '```scope\n{"paths":["src/"]}\n```' });
  const done = { status: 'done', commit: 'feat(app): x', paths: ['src/a.js'] };
  assert.deepEqual(step({ issue: scoped, tree: tree({ diffPaths: ['src/a.js'] }), handBack: done }), { do: 'open' });
  const blocked = step({ issue: scoped, tree: tree({ diffPaths: ['src/a.js', 'plugins/x.md'] }), handBack: done });
  assert.deepEqual([blocked.agent, blocked.outOfScope], ['implementer', ['plugins/x.md']]);
});

test('decision 2026-11-16 (#560): only the owner changes a recorded decision', () => {
  assert.equal(text('.github/CODEOWNERS').replace(/^#.*\n/gm, ''), '* @filipkrawiec-reviewer\n', 'the Reviewer bot is the sole code owner (#628)');
  assert.match(text('.github/workflows/policy-notice.yml'), /workflow-decisions\\\.test\\\.mjs/);
  assert.match(text('plugins/common/workflow/skills/spec/references/decision-records.md'), /decision changes only when the owner records a new one first/);
  assert.match(text('scripts/tests/workflow-decisions.test.mjs'), /A decision changes only when the owner records a new one first/);
});

const safety = () => text('plugins/common/workflow/skills/deliver/references/cloud-delivery.md');
const cloudEnv = { CLAUDE_CODE_REMOTE: 'true' };
const session = login => () => ({ login, id: 9 });

test('decision 2026-11-26 (#826): delivery runs from cloud threads as the session account, never as the Reviewer', () => {
  assert.match(safety(), /Delivery from cloud threads/);
  assert.equal(writer(lanes, { env: cloudEnv, account: session('owner') }).login, 'owner');
  assert.throws(() => writer(lanes, { env: cloudEnv, account: session('reviewer') }), /Reviewer/);
  assert.equal(blockedGitSubcommand('git push', '/repo', () => true, cloudEnv), null);
  assert.equal(blockedGitSubcommand('git push', '/repo', () => true, {}), 'push');
  assert.deepEqual([...deliveryWriters(lanes, { env: cloudEnv, account: session('owner') })].sort(), ['builder', 'owner']);
});

test('decision 2026-11-26 (#826): settings enforce no self-approval, so cloud delivery adds no bypass', () => {
  assert.match(safety(), /Settings enforce no self-approval/);
  assert.match(safety(), /latest-push approval/);
  const approved = pr({ baseRefName: 'main', author: { login: 'builder' }, reviews: [verdict('ready', 'APPROVED')] });
  const policy = { reviews: [1, true, true, true], checks: ['verify'], strictChecks: ['verify'] };
  assert.equal(prAutoMergeRefusal(approved, { ...lanes, requiredChecks: ['verify'] }, policy, { cloud: true }), null);
  assert.match(prAutoMergeRefusal({ ...approved, reviews: [] }, { ...lanes, requiredChecks: ['verify'] }, policy, { cloud: true }), /no Reviewer approval/, 'the author\'s own state never replaces the Reviewer\'s approval');
});

test('decision 2026-11-26 (#826): no autonomous delivery, a cloud session delivers only when the owner starts it', () => {
  assert.match(safety(), /No autonomous delivery/);
  assert.match(safety(), /nothing delivers on a schedule, from GitHub Actions or without a person's session/);
  assert.match(text('AGENTS.md'), /Deliver through `drive <issue\|epic>` from the owner's session/);
});

test('decision 2026-11-26 (#826): the Reviewer runs on the owner\'s Mac only and nothing new is stored on GitHub', () => {
  assert.match(safety(), /Mac-only Reviewer, nothing new stored on GitHub/);
  assert.match(safety(), /The Reviewer never runs in Actions and no new secret, runner or token is stored on GitHub/);
  assert.equal(writer(lanes, { env: cloudEnv, account: session('owner') }).pushCredential('/r').token, null, 'a cloud push reads no token');
});

test('decision 2026-11-28 (#826): a cloud PR the owner authored merges on the owner\'s recorded decision for its head, with the Reviewer\'s approval still required', () => {
  const cfg = { ...lanes, requiredChecks: ['verify'] };
  const policy = { reviews: [1, true, true, true], checks: ['verify'], strictChecks: ['verify'] };
  const owned = extra => pr({ baseRefName: 'main', author: { login: 'owner' }, labels: [label('review:owner')], reviews: [verdict('owner', 'APPROVED')], comments: [{ author: { login: 'owner' }, body: `<!-- workflow:owner-decision sha=${head} -->`, includesCreatedEdit: false }], ...extra });
  assert.match(safety(), /A PR the owner authored in cloud \(2026-11-28\)/);
  assert.equal(prAutoMergeRefusal(owned(), cfg, policy, { cloud: true }), null);
  assert.match(prAutoMergeRefusal(owned(), cfg, policy, { cloud: false }), /review:owner holds/, 'only in cloud mode');
  assert.match(prAutoMergeRefusal(owned({ author: { login: 'builder' } }), cfg, policy, { cloud: true }), /review:owner holds/, 'only when the owner authored it');
  assert.match(prAutoMergeRefusal(owned({ reviews: [] }), cfg, policy, { cloud: true }), /no Reviewer approval/, 'the Reviewer\'s approval stays required');
  assert.match(prAutoMergeRefusal(owned({ comments: [] }), { ...cfg, publishOnMerge: true }, policy, { cloud: true }), /holds it until owner approves/, 'the publish-on-merge check stays');
  assert.match(prState(owned({ comments: [] }), lanes, { cloud: true }).next.reason, /workflow:owner-decision sha=/, 'the owner is prompted through the owner step');
});
