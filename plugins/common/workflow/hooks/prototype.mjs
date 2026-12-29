#!/usr/bin/env node
// Holds the `prototype` skill's "no tests and no checks" on a `proto/<slug>` branch, where a rule only read wears off in a long session.
//   PreToolUse Bash                exit 2 refuses a command that runs tests or a check, unless OWNER_ASKED=1 stands before it
//   SessionStart compact, resume   prints the skill's Iterate rules again, in their own words, and on `proto/live-<slug>` those of a live session
//   SessionEnd                     puts an unfinished prototype's card back to To do (`issue-gate.mjs park`)
// A project adds its own checks in `.agents/prototype-checks`, one command per line as it is typed (`just quick`); `#` starts a comment.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const git = (dir, ...args) => { try { return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
const prototypes = dir => git(dir, 'symbolic-ref', '--short', '-q', 'HEAD').startsWith('proto/');

// Here-document bodies and quoted text blanked: a command named in them is not run. A quoted text a shell runs is kept.
const HEREDOC = /(<<-?\s*(['"]?)(\w+)\2[^\n]*\n)[^]*?(\n\s*\3\b)/g;
const bare = command => command.replace(HEREDOC, '$1$4').replace(/\\\n/g, ' ')
  .replace(/(\b(?:ba|z)?sh\s+-\w*c\s+|\beval\s+)(?:"([^"]*)"|'([^']*)')/g, (_, shell, a, b) => `${shell}; ${a ?? b} ;`)
  .replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, quoted => (quoted.includes('$(') && quoted[0] === '"' ? quoted.slice(1, -1) : /\s/.test(quoted) ? '_' : quoted.slice(1, -1)));

const FLAGS = String.raw`(?:\s+-\S+)*\s+`;
const TASK = String.raw`(?:run\s+)?(?:\S*[:/])?(?:tests?|verify|check|lint|coverage)(?![\w.=/])`;
const CHECKS = [
  String.raw`(?:flutter|dart|npm|pnpm|yarn|bun|deno|go|cargo|swift|mvn|mvnw|gradle|gradlew|mix|rails|dotnet|just|make)${FLAGS}${TASK}`,
  String.raw`(?:pytest|jest|vitest|mocha|rspec|phpunit|tox|ctest)(?![\w.])`,
  String.raw`python[\d.]*\s+-m\s+(?:pytest|unittest)\b`,
  String.raw`node${FLAGS}--test\b|node\s+--test\b`,
  String.raw`(?:playwright|maestro)${FLAGS}test\b`,
  String.raw`xcodebuild\s[^;&|\n]*\btest(?:-without-building)?\b`,
];
// What may stand between the start of a command and its name.
const BEFORE = String.raw`(?:^|[;&|(\n{!]|\b(?:then|do|else)\b)\s*((?:(?:\w+=\S*|env|time|nohup|exec|command|caffeinate(?:\s+-\w+)*|nice(?:\s+-n\s*\d+)?|g?timeout(?:\s+-\S+)*\s+\S+|npx|bunx|uv\s+run|poetry\s+run|bundle\s+exec|fvm|perl\s+-e\s*_)\s+)*)`;
const literal = text => text.trim().split(/\s+/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');

// A path as the shell would read it, from what the command itself sets.
function expanded(command, path) {
  const set = Object.fromEntries([...command.matchAll(/(?:^|[;&\n(])\s*(?:export\s+)?(\w+)=(?:"([^"]*)"|'([^']*)'|([^\s;&|)]*))/g)].map(([, name, a, b, c]) => [name, a ?? b ?? c]));
  const once = text => text.replace(/\$\{?(\w+)\}?/g, (_, name) => set[name] ?? process.env[name] ?? '');
  return once(once(path)).replace(/^~(?=\/|$)/, process.env.HOME ?? '~');
}

const SCRIPT = new RegExp(String.raw`${BEFORE}(?:(?:source|\.|(?:ba|z)?sh(?:\s+-\w+)*)\s+([^\s;&|)]+)|([^\s;&|()]+\.(?:sh|bash|zsh)))(?=[\s;&|)]|$)`, 'g');

// The text of a script the command runs: as this command writes it in a here-document, else as it is on disk.
function scriptText(command, path, dir) {
  const written = [...command.matchAll(/^([^\n]*?)<<-?\s*(['"]?)(\w+)\2([^\n]*)\n([^]*?)\n\s*\3\b/gm)].find(m => `${m[1]}${m[4]} `.includes(`${path} `));
  if (written) return written[5];
  try { return readFileSync(resolve(dir, expanded(command, path)), 'utf8'); } catch { return ''; }
}

export function check(command, own = [], dir = process.cwd(), inScript = false) {
  const text = bare(command), asked = before => /\bOWNER_ASKED=1\b/.test(before);
  const all = [...own.map(line => `${literal(line)}(?![\\w-])`), ...CHECKS].join('|');
  for (const [, before, found] of text.matchAll(new RegExp(`${BEFORE}(?:\\S*/)?(${all})`, 'g'))) if (!asked(before)) return found.trim();
  if (inScript) return null;
  // Tests started through a script of the session's own are tests too.
  for (const [, before, path = '', named] of text.matchAll(SCRIPT)) {
    const found = !asked(before) && check(scriptText(command, named ?? path, dir), own, dir, true);
    if (found) return `${found}\` in \`${named ?? path}`;
  }
  return null;
}

// Where the command runs: the session's folder, or where its `cd`s before the check lead.
const folder = (command, cwd) => [...command.matchAll(/(?:^|[;&\n(])\s*cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|)]+))/g)]
  .reduce((dir, [, a, b, c]) => { const next = resolve(dir, expanded(command, a ?? b ?? c)); return existsSync(next) ? next : dir; }, cwd);

function main({ hook_event_name: event, tool_input: input = {}, cwd = process.cwd() }) {
  if (event === 'SessionEnd') {
    // On its own: a session that ends waits about a second for its hooks, and GitHub may take longer.
    if (prototypes(cwd)) spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'issue-gate.mjs'), 'park'], { cwd, detached: true, stdio: 'ignore' }).unref();
    return;
  }
  if (event === 'SessionStart') {
    if (!prototypes(cwd)) return;
    const live = git(cwd, 'symbolic-ref', '--short', '-q', 'HEAD').startsWith('proto/live-');
    const skill = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../skills/prototype/SKILL.md'), 'utf8');
    console.log(`This branch is a ${live ? 'live session' : 'prototype'}. Its rules, from the \`prototype\` skill, win over a summary that words them otherwise:\n\n${skill.match(/## 2\. Iterate\n\n([^]*?)\n\*\*Exit gate/)[1]}${live ? skill.match(/## 4\. Live session\n([^]*?)\nReport a/)[1] : ''}`);
    return;
  }
  const command = input.command ?? '';
  const dir = folder(command, cwd);
  if (!prototypes(dir)) return;
  const list = join(git(dir, 'rev-parse', '--show-toplevel'), '.agents/prototype-checks');
  const own = existsSync(list) ? readFileSync(list, 'utf8').split('\n').map(line => line.replace(/#.*/, '').trim()).filter(Boolean) : [];
  const found = check(command, own, dir);
  if (!found) return;
  console.error(`prototype: \`${found}\` is not run on a prototype, in a scratch folder or for a commit either: the owner waits for it, and \`build\` tests the delivery. ` +
    'Show the change now. Only where the owner asked for this run in their own words, put OWNER_ASKED=1 before the command.');
  process.exitCode = 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // A broken hook never blocks work.
  try { main(JSON.parse(readFileSync(0, 'utf8'))); } catch (error) { console.error(`prototype: ${error.message}`); }
}
