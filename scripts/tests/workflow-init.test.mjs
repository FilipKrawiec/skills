import test from 'node:test';
import './support/host-stubs.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasStandingApproval, initCommand, mergeAutoMode, requiredCheckProblems } from '../../plugins/common/workflow/scripts/lib/init.mjs';
import { workflowLabels } from '../../plugins/common/workflow/scripts/lib/core.mjs';
import { boardStatusNames } from '../../plugins/common/workflow/scripts/lib/board.mjs';

const verifyWorkflow = 'name: ci\non:\n  pull_request:\n  push:\n    branches: [main]\njobs:\n  verify:\n    runs-on: ubuntu-latest\n    steps:\n      - run: just verify\n';
const goodBoard = () => ({
  url: 'https://github.com/orgs/acme/projects/1',
  statuses: Object.values(boardStatusNames), priority: ['P0', 'P1', 'P2'],
  views: [{ name: 'Epics', layout: 'TABLE_LAYOUT', filter: 'label:"type:epic" -status:Done' }, { name: 'Board', layout: 'BOARD_LAYOUT', filter: '-label:"type:epic"' }],
});
// Raw answers for a repository that passes every safety finding, as `safety check` reads them.
const healthyFacts = () => ({
  base: 'main', tags: true, ownerRole: 'admin', rulesets: [], secrets: 0, environments: [], codeownerErrors: { errors: [] }, codeowners: '* @acme-reviewer\n',
  settings: { allow_squash_merge: true, allow_merge_commit: false, allow_rebase_merge: false, allow_auto_merge: true, delete_branch_on_merge: true },
  actions: { default_workflow_permissions: 'read', can_approve_pull_request_reviews: false },
  roles: { 'acme-builder': 'write', 'acme-reviewer': 'write' },
  policy: { reviews: [1, true, true, true], checks: ['verify'], strictChecks: ['verify'], linearHistory: true, conversationResolution: true, forcePushesBlocked: true, deletionsBlocked: true, enforceAdmins: false },
});

const baseConfig = JSON.stringify({ version: 1, identities: { implementer: 'acme-builder', reviewer: 'acme-reviewer', owner: 'acme' }, steps: { test: ['make', 'check'] } });
// Every GitHub and Git read goes through a fake `io` port over `f.world`; a test changes the world between runs.
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'init-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const calls = [];
  const lines = [];
  const trees = [];
  const commits = [];
  const pulls = [];
  const settings = join(dir, 'home', 'settings.json');
  const root = join(dir, 'repo');
  mkdirSync(root, { recursive: true });
  const world = {
    files: { '.agents/config.json': baseConfig, '.github/CODEOWNERS': '* @acme-reviewer\n' }, orgPlan: 'team', repo: { private: true, owner: { type: 'Organization', login: 'acme' } },
    roles: { 'acme-builder': 'write', 'acme-reviewer': 'write' }, labels: Object.keys(workflowLabels), board: goodBoard(),
    workflows: [{ path: '.github/workflows/ci.yml', text: verifyWorkflow }], facts: healthyFacts(), settingsOk: undefined,
  };
  const io = {
    root: () => root, remote: () => 'git@github.com:acme/widgets.git', settingsPath: () => settings,
    runCli: (_root, args) => { calls.push(args.join(' ')); return { ok: true, text: '' }; },
    worktree: ({ branch, base }) => { const path = join(dir, 'trees', branch); mkdirSync(path, { recursive: true }); trees.push({ branch, base, path }); return path; },
    commit: input => { commits.push(input); },
    openPullRequest: input => { pulls.push(input); return 'https://github.com/acme/widgets/pull/1'; },
    log: line => lines.push(line),
    baseBranch: () => 'main',
    baseFile: path => world.files[path] ?? null,
    baseWorkflows: () => world.workflows,
    github: endpoint => {
      if (endpoint === 'repos/acme/widgets') return world.repo;
      if (endpoint === 'orgs/acme') return { plan: world.orgPlan === null ? undefined : { name: world.orgPlan } };
      throw new Error(`unexpected read ${endpoint}`);
    },
    role: (_repo, login) => world.roles[login] ?? 'none',
    labelNames: () => world.labels,
    board: () => world.board,
    safetyFacts: () => world.facts,
    requireUserOwner: () => { if (world.repo.owner.type !== 'User') throw new Error('The repository owner is not a user account; set identities.owner in .agents/config.json to the Owner login'); },
  };
  return { dir, root, settings, calls, lines, io, world, trees, commits, pulls };
}
const args = ['--implementer', 'acme-builder', '--reviewer', 'acme-reviewer', '--test', 'make check', '--owner', 'acme'];
const output = f => f.lines.join('\n');

