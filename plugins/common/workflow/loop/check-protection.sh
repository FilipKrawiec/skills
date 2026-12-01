#!/usr/bin/env bash
# Usage: check-protection.sh OWNER/REPO [BRANCH]. Reads classic branch protection and rulesets; a setting enforced by either counts.
# REVIEWER_LOGIN: when set, code-owner review must be required and that login listed in CODEOWNERS; when unset, any required approval passes.
# VERIFY_CHECK: the required status check (default verify). Exits 1 when any setting is missing.
# Prints `protected` (GitHub enforces the gate) or `fallback` (the plan has no branch protection, HTTP 403: the loop enforces the gate, not the server) first; both pass.
set -uo pipefail
R=${1:?usage: check-protection.sh OWNER/REPO [BRANCH]}
B=${2:-$(gh repo view "$R" --json defaultBranchRef --jq .defaultBranchRef.name)} || exit 2
classic=$(gh api "repos/$R/branches/$B/protection" 2>&1) || { grep -q 'Upgrade to GitHub Pro' <<<"$classic" && { echo 'fallback: branch protection is unavailable on this plan; the loop enforces the gate, not the server'; exit 0; }; classic='{}'; }
rules=$(gh api "repos/$R/rules/branches/$B" 2>/dev/null) || rules='[]'
owners=$(for f in .github/CODEOWNERS CODEOWNERS docs/CODEOWNERS; do gh api "repos/$R/contents/$f" --jq .content 2>/dev/null | base64 -d 2>/dev/null && break; done)
out=$(jq -rn --argjson c "$classic" --argjson r "$rules" --arg co "$owners" --arg rl "${REVIEWER_LOGIN:-}" --arg v "${VERIFY_CHECK:-verify}" '
  ($c.required_pull_request_reviews // {}) as $p
  | [$r[]? | select(.type == "pull_request") | .parameters] as $rp
  | def any_of(f; g): ($p | f) or ([$rp[] | g] | any);
  def line($ok; $name): (if $ok then "ok      " else "MISSING " end) + $name;
  ($rl == "" or ($co | test("(^|\\s)@" + $rl + "(\\s|$)"; "i"))) as $listed
  | line((($p.required_approving_review_count // 0) >= 1 or ([$rp[] | (.required_approving_review_count // 0) >= 1] | any))
      and ($rl == "" or (any_of(.require_code_owner_reviews // false; .require_code_owner_review // false) and $listed));
      "Reviewer-bot code-owner approval required" + (if $rl == "" then " (any approving review; REVIEWER_LOGIN unset)" else " (" + $rl + " in CODEOWNERS)" end)),
    line(any_of(.dismiss_stale_reviews // false; .dismiss_stale_reviews_on_push // false); "stale approvals dismissed"),
    line(any_of(.require_last_push_approval // false; .require_last_push_approval // false); "approval of the latest push required"),
    line((([$c.required_status_checks // {} | ((.contexts // []) + [(.checks // [])[]?.context])[]]
        + [$r[]? | select(.type == "required_status_checks") | .parameters.required_status_checks[]?.context]) | index($v)) != null;
      "required check " + $v)') || exit 2
[ "$(wc -l <<<"$out")" -eq 4 ] || exit 2 # fail closed: all four settings must have been judged
echo protected; echo "$out"; ! grep -q '^MISSING' <<<"$out"
