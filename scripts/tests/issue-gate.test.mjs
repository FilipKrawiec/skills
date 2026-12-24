import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const GATE = resolve('plugins/common/workflow/hooks/issue-gate.mjs');

// A gated repository on branch `work`, and a `gh` answering from `state`, logging its project calls.
function scratch(t, state = {}, { gated = true, limits = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'issue-gate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'repo'), bin = join(dir, 'bin'), log = join(dir, 'log');
  mkdirSync(join(repo, '.agents'), { recursive: true }); mkdirSync(bin); writeFileSync(log, '');
  const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'work');
  if (gated) writeFileSync(join(repo, '.agents/issue-gate'), limits);
  writeFileSync(join(repo, '.gitignore'), 'ignored.txt\n');
  const s = { state: 'open', board: '7 o', items: [{}], ...state };
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
const a = process.argv.slice(2), s = ${JSON.stringify(s)};
if (a[0] === 'project' && s.cardFails) process.exit(1);
else if (a[0] === 'project') require('fs').appendFileSync(${JSON.stringify(log)}, a.join(' ') + '\\n');
else if (a[0] === 'repo' && s.noGraphql) process.exit(1);
else if (a[0] === 'repo') console.log(s.board);
else if (s.fails || (a[0] === 'pr' && !s.pr)) process.exit(1);
else if (a[0] === 'pr') console.log(s.pr);
else if (a[0] === 'api' && (a[3]?.includes('{body}') || a[3]?.startsWith('.body'))) {
  const [, , kind, n] = a[1].match('^repos/([^/]+/[^/]+)/(pulls|issues)[/?]([a-z0-9]+)');
  const body = kind === 'issues' ? s.issueBody : s.bodies?.[/^[0-9]+$/.test(n) ? n : a[3].match('node_id=="(.*?)"|head.ref=="(.*?)"').slice(1).find(Boolean)];
  if (body !== undefined) console.log(kind === 'issues' ? body : JSON.stringify({ body }));
}
else if (a[0] === 'api' && a[1].endsWith('/labels')) require('fs').appendFileSync(${JSON.stringify(log)}, a.join(' ') + '\\n');
else if (a[0] === 'api' && /pulls/.test(a[1])) s.open ? console.log(JSON.stringify(s.open)) : process.exit(1);
else if (a[0] === 'api' && a[1].includes('labels=line:stopped')) s.lineFails ? process.exit(1) : console.log((s.stopped ?? []).join('\\n'));
else if (a[0] === 'api' && a.some(arg => /\\/comments/.test(arg))) console.log((s.comments?.[a.join(' ').match(/issues\\/(\\d+)/)[1]] ?? []).join('\\n'));
else if (a[0] === 'api') console.log(JSON.stringify({ state: s.state, url: s.url ?? 'https://github.com/o/r/issues/3', labels: s.labels ?? [] }));
else if (s.noGraphql) process.exit(1);
else console.log(JSON.stringify({ projectItems: s.items }));
`);
  chmodSync(join(bin, 'gh'), 0o755);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  const hook = (tool_name, tool_input) => spawnSync('node', [GATE], { cwd: repo, env, input: JSON.stringify({ tool_name, tool_input, cwd: repo }), encoding: 'utf8' });
  const start = n => spawnSync('node', [GATE, 'start', n], { cwd: repo, env, encoding: 'utf8' });
  const park = () => spawnSync('node', [GATE, 'park'], { cwd: repo, env, encoding: 'utf8' });
  const edit = (path = 'a.txt') => hook('Edit', { file_path: join(repo, path) }).status;
  const pr = command => hook('Bash', { command }).status;
  return { repo, git, hook, start, park, edit, pr, log: () => readFileSync(log, 'utf8') };
}

test('an edit on a branch with no issue is refused; `start` records the issue, moves its card and lets it through', t => {
  const s = scratch(t);
  assert.equal(s.edit(), 2);
  assert.equal(s.edit('new/dir/a.txt'), 2);
  assert.equal(s.start('12').status, 0);
  assert.equal(s.git('config', 'branch.work.issue'), '12');
  assert.match(s.log(), /item-add 7 --owner o[^]*item-edit 7 .*--value In progress/);
  assert.equal(s.edit(), 0);
});

test('an unfinished prototype goes back to To do; a finished or dropped one and other work stay where they are', t => {
  const parked = (branch, state) => {
    const s = scratch(t, state); s.git('checkout', '-q', '-b', branch); s.git('config', `branch.${branch}.issue`, '3');
    s.park(); return s.log();
  };
  assert.match(parked('proto/watch', { labels: ['prototype'] }), /item-edit 7 .*--value Todo\n$/);
  assert.equal(parked('proto/watch', { labels: ['prototype'], state: 'closed' }), '');
  assert.equal(parked('proto/watch', { labels: [] }), '');
  assert.equal(parked('feat/x', { labels: ['prototype'] }), '');
  const s = scratch(t); s.git('checkout', '-q', '-b', 'proto/new');
  assert.equal(s.start('3').status, 0);
  assert.match(s.log(), /issues\/3\/labels -f labels\[\]=prototype/);
});

test('a closed issue starts nothing', t => {
  const s = scratch(t, { state: 'closed' });
  assert.equal(s.start('12').status, 2);
  assert.equal(s.edit(), 2);
});

test('ignored files and repositories without the marker are left alone', t => {
  assert.equal(scratch(t).edit('ignored.txt'), 0);
  const open = scratch(t, {}, { gated: false });
  assert.equal(open.edit(), 0);
  assert.equal(open.pr('gh pr create --fill'), 0);
});

test('a PR whose body closes no issue is refused', t => {
  const s = scratch(t);
  assert.equal(s.pr('gh pr create --draft --fill'), 2);
  assert.equal(s.pr('git push && GH_TOKEN=x gh pr create --body "Part of #3"'), 2);
  assert.equal(s.hook('mcp__github__create_pull_request', { body: 'none' }).status, 2);
  assert.equal(s.pr('gh pr create --body "Closes #3"'), 0);
  writeFileSync(join(s.repo, 'body.md'), 'Fixes #3\n');
  assert.equal(s.pr('gh pr create --body-file body.md'), 0);
  assert.equal(s.pr('grep -r "gh pr create" .'), 0);
});

test('a PR for an issue that is not on the board is refused; an unreadable issue is not', t => {
  assert.equal(scratch(t, { items: [] }).pr('gh pr create --body "Closes #3"'), 2);
  assert.equal(scratch(t, { fails: true }).pr('gh pr create --body "Closes #3"'), 0);
});

test('`start` records the issue though the card or `gh` fails, never on the default branch or for a PR number', t => {
  for (const state of [{ cardFails: true }, { fails: true }]) {
    const s = scratch(t, state);
    assert.equal(s.start('12').status, 0);
    assert.equal(s.edit(), 0);
  }
  assert.equal(scratch(t, { url: 'https://github.com/o/r/pull/12' }).start('12').status, 2);
  const main = scratch(t);
  main.git('symbolic-ref', 'HEAD', 'refs/heads/main');
  assert.equal(main.start('12').status, 2);
});

test('a branch checked out afresh takes the issue its PR closes', t => {
  const s = scratch(t, { pr: '8' });
  assert.equal(s.edit(), 0);
  assert.equal(s.git('config', 'branch.work.issue'), '8');
});

test('the command is read as the shell would run it', t => {
  const s = scratch(t);
  for (const refused of ['gh pr new --fill', 'gh -R o/r pr create --fill', 'if true; then gh pr create --fill; fi', 'timeout 60 gh pr create --fill']) {
    assert.equal(s.pr(refused), 2, refused);
  }
  writeFileSync(join(s.repo, 'b b.md'), 'Closes #3\n');
  for (const allowed of ['gh pr comment 5 --body "usage (gh pr create) fails"', 'echo "a | gh pr create"',
    'git commit -F msg.txt && gh pr create --body-file "b b.md"', 'gh pr create --body-file "$B"',
    'gh pr create --body "Closes https://github.com/o/r/issues/3"']) {
    assert.equal(s.pr(allowed), 0, allowed);
  }
});

const open = (number, ref = `b${number}`, labels = []) => ({ number, ref, labels });

test('at max_open_prs `start` refuses new work and names the open PRs, and records nothing', t => {
  const s = scratch(t, { open: [open(1), open(2)] }, { limits: 'max_open_prs=2\n' });
  const refused = s.start('12');
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /2 PRs are open and this project's limit is 2: #1, #2/);
  assert.equal(s.edit(), 2);
  assert.equal(s.log(), '');
  assert.equal(scratch(t, { open: [open(1), open(2)], noGraphql: true }, { limits: 'max_open_prs=2\n' }).start('12').status, 2);
});

test('a bug, the PR of this branch, PRs that wait for the owner, an unreadable list and no limit all let `start` through', t => {
  const limits = 'max_open_prs=2\n', full = [open(1), open(2)];
  for (const [state, options] of [
    [{ open: full, labels: ['type:bug'] }, { limits }],
    [{ open: [open(1), open(2, 'work')] }, { limits }],
    [{ open: [open(1), open(2, 'x', ['lane:owner']), open(3, 'y', ['review:hold'])] }, { limits }],
    [{}, { limits }],
    [{ open: full }, {}],
  ]) assert.equal(scratch(t, state, options).start('12').status, 0, JSON.stringify([state, options]));
});

test('`start` refuses a feature while the line is stopped, names the bug, and records nothing', t => {
  const s = scratch(t, { stopped: ['#7 (nightly is red)', '#9 (drift)'] });
  const refused = s.start('12');
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /No new feature starts while the default branch is red: #7 \(nightly is red\), #9 \(drift\)\. Fix it before new work/);
  assert.equal(s.edit(), 2);
  assert.equal(s.log(), '');
});

test('a stopped line lets a bug, a prototype and work under way start, and stops nothing in another repository or without an answer', t => {
  const stopped = ['#7 (nightly is red)'];
  for (const [state, options, prepare] of [
    [{ stopped, labels: ['type:bug'] }],
    [{ stopped, labels: ['line:stopped'] }],
    [{ stopped }, {}, s => s.git('symbolic-ref', 'HEAD', 'refs/heads/proto/dial')],
    [{ stopped, open: [open(1, 'work')] }],
    [{ stopped }, {}, s => s.git('config', 'branch.work.issue', '12')],
    [{ stopped }, { gated: false }],
    [{ stopped, lineFails: true }],
    [{}],
  ]) {
    const s = scratch(t, state, options);
    prepare?.(s);
    assert.equal(s.start('12').status, 0, JSON.stringify([state, options]));
  }
  const other = scratch(t, { stopped });
  other.git('config', 'branch.work.issue', '11');
  assert.equal(other.start('12').status, 2, 'a branch of another issue is new work');
});

test('a prototype starts at the limit, for it opens no PR', t => {
  const s = scratch(t, { open: [open(1), open(2)] }, { limits: 'max_open_prs=2\n' });
  s.git('symbolic-ref', 'HEAD', 'refs/heads/proto/dial');
  assert.equal(s.start('12').status, 0);
  assert.equal(s.git('config', 'branch.proto/dial.issue'), '12');
});

test('a prototype is told nothing about its PR: no size to plan, no test of each criterion', t => {
  const s = scratch(t, {}, { limits: 'max_changed_lines=10\nrequire_proof=1\n' });
  s.git('symbolic-ref', 'HEAD', 'refs/heads/proto/dial');
  assert.doesNotMatch(s.start('12').stdout, /Plan its PR|Proof/);
});

// The branch adds `lines` lines to what origin/main holds.
function changed(t, lines, { limits = 'max_open_prs=4\nmax_changed_lines=10\n', committed = true } = {}) {
  const s = scratch(t, {}, { limits });
  const commit = m => s.git('-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qam', m);
  s.git('add', '-A'); commit('base');
  s.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  s.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  writeFileSync(join(s.repo, 'a.txt'), 'x\n'.repeat(lines));
  if (committed) { s.git('add', '-A'); commit('work'); }
  return s;
}

test('a PR over max_changed_lines is refused unless its body says why it cannot be split', t => {
  const big = changed(t, 11);
  const refused = big.hook('Bash', { command: 'gh pr create --body "Closes #3"' });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /changes 11 lines and this project's limit is 10/);
  assert.equal(big.hook('mcp__github__create_pull_request', { body: 'Closes #3' }).status, 2);
  assert.equal(big.pr('gh pr create --body "Closes #3\n\nSize: one generated file"'), 0);
  assert.equal(big.pr('gh pr create --body "Closes #3\nSize:"'), 2);
  assert.equal(big.pr('gh pr create --body-file "$B"'), 0);
  assert.equal(changed(t, 10).pr('gh pr create --body "Closes #3"'), 0);
  assert.equal(changed(t, 11, { limits: '' }).pr('gh pr create --body "Closes #3"'), 0);
});

test('`start` names the size limit while the work can still be split', t => {
  assert.match(scratch(t, {}, { limits: 'max_changed_lines=1500\n' }).start('12').stdout, /under 1500 changed lines/);
});

test('the size limit holds without origin/HEAD, through REST, before the commit and with a body file still to be written', t => {
  const bare = changed(t, 11);
  bare.git('symbolic-ref', '-d', 'refs/remotes/origin/HEAD');
  assert.equal(bare.pr('gh pr create --body "Closes #3"'), 2);
  const rest = 'gh api repos/o/r/pulls -f title=t -f head=work -f base=main';
  assert.equal(bare.pr(`${rest} -f body="Closes #3"`), 2);
  assert.equal(bare.pr(`n=$(gh api "repos/o/r/pulls" \\\n  -f title=t -f body="Closes #3" --jq .number)`), 2);
  writeFileSync(join(bare.repo, 'body.md'), 'Closes #3\n\nSize: one generated file\n');
  assert.equal(bare.pr(`${rest} -F body=@body.md`), 0);
  assert.equal(bare.pr("cat > new.md <<'EOF'\nCloses #3\nEOF\ngh pr create --body-file new.md"), 2);
  assert.equal(bare.pr("cat > new.md <<'EOF'\nCloses #3\nSize: generated\nEOF\ngh pr create --body-file new.md"), 0);

  const pending = changed(t, 11, { committed: false });
  assert.equal(pending.pr('git add -A && git commit -m x && git push && gh pr create --body "Closes #3"'), 2);
  assert.equal(pending.git('status', '--porcelain'), '?? a.txt');
  assert.equal(pending.pr('gh pr create --body "Closes #3"'), 0);
});

test('REST calls that open no PR are left alone; one that closes no issue is refused', t => {
  const s = scratch(t);
  for (const allowed of ['gh api "repos/o/r/pulls?state=open"', 'gh api repos/o/r/pulls', 'gh api -X GET repos/o/r/pulls -f state=open',
    'gh api repos/o/r/pulls/3 -f body=x', 'gh api repos/o/r/issues -f body="see repos/o/r/pullsx"']) assert.equal(s.pr(allowed), 0, allowed);
  assert.equal(s.pr('gh api repos/o/r/pulls -f title=t -f body=none'), 2);
});

test('the size is measured from the base and head the PR names', t => {
  const s = changed(t, 11);
  s.git('update-ref', 'refs/remotes/origin/stack', 'HEAD');
  s.git('update-ref', 'refs/heads/small', 'refs/remotes/origin/main');
  assert.equal(s.pr('gh pr create --base stack --body "Closes #3"'), 0);
  assert.equal(s.pr('gh pr create --head small --body "Closes #3"'), 0);
  assert.equal(s.hook('mcp__github__create_pull_request', { body: 'Closes #3', base: 'stack', head: 'work' }).status, 0);
  assert.equal(s.pr('gh pr create --base main --head work --body "Closes #3"'), 2);
});

test('a `Size:` label may carry markup', t => {
  const s = changed(t, 11);
  for (const line of ['**Size:** generated', '- **Size**: generated']) assert.equal(s.pr(`gh pr create --body "Closes #3\n${line}"`), 0, line);
});

test('`start` reads a limit written with spaces and warns about a line that sets none', t => {
  assert.equal(scratch(t, { open: [open(1)] }, { limits: '# ours\nmax_open_prs = 1\n' }).start('12').status, 2);
  const s = scratch(t, {}, { limits: 'max_open_prs=four\n' }).start('12');
  assert.equal(s.status, 0);
  assert.match(s.stderr, /max_open_prs=four/);
});

test('a REST call with headers, or a head only the shell knows, is held to the size limit', t => {
  const s = changed(t, 11), fields = '-f title=t -f base=main -f body="Closes #3"';
  for (const refused of [
    `gh api repos/o/r/pulls -H "Accept: application/vnd.github+json" -f head=work ${fields}`,
    `gh api --method POST -H "Accept: x" /repos/o/r/pulls -f head=work ${fields}`,
    `gh api "repos/$REPO/pulls" -f head="$(git branch --show-current)" ${fields}`,
    `gh api repos/$REPO/pulls -f head=$BRANCH ${fields}`,
    'gh pr create --head "$(git branch --show-current)" --body "Closes #3"',
    'gh pr create --body "Closes #3" && curl -H "X: y" z',
    'git checkout -b feat && gh pr create --head feat --body "Closes #3"',
  ]) assert.equal(s.pr(refused), 2, refused);
});

test('a REST body from --input or the shell is read where it can be, and never refused where it cannot', t => {
  const s = changed(t, 11), json = (name, value) => writeFileSync(join(s.repo, name), JSON.stringify(value));
  json('big.json', { body: 'Closes #3', head: 'work', base: 'main' });
  json('why.json', { body: 'Closes #3\n\nSize: generated', head: 'work', base: 'main' });
  json('none.json', { body: 'none' });
  s.git('update-ref', 'refs/remotes/origin/stack', 'HEAD');
  json('stack.json', { body: 'Closes #3', head: 'work', base: 'stack' });
  writeFileSync(join(s.repo, 'why.md'), 'Closes #3\nSize: generated\n');
  const post = 'gh api repos/o/r/pulls';
  for (const [command, status] of [['--input big.json', 2], ['--input none.json', 2], ['--input why.json', 0], ['--input stack.json', 0],
    ['-f title=t -F "body=@why.md"', 0], ['-f title=t -f body="$(cat body.md)"', 0], ['-f title=t -f body=$BODY', 0], ['--input -', 0]]) {
    assert.equal(s.pr(`${post} ${command}`), status, command);
  }
});

test('a REST call that only quotes one that opens a PR is left alone', t => {
  assert.equal(scratch(t).pr('gh api repos/o/r/issues/5/comments -f body="use gh api repos/o/r/pulls -f title=x"'), 0);
});

test('only what the command commits counts', t => {
  const s = changed(t, 11, { committed: false }); // a.txt: 11 lines, untracked
  writeFileSync(join(s.repo, 'b.txt'), 'x\n');
  const pr = '&& git push && gh pr create --body "Closes #3"';
  assert.equal(s.pr(`git add b.txt && git commit -m x ${pr}`), 0);
  assert.equal(s.pr(`git add a.txt "b.txt" && git commit -m "a message" ${pr}`), 2);
  assert.equal(s.pr(`git commit -am x ${pr}`), 0);
  s.git('add', 'a.txt');
  assert.equal(s.pr(`git commit -m x ${pr}`), 2);
});

test('`start` says so where `gh` cannot read the board', t => {
  assert.match(scratch(t, { noGraphql: true }).start('12').stderr, /card of #12 was not moved/);
  assert.equal(scratch(t, { board: '' }).start('12').stderr, '');
});

test('a JSON body closes its issue on any line', t => {
  const s = scratch(t);
  writeFileSync(join(s.repo, 'mid.json'), JSON.stringify({ body: '## What\n\nText.\n\nCloses #3\n' }));
  assert.equal(s.pr('gh api repos/o/r/pulls --input mid.json'), 0);
});

test('a base or head after a multi-line body is read', t => {
  const s = changed(t, 11);
  s.git('update-ref', 'refs/remotes/origin/stack', 'HEAD');
  s.git('update-ref', 'refs/heads/small', 'refs/remotes/origin/main');
  const doc = `"$(cat <<'EOF'\nCloses #3\n\nIt's "quoted"; and | more\nEOF\n)"`;
  for (const body of ['"Closes #3\n\nMore"', doc]) {
    for (const allowed of ['--base stack', '--head small']) assert.equal(s.pr(`gh pr create --title t --body ${body} ${allowed}`), 0, body + allowed);
    assert.equal(s.pr(`gh pr create --title t --body ${body} --base main`), 2, body);
    assert.equal(s.pr(`gh api repos/o/r/pulls -f title=t -f body=${body} -f head=work -f base=stack`), 0, body);
    assert.equal(s.pr(`gh api -X POST -f body=${body} -f head=work -f base=main repos/o/r/pulls`), 2, body);
  }
  const json = base => `gh api repos/o/r/pulls --input - <<'EOF'\n{"body":"Closes #3","head":"work","base":"${base}"}\nEOF`;
  assert.equal(s.pr(json('stack')), 0);
  assert.equal(s.pr(json('main')), 2);
});

test('git options, redirections and continued lines do not hide a commit', t => {
  const s = changed(t, 11, { committed: false }), pr = '&& gh pr create --body "Closes #3"';
  for (const commit of ['git add -A && git -c user.name=a commit -m x', 'git add -A 2>/dev/null && git commit -m x', 'git add -A >/dev/null 2>&1 && git commit -m x',
    'git add \\\n  a.txt && git commit -m x']) assert.equal(s.pr(`${commit} ${pr}`), 2, commit);
});

const CRITERIA = '## Acceptance criteria\n- [ ] A taken email is refused.\n- [x] A free email is saved.\n\n## Non-goals\n- [ ] not one\n';
const ROW = '| Taken email refused | sign-up form | `rejects a taken email` |\n';
const proof = ({ rows = ROW + ROW, reads = 'the import screen, which refuses it too', text = 'None, searched the guide for "email"' } = {}) =>
  `Closes #3\n\n## Proof\n| Criterion | Reached from | Fails without it |\n| --- | :---: | --- |\n${rows}\nAlso reads this: ${reads}\nText about it: ${text}\n\n## Notes\n| a |\n`;
const proving = (t, body, state = {}) => scratch(t, { issueBody: CRITERIA, bodies: { 5: body, work: body }, ...state }, { limits: 'require_proof=1' });

test('a PR leaves draft only when its body proves every criterion of its issue', t => {
  const why = body => { const r = proving(t, body).hook('Bash', { command: 'gh pr ready 5' }); return [r.status, r.stderr]; };
  assert.equal(why(proof())[0], 0);
  for (const [body, reason] of [
    ['Closes #3\n\n## Checks\nVerify runs the affected tests.', /no `## Proof` section/],
    [proof({ rows: ROW }), /1 of the 2 rows/],
    [proof({ rows: ROW + '| Free email saved | sign-up form | see the commit |\n' }), /empty answer: Free email saved/],
    [proof({ rows: ROW + '| Free email saved | | `saves it` |\n' }), /empty answer/],
    [proof({ reads: 'none' }), /"Also reads this"/],
    [proof({ text: '' }), /"Text about it"/],
    [proof().replace(/Also reads this.*\n/, ''), /"Also reads this"/],
    [proof().replace(/Text about it.*\n/, ''), /"Text about it"/],
    [proof({ text: 'none\n\n---\nGenerated with a tool' }), /"Text about it"/],
    [proof({ text: '<each help, guide or comment>\n\nGenerated with a tool' }), /"Text about it"/],
    ['', /no `## Proof` section/],
    [proof({ reads: '<each other caller>' }), /"Also reads this"/],
  ]) { const [status, err] = why(body); assert.equal(status, 2, body); assert.match(err, reason); }
});

test('the two questions take markup and a list, and a cell takes a `|` in code', t => {
  const body = proof({ rows: ROW + '| Free email saved | `a | b` | `saves it` |\n', reads: '\n\n- the import screen' }).replace('Text about it:', '- **Text about it:**');
  assert.equal(proving(t, body).pr('gh pr ready 5'), 0);
});

test('every way out of draft is held to the proof, and only that', t => {
  const s = proving(t, 'Closes #3', { bodies: { 4: proof(), 5: 'Closes #3', work: 'Closes #3', PR_x: 'Closes #3', PR_y: proof() } });
  for (const command of ['gh pr ready', 'gh pr ready 5 --repo o/r', 'gh pr ready work', 'gh pr ready https://github.com/o/r/pull/5', 'git push && gh pr ready 5 2>&1 | tail -1',
    'gh api -X POST repos/o/r/pulls/5/ccr/ready_for_review', `gh api graphql -f query='mutation { markPullRequestReadyForReview(input: {pullRequestId: "PR_x"}) { clientMutationId } }'`, 'gh pr ready 4 && gh pr ready 5', 'gh pr ready 5 --undo && gh pr ready 5', 'gh api -X POST repos/$REPO/pulls/5/ccr/ready_for_review', `cat > b.md <<'EOF'\nCloses #3\nEOF\ngh pr create --title t --body-file b.md`,
    'gh pr create --title t --body "Closes #3"', 'gh api repos/o/r/pulls -f title=t -f body="Closes #3" -f head=work']) assert.equal(s.pr(command), 2, command);
  for (const command of ['gh pr ready 5 --undo', 'gh pr ready "$PR"', 'grep "gh pr ready 5" .', 'gh pr view 5', 'gh pr create --draft --body "Closes #3"', 'gh pr create -d --body "Closes #3"',
    'gh api repos/o/r/pulls -f title=t -f body="Closes #3" -F draft=true',
    'url=$(gh pr create --title t --body "Closes #3" --draft)', 'gh pr create --draft=true --body "Closes #3"', 'gh pr ready --help', 'gh pr create --body "Closes #3 $(cat proof.md)"',
    'gh api repos/o/r/issues/7/comments -f body="use repos/o/r/pulls/5/ccr/ready_for_review"', `gh api graphql -f query='mutation { markPullRequestReadyForReview(input: {pullRequestId: "PR_y"}) { clientMutationId } }'`,
    `gh pr create --title t --body "$(cat <<'EOF'\n${proof()}\nEOF\n)"`]) assert.equal(s.pr(command), 0, command);
  assert.equal(s.hook('mcp__github__update_pull_request', { pullNumber: 5, draft: false }).status, 2);
  assert.equal(s.hook('mcp__github__update_pull_request', { pullNumber: 5, draft: false, body: proof() }).status, 0);
  assert.equal(s.hook('mcp__github__update_pull_request', { pullNumber: 5, title: 't' }).status, 0);
  assert.equal(s.hook('mcp__github__create_pull_request', { body: 'Closes #3', draft: true }).status, 0);
  assert.equal(s.hook('mcp__github__create_pull_request', { body: 'Closes #3' }).status, 2);
});

test('the proof is asked only where the project asks, and never where `gh` cannot answer', t => {
  assert.equal(scratch(t, { bodies: { 5: 'Closes #3' } }, { limits: 'max_open_prs=4\n' }).pr('gh pr ready 5'), 0);
  assert.equal(proving(t, 'Closes #3', { fails: true }).pr('gh pr ready 5'), 0);
  assert.equal(proving(t, proof({ rows: ROW }), { issueBody: 'No criteria listed.' }).pr('gh pr ready 5'), 0);
  assert.match(scratch(t, {}, { limits: 'require_proof=1' }).start('12').stdout, /leaves draft only with a `## Proof`[^]*\| Criterion \| Reached from \|/);
});

test('the body judged is the one the call sends, and one only the shell can build is not judged', t => {
  const s = proving(t, 'Closes #3'), doc = text => `"$(cat <<'EOF'\n${text}\nEOF\n)"`;
  const commit = `git commit -m ${doc('feat: x\n\nCloses #3')} && git push && `;
  writeFileSync(join(s.repo, 'b.md'), 'Closes #3'); writeFileSync(join(s.repo, 'p.json'), JSON.stringify({ title: 't', body: 'Closes #3', draft: true }));
  for (const command of [`${commit}gh pr create --title t --body ${doc(proof())}`, `git commit -F - <<'EOF'\nx\n\nCloses #3\nEOF\ngh pr create --title t --body '${proof()}'`,
    `${commit}gh api repos/o/r/pulls -f title=t -f head=work -f body=${doc(proof())}`, `${commit}gh api repos/o/r/pulls --input - <<'EOF'\n{"title":"t","draft":true,"body":"Closes #3"}\nEOF`,
    `${commit}gh pr create --body "$(cat proof.md)"`, 'gh api repos/o/r/pulls --input p.json',
    `cat > b.md <<'EOF'\nCloses #3\nEOF\njq -Rs '{title:"t",head:"work",body:.,draft:true}' b.md | gh api repos/o/r/pulls --input -`,
    `cat > b.md <<'EOF'\n${proof()}\nEOF\ngh pr create --title t --body-file b.md`, `cat > n.md <<'EOF'\nCloses #3\nEOF\ncat >> n.md <<'EOF'\n${proof()}\nEOF\ngh pr create --title t --body-file n.md`, `cat proof.md > b.md && gh pr create --title t --body-file b.md`, `cat > b.md <<'EOF'\n${proof()}\nEOF\ngh pr create --title t --body-file ./b.md`,
    `cat > n.md <<'EOF'\nCloses #3\nEOF\npython3 add.py n.md\ngh pr create --title t --body-file n.md`, `cat > n.md <<EOF\nCloses #3\n$(cat proof.md)\nEOF\ngh pr create --title t --body-file n.md`,
    `gh api graphql -f query='{viewer{login}}'; grep -rn markPullRequestReadyForReview .`]) assert.equal(s.pr(command), 0, command);
  for (const command of [`${commit}gh pr create --title t --body ${doc('Closes #3')}`, `gh pr create --title "Fix the audio node" --body ${doc('Closes #3')}`, 'gh pr create --title t --body-file b.md',
    `git push >> log\ncat > n.md <<'EOF'\nCloses #3\nEOF\ngh pr create --title t --body-file n.md`, `gh api repos/o/r/pulls --input - <<'EOF'\n{"title":"t","body":"Closes #3"}\nEOF`]) assert.equal(s.pr(command), 2, command);
});

test('a call that opens no PR is let through in silence', t => {
  const { status, stderr } = proving(t, '').hook('Bash', { command: 'ls' });
  assert.deepEqual([status, stderr], [0, '']);
});

test('an answer may be the paragraph under its label, or a list of links', t => {
  assert.equal(proving(t, proof({ text: '\n\n* https://example.com/guide.md' })).pr('gh pr ready 5'), 0);
  const body = proof().replace(/Also reads this: /, '**Also reads this:**\n\n').replace(/Text about it: /, '### Text about it:\n\n');
  assert.equal(proving(t, body).pr('gh pr ready 5'), 0);
  assert.equal(proving(t, 'A ```fence``` in a line\n' + body).pr('gh pr ready 5'), 0);
});

test('criteria under a bold label count; a component name and a second table are no empty answer', t => {
  const bold = { issueBody: '**Outcome:** x\n\n**Acceptance criteria**\n- [ ] A taken email is refused.\n- [ ] A free email is saved.\n\n**Non-goals:** none\n' };
  assert.equal(proving(t, proof({ rows: ROW }), bold).pr('gh pr ready 5'), 2);
  assert.equal(proving(t, proof(), bold).pr('gh pr ready 5'), 0);
  const body = proof({ rows: ROW + '| Free email saved | `<SignUpForm>` | `saves it` |\n\n```sh\n# run it\n```\n\n| Capture | Device |\n| --- | --- |\n| a | |\n' });
  assert.equal(proving(t, body).pr('gh pr ready 5'), 0);
});

test('another repository is not held to this one\'s setting, nor its issue read here', t => {
  const s = proving(t, 'Closes #3');
  s.git('remote', 'add', 'origin', 'https://github.com/o/r.git');
  assert.equal(s.pr('gh pr ready 5 -R O/R'), 2);
  assert.equal(s.pr('gh pr ready 5 --repo other/repo'), 0);
  assert.equal(s.pr('gh pr create -R other/repo --title t --body "Closes #3"'), 0);
  assert.equal(s.hook('mcp__github__update_pull_request', { owner: 'other', repo: 'repo', pullNumber: 5, draft: false }).status, 0);
  const far = proving(t, proof({ rows: ROW }).replace('Closes #3', 'Closes other/repo#3'));
  far.git('remote', 'add', 'origin', 'git@github.com:o/r.git');
  assert.equal(far.pr('gh pr ready 5'), 0);
});

test('`start` refuses an issue whose PR is open on another branch, and goes on from that branch', t => {
  const pr = { ...open(5), ref: 'theirs', body: 'Closes #12\n' };
  const s = scratch(t, { open: [pr] });
  const refused = s.start('12');
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /#5 is already open for #12.*theirs/);
  assert.equal(s.edit(), 2);
  assert.equal(scratch(t, { open: [pr], labels: ['type:bug'] }).start('12').status, 2);
  s.git('checkout', '-q', '-b', 'theirs');
  assert.equal(s.start('12').status, 0);
  assert.equal(scratch(t, { open: [{ ...pr, body: 'Closes #123, part of #12' }] }).start('12').status, 0);
});

test('`start` names a PR handed back at its present head, except to a bug, and still starts', t => {
  const pr = { ...open(5), sha: 'abc', body: 'Closes #9' };
  const comments = { 5: ['A comment', '<!-- some-queue:unfixed head=abc -->'] };
  const named = scratch(t, { open: [pr], comments }).start('12');
  assert.equal(named.status, 0);
  assert.match(named.stdout, /Handed back unfinished.*#5/);
  const quiet = state => assert.doesNotMatch(scratch(t, { open: [pr], comments, ...state }).start('12').stdout, /Handed back/);
  quiet({ open: [{ ...pr, sha: 'def' }] }); // pushed to since
  quiet({ open: [{ ...pr, draft: true }] });
  quiet({ open: [{ ...pr, labels: ['lane:owner'] }] });
  quiet({ comments: {} });
  quiet({ labels: ['type:bug'] });
});

test("the proof's form is shown only where the project asks for it", t => {
  const form = limits => { const s = scratch(t, {}, { limits }); return spawnSync('node', [GATE, 'proof-form'], { cwd: s.repo, encoding: 'utf8' }).stdout; };
  assert.equal(form(''), '');
  assert.match(form('require_proof=1'), /^## Proof\n[^]*\n\nA test that/);
});
