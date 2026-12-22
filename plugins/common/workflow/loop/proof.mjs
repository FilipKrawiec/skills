#!/usr/bin/env node
// The body of a slice's PR, on stdout: what the PR says now (`Closes #<issue>` before it is open) with the `## Proof` section of the
// branch's newest commit that has one in place of its own. An open PR is updated to it. Run by the loop in its slice's worktree:
//   proof.mjs <issue> <PR, or '' before it is open> <commits, as git log arguments>...
// Exit 2 when `require_proof=1` in .agents/issue-gate refuses the body, 3 when the setting is on and the PR couldn't be read or updated; why on stderr.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [issue, pr, ...commits] = process.argv.slice(2);
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }).replace(/\n$/, '');
const required = existsSync('.agents/issue-gate') && /^\s*require_proof\s*=\s*0*[1-9]/m.test(readFileSync('.agents/issue-gate', 'utf8'));
const fail = (code, why) => { console.error(why); process.exitCode = code; };

// Where the Proof section starts and ends in a text, by the heading the gate reads; null without one.
function proofIn(text) {
  let at = 0, fenced = false, found = null;
  for (const line of text.split('\n')) {
    const depth = fenced ? 0 : line.match(/^(#+)\s/)?.[1].length ?? 0;
    if (/^\s*(?:```[^`]*|~~~.*)$/.test(line)) fenced = !fenced;
    else if (found && depth && depth <= found.depth) return { ...found, end: at };
    else if (!found && depth && /^#+\s+Proof\b/i.test(line)) found = { start: at, depth };
    at += line.length + 1;
  }
  return found && { ...found, end: text.length };
}

const TRAILER = /^(?:[\w-]+-by|Claude-Session|Change-Id): .*$/i;
function committed() {
  for (const commit of run('git', 'log', '--no-merges', '--format=%H', ...commits).split('\n').filter(Boolean)) {
    const message = run('git', 'log', '-1', '--format=%B', commit), found = proofIn(message);
    if (found) return message.slice(found.start, found.end).split('\n').filter(line => !TRAILER.test(line)).join('\n').trim();
  }
  return null;
}

function withProof(body, proof) {
  const own = proofIn(body);
  if (!own) return `${body.trimEnd()}\n\n${proof}`;
  const rest = body.slice(own.end);
  return body.slice(0, own.start) + proof + (rest ? `\n\n${rest}` : '');
}

const refusal = body => {
  const gate = spawnSync('node', [fileURLToPath(new URL('../hooks/issue-gate.mjs', import.meta.url)), 'proof'], { input: body, encoding: 'utf8' });
  return gate.status === 2 ? gate.stderr.trim() : null;
};

let now = '', unread = false;
if (pr) try { now = run('gh', 'pr', 'view', pr, '--json', 'body', '--jq', '.body // ""'); } catch { unread = true; }
const before = now.trim() ? now : `Closes #${issue}`, proof = committed();
let body = proof ? withProof(before, proof) : before, why = refusal(body);
// A section someone completed on the PR stands where the commit's own is refused.
if (why && body !== before && !refusal(before)) { body = before; why = null; }
if (unread) { if (required) fail(3, `the body of PR #${pr} could not be read`); }
else if (pr && body !== now) try { run('gh', 'pr', 'edit', pr, '--body', body); } catch { if (required) fail(3, `the body of PR #${pr} could not be updated`); }
console.log(body);
if (why && !process.exitCode) fail(2, why);
