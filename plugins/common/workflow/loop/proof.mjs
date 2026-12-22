#!/usr/bin/env node
// The body of a slice's PR, on stdout: what the PR says now (`Closes #<issue>` before it is open) with the `## Proof` section of the
// branch's newest commit that has one. An open PR is updated to it. The loop runs it in its slice's worktree:
//   proof.mjs <issue> <PR, or '' before it is open> <commits, as git log arguments>...
// The section stands between two marks that name its commit, and only a newer commit's replaces it: what a person wrote around it,
// or corrected in it, stays. With `require_proof=1` in .agents/issue-gate it exits 2 when the gate refuses the body, and 3 when the
// body couldn't be made, read or updated; why is on stderr.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [issue, pr, ...commits] = process.argv.slice(2);
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }).replace(/\n$/, '');
const log = (...args) => run('git', '-c', 'log.showSignature=false', 'log', ...args);
const required = existsSync('.agents/issue-gate') && /^\s*require_proof\s*=\s*0*[1-9]/m.test(readFileSync('.agents/issue-gate', 'utf8'));
const MARKED = /<!-- loop:proof (\w+) -->[^]*?<!-- \/loop:proof -->/;
const TRAILER = /^(?:[\w-]+-by|Claude-Session|Change-Id): .*$/i;

// A text's Proof section, by the heading the gate reads, up to the next heading of its level; and whether a code fence is left open.
function proofIn(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  let fenced = false, start = -1, end = lines.length, level = 0;
  lines.forEach((line, i) => {
    const depth = fenced ? 0 : line.match(/^(#+)\s/)?.[1].length ?? 0;
    if (/^\s*(?:```[^`]*|~~~.*)$/.test(line)) fenced = !fenced;
    else if (start < 0 && depth && /^#+\s+Proof\b/i.test(line)) { start = i; level = depth; }
    else if (start >= 0 && end === lines.length && depth && depth <= level) end = i;
  });
  return { section: start < 0 ? null : lines.slice(start, end).filter(line => !TRAILER.test(line)).join('\n').trim(), fenced };
}

function committed() {
  for (const commit of log('--no-merges', '--format=%H', ...commits).split('\n').filter(Boolean)) {
    const { section } = proofIn(log('-1', '--format=%B', commit));
    if (section) return { commit, text: `<!-- loop:proof ${commit} -->\n${section}\n\n<!-- /loop:proof -->` };
  }
  return null;
}

function refusal(body) {
  const gate = spawnSync('node', [fileURLToPath(new URL('../hooks/issue-gate.mjs', import.meta.url)), 'proof'], { input: body, encoding: 'utf8' });
  if (gate.status === null) throw gate.error ?? new Error('the issue gate was stopped');
  return gate.status === 2 ? gate.stderr.trim() : null;
}

function withProof(body, proof) {
  const marked = body.match(MARKED);
  if (marked) return marked[1] === proof.commit ? body : body.replace(MARKED, () => proof.text);
  const { section, fenced } = proofIn(body);
  if (section === null && !fenced) return `${body.trimEnd()}\n\n${proof.text}`;
  if (section !== null && !refusal(body)) return body;
  // Above a section the gate refuses, as the gate reads the first; above an open code fence, which would swallow it.
  const [first, ...rest] = body.split('\n');
  return [first, '', proof.text, ...rest].join('\n');
}

try {
  const now = pr ? run('gh', 'pr', 'view', pr, '--json', 'body', '--jq', '.body // ""') : '';
  const before = now.trim() ? now : `Closes #${issue}`, proof = committed(), body = proof ? withProof(before, proof) : before;
  if (pr && body !== now) run('gh', 'pr', 'edit', pr, '--body', body);
  console.log(body);
  const why = refusal(body);
  if (why) { console.error(why); process.exitCode = 2; }
} catch (error) {
  console.error(`the proof could not be put on the PR: ${(error.stderr || error.message || String(error)).toString().trim().split('\n')[0]}`);
  process.exitCode = required ? 3 : 0;
}
