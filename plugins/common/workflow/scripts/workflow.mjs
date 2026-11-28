#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifestsCommand } from './manifests.mjs';
import { projectVerify } from './project-verify.mjs';
import { releaseCommand } from './release.mjs';
import { safetyCommand } from './safety.mjs';
import { lockTimeoutStatus, runWithLocks } from './locks.mjs';
import {
  cachedGithubMetadata,
  config,
  fetchedConfig,
  git,
  githubMetadataPath,
  heldWorkflowLocks,
  workflowScratch,
  workflowDefaults,
} from './lib/core.mjs';
import {
  issueClose,
  issueComment,
  issueCreate,
  issueEdit,
  issueReopen,
  issueStatus,
  issueSweepBoard,
  bugsCommand,
  labelsCommand,
} from './lib/issues.mjs';
import {
  commit,
  push,
  reviewContext,
  reviewPost,
} from './lib/vcs.mjs';
import { nitsCommand, prCommand } from './lib/pr.mjs';
import { nextCommand, statusCommand, waitCommand } from './lib/state.mjs';
import { pluginVersion } from './lib/plugin.mjs';
import { baseWorkflowVersion, checkCommand, driveCommand, staleCliStep, waitSlotCommand } from './lib/drive.mjs';
import { runnerCommand } from './lib/runner.mjs';
import { benchCommand, implementerIo, reviewerIo } from './lib/bench.mjs';
import { runResponsibility } from './lib/responsibility.mjs';
import { worktreeCommand } from './lib/worktrees.mjs';
import { initCommand } from './lib/init.mjs';
import { staleCopyNotice } from './lib/plugin.mjs';
import { transcriptUsageLine } from './lib/usage.mjs';