test('walks every step in order, checks each live and finishes when all pass', t => {
  const f = fixture(t);
  const { failed } = initCommand(args, f.io);
  assert.equal(failed, null);
  const order = f.lines.filter(line => /^ok \d\/8 /.test(line)).map(line => line.replace(/^ok (\d)\/8 (.*?)( \(.*)?$/, '$1 $2'));
  assert.deepEqual(order, ['1 plan allows branch protection', '2 implementer and Reviewer accounts', '3 config, CODEOWNERS and required checks on base', '4 labels', '5 board', '6 repository settings', '7 branch protection', '8 agent settings']);
  assert.ok(f.lines.at(-1).startsWith('setup complete'));
});

test('step 1: a private organisation repository on the free plan stops with the billing page', t => {
  const f = fixture(t);
  f.world.orgPlan = 'free';
  const { failed } = initCommand(args, f.io);
  assert.equal(failed.step, 1);
  assert.equal(failed.who, 'owner');
  assert.equal(failed.url, 'https://github.com/organizations/acme/billing/plans');
  assert.match(output(f), /FAIL 1\/8 plan allows branch protection/);
  assert.match(output(f), /Owner step: .* https:\/\/github\.com\/organizations\/acme\/billing\/plans/);
  assert.equal(existsSync(f.settings), false, 'nothing after the failing step ran');
  assert.equal(existsSync(join(f.root, '.agents')), false);
});

test('step 1 passes a public repository, a paid plan and an unreadable plan', t => {
  for (const change of [w => { w.repo.private = false; w.orgPlan = 'free'; }, w => { w.orgPlan = 'team'; }, w => { w.orgPlan = null; }]) {
    const f = fixture(t);
    change(f.world);
    assert.equal(initCommand(args, f.io).failed, null);
  }
  const user = fixture(t);
  user.world.repo = { private: true, owner: { type: 'User', login: 'acme' } };
  assert.equal(initCommand(args, user.io).failed, null, 'only a private organisation repository is checked against its plan');
});

test('step 2: a missing account is an owner step with the access page', t => {
  const f = fixture(t);
  f.world.roles['acme-reviewer'] = 'none';
  const { failed } = initCommand(args, f.io);
  assert.equal(failed.step, 2);
  assert.equal(failed.who, 'owner');
  assert.equal(failed.url, 'https://github.com/acme/widgets/settings/access');
  assert.match(output(f), /acme-reviewer/);
  assert.ok(f.lines.some(line => /^ok 1\/8/.test(line)));
});

test('step 2: an admin account fails, a pending invitation passes', t => {
  const f = fixture(t);
  f.world.roles['acme-builder'] = 'admin';
  const { failed } = initCommand(args, f.io);
  assert.equal(failed.step, 2);
  assert.match(output(f), /acme-builder.*admin/);
  f.world.roles['acme-builder'] = 'invited, not yet accepted';
  assert.equal(initCommand(args, f.io).failed, null);
});

test('step 2: the implementer, Reviewer and owner must be distinct accounts', t => {
  const f = fixture(t);
  const { failed } = initCommand(['--implementer', 'acme-reviewer', '--reviewer', 'acme-reviewer', '--test', 'make check'], f.io);
  assert.equal(failed.step, 2);
  assert.equal(failed.who, 'agent');
  assert.match(output(f), /distinct/);
});

const bare = f => { f.world.files = {}; f.world.workflows = []; };
const bootstrapped = f => Object.fromEntries(readdirSync(join(f.trees[0].path, '.'), { recursive: true }).filter(name => existsSync(join(f.trees[0].path, name)) && statSync(join(f.trees[0].path, name)).isFile()).map(name => [name, readFileSync(join(f.trees[0].path, name), 'utf8')]));

test('step 3: with no config on base, init prepares the bootstrap branch and pull request with no bot credential', t => {
  const f = fixture(t);
  bare(f);
  const { failed } = initCommand(args, f.io);
  assert.equal(failed.step, 3);
  assert.equal(failed.who, 'owner');
  assert.match(failed.todo, /merge .*https:\/\/github\.com\/acme\/widgets\/pull\/1.* rerun init/);
  assert.equal(f.trees.length, 1, 'one linked worktree');
  assert.deepEqual([f.trees[0].branch, f.trees[0].base], ['init-bootstrap', 'main']);
  const files = bootstrapped(f);
  assert.deepEqual(Object.keys(files).sort(), ['.agents/config.json', '.github/CODEOWNERS', '.github/workflows/required-check.yml']);
  const config = JSON.parse(files['.agents/config.json']);
  assert.deepEqual([config.identities.owner, config.identities.implementer, config.steps.test], ['acme', 'acme-builder', ['make', 'check']]);
  assert.equal(files['.github/CODEOWNERS'], '* @acme-reviewer\n');
  assert.deepEqual(requiredCheckProblems('verify', [{ path: '.github/workflows/required-check.yml', text: files['.github/workflows/required-check.yml'] }]), [], 'the gate job runs on every pull request');
  assert.match(files['.github/workflows/required-check.yml'], /run: make check/);
  assert.equal(existsSync(join(f.root, '.agents')), false, 'the main checkout is untouched');
  assert.equal(existsSync(join(f.root, '.github')), false);
  assert.equal(f.commits.length, 1);
  assert.deepEqual(f.commits[0].lanes, { owner: 'acme', implementer: 'acme-builder', reviewer: 'acme-reviewer' });
  assert.deepEqual(f.commits[0].paths.sort(), Object.keys(files).sort());
  assert.deepEqual(f.calls, ['push --owner-bootstrap'], 'the push is the owner-bootstrap push, not the implementer one');
  assert.deepEqual([f.pulls[0].base, f.pulls[0].branch], ['main', 'init-bootstrap']);
  assert.ok(!f.lines.some(line => /^ok 4\//.test(line)), 'labels, board, settings and protection wait for the merge');
});

test('step 3: an organisation repository with no named owner is an agent step before anything is prepared', t => {
  const f = fixture(t);
  bare(f);
  const { failed } = initCommand(['--implementer', 'acme-builder', '--reviewer', 'acme-reviewer', '--test', 'make check'], f.io);
  assert.equal(failed.step, 3);
  assert.equal(failed.who, 'agent');
  assert.match(failed.todo, /--owner LOGIN/);
  assert.deepEqual([f.trees.length, f.commits.length, f.pulls.length, f.calls.length], [0, 0, 0, 0]);
  f.world.repo = { private: true, owner: { type: 'User', login: 'acme' } };
  assert.equal(initCommand(['--implementer', 'acme-builder', '--reviewer', 'acme-reviewer', '--test', 'make check'], f.io).failed.step, 3, 'a personal repository owner stands in and the bootstrap proceeds');
  assert.equal(f.trees.length, 1);
});

test('step 3: the gate job is named for the first required check and an existing gate needs no template', t => {
  const f = fixture(t);
  bare(f);
  mkdirSync(join(f.root, '.agents'));
  writeFileSync(join(f.root, '.agents/config.json'), JSON.stringify({ version: 1, identities: { implementer: 'acme-builder', reviewer: 'acme-reviewer', owner: 'acme' }, github: { requiredChecks: ['ci'] }, steps: { test: ['make', 'check'] } }));
  initCommand(['--settings', f.settings], f.io);
  const gate = bootstrapped(f)['.github/workflows/required-check.yml'];
  assert.match(gate, /name: "ci"/);
  assert.deepEqual(requiredCheckProblems('ci', [{ path: 'g.yml', text: gate }]), []);
  const h = fixture(t);
  bare(h);
  h.world.workflows = [{ path: '.github/workflows/ci.yml', text: verifyWorkflow }];
  initCommand(args, h.io);
  assert.deepEqual(Object.keys(bootstrapped(h)).sort(), ['.agents/config.json', '.github/CODEOWNERS'], 'a base workflow already runs verify on every pull request');
});

test('step 3: more than one required check and no gate job writes no template and names the step for the owner', t => {
  const f = fixture(t);
  bare(f);
  mkdirSync(join(f.root, '.agents'));
  writeFileSync(join(f.root, '.agents/config.json'), JSON.stringify({ version: 1, identities: { implementer: 'acme-builder', reviewer: 'acme-reviewer', owner: 'acme' }, github: { requiredChecks: ['build', 'lint'] }, steps: { test: ['make', 'check'] } }));
  const { failed } = initCommand(['--settings', f.settings], f.io);
  assert.equal(failed.step, 3);
  assert.equal(failed.who, 'owner');
  assert.match(failed.todo, /build, lint/);
  assert.deepEqual([f.trees.length, f.commits.length, f.pulls.length, f.calls.length], [0, 0, 0, 0], 'nothing is prepared and nothing is guessed');
});

test('step 3: a dry run reports the bootstrap and prepares nothing', t => {
  const f = fixture(t);
  bare(f);
  const { failed } = initCommand([...args, '--dry-run'], f.io);
  assert.equal(failed.step, 3);
  assert.deepEqual([f.trees.length, f.commits.length, f.pulls.length, f.calls.length], [0, 0, 0, 0]);
  assert.ok(f.lines.some(line => line.startsWith('would prepare')));
});

test('step 3: config on base but CODEOWNERS missing stays an agent step', t => {
  const f = fixture(t);
  delete f.world.files['.github/CODEOWNERS'];
  const { failed } = initCommand(args, f.io);
  assert.equal(failed.step, 3);
  assert.equal(failed.who, 'agent');
  assert.match(failed.todo, /CODEOWNERS/);
  assert.equal(f.trees.length, 0);
});

test('step 3: a CODEOWNERS that does not name the Reviewer alone fails and is left untouched', t => {
  const f = fixture(t);
  mkdirSync(join(f.root, '.github'));
  writeFileSync(join(f.root, '.github/CODEOWNERS'), '* @someone\n');
  f.world.files['.github/CODEOWNERS'] = '* @someone\n';
  const { failed } = initCommand(args, f.io);
  assert.equal(readFileSync(join(f.root, '.github/CODEOWNERS'), 'utf8'), '* @someone\n');
  assert.equal(failed.step, 3);
  assert.match(output(f), /CODEOWNERS/);
});

test('step 3: a job for each configured required check must exist and run on every pull request', t => {
  const cases = [
    ['no job with the check name', 'jobs:\n  lint:\n    runs-on: x\n', /verify/],
    ['a paths filter on the pull_request trigger', 'on:\n  pull_request:\n    paths:\n      - src/**\njobs:\n  verify:\n    runs-on: x\n', /paths/],
    ['an inline trigger list without pull_request', 'on: [push]\njobs:\n  verify:\n    runs-on: x\n', /pull_request/],
    ['needs without always()', 'on: pull_request\njobs:\n  build:\n    runs-on: x\n  verify:\n    needs: build\n    runs-on: x\n', /always\(\)/],
  ];
  for (const [name, text, message] of cases) {
    const f = fixture(t);
    f.world.workflows = [{ path: '.github/workflows/ci.yml', text }];
    const { failed } = initCommand(args, f.io);
    assert.equal(failed?.step, 3, name);
    assert.equal(failed.who, 'agent', name);
    assert.match(output(f), message, name);
  }
  const ok = [
    'on: pull_request\njobs:\n  build:\n    runs-on: x\n  verify:\n    needs: build\n    if: always()\n    runs-on: x\n',
    'on:\n  pull_request:\n    branches: [main]\njobs:\n  gate:\n    name: verify\n    runs-on: x\n',
    'on: [push, pull_request]\njobs:\n  verify:\n    runs-on: x\n',
  ];
  for (const text of ok) {
    const f = fixture(t);
    f.world.workflows = [{ path: '.github/workflows/ci.yml', text }];
    assert.equal(initCommand(args, f.io).failed, null, text);
  }
});

test('step 3 reads the required check names from the base config, not from init', t => {
  const f = fixture(t);
  mkdirSync(join(f.root, '.agents'));
  f.world.files['.agents/config.json'] = JSON.stringify({ version: 1, identities: { implementer: 'acme-builder', reviewer: 'acme-reviewer', owner: 'acme' }, github: { requiredChecks: ['build', 'lint'] }, steps: { test: ['make', 'check'] } });
  writeFileSync(join(f.root, '.agents/config.json'), f.world.files['.agents/config.json']);
  const { failed } = initCommand(['--settings', f.settings], f.io);
  assert.equal(failed.step, 3);
  assert.match(output(f), /build/);
  assert.match(output(f), /lint/);
  f.world.workflows = [{ path: '.github/workflows/ci.yml', text: 'on: pull_request\njobs:\n  build:\n    runs-on: x\n  lint:\n    runs-on: x\n' }];
  f.world.facts.policy.checks = ['build', 'lint'];
  f.world.facts.policy.strictChecks = ['build', 'lint'];
  assert.equal(initCommand(['--settings', f.settings], f.io).failed, null);
});

test('step 3 loads the base config as config() does: an organisation repository with no identities.owner is an agent step', t => {
  const f = fixture(t);
  mkdirSync(join(f.root, '.agents'));
  f.world.files['.agents/config.json'] = JSON.stringify({ version: 1, identities: { implementer: 'acme-builder', reviewer: 'acme-reviewer' }, steps: { test: ['make', 'check'] } });
  writeFileSync(join(f.root, '.agents/config.json'), f.world.files['.agents/config.json']);
  const { failed } = initCommand(['--settings', f.settings], f.io);
  assert.equal(failed.step, 3);
  assert.equal(failed.who, 'agent');
  assert.match(output(f), /identities\.owner/);
  assert.ok(!output(f).includes('setup complete'));
  f.world.repo = { private: true, owner: { type: 'User', login: 'acme' } };
  assert.equal(initCommand(['--settings', f.settings], f.io).failed, null, 'a personal repository owner stands in for the owner');
});

test('step 4: missing labels are an agent step naming the labels command', t => {
  const f = fixture(t);
  f.world.labels = ['type:bug'];
  const { failed } = initCommand(args, f.io);
  assert.equal(failed.step, 4);
  assert.equal(failed.who, 'agent');
  assert.match(failed.todo, /workflow\.mjs labels ensure/);
  assert.match(output(f), /lane:owner/);
});

test('step 5: a board missing a Status, the Priority field or a view is an owner step', t => {
  const cases = [
    w => { w.board = null; },
    w => { w.board.statuses = ['Backlog', 'Todo']; },
    w => { w.board.priority = ['P0']; },
    w => { w.board.views = [w.board.views[0]]; },
    w => { w.board.views[0].layout = 'BOARD_LAYOUT'; },
    w => { w.board.views[1].filter = ''; },
  ];
  for (const change of cases) {
    const f = fixture(t);
    change(f.world);
    const { failed } = initCommand(args, f.io);
    assert.equal(failed?.step, 5);
    assert.equal(failed.who, 'owner');
  }
});

test('step 6 and 7 consume the safety findings and name the settings page', t => {
  const cases = [
    [6, w => { w.facts.settings.allow_merge_commit = true; }, '/settings', /merge methods/],
    [6, w => { w.facts.actions.default_workflow_permissions = 'write'; }, '/settings/actions', /actions token/],
    [7, w => { w.facts.policy.reviews = [1, true, false, true]; }, '/settings/branches', /main reviews/],
    [7, w => { w.facts.policy.strictChecks = []; }, '/settings/branches', /up-to-date status checks/],
    [7, w => { w.facts.policy.conversationResolution = false; }, '/settings/branches', /history and threads/],
    [7, w => { w.facts.policy = null; }, '/settings/branches', /main reviews/],
  ];
  for (const [step, change, page, message] of cases) {
    const f = fixture(t);
    change(f.world);
    const { failed } = initCommand(args, f.io);
    assert.equal(failed?.step, step, message.source);
    assert.equal(failed.who, 'owner');
    assert.equal(failed.url, `https://github.com/acme/widgets${page}`);
    assert.match(output(f), message);
  }
});

test('init does not re-implement a branch-protection or repository-settings rule', () => {
  const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'plugins/common/workflow/scripts/lib/init.mjs'), 'utf8');
  assert.match(source, /safetyFindings/);
  for (const rule of ['allow_squash_merge', 'require_last_push_approval', 'dismiss_stale_reviews', 'default_workflow_permissions', 'required_linear_history']) assert.ok(!source.includes(rule), rule);
});

test('step 8: a missing standing approval entry is an agent step', t => {
  const f = fixture(t);
  f.io.verifySettings = () => ({ autoMode: { allow: ['$defaults'] } });
  const { failed } = initCommand(args, f.io);
  assert.equal(failed.step, 8);
  assert.equal(failed.who, 'agent');
  assert.match(failed.todo, /autoMode\.allow/);
});

test('a rerun re-checks from step 1 with no stored progress and resumes at the failing step', t => {
  const f = fixture(t);
  f.world.orgPlan = 'free';
  assert.equal(initCommand(args, f.io).failed.step, 1);
  f.world.orgPlan = 'team';
  f.world.roles['acme-reviewer'] = 'none';
  f.lines.length = 0;
  assert.equal(initCommand(args, f.io).failed.step, 2);
  assert.ok(f.lines.some(line => /^ok 1\/8 plan/.test(line)), 'step 1 is checked again');
  f.world.roles['acme-reviewer'] = 'write';
  f.world.labels = [];
  f.lines.length = 0;
  assert.equal(initCommand(args, f.io).failed.step, 4);
  assert.ok(['1', '2', '3'].every(n => f.lines.some(line => line.startsWith(`ok ${n}/8`))));
  f.world.labels = Object.keys(workflowLabels);
  assert.equal(initCommand(args, f.io).failed, null);
});

test('dry run changes nothing and installs nothing', t => {
  const f = fixture(t);
  bare(f);
  const { failed } = initCommand([...args, '--dry-run', '--runner'], f.io);
  assert.equal(existsSync(f.settings), false);
  assert.equal(existsSync(join(f.root, '.agents')), false);
  assert.equal(existsSync(join(f.root, '.github')), false);
  assert.equal(existsSync(join(f.root, 'justfile')), false);
  assert.deepEqual(f.calls, []);
  assert.ok(f.lines.some(line => line.startsWith('would prepare')));
  assert.equal(failed.step, 3, 'config and CODEOWNERS are not on base yet');
});

test('merges autoMode keeping $defaults and every existing key, with a backup', t => {
  const f = fixture(t);
  mkdirSync(join(f.dir, 'home'));
  const original = { theme: 'dark', autoMode: { environment: ['$defaults', 'mine'], allow: ['$defaults', 'keep'], soft_deny: ['x'] } };
  writeFileSync(f.settings, JSON.stringify(original));
  initCommand(args, f.io);
  const result = JSON.parse(readFileSync(f.settings, 'utf8'));
  assert.equal(result.theme, 'dark');
  assert.deepEqual(result.autoMode.soft_deny, ['x']);
  assert.deepEqual(result.autoMode.environment.slice(0, 2), ['$defaults', 'mine']);
  assert.match(result.autoMode.environment[2], /acme\/.*acme-reviewer/);
  assert.deepEqual(result.autoMode.allow.slice(0, 2), ['$defaults', 'keep']);
  assert.match(result.autoMode.allow[2], /\.agents\/config\.json/);
  const entry = result.autoMode.allow[2];
  const ownerOnly = entry.slice(entry.indexOf('Only '));
  assert.match(ownerOnly, /^Only production release, force-push to a protected branch, and credential or permission changes are owner-only\.$/);
  for (const covered of ['paid bench runs within the configured cap', 'epic approval taken from a recorded card decision', 'gate baseline retags through a reviewed pull request', 'delivery host and model changes']) assert.ok(entry.includes(covered), covered);
  assert.deepEqual(JSON.parse(readFileSync(`${f.settings}.bak`, 'utf8')), original);
});

test('a second run changes nothing', t => {
  const f = fixture(t);
  initCommand(args, f.io);
  const first = readFileSync(f.settings, 'utf8');
  rmSync(`${f.settings}.bak`, { force: true });
  initCommand(args, f.io);
  assert.equal(readFileSync(f.settings, 'utf8'), first);
  assert.equal(existsSync(`${f.settings}.bak`), false);
  const merged = mergeAutoMode(JSON.parse(first), { repoOwner: 'acme', reviewer: 'acme-reviewer' });
  assert.equal(merged.autoMode.allow.length, 2);
});

test('the bootstrap config is all-Claude and the CODEOWNERS Reviewer-only', t => {
  const f = fixture(t);
  bare(f);
  initCommand(args, f.io);
  const files = bootstrapped(f);
  const config = JSON.parse(files['.agents/config.json']);
  assert.equal(config.identities.owner, 'acme');
  assert.equal(config.delivery.orchestrator, 'claude');
  assert.equal(config.delivery.roles.implementer.model, 'sonnet');
  for (const name of ['reviewer', 'planner', 'devops', 'improver', 'freshImplementer']) assert.deepEqual(config.delivery.roles[name], { host: 'claude', model: 'opus' });
  assert.equal(files['.github/CODEOWNERS'], '* @acme-reviewer\n');
});

test('an existing config in the checkout is carried into the bootstrap branch untouched', t => {
  const f = fixture(t);
  bare(f);
  mkdirSync(join(f.root, '.agents'));
  const own = '{"version":1,"identities":{"implementer":"acme-builder","reviewer":"acme-reviewer","owner":"acme"},"steps":{"test":["make","check"]}}';
  writeFileSync(join(f.root, '.agents/config.json'), own);
  initCommand(['--settings', f.settings], f.io);
  assert.equal(bootstrapped(f)['.agents/config.json'], own);
  assert.equal(readFileSync(join(f.root, '.agents/config.json'), 'utf8'), own);
});

test('takes the test command from the project, or stops before preparing anything', t => {
  const f = fixture(t);
  bare(f);
  const noTest = ['--implementer', 'acme-builder', '--reviewer', 'acme-reviewer', '--owner', 'acme'];
  assert.throws(() => initCommand(noTest, f.io), /--test/);
  assert.equal(existsSync(f.settings), false);
  assert.equal(f.trees.length, 0);
  writeFileSync(join(f.root, 'package.json'), '{"scripts":{"test":"x"}}');
  initCommand(noTest, f.io);
  assert.deepEqual(JSON.parse(bootstrapped(f)['.agents/config.json']).steps.test, ['npm', 'test']);
});

test('an explicit --test command is split into argv', t => {
  const f = fixture(t);
  bare(f);
  initCommand(args, f.io);
  assert.deepEqual(JSON.parse(bootstrapped(f)['.agents/config.json']).steps.test, ['make', 'check']);
});

test('init turns on marketplace auto-update, keeps other marketplaces, and verifies it on rerun', t => {
  const f = fixture(t);
  mkdirSync(join(f.dir, 'home'));
  writeFileSync(f.settings, JSON.stringify({ extraKnownMarketplaces: { other: { source: { source: 'github', repo: 'a/b' } } } }));
  initCommand(args, f.io);
  const result = JSON.parse(readFileSync(f.settings, 'utf8'));
  assert.equal(result.extraKnownMarketplaces.filipkrawiec.autoUpdate, true);
  assert.equal(result.extraKnownMarketplaces.filipkrawiec.source.repo, 'FilipKrawiec/skills');
  assert.deepEqual(result.extraKnownMarketplaces.other, { source: { source: 'github', repo: 'a/b' } });
  f.lines.length = 0;
  initCommand(args, f.io);
  assert.ok(f.lines.some(line => /unchanged: .*marketplace auto-update/.test(line)));
  writeFileSync(f.settings, JSON.stringify({ ...result, extraKnownMarketplaces: { ...result.extraKnownMarketplaces, filipkrawiec: { ...result.extraKnownMarketplaces.filipkrawiec, autoUpdate: false } } }));
  initCommand(args, f.io);
  assert.equal(JSON.parse(readFileSync(f.settings, 'utf8')).extraKnownMarketplaces.filipkrawiec.autoUpdate, true, 'a rerun repairs it');
});

test('init installs no runner and writes no runner recipes without --runner', t => {
  const f = fixture(t);
  initCommand(args, f.io);
  assert.deepEqual(f.calls, []);
  assert.equal(existsSync(join(f.root, 'justfile')), false);
});

test('init --runner adds the runner recipes to a justfile, creates one, leaves recipes alone and is idempotent', t => {
  const f = fixture(t);
  initCommand([...args, '--runner'], f.io);
  assert.deepEqual(f.calls, ['runner install']);
  const created = readFileSync(join(f.root, 'justfile'), 'utf8');
  assert.match(created, /^runner-install:\n    node \S+workflow\.mjs runner install$/m);
  assert.match(created, /^runner-uninstall:\n    node \S+workflow\.mjs runner uninstall$/m);
  initCommand([...args, '--runner'], f.io);
  assert.equal(readFileSync(join(f.root, 'justfile'), 'utf8'), created);
  const g = fixture(t);
  const own = 'verify:\n    make check\n\nrunner-install:\n    echo mine\n';
  writeFileSync(join(g.root, 'justfile'), own);
  initCommand([...args, '--runner'], g.io);
  const merged = readFileSync(join(g.root, 'justfile'), 'utf8');
  assert.ok(merged.startsWith(own));
  assert.equal(merged.match(/^runner-install:/gm).length, 1);
  assert.match(merged, /^runner-uninstall:\n    node \S+ runner uninstall$/m);
});

test('a recipe whose name only starts with a runner recipe does not hide the missing one, and the owner step names the repository to run it in', t => {
  const f = fixture(t);
  writeFileSync(join(f.root, 'justfile'), 'runner-install-dev:\n    echo dev\n');
  initCommand([...args, '--runner'], f.io);
  assert.match(readFileSync(join(f.root, 'justfile'), 'utf8'), /^runner-install:\n/m, 'runner-install is added beside runner-install-dev');
  const g = fixture(t);
  g.io.runCli = () => ({ ok: false, text: 'no launchctl' });
  const { failed } = initCommand([...args, '--runner'], g.io);
  assert.equal(failed.step, 9);
  assert.equal(failed.who, 'owner');
  assert.ok(failed.todo.includes(`in ${g.root}`), 'the consuming repository is named, not "this repository"');
  assert.ok(failed.todo.includes('just runner-install'));
  assert.ok(!failed.todo.includes('workflow.mjs'), 'the owner step never names the raw node command');
});

test('the justfile runner recipes run existing CLI scripts, and runner.md names them', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const justfile = readFileSync(join(root, 'justfile'), 'utf8');
  for (const verb of ['install', 'uninstall']) {
    const m = justfile.match(new RegExp(`^runner-${verb}:\\n\\s+node (\\S+) runner ${verb}$`, 'm'));
    assert.ok(m, `justfile has a runner-${verb} recipe`);
    assert.ok(existsSync(join(root, m[1])), `${m[1]} exists`);
  }
  const doc = readFileSync(join(root, 'plugins/common/workflow/skills/deliver/references/runner.md'), 'utf8');
  assert.ok(doc.includes('just runner-install') && doc.includes('just runner-uninstall'));
  assert.ok(doc.includes('--runner'), 'runner.md says the runner is opt-in');
});

