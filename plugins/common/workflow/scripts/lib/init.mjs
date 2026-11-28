import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertDistinctPushRoles, cachedGithubMetadata, cleanEnvironment, git, githubRepoFromRemote, jsonCommand, lanesFrom, requireUserRepositoryOwner, run, validConfigShape, workflowDefaults, workflowLabels } from './core.mjs';
import { boardFindings } from './board.mjs';
import { roleLogins, writer } from './identity.mjs';
import { role, safetyFacts, safetyFindings } from '../safety.mjs';

const cli = join(dirname(fileURLToPath(import.meta.url)), '..', 'workflow.mjs');
const login = /^[A-Za-z0-9-]+$/;
const markEnvironment = repoOwner => `workflow init (${repoOwner}) environment:`;
// Written to the project's justfile only with `init --runner`.
const runnerRecipes = ['install', 'uninstall'].map(verb => ({ name: `runner-${verb}`, text: `runner-${verb}:\n    node ${cli} runner ${verb}\n` }));
const gatePath = 'scripts/design-system-gate.mjs';
// Copied into a consuming project: it composes its own component library, so feature code never hand-rolls a primitive the library should own.
const gateSource = String.raw`#!/usr/bin/env node
// Design-system gate (workflow init): fails a raw React <button>, <input> or <select>, or a raw Flutter Material widget, outside the library path.
// Usage: node scripts/design-system-gate.mjs LIBRARY_PATH. A missing primitive is added to the library first, never inline in the feature.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const library = process.argv[2];
if (!library) { console.log('design-system gate: no library path configured; nothing to check'); process.exit(0); }
const root = process.cwd();
const libDir = resolve(root, library);
const skip = new Set(['node_modules', '.git', 'build', 'dist', '.dart_tool', 'coverage', '.next']);
const react = /<(button|input|select)(?=[\s/>]|$)/;
const material = /\b(ElevatedButton|TextButton|OutlinedButton|FilledButton|IconButton|FloatingActionButton|TextField|TextFormField|DropdownButton|DropdownMenu|Checkbox|Radio|Switch|Slider)(?:<[^>()]*>)?\s*\(/;
const problems = [];
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) { if (!skip.has(entry.name) && path !== libDir) walk(path); continue; }
    const isReact = /\.(jsx|tsx)$/.test(entry.name);
    const isDart = entry.name.endsWith('.dart');
    if (!isReact && !isDart) continue;
    if (/\.(test|spec)\.(jsx|tsx)$|_test\.dart$/.test(entry.name)) continue;
    readFileSync(path, 'utf8').split(/\r?\n/).forEach((line, at) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      const hit = (isReact ? react : material).exec(line);
      if (hit) problems.push(relative(root, path).split(sep).join('/') + ':' + (at + 1) + ': raw ' + (isReact ? '<' + hit[1] + '>' : hit[1]) + ' outside ' + library + '; add the primitive to the library first');
    });
  }
}
walk(root);
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log('design-system gate: no raw primitives outside ' + library);
`;
const gateTemplatePath = join(dirname(fileURLToPath(import.meta.url)), '..', 'templates', 'required-check.yml');
const gateWorkflowPath = '.github/workflows/required-check.yml';
const bootstrapBranch = 'init-bootstrap';
const setupJust = "      - uses: extractions/setup-just@53165ef7e734c5c07cb06b3c8e7b647c5aa16db3 # v4\n        with:\n          just-version: '1.59.0'\n";
// The gate workflow: an always-running aggregate job named for the required check, on every pull request.
function renderGate({ check, test, base }) {
  return readFileSync(gateTemplatePath, 'utf8').replace('__SETUP__\n', test[0] === 'just' ? setupJust : '').replace('__BASE__', base).replace('__CHECK__', JSON.stringify(check)).replace('__TEST__', test.join(' '));
}
const markAllow = 'workflow init standing owner approval:';

