#!/usr/bin/env node
// Issue gate, on in a repository that commits `.agents/issue-gate`: no file edit on a branch with no issue, and no PR whose body closes none.
//   hook (PreToolUse, JSON on stdin)   exit 2 refuses the call, with the reason on stderr
//   issue-gate.mjs start <N>           checks issue N is open, puts its card In progress and records it for the branch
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
  const def = attempt('git', ['rev-parse', '--abbrev-ref', 'origin/HEAD'], cwd)?.replace(/^origin\//, '');
  if (branch === def || (!def && /^(main|master)$/.test(branch))) refuse(`${branch} is the default branch: create a work branch first.`);
  // A `gh` that cannot answer never blocks the work; what it does answer is held to.
  const out = attempt('gh', ['issue', 'view', number, '--json', 'state,url'], cwd);
  const issue = out ? JSON.parse(out) : null;
  if (issue && !issue.url.includes('/issues/')) refuse(`#${number} is a pull request, not an issue.`);
  if (issue && issue.state !== 'OPEN') refuse(`#${number} is ${issue.state.toLowerCase()}: work needs an open issue.`);
  run('git', ['config', `branch.${branch}.issue`, number], cwd);
  const found = issue && board(cwd);
  const card = found && ['item-add', 'item-edit'].every(verb => attempt('gh', ['project', verb, found[0], '--owner', found[1],
    '--url', issue.url, ...(verb === 'item-edit' ? ['--field', 'Status', '--value', 'In progress'] : [])], cwd) !== null);
  console.log(`${branch}: issue #${number}${card ? ', card In progress' : ''}`);
  if (!issue) console.error(`issue-gate: gh could not read #${number}; check the issue and its card yourself.`);
  else if (found && !card) console.error(`issue-gate: the card of #${number} was not moved; add it to the board yourself.`);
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
    checkPullRequest(`${command}\n${text ?? ''}`, existingDir(dir), Boolean(file && file !== '-' && text === null));
  } else if (tool?.endsWith('create_pull_request')) {
    checkPullRequest(input.body ?? '', cwd);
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
