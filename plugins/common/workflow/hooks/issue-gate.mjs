#!/usr/bin/env node
// Issue gate, on in a repository that commits `.agents/issue-gate`: no file edit on a branch with no issue, and no PR whose body closes none.
//   hook (PreToolUse, JSON on stdin)   exit 2 refuses the call, with the reason on stderr
//   issue-gate.mjs proof-form          the section `require_proof` asks for, to fill in; nothing where the project doesn't ask
//   issue-gate.mjs proof               exit 2 when the PR body on stdin lacks the proof `require_proof` asks for, for a script that marks PRs ready
//   issue-gate.mjs start <N>           checks issue N is open and has no PR on another branch, puts its card In progress, records it
//                                      for the branch and names the PRs handed back for someone to finish first; while an open issue has the
//                                      label `line:stopped` (a red default branch), only that issue, a `type:bug`, a prototype or work under way starts;
//                                      on a `proto/` branch it labels the issue `prototype`
//   issue-gate.mjs park                puts the card of this `proto/` branch's issue back to To do while that is open and labelled `prototype`
// The marker file may set the project's limits, one per line, each off when absent:
//   max_open_prs=<n>        `start` refuses while n other PRs are open, except for a `type:bug` issue and on a `proto/` branch; those that wait for the owner don't count
//   max_changed_lines=<n>   a PR changing more lines is refused, unless its body has a line `Size: <why it can't be split>`
//   require_proof=1         a PR leaves draft only when its body proves each criterion of its issue (`build`, Hand over)
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const attempt = (cmd, args, cwd) => { try { return run(cmd, args, cwd); } catch { return null; } };
const existingDir = path => (existsSync(path) ? path : existingDir(dirname(path)));
const gatedRoot = dir => {
  const root = attempt('git', ['rev-parse', '--show-toplevel'], dir);
  return root && existsSync(join(root, '.agents/issue-gate')) ? root : null;
};
const LIMITS = ['max_open_prs', 'max_changed_lines', 'require_proof'];
const settings = root => readFileSync(join(root, '.agents/issue-gate'), 'utf8').split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#'))
  .map(line => ({ line, name: line.split('=')[0].trim(), value: line.match(/=\s*(\d+)$/)?.[1] }));
