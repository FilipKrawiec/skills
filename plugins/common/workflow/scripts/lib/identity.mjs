import { cleanEnvironment, jsonCommand, run } from './core.mjs';

// The one home of the delivery identity: who writes as the implementer role, with which commit identity and push
// credential, and whose marker comments drive trusts. Every consumer asks here; only config parsing reads
// `lanes.implementer` directly.
const loginPattern = /^[A-Za-z0-9-]+$/;
const lower = login => login.toLowerCase();

// The three trusted roles as configured.
export const roleLogins = lanes => ({ owner: lanes.owner, implementer: lanes.implementer, reviewer: lanes.reviewer });

// A Claude cloud session sets CLAUDE_CODE_REMOTE=true (the host's remote-session signal); nothing else marks one.
export const isCloudSession = (env = process.env) => env.CLAUDE_CODE_REMOTE === 'true';

// The account behind the session's own (proxied) credential, asked once per process through plain `gh`.
let sessionAccountCache;
function sessionAccount() {
  sessionAccountCache ??= jsonCommand('gh', ['api', 'user']);
  return sessionAccountCache;
}
function cloudAccount(lanes, account) {
  const { login, id } = account();
  if (typeof login !== 'string' || !loginPattern.test(login)) throw new Error('Cannot resolve the cloud session GitHub account');
  if (lanes.reviewer && lower(login) === lower(lanes.reviewer)) throw new Error('The cloud session account is the Reviewer; delivery must not run as the Reviewer');
  return { login, id };
}

// The logins whose marker comments (usage, session log, risk assessment) count as drive's own, lower-cased: the configured
// implementer plus, in a cloud session, the session account (which may be the owner); never the Reviewer.
export function deliveryWriters(lanes, { env = process.env, account = sessionAccount } = {}) {
  const logins = [lanes.implementer];
  if (isCloudSession(env)) { try { logins.push(cloudAccount(lanes, account).login); } catch { /* an unresolvable session account adds no writer */ } }
  return new Set(logins.filter(Boolean).map(lower).filter(login => login !== lower(lanes.reviewer || '')));
}

// A reader's `writers`: one login or a set of them. No writers means no filter.
export function writerSet(writers) {
  if (writers == null) return null;
  const logins = (typeof writers === 'string' ? [writers] : [...writers]).filter(Boolean).map(lower);
  return logins.length ? new Set(logins) : null;
}
// Whether a comment or review author is one of the writers; with no writers every author passes.
export const isWriter = (writers, login) => !writers || writers.has(login?.toLowerCase());

function credential(root, login, label) {
  const env = cleanEnvironment();
  const token = run('gh', ['auth', 'token', '--hostname', 'github.com', '--user', login], { cwd: root, env });
  if (!token || /\s/.test(token)) throw new Error(`No usable ${label} credential`);
  return { token, env };
}

// The Mac adapter: the implementer's own gh account commits and pushes.
const mac = { name: 'mac', label: 'implementer', credentialLogin: lanes => lanes.implementer, commitLogin: lanes => lanes.implementer, assertAuthority() {} };
// The owner-bootstrap adapter: a first-config push borrows the configured owner's credential, which must be a repository admin.
const ownerBootstrap = {
  name: 'owner-bootstrap',
  label: 'configured owner',
  credentialLogin: lanes => lanes.owner,
  // The bootstrap commit is the owner's own, so it reads no implementer (bot) credential.
  commitLogin: lanes => lanes.owner,
  assertAuthority(root, repo, actor, env) {
    const permission = jsonCommand('gh', ['api', '--hostname', 'github.com', `repos/${repo}/collaborators/${encodeURIComponent(actor)}/permission`], { cwd: root, env }).role_name;
    if (permission !== 'admin') throw new Error('Owner bootstrap requires an authenticated repository admin');
  },
};

function noreply(login, id) {
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('Cannot resolve the implementer GitHub account');
  const email = `${id}+${login}@users.noreply.github.com`;
  return { GIT_AUTHOR_NAME: login, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: login, GIT_COMMITTER_EMAIL: email };
}

// The cloud adapter: the session's own account commits and pushes through its own credential path (no token is read, no Mac push isolation).
function cloudWriter(lanes, env, account) {
  const { login, id } = cloudAccount(lanes, account);
  return {
    login,
    adapter: 'cloud',
    credentialLogin: login,
    commitEnv: () => noreply(login, id),
    pushCredential: () => ({ token: null, actor: login, env: { ...env } }),
    assertAuthority() {},
    assertAuthenticated(actor) {
      if (typeof actor !== 'string' || lower(actor) !== lower(login) || lower(actor) === lower(lanes.reviewer || '')) throw new Error(`Authenticated as ${actor || 'unknown'}; workflow writes in a cloud session require the session account ${login}`);
    },
  };
}

// The implementer role: `login`, the commit environment and the push credential for the adapter in use.
export function writer(lanes, { ownerBootstrap: bootstrap = false, env = process.env, account = sessionAccount } = {}) {
  if (!bootstrap && isCloudSession(env)) return cloudWriter(lanes, env, account);
  const adapter = bootstrap ? ownerBootstrap : mac;
  const credentialLogin = adapter.credentialLogin(lanes);
  return {
    login: lanes.implementer,
    adapter: adapter.name,
    credentialLogin,
    // Commits carry the adapter's GitHub identity (the implementer's; the owner's for a bootstrap), never the machine's Git user, so the owner can approve them.
    commitEnv(root) {
      const login = adapter.commitLogin(lanes);
      if (typeof login !== 'string' || !loginPattern.test(login)) throw new Error(`Configure identities.${bootstrap ? 'owner' : 'implementer'} before committing`);
      const { token, env } = credential(root, login, adapter.label);
      return noreply(login, jsonCommand('gh', ['api', '--hostname', 'github.com', `users/${login}`], { cwd: root, env: { ...env, GH_TOKEN: token } }).id);
    },
    // The token to push with and the account it authenticates as, which must be the authorized one and never the Reviewer.
    pushCredential(root) {
      const { token, env } = credential(root, credentialLogin, adapter.label);
      const actor = jsonCommand('gh', ['api', '--hostname', 'github.com', 'user'], { cwd: root, env: { ...env, GH_TOKEN: token } }).login;
      if (typeof actor !== 'string' || actor.toLowerCase() !== credentialLogin.toLowerCase() || (!bootstrap && actor.toLowerCase() === lanes.reviewer.toLowerCase())) throw new Error(`Authenticated actor does not match the authorized ${bootstrap ? 'owner' : 'implementer'}`);
      return { token, actor, env };
    },
    assertAuthority: (root, repo, actor, env) => adapter.assertAuthority(root, repo, actor, env),
    // A workflow write must run as the implementer.
    assertAuthenticated(actor) {
      if (!lanes.implementer || actor?.toLowerCase() !== lanes.implementer.toLowerCase()) throw new Error(`Authenticated as ${actor || 'unknown'}; workflow writes require ${lanes.implementer || 'a configured implementer'}`);
    },
  };
}
