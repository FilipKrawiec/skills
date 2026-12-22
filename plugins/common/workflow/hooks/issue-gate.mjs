#!/usr/bin/env node
// Issue gate, on in a repository that commits `.agents/issue-gate`: no file edit on a branch with no issue, and no PR whose body closes none.
//   hook (PreToolUse, JSON on stdin)   exit 2 refuses the call, with the reason on stderr
//   issue-gate.mjs start <N>           checks issue N is open, puts its card In progress and records it for the branch
// The marker file may set the project's limits, one per line, each off when absent:
//   max_open_prs=<n>        `start` refuses while n other PRs are open, except for a `type:bug` issue; those that wait for the owner don't count
//   max_changed_lines=<n>   a PR changing more lines is refused, unless its body has a line `Size: <why it can't be split>`
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const attempt = (cmd, args, cwd) => { try { return run(cmd, args, cwd); } catch { return null; } };
const existingDir = path => (existsSync(path) ? path : existingDir(dirname(path)));
const gatedRoot = dir => {
  const root = attempt('git', ['rev-parse', '--show-toplevel'], dir);
  return root && existsSync(join(root, '.agents/issue-gate')) ? root : null;
};
const limit = (root, name) => Number(readFileSync(join(root, '.agents/issue-gate'), 'utf8').match(new RegExp(`^${name}=(\\d+)\\s*$`, 'm'))?.[1] ?? 0);
const WAITS_FOR_OWNER = ['lane:owner', 'review:hold'];
const defaultBranch = dir => attempt('git', ['rev-parse', '--abbrev-ref', 'origin/HEAD'], dir)?.replace(/^origin\//, '');
const board = cwd => {
  const out = attempt('gh', ['repo', 'view', '--json', 'projectsV2', '--jq',
    '.projectsV2.Nodes[0]|select(.)|"\\(.number) \\(.resourcePath|split("/")[2])"'], cwd);
  return out ? out.split(' ') : null;
};
const START = `node "${fileURLToPath(import.meta.url)}" start <N>`;
const HOW = 'Find the issue for this work, or file it (`spec` form, under its epic), then on your work branch run: ' + START;

class Refused extends Error {}
const refuse = why => { throw new Refused(why); };

function start(number) {
  const cwd = process.cwd();
  if (!/^\d+$/.test(number ?? '')) refuse(`usage: ${START}`);
  const branch = attempt('git', ['symbolic-ref', '--short', '-q', 'HEAD'], cwd);
  if (!branch) refuse('HEAD is detached: create a work branch first.');
  const def = defaultBranch(cwd);
  if (branch === def || (!def && /^(main|master)$/.test(branch))) refuse(`${branch} is the default branch: create a work branch first.`);
  // A `gh` that cannot answer never blocks the work; what it does answer is held to.
  const out = attempt('gh', ['issue', 'view', number, '--json', 'state,url,labels'], cwd);
  const issue = out ? JSON.parse(out) : null;
  if (issue && !issue.url.includes('/issues/')) refuse(`#${number} is a pull request, not an issue.`);
  if (issue && issue.state !== 'OPEN') refuse(`#${number} is ${issue.state.toLowerCase()}: work needs an open issue.`);
  const root = gatedRoot(cwd);
  if (root && issue && !issue.labels?.some(label => label.name === 'type:bug')) checkOpenPullRequests(root, branch);
  run('git', ['config', `branch.${branch}.issue`, number], cwd);
  const found = issue && board(cwd);
  const card = found && ['item-add', 'item-edit'].every(verb => attempt('gh', ['project', verb, found[0], '--owner', found[1],
    '--url', issue.url, ...(verb === 'item-edit' ? ['--field', 'Status', '--value', 'In progress'] : [])], cwd) !== null);
  console.log(`${branch}: issue #${number}${card ? ', card In progress' : ''}`);
  const lines = root && limit(root, 'max_changed_lines');
  if (lines) console.log(`Plan its PR under ${lines} changed lines, tests and generated files included; if it would pass that, split the issue now (\`spec\`).`);
  if (!issue) console.error(`issue-gate: gh could not read #${number}; check the issue and its card yourself.`);
  else if (found && !card) console.error(`issue-gate: the card of #${number} was not moved; add it to the board yourself.`);
}

// Finish before starting: every open PR drifts from the default branch while another one merges.
function checkOpenPullRequests(root, branch) {
  const max = limit(root, 'max_open_prs');
  const out = max && attempt('gh', ['api', 'repos/{owner}/{repo}/pulls?state=open&per_page=100', '--jq',
    '[.[]|{number,ref:.head.ref,labels:[.labels[].name]}]'], root);
  if (!out) return;
  const open = JSON.parse(out).filter(pr => pr.ref !== branch && !pr.labels.some(label => WAITS_FOR_OWNER.includes(label)));
  if (open.length < max) return;
  refuse(`${open.length} PRs are open and this project's limit is ${max}: ${open.map(pr => `#${pr.number}`).join(', ')}. ` +
    'Finish one that no other session is working on, the nearest to merging first, then start this issue. ' +
    'If each has a session, stop here and say that this issue waits for one to merge.');
}

function checkSize(body, dir) {
  const root = gatedRoot(dir);
  const max = root && limit(root, 'max_changed_lines');
  const def = max && defaultBranch(dir);
  if (!def || /^\W*Size:[ \t]*\w/m.test(body)) return;
  const stat = attempt('git', ['diff', '--shortstat', `origin/${def}...HEAD`], dir) ?? '';
  const lines = [...stat.matchAll(/(\d+) (?:insertion|deletion)/g)].reduce((sum, m) => sum + Number(m[1]), 0);
  if (lines <= max) return;
  refuse(`This PR changes ${lines} lines and this project's limit is ${max}: large PRs fail more checks and take longer to merge. ` +
    'Split it into PRs that each work on their own (`spec`), or, where that is impossible, add a line `Size: <why>` to its body.');
}

// A branch checked out afresh carries no record; its PR still names the issue.
function fromPullRequest(branch, dir) {
  const number = attempt('gh', ['pr', 'view', branch, '--json', 'closingIssuesReferences', '--jq', '.closingIssuesReferences[0].number // empty'], dir);
  if (number) attempt('git', ['config', `branch.${branch}.issue`, number], dir);
  return number;
}

function checkEdit(path) {
  const dir = existingDir(dirname(path));
  const root = gatedRoot(dir);
  if (!root || attempt('git', ['check-ignore', '-q', path], dir) !== null) return;
  const branch = attempt('git', ['symbolic-ref', '--short', '-q', 'HEAD'], dir);
  if (branch && !attempt('git', ['config', `branch.${branch}.issue`], dir) && !fromPullRequest(branch, dir)) {
    refuse(`Branch ${branch} has no issue, and no work starts without one. ${HOW}`);
  }
}

function checkPullRequest(body, cwd, unread = false) {
  if (!gatedRoot(cwd)) return;
  const [, repo, number] = body.match(/\b(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?):?\s+(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/|[\w.-]+\/[\w.-]+#|#)(\d+)/i) ?? [];
  if (!number) {
    if (unread) return;
    refuse('The PR body closes no issue: start it with `Closes #<N>` (for one part of an issue, file a sub-issue and close that). ' + HOW);
  }
  if (repo !== '#') return; // another form may name another repository: its board is not read here
  const out = attempt('gh', ['issue', 'view', number, '--json', 'projectItems'], cwd);
  if (out && JSON.parse(out).projectItems?.length === 0 && board(cwd)) refuse(`#${number} is not on the board. ${HOW}`);
}

// Quoted text and here-documents blanked, lengths kept: a command named inside them is not run.
const blank = text => text.replace(/[^\n]/g, '_');
const unquoted = command => command
  .replace(/(<<-?\s*(['"]?)(\w+)\2[^\n]*\n)([\s\S]*?)(\n\s*\3\b)/g, (_, open, q, tag, text, close) => open + blank(text) + close)
  .replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, m => (m[0] === '"' && m.includes('$(') ? m : m[0] + blank(m.slice(1, -1)) + m[0]));
const CREATE = /(?:^|[;&|(\n]|\bthen\b|\bdo\b|\belse\b|\btimeout\s+\S+)\s*(?:\w+=\S*\s+)*gh\s+(?:(?:-R|--repo)[\s=]\S+\s+)?pr\s+(?:create|new)\b/;
const WORD = `(?:"([^"]*)"|'([^']*)'|([^\\s;&|]+))`;
const word = m => m && (m[1] ?? m[2] ?? m[3]);

function hook({ tool_name: tool, tool_input: input = {}, cwd = process.cwd() }) {
  if (tool === 'Bash') {
    const command = input.command ?? '';
    const pr = unquoted(command).match(CREATE);
    if (!pr) return;
    const moved = [...command.slice(0, pr.index).matchAll(new RegExp(`(?:^|[;&\\n])\\s*cd\\s+${WORD}`, 'g'))].at(-1);
    const dir = moved ? resolve(cwd, word(moved)) : cwd;
    const file = word(command.slice(pr.index).match(new RegExp(`(?:--body-file|\\s-F)[ =]${WORD}`)));
    const text = file && file !== '-' ? attempt('cat', [resolve(dir, file)]) : null;
    const unread = Boolean(file && file !== '-' && text === null);
    checkPullRequest(`${command}\n${text ?? ''}`, existingDir(dir), unread);
    if (!unread) checkSize(`${command}\n${text ?? ''}`, existingDir(dir));
  } else if (tool?.endsWith('create_pull_request')) {
    checkPullRequest(input.body ?? '', cwd);
    checkSize(input.body ?? '', cwd);
  } else {
    const path = input.file_path ?? input.notebook_path;
    if (path) checkEdit(resolve(cwd, path));
  }
}

try {
  if (process.argv[2] === 'start') start(process.argv[3]);
  else hook(JSON.parse(readFileSync(0, 'utf8')));
} catch (error) {
  console.error(`issue-gate: ${error.message}`);
  // A broken hook never blocks work; a refusal and a failed `start` do.
  process.exit(error instanceof Refused || process.argv[2] === 'start' ? 2 : 0);
}