const limit = (root, name) => Number(settings(root).find(setting => setting.name === name)?.value ?? 0);
const WAITS_FOR_OWNER = ['lane:owner', 'review:hold'];
const defaultBranch = dir => attempt('git', ['rev-parse', '--abbrev-ref', 'origin/HEAD'], dir)?.replace(/^origin\//, '');
const board = cwd => {
  const out = attempt('gh', ['repo', 'view', '--json', 'projectsV2', '--jq',
    '.projectsV2.Nodes[0]|select(.)|"\\(.number) \\(.resourcePath|split("/")[2])"'], cwd);
  return out ? out.split(' ') : out; // '' without a board, null where `gh` couldn't tell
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
  // REST, because a cloud session's `gh` is refused GraphQL.
  const out = attempt('gh', ['api', `repos/{owner}/{repo}/issues/${number}`, '--jq', '{state,url:.html_url,labels:[.labels[].name]}'], cwd);
  const issue = out ? JSON.parse(out) : null;
  if (issue && !issue.url.includes('/issues/')) refuse(`#${number} is a pull request, not an issue.`);
  if (issue && issue.state !== 'open') refuse(`#${number} is ${issue.state.toLowerCase()}: work needs an open issue.`);
  const root = gatedRoot(cwd);
  for (const { line, name, value } of root ? settings(root) : []) {
    if (!LIMITS.includes(name) || !value) console.error(`issue-gate: .agents/issue-gate sets nothing with '${line}': write <${LIMITS.join('|')}>=<number>.`);
  }
  const open = root && issue ? openPullRequests(root) : [], others = open.filter(pr => pr.ref !== branch);
  const started = others.find(pr => closes(pr, number));
  if (started) {
    refuse(`#${started.number} is already open for #${number}. Continue it: check out its branch, ${started.ref}, and run this again there. ` +
      `Where you can't push to that branch, build on its commits in yours, close #${started.number} and run this again.`);
  }
  // A prototype (`prototype`, on `proto/<slug>`) opens no PR, so it waits for none.
  const prototype = branch.startsWith('proto/');
  const feature = issue && !issue.labels.includes('type:bug') && !prototype;
  const underWay = open.length > others.length || attempt('git', ['config', `branch.${branch}.issue`], cwd) === number;
  const stopped = feature && root && !underWay && !issue.labels.includes('line:stopped') && lineStopped(root);
  if (stopped) refuse(`${stopped} Fix it before new work; if a session is on it already, stop here and say that this issue waits for it.`);
  if (feature) checkOpenPullRequests(root, others);
  run('git', ['config', `branch.${branch}.issue`, number], cwd);
  const found = issue && board(cwd);
  const card = found && attempt('gh', ['project', 'item-add', found[0], '--owner', found[1], '--url', issue.url], cwd) !== null && moveCard(found, issue.url, 'In progress', cwd);
  if (issue && prototype && !issue.labels.includes('prototype')) attempt('gh', ['api', `repos/{owner}/{repo}/issues/${number}/labels`, '-f', 'labels[]=prototype'], cwd);
  console.log(`${branch}: issue #${number}${card ? ', card In progress' : ''}`);
  const lines = root && !prototype && limit(root, 'max_changed_lines');
  if (lines) console.log(`Plan its PR under ${lines} changed lines, tests and generated files included; if it would pass that, split the issue now (\`spec\`).`);
  if (root && !prototype && limit(root, 'require_proof')) console.log('Its PR leaves draft only with a `## Proof` section in its body: plan the test of each criterion, and what else reads what you change, now. Its form:\n\n' + FORM);
  const returned = feature ? others.filter(pr => handedBack(root, pr)) : [];
  if (returned.length) {
    console.log(`Handed back unfinished, with no session on it: ${returned.map(pr => `#${pr.number} (branch ${pr.ref})`).join(', ')}. ` +
      'Finish it before new work, unless the owner asked for this issue now.');
  }
  if (!issue) console.error(`issue-gate: gh could not read #${number}; check the issue and its card yourself.`);
  else if (found === null || (found && !card)) console.error(`issue-gate: the card of #${number} was not moved; add it to the board yourself.`);
}

const moveCard = ([number, owner], url, column, cwd) => attempt('gh', ['project', 'item-edit', number, '--owner', owner, '--url', url, '--field', 'Status', '--value', column], cwd) !== null;

// A prototype that ends with neither a follow-up nor a drop waits in To do, not in In progress with nobody on it.
function park() {
  const cwd = process.cwd(), branch = attempt('git', ['symbolic-ref', '--short', '-q', 'HEAD'], cwd);
  const number = branch?.startsWith('proto/') && attempt('git', ['config', `branch.${branch}.issue`], cwd);
  const out = number && attempt('gh', ['api', `repos/{owner}/{repo}/issues/${number}`, '--jq', '{state,url:.html_url,labels:[.labels[].name]}'], cwd);
  const issue = out ? JSON.parse(out) : null;
  if (issue?.state !== 'open' || !issue.labels.includes('prototype')) return;
  const found = board(cwd);
  if (found === '') return;
  if (found && ['Todo', 'To do'].some(column => moveCard(found, issue.url, column, cwd))) console.log(`${branch}: issue #${number}, card To do`);
  else console.error(`issue-gate: the card of #${number} was not moved; put it in To do yourself.`);
}

// The open PRs; none where `gh` can't tell.
function openPullRequests(root) {
  const out = attempt('gh', ['api', 'repos/{owner}/{repo}/pulls?state=open&per_page=100', '--jq',
    '[.[]|{number,draft,body,ref:.head.ref,sha:.head.sha,labels:[.labels[].name]}]'], root);
  return out ? JSON.parse(out) : [];
}
const waitsForOwner = pr => pr.labels.some(label => WAITS_FOR_OWNER.includes(label));
const closes = (pr, number) => [...(pr.body ?? '').matchAll(new RegExp(CLOSES, 'gi'))].some(([, repo, n]) => repo === '#' && n === number);

// A merge queue or review loop that starts no more fixes for a PR leaves a comment opening `<!-- <name>:unfixed head=<sha> -->`.
// It holds until the next push.
function handedBack(root, pr) {
  if (pr.draft || waitsForOwner(pr)) return false;
  const out = attempt('gh', ['api', '--paginate', `repos/{owner}/{repo}/issues/${pr.number}/comments?per_page=100`, '--jq',
    '.[].body|split("\n")[0]'], root);
  return (out ?? '').split('\n').some(line => /^<!-- [\w-]+:unfixed head=(\w+) -->/.exec(line)?.[1] === pr.sha);
}

// What stops the line, in words; null when nothing does or `gh` can't tell.
function lineStopped(root) {
  const out = attempt('gh', ['api', 'repos/{owner}/{repo}/issues?state=open&labels=line:stopped&per_page=100', '--jq',
    '.[]|select(.pull_request|not)|"#\\(.number) (\\(.title))"'], root);
  return out ? `No new feature starts while the default branch is red: ${out.split('\n').join(', ')}.` : null;
}

// Finish before starting: every open PR drifts from the default branch while another one merges.
function checkOpenPullRequests(root, others) {
  const max = root && limit(root, 'max_open_prs');
  if (!max) return;
  const open = others.filter(pr => !waitsForOwner(pr));
  if (open.length < max) return;
  refuse(`${open.length} PRs are open and this project's limit is ${max}: ${open.map(pr => `#${pr.number}`).join(', ')}. ` +
    'Finish one that no other session is working on, the nearest to merging first, then start this issue. ' +
    'If each has a session, stop here and say that this issue waits for one to merge.');
}

// The lines a PR changes against its base; null when they can't be known. `commits` lists the `git add`s, as argument lists,
// of a command that commits first; a head not found here is a branch the same command creates.
function changedLines(dir, { base, head, commits = null }) {
  const exists = ref => ref && attempt('git', ['rev-parse', '-q', '--verify', `${ref}^{commit}`], dir) !== null;
  const from = (base ? [base] : [defaultBranch(dir), 'main', 'master']).filter(Boolean).map(name => `origin/${name}`).find(exists);
  const branch = head?.replace(/^[^:]*:/, '');
  const other = branch && branch !== attempt('git', ['symbolic-ref', '--short', '-q', 'HEAD'], dir) && [branch, `origin/${branch}`].find(exists);
  const to = other || 'HEAD';
  const fork = from && attempt('git', ['merge-base', from, to], dir);
  if (!fork) return null;
  const count = stat => [...(stat ?? '').matchAll(/(\d+) (?:insertion|deletion)/g)].reduce((sum, m) => sum + Number(m[1]), 0);
  if (other || !commits) return count(attempt('git', ['diff', '--shortstat', fork, to], dir));
  // What is about to be committed, staged in a copy of the index.
  const scratch = mkdtempSync(join(tmpdir(), 'issue-gate-'));
  try {
    const index = resolve(dir, run('git', ['rev-parse', '--git-path', 'index'], dir));
    if (existsSync(index)) copyFileSync(index, join(scratch, 'index'));
    const git = args => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_INDEX_FILE: join(scratch, 'index') } });
    for (const args of commits) { try { git(['add', ...args]); } catch { /* a path only the shell knows: not counted */ } }
    return count(git(['diff', '--cached', '--shortstat', fork]));
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}

