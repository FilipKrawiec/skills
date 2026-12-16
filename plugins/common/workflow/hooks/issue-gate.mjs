#!/usr/bin/env node
// Issue gate, on in a repository that commits `.agents/issue-gate`: no file edit on a branch with no issue, and no PR whose body closes none.
//   hook (PreToolUse, JSON on stdin)   exit 2 refuses the call, with the reason on stderr
//   issue-gate.mjs start <N>           checks issue N is open, puts its card In progress and records it for the branch
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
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
  const issue = JSON.parse(run('gh', ['issue', 'view', number, '--json', 'state,url'], cwd));
  if (issue.state !== 'OPEN') refuse(`#${number} is ${issue.state.toLowerCase()}: work needs an open issue.`);
  const found = board(cwd);
  if (found) {
    const [project, owner] = found;
    run('gh', ['project', 'item-add', project, '--owner', owner, '--url', issue.url], cwd);
    run('gh', ['project', 'item-edit', project, '--owner', owner, '--url', issue.url, '--field', 'Status', '--value', 'In progress'], cwd);
  }
  run('git', ['config', `branch.${branch}.issue`, number], cwd);
  console.log(`${branch}: issue #${number}${found ? ', card In progress' : ''}`);
}

function checkEdit(path) {
  const dir = existingDir(dirname(path));
  const root = gatedRoot(dir);
  if (!root || attempt('git', ['check-ignore', '-q', path], dir) !== null) return;
  const branch = attempt('git', ['symbolic-ref', '--short', '-q', 'HEAD'], dir);
  if (branch && !attempt('git', ['config', `branch.${branch}.issue`], dir)) refuse(`Branch ${branch} has no issue, and no work starts without one. ${HOW}`);
}

function checkPullRequest(body, cwd) {
  if (!gatedRoot(cwd)) return;
  const number = body.match(/\b(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?):?\s+#(\d+)/i)?.[1];
  if (!number) refuse('The PR body closes no issue: start it with `Closes #<N>` (for one part of an issue, file a sub-issue and close that). ' + HOW);
  const out = attempt('gh', ['issue', 'view', number, '--json', 'projectItems'], cwd);
  if (out && JSON.parse(out).projectItems?.length === 0 && board(cwd)) refuse(`#${number} is not on the board. ${HOW}`);
}

function hook({ tool_name: tool, tool_input: input = {}, cwd = process.cwd() }) {
  if (tool === 'Bash') {
    const command = input.command ?? '';
    const pr = command.match(/(?:^|[;&|(\n])\s*(?:\w+=\S+\s+)*gh\s+pr\s+create\b/);
    if (!pr) return;
    const moved = command.slice(0, pr.index).match(/(?:^|[;&\n])\s*cd\s+"?([^"\s;&]+)/);
    const dir = moved ? resolve(cwd, moved[1]) : cwd;
    const file = command.match(/(?:--body-file|\s-F)[ =]"?([^"\s;&|]+)/)?.[1];
    const text = file && file !== '-' ? attempt('cat', [isAbsolute(file) ? file : join(dir, file)]) : null;
    checkPullRequest(`${command}\n${text ?? ''}`, existingDir(dir));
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
