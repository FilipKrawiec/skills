#!/usr/bin/env bash
# Usage: check-protection.sh OWNER/REPO [BRANCH]. Reads classic branch protection and rulesets; a rule enforced by either counts.
# Prints `protected` when the default branch requires the status check VERIFY_CHECK (default verify): GitHub enforces the gate.
# Prints `fallback` otherwise: the committed pre-push hook is the gate. Both exit 0; exit 2 when the answer cannot be judged.
set -uo pipefail
R=${1:?usage: check-protection.sh OWNER/REPO [BRANCH]}
B=${2:-$(gh repo view "$R" --json defaultBranchRef --jq .defaultBranchRef.name)} || exit 2
classic=$(gh api "repos/$R/branches/$B/protection" 2>/dev/null) || classic='{}'
rules=$(gh api "repos/$R/rules/branches/$B" 2>/dev/null) || rules='[]'
jq -rn --argjson c "$classic" --argjson r "$rules" --arg v "${VERIFY_CHECK:-verify}" '
  (([$c.required_status_checks // {} | ((.contexts // []) + [(.checks // [])[]?.context])[]]
    + [$r[]? | select(.type == "required_status_checks") | .parameters.required_status_checks[]?.context]) | index($v)) != null
  | if . then "protected: GitHub requires the " + $v + " check" else "fallback: no required " + $v + " check; the pre-push hook is the gate, not the server" end' || exit 2
