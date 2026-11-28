#!/usr/bin/env node
// PreToolUse guard: in a repository with .agents/config.json on its base ref, commits and pushes go through the workflow CLI,
// which authors as the implementer and checks scope; plain git would act as the host's Git user.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { isCloudSession } from './lib/identity.mjs';

const GLOBAL_OPTIONS_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env']);

// With a cwd, follows `cd <dir>` and `git -C <dir>` and blocks only where the target checkout is governed;
// a target it cannot resolve (a shell variable, `-`, a directory that does not exist) is judged by the directory it last knew.
// A Claude cloud session commits and pushes as the session's own account, which is the identity delivery needs, so plain git is allowed there.
export function blockedGitSubcommand(command, cwd = null, isGoverned = governed, env = process.env) {
  if (isCloudSession(env)) return null;
  let dir = cwd;
  const target = (from, path) => {
    if (path.includes('$') || path === '-') return from;
    const next = resolve(from, path.replace(/^~(?=\/|$)/, homedir()));
    return existsSync(next) && statSync(next).isDirectory() ? next : from;
  };
  for (const segment of String(command).split(/&&|\|\||[;|\n&()]/)) {
    const words = [...segment.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(match => match[1] ?? match[2] ?? match[3]);
    if (dir && words[0] === 'cd') {
      const path = words.slice(1).find(word => !['-P', '-L', '-e', '-@', '--'].includes(word));
      dir = path === undefined ? homedir() : target(dir, path);
      continue;
    }
    let i = 0;
    while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i])) i++;
    if (['env', 'command', 'exec', 'sudo'].includes(words[i])) i++;
    while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i])) i++;
    if (!/(^|\/)git$/.test(words[i] || '')) continue;
    i++;
    let gitDir = dir;
    while (i < words.length && words[i].startsWith('-')) {
      if (words[i] === '-C' && gitDir && words[i + 1]) gitDir = target(gitDir, words[i + 1]);
      i += GLOBAL_OPTIONS_WITH_VALUE.has(words[i]) ? 2 : 1;
    }
    let subcommand = null;
    if (['commit', 'push'].includes(words[i])) subcommand = words[i];
    // A merge may stop before committing; the CLI's commit then records it as the implementer.
    if (words[i] === 'merge' && !words.slice(i + 1).some(word => ['--no-commit', '--abort', '--quit', '--squash', '--ff-only'].includes(word))) subcommand = 'merge';
    if (subcommand && (!gitDir || isGoverned(gitDir))) return subcommand;
  }
  return null;
}

// Governed once the default branch holds .agents/config.json, read from the base ref as `core.config` does:
// a repository whose base has no config yet (the bootstrap branch) is not governed.
function governed(cwd) {
  const git = (...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  const top = git('rev-parse', '--show-toplevel');
  if (top.status !== 0) return false;
  const base = git('symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD');
  if (base.status !== 0) return false;
  const found = git('ls-tree', '--name-only', base.stdout.trim(), '--', ':(top).agents/config.json');
  return found.status === 0 && found.stdout.trim() !== '';
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  let input = {};
  try { input = JSON.parse(readFileSync(0, 'utf8')); } catch { process.exit(0); }
  const subcommand = blockedGitSubcommand(input?.tool_input?.command || '', input?.cwd || process.cwd());
  if (!subcommand) process.exit(0);
  const cli = join(dirname(fileURLToPath(import.meta.url)), 'workflow.mjs');
  const commit = `node ${cli} commit --message "<conventional message>" -- <paths>`;
  const usage = { commit, push: `node ${cli} push`, merge: `git merge --no-ff --no-commit <base>, resolve any conflicts, then ${commit}` }[subcommand];
  process.stderr.write(`Plain git ${subcommand} is blocked here: it would act as this host's Git user. Use the deliver skill: ${usage}\n`);
  process.exit(2);
}