test('the standing owner approval check finds the entry and lists it when missing', t => {
  const f = fixture(t);
  initCommand(args, f.io);
  assert.equal(hasStandingApproval(JSON.parse(readFileSync(f.settings, 'utf8'))), true);
  assert.equal(hasStandingApproval({ autoMode: { allow: ['$defaults'] } }), false);
  assert.equal(hasStandingApproval({}), false);
});

function gateRun(f, library) {
  return spawnSync(process.execPath, [join(f.root, 'scripts/design-system-gate.mjs'), library], { cwd: f.root, encoding: 'utf8' });
}
function put(f, path, text) {
  mkdirSync(dirname(join(f.root, path)), { recursive: true });
  writeFileSync(join(f.root, path), text);
}

test('init --library installs a gate that fails raw React primitives outside the library and passes them inside it', t => {
  const f = fixture(t);
  initCommand([...args, '--library', 'src/ui'], f.io);
  assert.match(readFileSync(join(f.root, 'justfile'), 'utf8'), /^design-system-gate:\n    node scripts\/design-system-gate\.mjs src\/ui$/m);
  put(f, 'src/ui/Button.tsx', 'export const Button = () => <button type="button">ok</button>;\n');
  put(f, 'src/features/Home.tsx', 'import { Button } from "../ui/Button";\nexport const Home = () => <Button />;\n');
  assert.equal(gateRun(f, 'src/ui').status, 0, 'the same element passes inside the library');
  for (const tag of ['button', 'input', 'select']) {
    put(f, 'src/features/Raw.tsx', `export const Raw = () => <${tag} name="x" />;\n`);
    const result = gateRun(f, 'src/ui');
    assert.equal(result.status, 1, `raw <${tag}> fails`);
    assert.match(result.stderr, new RegExp(`src/features/Raw\\.tsx:1: raw <${tag}> outside src/ui`));
  }
});

