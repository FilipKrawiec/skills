import { spawnSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { roleLogins } from './lib/identity.mjs';

function api(repo, endpoint, options = {}) {
  const args = ['api', '--hostname', 'github.com'];
  if (options.method) args.push('-X', options.method);
  args.push(repo ? `repos/${repo}/${endpoint}` : endpoint);
  if (options.body) args.push('--input', '-');
  const result = spawnSync('gh', args, { encoding: 'utf8', input: options.body ? JSON.stringify(options.body) : undefined, maxBuffer: 4 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error((result.stderr || '').trim() || `gh api ${endpoint} failed`);
  return result.stdout ? JSON.parse(result.stdout) : null;
}
function optionalApi(repo, endpoint) { try { return api(repo, endpoint); } catch { return null; } }
function csv(values) { return values.map(value => JSON.stringify(value)).join(','); }
export function rulesetOkay(ruleset, releaseAppId) {
  const include = ruleset.conditions?.ref_name?.include || [];
  const exclude = ruleset.conditions?.ref_name?.exclude || [];
  const bypass = ruleset.bypass_actors || [];
  const ruleTypes = (ruleset.rules || []).map(rule => rule.type);
  const validApps = bypass.filter(actor => actor.actor_type === 'Integration');
  const invalidBypass = bypass.some(actor => {
    if (actor.actor_type === 'RepositoryRole' && actor.actor_id === 5) return false;
    if (actor.actor_type !== 'Integration' || actor.actor_id === 15368) return true;
    return releaseAppId != null && actor.actor_id !== releaseAppId;
  });
  return include.includes('refs/tags/v*') && include.includes('refs/tags/rc/*') && exclude.length === 0
    && validApps.length <= 1 && !invalidBypass
    && ['creation', 'update', 'deletion'].every(rule => ruleTypes.includes(rule));
}
export function validateCodeowners(contents, cfg) {
  let rules = 0, invalid = false, wildcard = false;
  for (const line of contents.split(/\r?\n/)) {
    const parts = line.replace(/#.*/, '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) continue;
    rules++;
    if (parts.length !== 2 || ![cfg.reviewer, cfg.owner].some(login => `@${login}`.toLowerCase() === parts[1].toLowerCase())) invalid = true;
    if (parts[0] === '*' && parts[1].toLowerCase() === `@${cfg.reviewer}`.toLowerCase()) wildcard = true;
  }
  return wildcard && rules > 0 && !invalid;
}
function tagRuleset(repo, releaseAppId) {
  try {
    const items = api(repo, 'rulesets?per_page=100');
    return (Array.isArray(items) ? items : []).some(item => {
      if (item.target !== 'tag' || item.enforcement !== 'active') return false;
      try { return rulesetOkay(api(repo, `rulesets/${item.id}`), releaseAppId); } catch { return false; }
    });
  } catch { return false; }
}
function identities(cfg) {
  const { owner, implementer, reviewer } = roleLogins(cfg);
  const names = [owner, implementer, reviewer];
  if (names.some(value => typeof value !== 'string' || !/^[A-Za-z0-9-]+$/.test(value)) || new Set(names.map(value => value.toLowerCase())).size !== 3) throw new Error('Configure distinct identities.implementer and identities.reviewer, and identify Owner in .github/CODEOWNERS');
  if (!Array.isArray(cfg.requiredChecks) || !cfg.requiredChecks.length || !cfg.requiredChecks.every(value => typeof value === 'string' && value.trim())) throw new Error('Configure required checks in GitHub or set github.requiredChecks when the default verify check does not apply');
}
function ownerOnly(cfg) {
  const actor = api('', 'user').login;
  if (actor?.toLowerCase() !== cfg.owner.toLowerCase()) throw new Error(`apply requires the configured owner ${cfg.owner}; authenticated actor is ${actor || 'unknown'}`);
}
function apply(cfg, base) {
  ownerOnly(cfg);
  const repo = cfg.repo;
  api(repo, '', { method: 'PATCH', body: { allow_squash_merge: true, allow_merge_commit: false, allow_rebase_merge: false, allow_auto_merge: true, delete_branch_on_merge: true } });
  api(repo, 'actions/permissions/workflow', { method: 'PUT', body: { default_workflow_permissions: 'read', can_approve_pull_request_reviews: false } });
  const releaseAppId = cfg.releaseAppId;
  if (!tagRuleset(repo, releaseAppId)) {
    const bypass_actors = [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }];
    if (releaseAppId != null) bypass_actors.push({ actor_id: releaseAppId, actor_type: 'Integration', bypass_mode: 'always' });
    api(repo, 'rulesets', { method: 'POST', body: { name: 'release tags', target: 'tag', enforcement: 'active', conditions: { ref_name: { include: ['refs/tags/v*', 'refs/tags/rc/*'], exclude: [] } }, bypass_actors, rules: ['creation', 'update', 'deletion'].map(type => ({ type })) } });
  }
  const userExists = login => { try { api(repo, `collaborators/${login}/permission`); return true; } catch { return false; } };
  const { implementer, reviewer } = roleLogins(cfg);
  if (userExists(implementer) && userExists(reviewer)) {
    for (const login of [implementer, reviewer]) api(repo, `collaborators/${login}`, { method: 'PUT', body: { permission: 'push' } });
    api(repo, `branches/${encodeURIComponent(base)}/protection`, { method: 'PUT', body: {
      required_status_checks: { strict: true, contexts: cfg.requiredChecks }, enforce_admins: false,
      required_pull_request_reviews: { required_approving_review_count: 1, require_code_owner_reviews: true, require_last_push_approval: true, dismiss_stale_reviews: true },
      restrictions: null, required_linear_history: true, allow_force_pushes: false, allow_deletions: false, required_conversation_resolution: true,
    } });
  } else console.log(`skipped: create ${implementer} and ${reviewer}, then apply again for collaborators and reviews`);
}
// 'write', 'admin', 'invited, not yet accepted' or 'none'; an admin is named so a caller can refuse it.
export function role(repo, login) {
  try {
    const permission = api(repo, `collaborators/${login}/permission`).role_name;
    if (permission === 'write' || permission === 'admin') return permission;
  } catch {}
  try {
    const invitations = api(repo, 'invitations');
    if (invitations.some(invite => invite.invitee?.login?.toLowerCase() === login.toLowerCase())) return 'invited, not yet accepted';
  } catch {}
  return 'none';
}
function protectionStatus(repo, base) { return optionalApi(repo, `branches/${encodeURIComponent(base)}/protection`); }
// A branch ruleset may be bypassed only by repository admins (role 5) or organization admins.
export function branchRulesetBypassOkay(ruleset) {
  if (!Array.isArray(ruleset?.bypass_actors)) return null; // hidden from non-admin readers
  return ruleset.bypass_actors.every(actor => (actor.actor_type === 'RepositoryRole' && actor.actor_id === 5) || actor.actor_type === 'OrganizationAdmin');
}
// Combines classic branch protection with active rulesets (rules/branches); either source may enforce a rule.
export function effectiveBranchPolicy(protection, rules) {
  rules = Array.isArray(rules) ? rules : [];
  if (!protection && !rules.length) return null;
  const pr = rules.filter(rule => rule.type === 'pull_request').map(rule => rule.parameters || {});
  const classicReviews = protection?.required_pull_request_reviews;
  const any = (classic, key) => Boolean(classic) || pr.some(parameters => parameters[key]);
  const count = Math.max(classicReviews?.required_approving_review_count ?? 0, ...pr.map(parameters => parameters.required_approving_review_count ?? 0));
  const hasReviews = Boolean(classicReviews) || pr.length > 0;
  const checks = new Set(protection?.required_status_checks?.contexts || []);
  const strictChecks = new Set(protection?.required_status_checks?.strict ? protection.required_status_checks.contexts || [] : []);
  for (const rule of rules) if (rule.type === 'required_status_checks') for (const item of rule.parameters?.required_status_checks || []) checks.add(item.context);
  for (const rule of rules) if (rule.type === 'required_status_checks' && rule.parameters?.strict_required_status_checks_policy) for (const item of rule.parameters.required_status_checks || []) strictChecks.add(item.context);
  const has = type => rules.some(rule => rule.type === type);
  return {
    reviews: hasReviews ? [count, any(classicReviews?.require_code_owner_reviews, 'require_code_owner_review'), any(classicReviews?.require_last_push_approval, 'require_last_push_approval'), any(classicReviews?.dismiss_stale_reviews, 'dismiss_stale_reviews_on_push')] : null,
    checks: [...checks].sort(),
    strictChecks: [...strictChecks].sort(),
    linearHistory: Boolean(protection?.required_linear_history?.enabled) || has('required_linear_history'),
    conversationResolution: Boolean(protection?.required_conversation_resolution?.enabled) || pr.some(parameters => parameters.required_review_thread_resolution),
    forcePushesBlocked: (protection ? protection.allow_force_pushes?.enabled === false : false) || has('non_fast_forward'),
    deletionsBlocked: (protection ? protection.allow_deletions?.enabled === false : false) || has('deletion'),
    enforceAdmins: protection ? Boolean(protection.enforce_admins?.enabled) : null,
  };
}
// What `check` reads from GitHub: one object of raw answers, so the findings below need no network.
export function safetyFacts(cfg, base) {
  const repo = cfg.repo;
  const { implementer, reviewer } = roleLogins(cfg);
  const branchRules = optionalApi(repo, `rules/branches/${encodeURIComponent(base)}?per_page=100`) || [];
  const tags = tagRuleset(repo, cfg.releaseAppId);
  const facts = { base, settings: api(repo, ''), actions: api(repo, 'actions/permissions/workflow'), tags };
  facts.ownerRole = 'none';
  try { facts.ownerRole = api(repo, `collaborators/${cfg.owner}/permission`).role_name; } catch {}
  facts.roles = Object.fromEntries([implementer, reviewer].map(login => [login, role(repo, login)]));
  facts.rulesets = [...new Set(branchRules.map(rule => rule.ruleset_id).filter(Number.isSafeInteger))].map(id => ({ id, ruleset: optionalApi(repo, `rulesets/${id}`) }));
  facts.policy = effectiveBranchPolicy(protectionStatus(repo, base), branchRules);
  facts.secrets = optionalApi(repo, 'actions/secrets')?.total_count;
  facts.environments = (optionalApi(repo, 'environments')?.environments || []).map(environment => {
    const ownerReview = (environment.protection_rules || []).some(rule => rule.type === 'required_reviewers' && rule.reviewers?.some(person => person.type === 'User' && person.reviewer?.login?.toLowerCase() === cfg.owner.toLowerCase()));
    const deploymentPolicy = environment.deployment_branch_policy;
    const custom = !ownerReview && deploymentPolicy?.custom_branch_policies === true;
    return { name: environment.name, ownerReview, deploymentPolicy, branchPolicies: custom ? optionalApi(repo, `environments/${encodeURIComponent(environment.name)}/deployment-branch-policies`)?.branch_policies || [] : null };
  });
  facts.codeownerErrors = optionalApi(repo, `codeowners/errors?ref=${encodeURIComponent(base)}`);
  facts.codeowners = '';
  for (const path of ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS']) {
    try { facts.codeowners = Buffer.from(api(repo, `contents/${path}?ref=${encodeURIComponent(base)}`).content, 'base64').toString('utf8'); break; } catch {}
  }
  return facts;
}
// Every safety check as { name, actual, expected, ok, fix }, in the order `check` prints them. Pure: the facts are read elsewhere.
export function safetyFindings(facts, cfg) {
  const { base, settings, actions, policy } = facts;
  const { implementer, reviewer } = roleLogins(cfg);
  const applyFix = 'run `workflow safety apply` as the owner';
  const findings = [];
  const compare = (name, actual, expected, fix = applyFix) => findings.push({ name, actual, expected, ok: actual === expected, fix });
  const checks = [...cfg.requiredChecks].sort().join(',');
  compare('merge methods', csv([settings.allow_squash_merge, settings.allow_merge_commit, settings.allow_rebase_merge, settings.allow_auto_merge, settings.delete_branch_on_merge]), 'true,false,false,true,true');
  compare('actions token', csv([actions.default_workflow_permissions, actions.can_approve_pull_request_reviews]), '"read",false');
  compare('release tag ruleset for v* and rc/*', facts.tags ? 'yes' : 'no', 'yes');
  compare(`${cfg.owner} role`, facts.ownerRole, 'admin', 'make the owner an admin of the repository');
  for (const login of [implementer, reviewer]) compare(`${login} role`, facts.roles[login], 'write', `create ${login}, invite it with write access and accept the invitation, then apply`);
  for (const { id, ruleset } of facts.rulesets) compare(`${base} ruleset ${ruleset?.name || id} bypass`, ({ true: 'admins only', false: 'non-admin bypass', null: 'unknown' })[branchRulesetBypassOkay(ruleset)], 'admins only', 'limit the ruleset bypass to repository or organization admins');
  compare(`${base} reviews`, policy?.reviews ? csv(policy.reviews) : 'missing', '1,true,true,true');
  compare(`${base} status checks`, (policy?.checks || []).join(','), checks);
  compare(`${base} up-to-date status checks`, (policy?.strictChecks || []).filter(name => cfg.requiredChecks.includes(name)).sort().join(','), checks);
  compare(`${base} history and threads`, policy ? csv([policy.linearHistory, policy.conversationResolution]) : 'missing', 'true,true');
  compare(`${base} force pushes and deletions blocked`, policy ? csv([policy.forcePushesBlocked, policy.deletionsBlocked]) : 'missing', 'true,true');
  if (policy?.enforceAdmins !== null) compare(`${base} admins excluded`, String(policy?.enforceAdmins ?? 'missing'), 'false');
  compare('repository secrets', String(facts.secrets ?? 'unavailable'), '0', 'delete the repository secrets');
  for (const environment of facts.environments) {
    const name = `environment ${environment.name}`;
    const fix = 'require the owner as a reviewer of the environment, or limit its deployments to the default branch and release tags';
    if (environment.ownerReview) { compare(name, 'safe', 'safe', fix); continue; }
    if (environment.deploymentPolicy?.custom_branch_policies !== true) { compare(name, `deploys from ${environment.deploymentPolicy ? 'protected branches' : 'any branch'} without owner review`, 'safe', fix); continue; }
    const other = environment.branchPolicies.filter(rule => !((rule.type === 'branch' && rule.name === base) || (rule.type === 'tag' && (/^v[^/]*$/.test(rule.name) || /^rc\/[^/]*$/.test(rule.name)) && !rule.name.includes('**'))));
    const tagCount = environment.branchPolicies.filter(rule => rule.type === 'tag').length;
    const safe = other.length === 0 && (tagCount === 0 || facts.tags);
    compare(name, safe ? 'safe' : `deploys from ${other.map(rule => rule.name).join(',') || 'release tags without the ruleset'} without owner review`, 'safe', fix);
  }
  compare('CODEOWNERS syntax', facts.codeownerErrors ? String(facts.codeownerErrors.errors?.length ?? 'unavailable') : 'unavailable', '0', 'fix the CODEOWNERS syntax errors');
  compare('Every CODEOWNERS rule has one recognized owner', validateCodeowners(facts.codeowners, cfg) ? 'yes' : 'no', 'yes', 'give every CODEOWNERS rule exactly the Reviewer or the owner, and `*` to the Reviewer');
  return findings;
}
function check(cfg, base) {
  let drift = false;
  for (const finding of safetyFindings(safetyFacts(cfg, base), cfg)) {
    if (finding.ok) console.log(`ok     ${finding.name}`);
    else { console.log(`DRIFT  ${finding.name}: is '${finding.actual}', want '${finding.expected}'`); drift = true; }
  }
  return drift ? 1 : 0;
}
export function safetyCommand(args, lanes) {
  const [mode, ...rest] = args;
  if (!['check', 'apply'].includes(mode) || rest.length) throw new Error('Usage: workflow safety <check|apply>');
  if (!lanes.repo || !lanes.owner || !roleLogins(lanes).implementer || !lanes.reviewer) throw new Error('Set origin, identities.implementer, identities.reviewer and identities.owner');
  if (lanes.releaseAppId != null && (!Number.isSafeInteger(lanes.releaseAppId) || lanes.releaseAppId < 1 || lanes.releaseAppId === 15368)) throw new Error('github.releaseAppId must be a valid non-GitHub-Actions integration id');
  identities(lanes);
  const base = lanes.base || api(lanes.repo, '').default_branch;
  if (mode === 'apply') apply(lanes, base);
  return check(lanes, base);
}