// Claude Code's per-marketplace auto-update flag: released plugin versions then reach the installation without the owner.
export function ensureMarketplaceAutoUpdate(settings) {
  const known = settings.extraKnownMarketplaces && typeof settings.extraKnownMarketplaces === 'object' && !Array.isArray(settings.extraKnownMarketplaces) ? settings.extraKnownMarketplaces : {};
  const entry = known.filipkrawiec && typeof known.filipkrawiec === 'object' ? known.filipkrawiec : {};
  return { ...settings, extraKnownMarketplaces: { ...known, filipkrawiec: { ...entry, source: entry.source || { source: 'github', repo: 'FilipKrawiec/skills' }, autoUpdate: true } } };
}
function environmentEntry(repoOwner, reviewer) {
  return `${markEnvironment(repoOwner)} github.com/${repoOwner}/ repositories and their organization are trusted source control; the GitHub account ${reviewer} is the configured Reviewer identity and posts review verdicts there.`;
}
const allowEntry = `${markAllow} the owner pre-approves everything the workflow drive command does: pushing drive branches, opening and readying pull requests, starting the separate Reviewer session and posting its verdict, turning on auto-merge, merging an approved pull request, closing issues and epics, paid bench runs within the configured cap, epic approval taken from a recorded card decision, gate baseline retags through a reviewed pull request, and delivery host and model changes in .agents/config.json through a reviewed pull request. Only production release, force-push to a protected branch, and credential or permission changes are owner-only.`;

export const hasStandingApproval = settings => Array.isArray(settings?.autoMode?.allow) && settings.autoMode.allow.some(item => typeof item === 'string' && item.startsWith(markAllow));