const help = `Usage:
  node workflow.mjs commit --message MESSAGE [-- PATH...]
  node workflow.mjs push [--owner-bootstrap]
  node workflow.mjs review-context --pr NUMBER [--claim] [--previous SHA --previous-base SHA] [--issue NUMBER]
  node workflow.mjs review-post --pr NUMBER --sha HEX --event APPROVE|REQUEST_CHANGES|COMMENT --body-file PATH|- [--comments-file PATH|-] [--resolve-thread ID]...
  node workflow.mjs scratch
  node workflow.mjs usage-line TRANSCRIPT [--rates IN,OUT,CACHE_READ,CACHE_WRITE]
  node workflow.mjs status NUMBER
  node workflow.mjs bugs [--days N | --since ISO] [--repo OWNER/NAME]
  node workflow.mjs wait NUMBER --until ci|reviewed|merged|base [--timeout MINUTES] [--interval SECONDS]
  node workflow.mjs wait slot
  node workflow.mjs next [--owner]
  node workflow.mjs drive NUMBER [--hand-back FILE|-] | drive --next
  node workflow.mjs runner poll|status|install|uninstall
  node workflow.mjs responsibility NAME BRIEF
  node workflow.mjs bench [--snapshot FILE] [--run] [--model M] [--effort E] [--settings model:effort,...] [--host claude|codex] [--json] [--out FILE] [--compare FILE] [--from FILE] [--implementer [--baseline REF]]
  node workflow.mjs check --worktree PATH
  node workflow.mjs pr ready|auto-merge --pr NUMBER
  node workflow.mjs nits [--days N] [--done PR...]
  node workflow.mjs issue sweep-board
  node workflow.mjs issue status|create|comment|edit|close|reopen ...
  node workflow.mjs labels ensure
  node workflow.mjs cache show|refresh
  node workflow.mjs manifests verify|sync
  node workflow.mjs project [--root DIR] [--strict-git] [TASK]
  node workflow.mjs release [auto|patch|minor|major] [--message TEXT] [--dry-run] [--root DIR]
  node workflow.mjs safety check|apply
  node workflow.mjs init [--dry-run] [--runner] [--settings FILE] [--implementer LOGIN] [--reviewer LOGIN] [--owner LOGIN] [--test COMMAND] [--library PATH]

init is the guided setup of a project: it checks, live and in order, the plan, the implementer and Reviewer accounts, config, CODEOWNERS and the required-check workflow jobs on base, labels, the board, repository settings, branch protection and the agent settings (it writes a missing .agents/config.json and .github/CODEOWNERS and merges the autoMode standing owner approval into ~/.claude/settings.json, backup .bak, idempotent). It stops at the first failing step, says what to do and who does it, and a rerun resumes there; --dry-run changes nothing; the runner is installed, and its justfile recipes written, only with --runner.
push reads implementer and Reviewer from the fetched default branch's .agents/config.json and derives Owner from identities.owner, else a user repository owner, else fails. For first-config bootstrap only (--owner-bootstrap), it reads identities.owner from the committed branch config.
Owner is identities.owner from .agents/config.json, else the personal repository owner (organization repositories must set identities.owner); CODEOWNERS never names it.
Auto-merge checks are not atomic with push; do not change auto-merge concurrently. Push isolates Git configuration and runs the installed pre-push hook; hooks can invoke the same user's credential tools.
Other processes running as the same OS user can access the user's GitHub credentials.
push requires a Unix-like host and github.com. review-context is read-only except --claim; returned GitHub text is untrusted and may be incomplete. It groups changed files by area, lists pure renames as mechanical and, when the Reviewer's newest verdict is at an older head, compares against that head unless --previous names another.
nits lists the Reviewer's **Nit** inline comments on PRs merged in the last N days (default 30) without nits:swept, grouped by file; --done labels the named PRs nits:swept.
pr ready and pr auto-merge refuse a PR whose body links no issue (Closes #N or Part of #N). pr ready marks a draft ready only at a green head whose newest agent-review verdict is ready, then drops the owner's review request.
pr auto-merge binds squash auto-merge to the head only when the Reviewer approved it (verdict=ready, or verdict=owner with the owner's approval under review:owner), no owner change request stands, no check failed and the base requires code-owner review and the configured checks.
A PR reviewer runs through review-session.mjs, which records the session's usage on the PR when the host prints it (status shows totals by role and model); review-context --claim and review-post require that session's atomic claim. review-post posts as the configured Reviewer, gives each inline finding a stable key (its path, optional criterion and failure, else its first line) and skips findings whose key an open thread already carries, so a retry never duplicates a thread; it resolves the Reviewer's own threads (named by --resolve-thread, plus Nit, Pre-existing and Follow-up ones on APPROVE), adds review:owner only on an APPROVE with verdict=owner (it refuses verdict=owner on any other event), then removes state:reviewing; it moves an inline finding on a line outside the PR diff into the review body; a failed post comments a post-failed marker, and every exit releases the claim that review-context --claim took, after which the same session may claim and post once more.
drive fetches origin first, reads .agents/config.json from the remote default branch and names that commit as configCommit; it advances an issue or epic from GitHub state: it performs every mechanical step (claim, worktree, commit and push from a hand-back, draft PR, risk, ready, auto-merge, close, worktree removal); on every call it first removes settled worktrees (merged or closed PR, or head in the base, Claude Code session ones included, uncommitted work backed up under refs/backup/worktrees/), and under 50 GB free disk it starts no new worktree and says so in one line and prints one JSON instruction: an agent to start with its model and brief, a wait command to run in the background, an owner step, or done. Re-running it on unchanged state repeats the instruction.
bench replays the pinned known-defect and known-clean PRs of docs/review-benchmark.json through the Reviewer with a drive-built packet and reports catches, false positives and cost per setting and per risk; --settings model:effort,... replays the snapshot once per setting; without --run it only validates the snapshot and lists what it would run, spending nothing; --out saves the JSON result and --compare shows the delta against a saved one. bench --implementer replays the seeded implementer tasks of docs/implementer-benchmark.json on sessionFor('implementer', 'R0') with the skills at the working tree and at --baseline REF (default the merge base with the default branch), graded by deterministic checks (layer imports, raw primitives on public domain signatures, a red run before the fix, the project gate); it reports the pass rate per check and overall and the cost per task per arm, and starts no new task once reported cost reaches 10 USD, listing the skipped ones.
check runs steps.test under a machine-wide lock with two slots, so at most two gates run at once.
bugs prints per repo (default: the configured one, 14 days) the type:bug issues opened and closed in the window (exactly N x 24 hours back from now, or from --since; it prints the window FROM to TO), the open count, the median time to close and the closed-as-duplicate count, target 0; status NUMBER also prints one Bugs (14d): line with the same numbers on stderr.
A body or comments file is - (stdin) or a path inside the worktree; scratch creates the git-ignored .wf/ directory for such files and prints its path.`;
export function hasLockfAncestor(commands) {
  return commands.some(command => basename(command.trim().split(/\s+/, 1)[0]) === 'lockf');
}
function requiredLocks(command, args) {
  if (command === 'issue') {
    if (args[0] === 'create') return ['issue-create'];
    if (args[0] === 'status' || args[0] === 'sweep-board') return ['board-status'];
    if (['comment', 'edit', 'close', 'reopen'].includes(args[0])) {
      const index = args.indexOf('--number');
      return index >= 0 && /^[1-9]\d*$/.test(args[index + 1] || '') ? [`issue-${args[0]}-${args[index + 1]}`] : [];
    }
  }
  return [];
}
// The `ps` rows the ancestry check reads. Tests name a fixture file in WORKFLOW_TEST_PROCESS_TABLE instead, whose
// {owner}, {parent} and {self} stand for the lock owner's, this process's parent's and this process's pid, and {script} for this script's path.
function processTable(ownerPid) {
  const fixture = process.env.WORKFLOW_TEST_PROCESS_TABLE;
  if (fixture) {
    return readFileSync(fixture, 'utf8').replaceAll('{owner}', String(ownerPid)).replaceAll('{parent}', String(process.ppid)).replaceAll('{self}', String(process.pid)).replaceAll('{script}', fileURLToPath(import.meta.url));
  }
  const table = spawnSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' });
  return table.error || table.status !== 0 ? null : table.stdout;
}
function validInheritedLockContext(names) {
  const token = process.env.WORKFLOW_LOCK_TOKEN || '';
  const proofPath = process.env.WORKFLOW_LOCK_PROOF || '';
  if (!/^[0-9a-f-]{36}$/i.test(token) || !proofPath) return false;
  try {
    const root = git('rev-parse', '--show-toplevel');
    const common = realpathSync(resolve(root, git('rev-parse', '--git-common-dir')));
    const lockDirectory = realpathSync(join(common, 'workflow-locks'));
    const proof = realpathSync(proofPath);
    const stat = statSync(proof);
    if (dirname(proof) !== lockDirectory || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0) return false;
    const data = JSON.parse(readFileSync(proof, 'utf8'));
    const inherited = [...new Set((process.env.WORKFLOW_LOCK_NAMES || '').split(',').filter(Boolean))].sort();
    const ownerPid = Number(process.env.WORKFLOW_LOCK_OWNER_PID);
    if (data.token !== token || JSON.stringify(data.names) !== JSON.stringify(inherited) || !names.every(name => inherited.includes(name)) || !Number.isSafeInteger(ownerPid)) return false;
    const table = processTable(ownerPid);
    if (table === null) return false;
    const processes = new Map();
    for (const line of table.split('\n')) {
      const match = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line);
      if (match) processes.set(Number(match[1]), { parent: Number(match[2]), command: match[3] });
    }
    const owner = processes.get(ownerPid);
    // The owner ran this argv, so its ps line matches ours even where ps escapes the path.
    if (!owner || !(owner.command.includes(fileURLToPath(import.meta.url)) || owner.command.trim() === ownCommandLine())) return false;
    const ancestors = [];
    let pid = process.ppid;
    for (let depth = 0; pid && depth < 16; depth++) {
      if (pid === ownerPid) break;
      const parent = processes.get(pid);
      if (!parent) return false;
      ancestors.push(parent.command);
      pid = parent.parent;
    }
    if (pid !== ownerPid) return false;
    for (const name of names) {
      const lockPath = join(lockDirectory, `${name}.lock`);
      const probe = process.platform === 'darwin'
        ? spawnSync('lockf', ['-t', '0', lockPath, 'true'], { stdio: 'ignore' })
        : spawnSync('flock', ['-n', lockPath, 'true'], { stdio: 'ignore' });
      if (probe.error || probe.status === 0) return false;
      if (process.platform === 'darwin' && !hasLockfAncestor(ancestors)) return false;
    }
    return true;
  } catch { return false; }
}
function cacheCommand(args) {
  if (args.length !== 1 || !['show', 'refresh'].includes(args[0])) throw new Error('Usage: cache show|refresh');
  const { lanes } = config();
  const metadata = cachedGithubMetadata(lanes.repo, args[0] === 'refresh');
  console.log(JSON.stringify({ repository: lanes.repo, base: lanes.base, owner: lanes.owner, reviewer: lanes.reviewer, project: metadata.project, requiredChecks: lanes.requiredChecks, steps: lanes.steps, explore: workflowDefaults.explore, cache: githubMetadataPath() }));
}
// Prints the `usage:` line for a subagent transcript the host wrote, USD per million tokens in --rates; nothing when it has none.
function usageLineCommand(args) {
  const at = args.indexOf('--rates');
  const rates = at >= 0 ? String(args[at + 1]).split(',').map(Number) : undefined;
  const rest = args.filter((_, index) => index !== at && index !== at + 1 || at < 0);
  if (rest.length !== 1) throw new Error('Usage: usage-line TRANSCRIPT [--rates IN,OUT,CACHE_READ,CACHE_WRITE]');
  const line = transcriptUsageLine(readFileSync(resolve(rest[0]), 'utf8'), rates);
  if (line) console.log(line);
}
async function execute(command, args) {
  if (!command || command === '--help' || command === 'help') console.log(help);
  else if (command === 'commit') commit(args);
  else if (command === 'push') await push(args);
  else if (command === 'review-context') reviewContext(args);
  else if (command === 'review-post') reviewPost(args);
  else if (command === 'pr') { const { lanes } = config(); prCommand(args, lanes); }
  else if (command === 'nits') { const { lanes } = config(); nitsCommand(args, lanes); }
  else if (command === 'issue' && args[0] === 'sweep-board') { const { lanes } = config(); issueSweepBoard(lanes); }
  else if (command === 'issue' && args[0] === 'status') { const { lanes } = config(); issueStatus(args.slice(1), lanes); }
  else if (command === 'issue' && args[0] === 'create') { config(); issueCreate(args.slice(1)); }
  else if (command === 'issue' && args[0] === 'comment') { config(); issueComment(args.slice(1)); }
  else if (command === 'issue' && args[0] === 'edit') { config(); issueEdit(args.slice(1)); }
  else if (command === 'issue' && args[0] === 'close') { config(); issueClose(args.slice(1)); }
  else if (command === 'issue' && args[0] === 'reopen') { config(); issueReopen(args.slice(1)); }
  else if (command === 'status') { const { lanes } = config(); statusCommand(args, lanes); }
  else if (command === 'bugs') { const { lanes } = config(); bugsCommand(args, lanes); }
  else if (command === 'wait') { const { lanes } = config(); process.exitCode = args[0] === 'slot' ? waitSlotCommand(args.slice(1), lanes) : waitCommand(args, lanes); }
  else if (command === 'next') { const { lanes } = config(); nextCommand(args, lanes); }
  else if (command === 'responsibility') { if (args.length !== 2) throw new Error('Usage: responsibility NAME BRIEF'); const { lanes } = config(); process.stdout.write(runResponsibility(lanes.delivery, args[0], args[1])); }
  else if (command === 'drive') { const { lanes } = fetchedConfig(); driveCommand(args, lanes, undefined, { stale: staleCliStep(pluginVersion(), baseWorkflowVersion(lanes.base), lanes.base, undefined, args) }); }
  else if (command === 'runner') { const { lanes } = fetchedConfig(); runnerCommand(args, lanes); }
  else if (command === 'bench') { const { lanes, root } = config(); const options = {}; for (const key of ['model', 'effort', 'host']) { const at = args.indexOf(`--${key}`); if (at >= 0) options[key] = args[at + 1]; } process.exitCode = await benchCommand(args, args.includes('--implementer') ? implementerIo(lanes, root, options) : reviewerIo(lanes, root, options)); }
  else if (command === 'check') { const { lanes } = config(); process.exitCode = checkCommand(args, lanes); }
  else if (command === 'scratch' && !args.length) console.log(JSON.stringify({ path: workflowScratch() }));
  else if (command === 'usage-line') usageLineCommand(args);
  else if (command === 'labels') labelsCommand(args);
  else if (command === 'worktree') worktreeCommand(args);
  else if (command === 'cache') cacheCommand(args);
  else if (command === 'manifests') manifestsCommand(args);
  else if (command === 'project') projectVerify(args);
  else if (command === 'release') process.exitCode = releaseCommand(args);
  else if (command === 'init') { if (initCommand(args).failed) process.exitCode = 1; }
  else if (command === 'safety') { const { lanes } = config(); process.exitCode = safetyCommand(args, lanes); }
  else throw new Error('Invalid command; use --help');
}
export function needsAbsoluteInvocation(command, self) { return !command.includes(self); }
function ownCommandLine() {
  // Node makes process.argv[1] absolute, so only ps shows how this process was invoked.
  const result = spawnSync('ps', ['-o', 'command=', '-p', String(process.pid)], { encoding: 'utf8' });
  return result.error || result.status !== 0 ? null : result.stdout.trim();
}
const invokedLocked = () => {
  // ps may escape or truncate a path it cannot show literally, so a re-exec'd child never re-execs again.
  const reexecuted = process.env.WORKFLOW_ABSOLUTE_REEXEC === '1';
  delete process.env.WORKFLOW_ABSOLUTE_REEXEC;
  const [command, ...args] = process.argv.slice(2);
  // A lock child already runs by the absolute path its owner chose.
  if (reexecuted || process.env.WORKFLOW_LOCK_TOKEN || !requiredLocks(command, args).length) return false;
  const line = ownCommandLine();
  return line !== null && needsAbsoluteInvocation(line, fileURLToPath(import.meta.url));
};
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && invokedLocked()) {
  // Lock inheritance matches the owner's command line by absolute path.
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, WORKFLOW_ABSOLUTE_REEXEC: '1' } });
  process.exit(result.error ? 1 : result.status ?? 1);
} else if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command, ...args] = process.argv.slice(2);
    const valueOptions = new Set(['-m', '--message', '--pr', '--previous', '--previous-base', '--issue', '--sha', '--event', '--body-file', '--comments-file', '--resolve-thread', '--until', '--at', '--timeout', '--interval', '--hand-back', '--days', '--since', '--done', '--number', '--value', '--title', '--repo', '--labels', '--idle-days', '--root', '--snapshot', '--model', '--host', '--compare', '--from', '--out', '--settings', '--implementer', '--reviewer', '--owner', '--test']);
    const stale = staleCopyNotice();
    if (stale) console.error(stale);
    let wantsHelp = command === '-h';
    for (let i = 0; i < args.length && args[i] !== '--'; i++) {
      if (valueOptions.has(args[i])) { i++; continue; }
      if (args[i] === '--help' || args[i] === '-h') wantsHelp = true;
    }
    if (wantsHelp) {
      console.log(command === 'worktree' ? 'Usage: worktree tidy [--dry-run] [--idle-days N]' : help);
    } else {
    const names = requiredLocks(command, args);
    const inherited = names.length && validInheritedLockContext(names);
    if (names.length && inherited) {
      names.forEach(name => heldWorkflowLocks.add(name));
      delete process.env.WORKFLOW_LOCK_NAMES;
      delete process.env.WORKFLOW_LOCK_TOKEN;
      delete process.env.WORKFLOW_LOCK_PROOF;
      delete process.env.WORKFLOW_LOCK_OWNER_PID;
      await execute(command, args);
    } else if (names.length) {
      const common = realpathSync(resolve(git('rev-parse', '--show-toplevel'), git('rev-parse', '--git-common-dir')));
      const result = runWithLocks(join(common, 'workflow-locks'), names, process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], { env: process.env });
      if (result.status === lockTimeoutStatus) console.error(`workflow: lock timed out while acquiring ${names.join(', ')}`);
      process.exitCode = result.status ?? 1;
    } else await execute(command, args);
    }
  } catch (error) {
    console.error(`workflow: ${error.message}`);
    process.exitCode = 1;
  }
}