function checkSize(body, dir, change) {
  const root = gatedRoot(dir);
  const max = root && limit(root, 'max_changed_lines');
  if (!max || /(?:^|\\n)\W*Size[*_]*:[*_]*[ \t]*\w/m.test(body)) return;
  const lines = changedLines(dir, change);
  if (lines === null || lines <= max) return;
  refuse(`This PR changes ${lines} lines and this project's limit is ${max}: large PRs fail more checks and take longer to merge. ` +
    'Split it into PRs that each work on their own (`spec`), or, where that is impossible, add a line `Size: <why>` to its body.');
}

const FORM = `## Proof
| Criterion | Reached from | Fails without it |
| --- | --- | --- |
| <the issue's words, one row each> | <the screen, command or call where the running product gets there> | <the test, and the line it printed when you took the change out and ran it; only where no test can reach it, why not and what you saw instead> |

Also reads this: <each other caller, screen, saved state, undo or restart that meets what you changed, and what it does now>
Text about it: <each help, guide, comment or tool description that names it, found by search and true now>

A test that passes with the change taken out, or whose fake does the changed code's job, proves nothing: make one that fails, then put the change back. Keep each row on one line. A row you can't fill is work left, not a row to word around: finish it, or return the criterion to \`spec\`.`;
const PROOF = `Add this to the PR body, from what you ran and searched, not from memory:

${FORM} Where one command edits the body and marks the PR ready, run the edit first.`;
const HOLLOW = /^\W*(?:n\/?a|none|no|yes|done|ok|tbd|todo|pending|see (?:the )?(?:commit|diff|above|tests?))?\W*$/i;
// Code is an answer whatever it names; `<two words or more>` is the template's own text.
const answers = text => { const said = text.replace(/`[^`]+`/g, 'code').replace(/<[^<>]*\s[^<>]*>/g, ''); return /[\p{L}\p{N}]/u.test(said) && !HOLLOW.test(said); };

// The lines under a heading, or under a bold label that stands as one, without fenced code.
function section(text, title) {
  let fenced = false;
  const lines = text.replace(/\r/g, '').split('\n').filter(line => { const fence = /^\s*(?:```[^`]*|~~~.*)$/.test(line); if (fence) fenced = !fenced; return !fence && !fenced; });
  const level = line => line.match(/^(#+)\s/)?.[1].length ?? (/^\*\*[^*]+\*\*:?\s*$/.test(line) ? 7 : 0);
  const at = lines.findIndex(line => level(line) && title.test(line));
  if (at < 0) return null;
  const end = lines.findIndex((line, i) => i > at && level(line) && level(line) <= level(lines[at]));
  return lines.slice(at + 1, end < 0 ? undefined : end);
}

// What follows a question: the rest of its line or the first paragraph below it, and a list after a blank line. A footer is no answer.
function answerTo(question, lines) {
  const label = /^\W*(?:Also reads this|Text about it)\W*?:/i, at = lines.findIndex(line => label.test(line) && line.toLowerCase().includes(question.toLowerCase()));
  if (at < 0) return '';
  const said = [lines[at].replace(label, '')];
  for (let i = at + 1, blank = false; i < lines.length && !label.test(lines[i]) && !/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(lines[i]); i++) {
    if (!lines[i].trim()) blank = true;
    else if (/^(?:[\s_🤖]|\*(?!\s))*(?:Generated (?:with|by)\b|Co-Authored-By:|https?:\S+$)/iu.test(lines[i])) break;
    else if (blank && said.some(line => line.replace(/\W/g, '')) && !/^\s*(?:[-*+]|\d+[.)])\s/.test(lines[i])) break;
    else { said.push(lines[i]); blank = false; }
  }
  return said.join('\n');
}

// What the body leaves unproved, in words; null when every criterion has its row and both questions an answer.
function unproved(body, issue) {
  const proof = section(body, /^#+\s+Proof\b/i);
  if (proof === null) return 'its body has no `## Proof` section';
  // Backticked text may hold a `|`, which splits no cell there.
  const cells = line => line.replace(/`[^`]*`/g, code => code.replaceAll('|', '/')).trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim());
  const first = proof.findIndex(line => line.includes('|') && cells(line).every(cell => /^:?-+:?$/.test(cell))) + 1;
  const last = proof.findIndex((line, i) => i >= first && !line.includes('|'));
  const rows = first ? proof.slice(first, last < 0 ? undefined : last).map(cells) : [];
  const wanted = Math.max(1, (section(issue, /criteria/i) ?? []).filter(line => /^[-*] \[[ x]\]/i.test(line)).length);
  if (rows.length < wanted) return `its Proof has ${rows.length} of the ${wanted} rows its issue's criteria need`;
  const hollow = rows.find(row => row.length < 3 || !row.slice(0, 3).every(answers));
  if (hollow) return `this row of its Proof has an empty answer: ${hollow.join(' | ')}`;
  // "None" is an answer to these two once it says what was searched.
  const open = ['Also reads this', 'Text about it'].find(question => !answers(answerTo(question, proof)));
  return open ? `its Proof doesn't answer "${open}"` : null;
}

// Whether a call is about this checkout's repository: the setting is that repository's own.
function isHere(repo, dir) {
  const here = attempt('git', ['remote', 'get-url', 'origin'], dir)?.replace(/(?:\.git)?\/?$/, '').split(/[/:]/).slice(-2).join('/');
  return !repo || /[{}$]/.test(repo) || !here || here.toLowerCase() === repo.toLowerCase();
}

function checkProof(dir, { body, number, id, repo }) {
  const root = gatedRoot(dir);
  if (!root || !limit(root, 'require_proof') || !isHere(repo, dir)) return;
  const read = (path, query) => attempt('gh', ['api', `repos/{owner}/{repo}/${path}`, '--jq', query], dir);
  if (body === undefined) {
    const branch = number ?? attempt('git', ['symbolic-ref', '--short', '-q', 'HEAD'], dir) ?? '';
    const own = id ? `.node_id==${JSON.stringify(id)}` : `.head.ref==${JSON.stringify(branch)}`;
    const found = /^\d+$/.test(number ?? '') ? read(`pulls/${number}`, '{body}') : read('pulls?state=open&per_page=100', `map(select(${own}))[0]|select(.)|{body}`);
    if (!found) return; // no such PR, or a `gh` that cannot answer: never blocks
    body = JSON.parse(found).body ?? '';
  }
  const [, from, closed] = body.match(CLOSES) ?? [];
  const elsewhere = from && from !== '#' && !isHere(from.replace(/^https:\/\/github\.com\/|\/issues\/$|#$/g, ''), dir);
  const issue = closed ?? body.match(/\b(?:refs?|part of):?\s+#(\d+)/i)?.[1];
  const missing = unproved(body, (issue && !elsewhere && read(`issues/${issue}`, '.body // ""')) || '');
  if (missing) refuse(`This PR can't leave draft: ${missing}. ${PROOF}`);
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

const CLOSES = /\b(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?):?\s+(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/|[\w.-]+\/[\w.-]+#|#)(\d+)/i;
function checkPullRequest(body, cwd, unread = false) {
  if (!gatedRoot(cwd)) return;
  const [, repo, number] = body.match(CLOSES) ?? [];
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
// The same with every quoted text and here-document on one line, to find where a call ends.
const flat = text => '_'.repeat(text.length);
const joined = command => command
  .replace(/(<<-?\s*(['"]?)(\w+)\2[^\n]*)(\n(?:[\s\S]*?\n)?\s*)(\3\b)/g, (_, open, q, tag, text, close) => open + flat(text) + close)
  .replace(/\\\n/g, '__')
  .replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, m => m[0] + flat(m.slice(1, -1)) + m[0]);
const STARTS = String.raw`(?:^|[;&|(\n]|\bthen\b|\bdo\b|\belse\b|\btimeout\s+\S+)\s*(?:\w+=\S*\s+)*gh\s+`;
const CREATE = new RegExp(String.raw`${STARTS}(?:(?:-R|--repo)[\s=]\S+\s+)?pr\s+(?:create|new)\b`);
const API = new RegExp(String.raw`${STARTS}api\b`, 'g');
const WORD = `(?:"([^"]*)"|'([^']*)'|([^\\s;&|)"']+))`;
const word = m => m && (m[1] ?? m[2] ?? m[3]);

// Where the command opens a PR, with `gh pr create` or through REST, as a cloud session must, and that call's own text.
function creation(command) {
  const plain = unquoted(command), whole = joined(command);
  const at = (index, from, api) => {
    // A call inside a quoted `$(…)` is blanked in `whole`.
    const text = whole.slice(from - 2, from) === plain.slice(from - 2, from) ? whole : plain;
    const end = text.slice(from).search(/[;&|]|(?<!\\)\n/), to = end < 0 ? undefined : from + end;
    return { index, api, call: command.slice(index, to), plain: plain.slice(index, to) };
  };
  const pr = plain.match(CREATE);
  if (pr) return at(pr.index, pr.index + pr[0].length, false);
  const path = String.raw`\/?repos\/(?:[^\s"'/]+\/[^\s"'/]+|\$\{?\w+\}?)\/pulls`;
  return [...plain.matchAll(API)].map(m => at(m.index, m.index + m[0].length, true)).find(found =>
    (new RegExp(String.raw`\s${path}(?=\s|$)`).test(found.plain) || new RegExp(String.raw`\s(["'])${path}\1(?=\s|$)`).test(found.call)) &&
    /\s(?:-f|-F|--field|--raw-field|--input)\b/.test(found.plain) && !/(?:-X|--method)[ =]?GET\b/.test(found.plain));
}

// The PRs a command takes out of draft; one with no number or id is the branch's own.
function readying(command) {
  const plain = unquoted(command), whole = joined(command);
  const callAt = (index, from) => { const end = whole.slice(from).search(/[;&|)]|(?<!\\)\n/); return [index, end < 0 ? undefined : from + end]; };
  const found = [];
  for (const m of plain.matchAll(new RegExp(String.raw`${STARTS}(?:(?:-R|--repo)[\s=]\S+\s+)?pr\s+ready\b`, 'g'))) {
    const from = m.index + m[0].length, [, end] = callAt(m.index, from), rest = command.slice(from, end);
    if (/\s(?:--undo|--help|-h)\b/.test(rest)) continue;
    const repo = command.slice(m.index, end).match(/\s(?:-R|--repo)[\s=]["']?(?:https:\/\/github\.com\/)?([\w.-]+\/[\w.-]+)/)?.[1];
    const named = word(rest.replace(/\s(?:-R|--repo)[\s=]\S+/, '').replace(/\s\d*[<>]+\s*\S*/g, ' ').match(new RegExp(`^\\s+(?!-)${WORD}`)));
    const url = named?.match(/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/);
    if (!named || literal(named)) found.push({ index: m.index, number: url?.[2] ?? named, repo: url?.[1] ?? repo });
  }
  const path = String.raw`\/?repos\/([^\s"'/]+\/[^\s"'/]+|\$\{?\w+\}?)\/pulls\/(\d+)\/ccr\/ready_for_review`;
  for (const m of plain.matchAll(API)) {
    const span = callAt(m.index, m.index + m[0].length), call = command.slice(...span);
    const bare = plain.slice(...span).match(new RegExp(String.raw`\s()${path}(?=\s|$)`)) ?? call.match(new RegExp(String.raw`\s(["'])${path}\1(?=\s|$)`));
    if (bare) found.push({ index: m.index, number: bare[3], repo: bare[2] });
    else if (/\sgraphql\b/.test(plain.slice(...span)) && /\bmarkPullRequestReadyForReview\b/.test(call)) {
      const id = call.match(/\bPR_[\w-]+/)?.[0]; // one only the shell knows is not judged
      if (id) found.push({ index: m.index, id });
    }
  }
  return found;
}

// The body a command gives the PR it opens; undefined where only the shell knows it. `file` is what it reads the body from.
const DOCS = /^([^\n]*?)<<-?\s*(['"]?)(\w+)\2([^\n]*)\n([\s\S]*?)\n\s*\3\b/gm;
function givenBody(before, call, file, text) {
  const literalDoc = m => (m[2] || !/[$`]/.test(m[5]) ? m[5] : undefined);
  const name = file && file !== '-' ? basename(file) : undefined;
  if (name && before.includes(name)) {
    // Judged only when one plain `cat` writes it whole; made in steps, or by a script, it is the shell's to know.
    const writes = [...before.matchAll(DOCS)].filter(m => /\bcat\s*(?:>\s*\S+\s*)?$/.test(m[1]) && /(?<!>)>(?!>)/.test(m[1] + m[4]) && (m[1] + m[4]).includes(name));
    return writes.length === 1 && before.split(name).length === 2 ? literalDoc(writes[0]) : undefined;
  }
  if (text !== null) return text;
  const docs = [...call.matchAll(DOCS)];
  if (docs.length) return docs.length === 1 && !/\$\((?!\s*cat\s*$)[^()]*$/.test(docs[0][1]) ? literalDoc(docs[0]) : undefined;
  const m = call.match(/\s(?:--body[ =]|-b ?|(?:-f|-F|--field|--raw-field)[ =]body=)(?:"((?:\\[^]|[^"\\])*)"|'([^']*)')/) ??
    call.match(/\s(?:-f|-F|--field|--raw-field)[ =](?:"body=((?:\\[^]|[^"\\])*)"|'body=([^']*)')/);
  if (!m || (m[1] && /(?<!\\)[$`]/.test(m[1]))) return undefined;
  return m[2] ?? m[1].replace(/\\(["$`\\])/g, '$1');
}

const FIELD = `(?:-f|-F|--field|--raw-field)[ =]["']?`;
const readJson = text => { try { return JSON.parse(text) ?? {}; } catch { return {}; } };
// What only the shell knows is no name.
const literal = name => (name && !/[$`]/.test(name) ? name : undefined);
// The `git add`s of a command that commits, `commit -a` as the add it stands for; null when it commits nothing.
function staging(before) {
  const plain = unquoted(before), calls = [...plain.matchAll(/\bgit\s+(?:-[cC]\s+\S+\s+)*(add|commit)\b((?:\\\n|[^;&|\n])*)/g)];
  if (!calls.some(m => m[1] === 'commit')) return null;
  return calls.flatMap(m => {
    if (m[1] === 'commit') return /\s(?:-[a-z]*a[a-z]*|--all)(?=\s|$)/.test(m[2]) ? [['-u']] : [];
    const start = m.index + m[0].length - m[2].length;
    const args = before.slice(start, start + m[2].length).replace(/\\\n/g, ' ').replace(/\s\d*[<>]+\s*\S*/g, ' ');
    return [[...args.matchAll(new RegExp(WORD, 'g'))].map(word)];
  });
}

const movedTo = (before, cwd) => {
  const moved = [...before.matchAll(new RegExp(`(?:^|[;&\\n])\\s*cd\\s+${WORD}`, 'g'))].at(-1);
  return moved ? resolve(cwd, word(moved)) : cwd;
};

function hook({ tool_name: tool, tool_input: input = {}, cwd = process.cwd() }) {
  if (tool === 'Bash') {
    const command = input.command ?? '';
    for (const ready of readying(command)) checkProof(existingDir(movedTo(command.slice(0, ready.index), cwd)), ready);
    const pr = creation(command);
    if (!pr) return;
    const before = command.slice(0, pr.index);
    const dir = movedTo(before, cwd);
    const option = (names, text = pr.call) => word(text.match(new RegExp(`\\s(?:${names})${WORD}`)));
    const file = pr.api ? option(`--input[ =]|${FIELD}body=@`) : option('--body-file[ =]|-F[ =]?', command.slice(pr.index));
    const text = file && file !== '-' ? attempt('cat', [resolve(dir, file)]) : null;
    const sent = pr.api && text ? readJson(text) : {};
    const body = `${command}\n${sent.body ?? text ?? ''}`;
    // A body the shell puts together, or a file this command still writes, can't be read here, but its text may stand in the command.
    const unread = Boolean(file && text === null && (pr.api || file !== '-')) || (pr.api && new RegExp(`\\s${FIELD}body=["']?[$\`]`).test(pr.call));
    checkPullRequest(body, existingDir(dir), unread);
    if (unread && !CLOSES.test(command)) return;
    const shown = name => (pr.api && unread ? command.match(new RegExp(`"${name}"\\s*:\\s*"([^"]+)"`))?.[1] : undefined);
    const [base, head] = pr.api ? ['base', 'head'].map(name => sent[name] ?? option(`${FIELD}${name}=["']?`) ?? shown(name)) : [option('--base[ =]|-B '), option('--head[ =]|-H ')];
    checkSize(body, existingDir(dir), { base: literal(base), head: literal(head), commits: staging(before) });
    const given = givenBody(before, pr.call, file, text);
    const asJson = pr.api && /\s--input\b/.test(pr.call), json = asJson && given ? readJson(given) : {}, own = asJson ? json.body : given;
    const draft = pr.api ? json.draft === true || new RegExp(`\\s${FIELD}draft=["']?true\\b`).test(pr.call) : /\s(?:--draft(?!=false)|-[a-zA-Z]*d[a-zA-Z]*)(?=[\s)="'`]|$)/.test(pr.plain);
    const target = pr.api ? pr.call.match(/repos\/([\w.-]+\/[\w.-]+)\/pulls/)?.[1] : pr.call.match(/\s(?:-R|--repo)[\s=]["']?([\w.-]+\/[\w.-]+)/)?.[1];
    if (!draft && own !== undefined) checkProof(existingDir(dir), { body: own, repo: target });
  } else if (tool?.endsWith('update_pull_request')) {
    const { owner, repo, body } = input;
    if (input.draft === false) checkProof(cwd, { body, number: String(input.pullNumber ?? input.pull_number ?? ''), repo: owner && repo && `${owner}/${repo}` });
  } else if (tool?.endsWith('create_pull_request')) {
    checkPullRequest(input.body ?? '', cwd);
    checkSize(input.body ?? '', cwd, { base: input.base, head: input.head });
    if (input.draft !== true) checkProof(cwd, { body: input.body ?? '', repo: input.owner && input.repo && `${input.owner}/${input.repo}` });
  } else {
    const path = input.file_path ?? input.notebook_path;
    if (path) checkEdit(resolve(cwd, path));
  }
}

try {
  if (process.argv[2] === 'start') start(process.argv[3]);
  else if (process.argv[2] === 'park') park();
  else if (process.argv[2] === 'proof-form') { const root = gatedRoot(process.cwd()); if (root && limit(root, 'require_proof')) console.log(FORM); }
  else if (process.argv[2] === 'proof') checkProof(process.cwd(), { body: readFileSync(0, 'utf8') });
  else hook(JSON.parse(readFileSync(0, 'utf8')));
} catch (error) {
  console.error(`issue-gate: ${error.message}`);
  // A broken hook never blocks work; a refusal and a failed `start` do.
  process.exit(error instanceof Refused || process.argv[2] === 'start' ? 2 : 0);
}