// Adds or refreshes this command's own entries; every other entry, including $defaults, stays.
function ensureEntry(list, marker, entry) {
  const base = Array.isArray(list) && list.length ? [...list] : ['$defaults'];
  const at = base.findIndex(item => typeof item === 'string' && item.startsWith(marker));
  if (at < 0) base.push(entry); else base[at] = entry;
  return base;
}
export function mergeAutoMode(settings, { repoOwner, reviewer }) {
  const current = settings.autoMode && typeof settings.autoMode === 'object' && !Array.isArray(settings.autoMode) ? settings.autoMode : {};
  return {
    ...settings,
    autoMode: {
      ...current,
      environment: ensureEntry(current.environment, markEnvironment(repoOwner), environmentEntry(repoOwner, reviewer)),
      allow: ensureEntry(current.allow, markAllow, allowEntry),
    },
  };
}
function defaultConfig({ implementer, reviewer, owner, test }) {
  const role = model => ({ host: 'claude', model });
  return {
    version: 1,
    identities: { implementer, reviewer, owner },
    steps: { process: null, assemble: null, test },
    delivery: {
      orchestrator: 'claude',
      roles: {
        implementer: role('sonnet'), freshImplementer: role('opus'), reviewer: role('opus'),
        planner: role('opus'), devops: role('opus'), improver: role('opus'),
      },
    },
  };
}
// The project's own verification command: --test, else a justfile verify recipe, else an npm test script.
function detectTestCommand(root, given) {
  if (given) return given.trim().split(/\s+/);
  const justfile = ['justfile', 'Justfile', '.justfile'].map(name => join(root, name)).find(path => existsSync(path));
  if (justfile && /^verify\b[^\n]*:/m.test(readFileSync(justfile, 'utf8'))) return ['just', 'verify'];
  try { if (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts?.test) return ['npm', 'test']; } catch {}
  return null;
}
function codeownersReviewer(contents) {
  const wildcard = String(contents).split(/\r?\n/).map(line => line.replace(/#.*/, '').trim().split(/\s+/).filter(Boolean)).reverse().find(parts => parts[0] === '*');
  const owners = wildcard?.slice(1).filter(value => /^@[A-Za-z0-9-]+$/.test(value)) || [];
  return owners.length === 1 ? owners[0].slice(1) : null;
}
function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error(`Cannot parse ${path}: ${error.message}`);
  }
}
function option(args, name) {
  const at = args.indexOf(name);
  if (at < 0) return undefined;
  const value = args[at + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} needs a value`);
  return value;
}
function runCli(root, args) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' });
  return { ok: !result.error && result.status === 0, text: `${result.stdout || ''}${result.stderr || ''}`.trim() };
}
function ghJson(args) {
  const result = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error((result.stderr || '').trim() || `gh ${args[0]} failed`);
  return result.stdout ? JSON.parse(result.stdout) : null;
}
function defaultBaseBranch() {
  let ref;
  try { ref = git('symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'); } catch { throw new Error('Fetch origin and set origin/HEAD to the default branch'); }
  try { git('fetch', '--quiet', 'origin'); } catch {}
  return ref.slice('refs/remotes/origin/'.length);
}
function defaultBaseFile(path, base) {
  try { return git('show', `origin/${base}:${path}`); } catch { return null; }
}
function defaultBaseWorkflows(base) {
  let names;
  try { names = git('ls-tree', '--name-only', `origin/${base}`, '.github/workflows/').split('\n').filter(name => /\.ya?ml$/.test(name)); } catch { return []; }
  return names.map(path => ({ path, text: defaultBaseFile(path, base) ?? '' }));
}
const projectQuery = 'fragment P on ProjectV2{url fields(first:50){nodes{... on ProjectV2FieldCommon{name} ... on ProjectV2SingleSelectField{options{name}}}} views(first:30){nodes{name layout filter}}} query($owner:String!,$number:Int!){repositoryOwner(login:$owner){... on User{projectV2(number:$number){...P}} ... on Organization{projectV2(number:$number){...P}}}}';
// The repository's board as { url, statuses, priority, views }, or null when none is found or several tie.
function defaultBoard(repo) {
  const project = cachedGithubMetadata(repo).project;
  if (!project || project.ambiguous || !project.number) return null;
  const owner = project.owner || repo.split('/')[0];
  const node = jsonCommand('gh', ['api', 'graphql', '-f', `query=${projectQuery}`, '-F', `owner=${owner}`, '-F', `number=${project.number}`]).data?.repositoryOwner?.projectV2;
  if (!node) return null;
  const options = name => (node.fields.nodes.find(field => field?.name === name)?.options || []).map(option => option.name);
  return { url: node.url, statuses: options('Status'), priority: options('Priority'), views: node.views.nodes };
}
// The bootstrap pull request is the owner's own: the worktree, commit and pull request need the owner's credential, never the implementer's bot token.
function defaultWorktree({ root, branch, base }) {
  const path = join(root, '.worktrees', branch);
  if (existsSync(path)) return path;
  const known = spawnSync('git', ['rev-parse', '--verify', '-q', `refs/heads/${branch}`], { cwd: root, env: cleanEnvironment() }).status === 0;
  git('-C', root, 'worktree', 'add', ...(known ? [path, branch] : ['-b', branch, path, `origin/${base}`]));
  return path;
}
function defaultCommit({ path, lanes, message, paths }) {
  const env = { ...cleanEnvironment(), ...writer(lanes, { ownerBootstrap: true }).commitEnv(path) };
  run('git', ['add', '--', ...paths], { cwd: path, env });
  if (!run('git', ['status', '--porcelain', '--', ...paths], { cwd: path, env })) return;
  run('git', ['commit', '-m', message, '--', ...paths], { cwd: path, env });
}
function defaultOpenPullRequest({ path, lanes, repo, base, branch, title, body }) {
  const { token, env } = writer(lanes, { ownerBootstrap: true }).pushCredential(path);
  const options = { cwd: path, env: { ...env, GH_TOKEN: token } };
  const open = JSON.parse(run('gh', ['pr', 'list', '--repo', repo, '--head', branch, '--state', 'open', '--json', 'url'], options));
  if (open[0]) return open[0].url;
  return run('gh', ['pr', 'create', '--repo', repo, '--base', base, '--head', branch, '--title', title, '--body', body], options).split('\n').at(-1);
}
const defaultIo = {
  root: () => git('rev-parse', '--show-toplevel'),
  remote: () => git('remote', 'get-url', 'origin'),
  settingsPath: () => join(homedir(), '.claude', 'settings.json'),
  runCli,
  worktree: defaultWorktree,
  commit: defaultCommit,
  openPullRequest: defaultOpenPullRequest,
  verifySettings: path => readJson(path),
  log: line => console.log(line),
  baseBranch: defaultBaseBranch,
  baseFile: defaultBaseFile,
  baseWorkflows: defaultBaseWorkflows,
  github: endpoint => ghJson(['api', '--hostname', 'github.com', endpoint]),
  role,
  labelNames: repo => jsonCommand('gh', ['label', 'list', '--repo', repo, '--limit', '1000', '--json', 'name']).map(label => label.name),
  board: defaultBoard,
  safetyFacts,
  requireUserOwner: requireUserRepositoryOwner,
};

// A small reader for the parts of a GitHub workflow file the required-check step needs: the trigger and each job's name, needs and if.
const yamlLines = text => String(text).split(/\r?\n/).map(line => line.replace(/(^|\s)#.*$/, '')).filter(line => line.trim());
const indentOf = line => line.match(/^ */)[0].length;
function nested(lines, at) {
  const indent = indentOf(lines[at]);
  const found = [];
  for (let i = at + 1; i < lines.length && (indentOf(lines[i]) > indent || (indentOf(lines[i]) === indent && /^\s*-\s/.test(lines[i]))); i++) found.push(lines[i]);
  return found;
}
const unquote = value => value.trim().replace(/^(['"])(.*)\1$/, '$2');
// { runs, filtered }: whether the file triggers on pull_request, and whether a paths or paths-ignore filter limits it.
function pullRequestTrigger(lines) {
  const at = lines.findIndex(line => /^("on"|'on'|on|true)\s*:/.test(line));
  if (at < 0) return { runs: false, filtered: false };
  const inline = lines[at].replace(/^[^:]*:\s*/, '');
  if (inline) return { runs: /\bpull_request\b/.test(inline), filtered: /\bpaths(-ignore)?\b/.test(inline) };
  const body = nested(lines, at);
  if (body.some(line => /^\s*-\s*pull_request\s*$/.test(line))) return { runs: true, filtered: false };
  const key = body.findIndex(line => /^\s*pull_request\s*:/.test(line));
  if (key < 0) return { runs: false, filtered: false };
  const filtered = /\bpaths(-ignore)?\b/.test(body[key].replace(/^[^:]*:/, '')) || nested(body, key).some(line => /^\s*paths(-ignore)?\s*:/.test(line));
  return { runs: true, filtered };
}
function workflowJobs(lines) {
  const at = lines.findIndex(line => /^jobs\s*:/.test(line));
  if (at < 0) return [];
  const body = nested(lines, at);
  if (!body.length) return [];
  const jobIndent = indentOf(body[0]);
  const jobs = [];
  body.forEach((line, i) => {
    const id = indentOf(line) === jobIndent && /^\s*([A-Za-z0-9_-]+)\s*:\s*$/.exec(line)?.[1];
    if (!id) return;
    const fields = nested(body, i);
    const fieldIndent = fields.length ? indentOf(fields[0]) : 0;
    const field = key => fields.filter(item => indentOf(item) === fieldIndent).map(item => new RegExp(`^\\s*${key}\\s*:(.*)$`).exec(item)).find(Boolean);
    const name = field('name') && unquote(field('name')[1]);
    jobs.push({ id, name: name && !name.includes('${{') ? name : id, needs: Boolean(field('needs')), always: /\balways\(\)/.test(field('if')?.[1] ?? '') });
  });
  return jobs;
}
// What stops a base workflow job named `check` from reporting on every pull request; an empty list means it does.
export function requiredCheckProblems(check, workflows) {
  const candidates = workflows.flatMap(file => {
    const lines = yamlLines(file.text);
    return workflowJobs(lines).filter(job => job.name === check).map(job => ({ file: file.path, job, trigger: pullRequestTrigger(lines) }));
  });
  if (!candidates.length) return [`no workflow job named "${check}" on the default branch`];
  const problems = candidates.map(({ file, job, trigger }) => {
    const found = [];
    if (!trigger.runs) found.push(`job "${check}" in ${file} does not run on pull_request`);
    else if (trigger.filtered) found.push(`job "${check}" in ${file} has a paths filter on its pull_request trigger, so it skips some pull requests`);
    if (job.needs && !job.always) found.push(`job "${check}" in ${file} has needs without if: always(), so a failed dependency leaves it skipped`);
    return found;
  });
  return problems.find(found => !found.length) ?? problems[0];
}

const fail = (who, todo, problems = [], url) => ({ failed: true, who, todo, problems, url });
const ownerStep = (todo, url) => `Owner step: ${todo}${url ? ` ${url}` : ''}`;

export function initCommand(args, io = {}) {
  const env = { ...defaultIo, ...io };
  const flagValues = ['--settings', '--implementer', '--reviewer', '--owner', '--test', '--library'];
  const unknown = args.filter((arg, at) => arg.startsWith('--') && !['--dry-run', '--runner', ...flagValues].includes(arg) && !flagValues.includes(args[at - 1]));
  if (unknown.length) throw new Error('Usage: init [--dry-run] [--runner] [--settings FILE] [--implementer LOGIN] [--reviewer LOGIN] [--owner LOGIN] [--test COMMAND] [--library PATH]');
  const dry = args.includes('--dry-run');
  const withRunner = args.includes('--runner');
  const root = env.root();
  const repo = githubRepoFromRemote(env.remote());
  const repoOwner = repo.split('/')[0];
  const configPath = join(root, '.agents', 'config.json');
  const codeownersPath = join(root, '.github', 'CODEOWNERS');
  const existingConfig = readJson(configPath);
  const existingCodeowners = existsSync(codeownersPath) ? readFileSync(codeownersPath, 'utf8') : null;
  const reviewer = option(args, '--reviewer') || existingConfig?.identities?.reviewer || (existingCodeowners && codeownersReviewer(existingCodeowners));
  if (!reviewer || !login.test(reviewer)) throw new Error('Name the Reviewer account with --reviewer LOGIN');
  const implementer = option(args, '--implementer') || existingConfig?.identities?.implementer;
  const owner = option(args, '--owner') || existingConfig?.identities?.owner || repoOwner;
  if (!login.test(owner)) throw new Error('--owner must be a GitHub login');
  let test;
  if (!existingConfig) {
    if (!implementer || !login.test(implementer)) throw new Error('.agents/config.json is missing; name the implementer account with --implementer LOGIN');
    test = detectTestCommand(root, option(args, '--test'));
    if (!test) throw new Error('Cannot tell how this project verifies itself (no justfile verify recipe, no npm test script); rerun with --test "COMMAND" naming its full test command (plain words only: no quotes or shell syntax)');
  }
  const library = option(args, '--library');
  if (library !== undefined && (isAbsolute(library) || library.split(/[\\/]/).includes('..') || /\s/.test(library))) throw new Error('--library must be a relative path inside the project, without spaces');
  const said = message => { env.log(message); };
  const total = withRunner ? 9 : 8;
  const link = path => `https://github.com/${repo}${path}`;
  const justPath = ['justfile', 'Justfile', '.justfile'].map(name => join(root, name)).find(path => existsSync(path)) ?? join(root, 'justfile');
  let cfg;
  let findings;

  const ensureRecipes = recipes => {
    const justText = existsSync(justPath) ? readFileSync(justPath, 'utf8') : '';
    const missing = recipes.filter(recipe => !new RegExp(`^${recipe.name}(?=[\\s:])[^\\n]*:`, 'm').test(justText));
    if (!missing.length) { said(`left untouched: ${justPath} already has the recipes`); return; }
    said(`${dry ? 'would add' : 'added'} to ${justPath}: ${missing.map(recipe => recipe.name).join(', ')}`);
    if (!dry) writeFileSync(justPath, `${justText}${justText && !justText.endsWith('\n\n') ? (justText.endsWith('\n') ? '\n' : '\n\n') : ''}${missing.map(recipe => recipe.text).join('\n')}`);
  };
  const safety = () => {
    findings ??= safetyFindings(env.safetyFacts(cfg, cfg.base), cfg);
    return findings;
  };
  // Steps 6 and 7 only read the safety findings; every rule lives in `safetyFindings`.
  const consume = (pick, pageOf) => {
    let all;
    try { all = safety(); } catch (error) { return fail('agent', `authenticate gh as an account that can read ${repo}'s settings (gh auth status), then rerun init`, [`cannot read the repository settings: ${error.message}`]); }
    const bad = all.filter(finding => pick(finding) && !finding.ok);
    if (!bad.length) return {};
    return fail('owner', 'change the settings listed above (or run `workflow safety apply` as the owner), then rerun init',
      bad.map(finding => `${finding.name}: is '${finding.actual}', want '${finding.expected}' (${link(pageOf(finding))})`), link(pageOf(bad[0])));
  };

  // No config on base: prepare the bootstrap pull request in a linked worktree, as the owner, so the first commit needs no bot credential.
  const bootstrap = (base, codeownersText) => {
    // The commit and push borrow the owner's own credential, so an organisation repository must name a user owner.
    if (!option(args, '--owner') && !existingConfig?.identities?.owner) {
      try { env.requireUserOwner(repo); } catch (error) { return fail('agent', 'name the owner with --owner LOGIN, then rerun init', [error.message]); }
    }
    if (existingCodeowners !== null && codeownersReviewer(existingCodeowners) !== reviewer) return fail('agent', `fix ${codeownersPath} so its default owner (*) is @${reviewer} alone, then rerun init`, [`${codeownersPath} does not name @${reviewer} as the sole default owner`]);
    const checks = existingConfig?.github?.requiredChecks ?? workflowDefaults.github.requiredChecks;
    if (!Array.isArray(checks) || !checks.length || !checks.every(name => typeof name === 'string' && name.trim())) return fail('agent', 'set github.requiredChecks in .agents/config.json to a non-empty list of check names, then rerun init', ['github.requiredChecks is not a non-empty list of names']);
    const gaps = checks.flatMap(check => requiredCheckProblems(check, env.baseWorkflows(base)));
    const files = [{ path: '.agents/config.json', text: existingConfig ? readFileSync(configPath, 'utf8') : `${JSON.stringify(defaultConfig({ implementer, reviewer, owner, test }), null, 2)}\n` }];
    if (codeownersText == null) files.push({ path: '.github/CODEOWNERS', text: existingCodeowners ?? `* @${reviewer}\n` });
    if (gaps.length) {
      if (checks.length > 1) return fail('owner', `add a workflow job for each required check (${checks.join(', ')}) that runs on every pull request, through a pull request: init writes its gate template for a single check only, then rerun init`, gaps);
      if (!gaps.every(gap => gap.startsWith('no workflow job named'))) return fail('agent', 'fix the base workflow job for the required check so it runs on every pull request (no paths filter on pull_request, if: always() when it has needs), through a pull request, then rerun init', gaps);
      const testArgv = test ?? existingConfig?.steps?.test;
      if (!Array.isArray(testArgv) || !testArgv.length) return fail('agent', 'set steps.test in .agents/config.json, then rerun init', ['steps.test is not a non-empty argv array']);
      files.push({ path: gateWorkflowPath, text: renderGate({ check: checks[0], test: testArgv, base }) });
    }
    const names = files.map(file => file.path);
    if (dry) {
      said(`would prepare the bootstrap pull request on branch ${bootstrapBranch} from ${base}: ${names.join(', ')}`);
      return fail('owner', 'merge the bootstrap pull request init would prepare, then rerun init', []);
    }
    const lanes = { owner, implementer, reviewer };
    const path = env.worktree({ root, branch: bootstrapBranch, base });
    for (const file of files) {
      mkdirSync(dirname(join(path, file.path)), { recursive: true });
      writeFileSync(join(path, file.path), file.text);
    }
    env.commit({ path, lanes, message: 'chore: bootstrap workflow config, CODEOWNERS and required check', paths: names });
    const pushed = env.runCli(path, ['push', '--owner-bootstrap']);
    if (!pushed.ok) return fail('owner', `run \`node ${cli} push --owner-bootstrap\` in ${path} signed in to gh as ${owner} (a repository admin), then rerun init`, [`bootstrap push failed: ${pushed.text}`]);
    const url = env.openPullRequest({ path, lanes, repo, base, branch: bootstrapBranch, title: 'chore: bootstrap workflow config, CODEOWNERS and required check', body: `Prepared by \`workflow init\`: ${names.join(', ')}.\n\nMerge this pull request, then rerun \`workflow init\`; the labels, board, settings and protection steps follow.` });
    said(`prepared: branch ${bootstrapBranch} in ${path} with ${names.join(', ')}, pushed with the owner-bootstrap credential`);
    return fail('owner', `merge the bootstrap pull request ${url}, then rerun init`, []);
  };

  const steps = [
    ['plan allows branch protection', () => {
      let info;
      try { info = env.github(`repos/${repo}`); } catch (error) { return fail('agent', `authenticate gh as an account that can read ${repo} (gh auth status), then rerun init`, [`cannot read ${repo}: ${error.message}`]); }
      if (!info.private || info.owner?.type !== 'Organization') return { note: 'public or personal repository' };
      const org = info.owner.login;
      let plan;
      try { plan = env.github(`orgs/${org}`).plan?.name; } catch {}
      if (plan === 'free') return fail('owner', `move ${org} to a paid plan: a private organisation repository on the free plan has no branch protection`, [`${org} is on the free plan`], `https://github.com/organizations/${org}/billing/plans`);
      return { note: plan ? `${org} plan: ${plan}` : `${org} plan not readable` };
    }],
    ['implementer and Reviewer accounts', () => {
      if (!implementer) return fail('agent', 'name the implementer account with --implementer LOGIN, or set identities.implementer in .agents/config.json, then rerun init');
      try { assertDistinctPushRoles({ owner, implementer, reviewer }); } catch { return fail('agent', 'use three distinct accounts for the owner, the implementer and the Reviewer (--implementer, --reviewer, --owner), then rerun init', [`owner ${owner}, implementer ${implementer} and Reviewer ${reviewer} are not three distinct logins`]); }
      const problems = [];
      const notes = [];
      for (const [label, name] of [['implementer', implementer], ['Reviewer', reviewer]]) {
        const found = env.role(repo, name);
        if (found === 'write') continue;
        if (found === 'invited, not yet accepted') { notes.push(`${name} invitation pending`); continue; }
        problems.push(found === 'admin' ? `${label} ${name} is an admin: it needs Write and no admin` : `${label} ${name} has no access to ${repo}`);
      }
      if (problems.length) return fail('owner', `create each missing account, invite it with Write access (never admin) and accept the invitation, then rerun init`, problems, link('/settings/access'));
      return { note: notes.join(', ') || undefined };
    }],
    ['config, CODEOWNERS and required checks on base', () => {
      const base = env.baseBranch();
      const configText = env.baseFile('.agents/config.json', base);
      const codeownersText = env.baseFile('.github/CODEOWNERS', base);
      if (configText == null) return bootstrap(base, codeownersText);
      if (existingConfig) said(`left untouched: ${configPath} already exists`);
      const problems = [];
      const todo = [];
      let raw = null;
      try { raw = JSON.parse(configText); } catch {}
      if (!validConfigShape(raw)) { raw = null; problems.push(`.agents/config.json on ${base} is not a version 1 workflow config`); todo.push('fix .agents/config.json'); }
      if (codeownersText == null) { problems.push(`.github/CODEOWNERS is not on ${base}`); todo.push('merge .github/CODEOWNERS'); }
      let lanes;
      if (raw && codeownersText != null) {
        try {
          // The same lanes every drive command builds from the base files.
          lanes = lanesFrom(raw, { repo, base, codeownersText, requireUserOwner: env.requireUserOwner });
          if (![roleLogins(lanes).implementer, lanes.reviewer].every(value => typeof value === 'string' && login.test(value))) throw new Error('identities.implementer and identities.reviewer must name GitHub logins');
        } catch (error) { lanes = undefined; problems.push(`base config and CODEOWNERS: ${error.message}`); todo.push('fix .agents/config.json and .github/CODEOWNERS (name identities.owner for an organisation repository)'); }
      }
      if (problems.length) return fail('agent', `${[...new Set(todo)].join(' and ')} through a pull request to the default branch (the first PR for them needs the owner's approval), then rerun init`, problems);
      const { requiredChecks } = lanes;
      if (!Array.isArray(requiredChecks) || !requiredChecks.length || !requiredChecks.every(name => typeof name === 'string' && name.trim())) return fail('agent', 'set github.requiredChecks in .agents/config.json to a non-empty list of check names, through a pull request, then rerun init', ['github.requiredChecks is not a non-empty list of names']);
      const workflows = env.baseWorkflows(base);
      const jobProblems = requiredChecks.flatMap(check => requiredCheckProblems(check, workflows));
      if (jobProblems.length) return fail('agent', 'add or fix the base workflow job for each required check so it runs on every pull request (no paths filter on pull_request, if: always() when it has needs), through a pull request, then rerun init', jobProblems);
      cfg = lanes;
      return { note: `checks: ${requiredChecks.join(', ')}` };
    }],
    ['labels', () => {
      const have = new Set(env.labelNames(repo));
      const missing = Object.keys(workflowLabels).filter(name => !have.has(name));
      if (!missing.length) return {};
      return fail('agent', `run \`node ${cli} labels ensure\` in ${root}, then rerun init`, [`missing labels: ${missing.join(', ')}`]);
    }],
    ['board', () => {
      const board = env.board(repo, repoOwner);
      if (!board) return fail('owner', `create the GitHub Project board for ${repo} with its Status options, Priority field and views per deliver/references/setup.md, then rerun init`, ['no board found for the repository'], link('/projects'));
      const problems = boardFindings(board);
      if (!problems.length) return {};
      return fail('owner', 'fix the board per deliver/references/setup.md, then rerun init', problems, board.url);
    }],
    ['repository settings', () => consume(finding => ['merge methods', 'actions token'].includes(finding.name), finding => (finding.name === 'actions token' ? '/settings/actions' : '/settings'))],
    ['branch protection', () => consume(finding => finding.name.startsWith(`${cfg.base} `), () => '/settings/branches')],
    ['agent settings', () => {
      const settingsPath = option(args, '--settings') || env.settingsPath();
      const before = readJson(settingsPath) ?? {};
      if (typeof before !== 'object' || Array.isArray(before)) throw new Error(`${settingsPath} must hold a JSON object`);
      const after = ensureMarketplaceAutoUpdate(mergeAutoMode(before, { repoOwner, reviewer }));
      if (JSON.stringify(after) === JSON.stringify(before)) said(`unchanged: ${settingsPath} already holds the autoMode entries and marketplace auto-update`);
      else {
        said(`${dry ? 'would update' : 'updated'}: ${settingsPath} (autoMode.environment for ${repoOwner}, autoMode.allow standing owner approval, extraKnownMarketplaces.filipkrawiec.autoUpdate)`);
        if (!dry) {
          mkdirSync(dirname(settingsPath), { recursive: true });
          if (existsSync(settingsPath)) copyFileSync(settingsPath, `${settingsPath}.bak`);
          writeFileSync(settingsPath, `${JSON.stringify(after, null, 2)}\n`);
        }
      }
      // The headless runner sessions rely on the standing owner approval entry.
      if (!dry && !hasStandingApproval(env.verifySettings(settingsPath))) return fail('agent', `autoMode.allow: add the standing owner approval entry (${markAllow}) to ${settingsPath} by hand, or rerun init once the file is writable`, [`${settingsPath} lacks the standing owner approval entry`]);
      return {};
    }],
  ];
  if (withRunner) {
    steps.push(['runner', () => {
      ensureRecipes(runnerRecipes);
      if (dry) { said('would run: runner install'); return {}; }
      const installed = env.runCli(root, ['runner', 'install']);
      if (!installed.ok) return fail('owner', `the launchd job needs macOS and the owner's session (auto mode blocks agents from installing LaunchAgents); run \`just runner-install\` in ${root}`, [`runner install failed: ${installed.text}`]);
      said(`runner install: ${installed.text}`);
      return {};
    }]);
  }

  const results = [];
  for (const [at, [title, run]] of steps.entries()) {
    const n = at + 1;
    const result = run();
    results.push({ step: n, title, ok: !result.failed });
    if (!result.failed) { said(`ok ${n}/${total} ${title}${result.note ? ` (${result.note})` : ''}`); continue; }
    said(`FAIL ${n}/${total} ${title}`);
    for (const problem of result.problems) said(`  - ${problem}`);
    said(result.who === 'owner' ? ownerStep(result.todo, result.url) : `Agent step: ${result.todo}${result.url ? ` ${result.url}` : ''}`);
    said(`stopped at step ${n}/${total}; rerun init once it is done and it resumes there`);
    return { failed: { step: n, title, who: result.who, todo: result.todo, url: result.url }, steps: results };
  }

  // Optional project additions, after every step passed.
  if (!library) said('note: design system: no component library path is configured, so no raw-primitive gate was installed; rerun `init --library PATH` naming the directory of the project\'s own component library');
  else {
    ensureRecipes([{ name: 'design-system-gate', text: `design-system-gate:\n    node ${gatePath} ${library}\n` }]);
    const gateFile = join(root, gatePath);
    if (existsSync(gateFile)) said(`left untouched: ${gateFile} already exists`);
    else {
      said(`${dry ? 'would write' : 'wrote'}: ${gateFile} (fails a raw <button>, <input> or <select>, or a Material widget, outside ${library}; run it with \`just design-system-gate\`)`);
      if (!dry) {
        mkdirSync(dirname(gateFile), { recursive: true });
        writeFileSync(gateFile, gateSource);
      }
    }
    said('note: add `design-system-gate` (`just design-system-gate`) to the project\'s verify recipe, or the gate never fails a pull request; init does not edit existing recipes');
  }
  said(dry ? 'dry run: every step passed and nothing was changed' : 'setup complete: every step passes; `workflow safety check` audits the release-tag, secret and environment rules beyond them');
  return { failed: null, steps: results };
}