test('the gate fails a raw React primitive whose attributes start on the next lines, and init lists wiring it into verify', t => {
  const f = fixture(t);
  initCommand([...args, '--library', 'src/ui'], f.io);
  assert.ok(f.lines.some(line => line.startsWith('note: add `design-system-gate`') && line.includes('verify recipe')));
  put(f, 'src/features/A.tsx', 'export const A = () => (\n  <button\n    type="button"\n    onClick={go}\n  >x</button>\n);\n');
  const result = gateRun(f, 'src/ui');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /src\/features\/A\.tsx:2: raw <button> outside src\/ui/);
});

test('the gate fails a raw Material widget in Flutter feature code and passes it inside the library', t => {
  const f = fixture(t);
  initCommand([...args, '--library', 'lib/ui'], f.io);
  put(f, 'lib/ui/app_button.dart', 'Widget build(c) => ElevatedButton(onPressed: null, child: Text("ok"));\n');
  put(f, 'lib/features/home.dart', 'Widget build(c) => AppButton(label: "ok");\n');
  assert.equal(gateRun(f, 'lib/ui').status, 0);
  put(f, 'lib/features/home.dart', 'Widget build(c) => TextField();\n');
  const result = gateRun(f, 'lib/ui');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /lib\/features\/home\.dart:1: raw TextField outside lib\/ui/);
});

test('without a library path init installs no gate, writes no justfile and notes the missing setting', t => {
  const f = fixture(t);
  const { failed } = initCommand(args, f.io);
  assert.equal(failed, null, 'no library path is not a failed step');
  assert.equal(existsSync(join(f.root, 'scripts/design-system-gate.mjs')), false);
  assert.equal(existsSync(join(f.root, 'justfile')), false);
  assert.ok(f.lines.some(line => line.startsWith('note: design system:') && line.includes('--library')));
});

test('init --library rejects a path outside the project and a dry run writes no gate', t => {
  const f = fixture(t);
  assert.throws(() => initCommand([...args, '--library', '../ui'], f.io), /--library/);
  initCommand([...args, '--library', 'src/ui', '--dry-run'], f.io);
  assert.equal(existsSync(join(f.root, 'scripts')), false);
  assert.equal(existsSync(join(f.root, 'justfile')), false);
});
