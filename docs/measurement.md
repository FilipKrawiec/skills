# Delivery measurement

Four numbers measure delivery from GitHub data alone: first-pass approval rate, rounds per PR, cost per merged PR and fix PRs within 7 days. They need `gh`, `jq` and no bench or A/B run. Epic [#870](https://github.com/FilipKrawiec/skills/issues/870) criterion 10 requires them (it absorbs #843).

## Scorecard

`plugins/common/workflow/loop/scorecard.mjs` prints these numbers for a window, with the ones a delivery needs beside them to show that speed did not cost stability: merges a day, time from a PR's opening to its merge, bugs opened and how many name a PR merged in the 7 days before, and for each scheduled workflow its failed runs and the hours it stood red. It reads the REST API only, so a workflow's own token can run it:

```bash
REPO=OWNER/REPO DAYS=7 node plugins/common/workflow/loop/scorecard.mjs
```

`TO` (an ISO time) ends the window, `BUG_LABEL` names the label of a reported fault (`type:bug`). It reads verdicts from PR comments, not from review bodies, so use the queries below for PRs older than the loop. A project runs it on a schedule and keeps the output where its people look; compare a week with the weeks before it, and judge a change to the workflow by the number it was meant to move.

## Inputs the queries read

| Signal | Where it lives | Written by |
| --- | --- | --- |
| Review round | A review body or PR comment whose first line is `<!-- agent-review sha=SHA round=N verdict=ready\|fixes\|... -->` (`drive`, until November) or `<!-- loop:verdict head=SHA approved\|changes -->` (`just loop`) | the Reviewer |
| Cost | A PR comment `cost: <usd or unreported>`, then for a JSON result a `tokens: input N, output N, cache-read N, cache-write N` line, plus `<!-- loop:cost ROLE -->` (`just loop`, from the session's `--output-format json` result); older PRs carry `<!-- workflow:usage {"entries":[{"cost":N,...}]} -->` | the loop, per session |
| Fix PR | A merged PR whose title starts `fix` or `revert` (Conventional Commit type) | the author |

A round is one reviewed head: several verdicts on one SHA count once, the latest wins. A PR is **approved on the first pass** when it has exactly one reviewed head and its verdict is `ready` or `approved`.

## Setup

Set the repository, an inclusive date window and an optional PR filter, then fetch once. `SEL` is a `jq` condition on a PR (`true` keeps every PR merged in the window). `gh pr list --search` returns at most 1000 PRs, so split a larger window. The fetch also reads the 7 days before `FROM`, which the fix query needs.

```bash
REPO=FilipKrawiec/skills FROM=2026-11-01 TO=2026-11-30 SEL=true
PRIOR=$(date -u -d "$FROM -7 days" +%F 2>/dev/null || date -u -v-7d -jf %F "$FROM" +%F)
gh pr list -R "$REPO" --state merged --search "merged:$PRIOR..$TO" --limit 1000 \
  --json number,title,body,mergedAt,reviews,comments > all.json
jq --arg from "${FROM}T00:00:00Z" "[.[] | select(.mergedAt >= \$from and ($SEL))]" all.json > prs.json
```

## 1. First-pass approval rate

```bash
jq -r '
def verdicts: [(.reviews[]?, .comments[]?) | .body | scan("<!-- (?:agent-review sha=|loop:verdict head=)(\\w+) (?:round=\\d+ verdict=)?([a-z]+)")] | group_by(.[0]) | map(.[-1][1]);
def ok: . == "ready" or . == "approved";
[.[] | verdicts] as $v
| ([$v[] | select(length == 1 and (.[0] | ok))] | length) as $first
| "merged PRs \($v|length), with a verdict \([$v[]|select(length>0)]|length), approved on the first pass \($first) = \(100*$first/([$v|length,1]|max)|round)%"
' prs.json
```

## 2. Rounds per PR

```bash
jq -r '
def verdicts: [(.reviews[]?, .comments[]?) | .body | scan("<!-- (?:agent-review sha=|loop:verdict head=)(\\w+) (?:round=\\d+ verdict=)?([a-z]+)")] | group_by(.[0]) | map(.[-1][1]);
[.[] | verdicts | length | select(. > 0)] as $n
| "PRs with a review \($n|length), rounds per PR: mean \((($n|add // 0)/([$n|length,1]|max))*100|round/100), max \($n|max // 0), distribution \($n|group_by(.)|map("\(.[0]) round(s): \(length)")|join(", "))"
' prs.json
```

## 3. Cost per merged PR

Sums every `cost: N` line and every `workflow:usage` entry on the PR. `cost: unreported` adds nothing and is counted, so a total never hides a missing figure.

```bash
jq -r '
def usd: [.comments[]?.body | scan("(?m)^cost: ([0-9]+(?:\\.[0-9]+)?)\\s*$") | .[0] | tonumber];
def legacy: [.comments[]?.body | scan("<!-- workflow:usage (\\{.*?\\}) -->") | .[0] | fromjson | .entries[]?.cost // 0];
def unrep: [.comments[]?.body | scan("(?m)^cost: unreported\\s*$")] | length;
[.[] | {c: ((usd + legacy) | add // 0), n: (usd + legacy | length), u: unrep}] as $p
| ([$p[].c] | add // 0) as $t | ([$p[] | select(.n > 0)] | length) as $k
| "merged PRs \($p|length); with a reported cost \($k); cost: unreported comments \([$p[].u]|add // 0); total $\($t*100|round/100); per merged PR $\(if ($p|length) > 0 then $t/($p|length)*100|round/100 else "n/a" end); per merged PR that reports a cost $\(if $k > 0 then $t/$k*100|round/100 else "n/a" end)"
' prs.json
```

## 4. Fix PRs within 7 days

A fix PR is a merged `fix` or `revert` PR. It counts as a quick fix when its title or body names (`#N`) a non-fix PR merged in the 7 days before it. This replaces the old `bugs` command's issue count with a PR count, so it needs no `type:bug` label. The query also prints the plain fix share of merges.

```bash
jq -r --arg from "${FROM}T00:00:00Z" --argjson sel "$(jq -c "[.[]|select($SEL)|.number]" all.json)" '
def fix: .title | test("^(fix|revert)(\\(.*\\))?!?:");
def at: .mergedAt | fromdateiso8601;
(map({key: (.number|tostring), value: .}) | from_entries) as $by
| [.[] | select(.mergedAt >= $from and (.number | IN($sel[])))] as $in
| [$in[] | select(fix)] as $fixes
| [$fixes[] | . as $f | [(.title + " " + (.body // "")) | scan("#(\\d+)") | .[0] | select(. != ($f.number|tostring)) | $by[.] | select(. != null and (fix | not) and at <= ($f|at) and ($f|at) - at <= 604800)] | select(length > 0)] as $quick
| "merged \($in|length); fix PRs \($fixes|length) = \(100*($fixes|length)/([$in|length,1]|max)|round)%; fix PRs naming a PR merged in the 7 days before them: \($quick|length) = \(100*($quick|length)/([$in|length,1]|max)|round)% of merged PRs"
' all.json
```

## Output on FilipKrawiec/skills

Run on 2026-12-01 with `REPO=FilipKrawiec/skills SEL=true`. Window `2026-11-01..2026-11-30` (the November baseline):

```text
merged PRs 292, with a verdict 291, approved on the first pass 138 = 47%
PRs with a review 291, rounds per PR: mean 1.68, max 6, distribution 1 round(s): 156, 2 round(s): 88, 3 round(s): 33, 4 round(s): 12, 5 round(s): 1, 6 round(s): 1
merged PRs 292; with a reported cost 133; cost: unreported comments 0; total $210.45; per merged PR $0.72; per merged PR that reports a cost $1.58
merged 292; fix PRs 142 = 49%; fix PRs naming a PR merged in the 7 days before them: 13 = 4% of merged PRs
```

Window `2026-12-01..2026-12-01` (the first loop-era PRs, with `cost: unreported` comments):

```text
merged PRs 2, with a verdict 2, approved on the first pass 0 = 0%
PRs with a review 2, rounds per PR: mean 2.5, max 3, distribution 2 round(s): 1, 3 round(s): 1
merged PRs 2; with a reported cost 2; cost: unreported comments 2; total $3.41; per merged PR $1.71; per merged PR that reports a cost $1.71
merged 2; fix PRs 0 = 0%; fix PRs naming a PR merged in the 7 days before them: 0 = 0% of merged PRs
```

## Baseline

| Baseline | Window and filter | First pass | Rounds per PR | Cost per merged PR | Fix PRs |
| --- | --- | --- | --- | --- | --- |
| November, FilipKrawiec/skills | `FROM=2026-11-01 TO=2026-11-30 SEL=true` | 47% (138 of 292) | 1.68 | $0.72 over all PRs ($1.58 over the 133 that report) | 142 of 292 = 49%; 13 name a PR from the prior 7 days (4%) |
| stagely-pro #1611 | `REPO=FilipKrawiec/stagely-pro FROM=2026-11-14 TO=2026-11-17 SEL='.number\|IN(1624,1625,1626,1629,1632,1634,1635,1636,1638)'` (the nine PRs its outcome review cites) | 56% (5 of 9) | 1.33 | $0.51 over all PRs ($0.76 over the 6 that report) | 2 of 9 = 22%; 0 name a PR from the prior 7 days |

stagely-pro #1611 output:

```text
merged PRs 9, with a verdict 9, approved on the first pass 5 = 56%
PRs with a review 9, rounds per PR: mean 1.33, max 2, distribution 1 round(s): 6, 2 round(s): 3
merged PRs 9; with a reported cost 6; cost: unreported comments 0; total $4.58; per merged PR $0.51; per merged PR that reports a cost $0.76
merged 9; fix PRs 2 = 22%; fix PRs naming a PR merged in the 7 days before them: 0 = 0% of merged PRs
```

Why the figures differ from the epic text:

- The epic's 47% is the November figure and the November command reproduces it exactly. #1611 gives 56% because it is nine PRs of one epic, not a month; the epic never quoted a #1611 first-pass rate.
- The epic's "142 fixes" is the November fix count and also reproduces (142 of 292 merged PRs). Its "254 of 291 PRs changed the workflow CLI" is a path query, not one of the four numbers, and is not reproduced here.
- Costs are lower bounds. `drive` recorded `workflow:usage` entries with `cost` 0 or null for sessions that did not report, so November's $0.72 understates real spend. From the loop onward a `cost: unreported` comment marks each missing figure.

## Comparing the first product epic after #870

Run the same four commands on the product repository, with the same window shape: `SEL` is the epic's PR numbers and `FROM` and `TO` are the dates of its first and last merge. Lookup of the numbers:

```bash
REPO=OWNER/REPO EPIC=N
NUMS=$(for i in $(gh api repos/$REPO/issues/$EPIC/sub_issues --paginate --jq '.[].number'); do
  gh issue view $i -R $REPO --json closedByPullRequestsReferences -q '.closedByPullRequestsReferences[].number'
done | sort -n | paste -sd, -)
SEL=".number|IN($NUMS)"
```

Add by hand any PR that fixes the epic without closing a slice. Record the four outputs on the epic beside the two baselines above. No bench or A/B run is part of the comparison, and it is made only after the epic merges.

## Reviewer model switch-back

The Reviewer is Opus medium at every risk (`AGENTS.md`). Epic #870 would move R0 and R1 to Sonnet medium, keeping Opus medium for R2 and gated paths. Switch back to Opus medium at every risk when, on the first product epic after #870, either holds:

- first-pass approval is below the November figure (47%), or
- the 7-day fix rate is above the November figure (fix PRs naming a PR from the prior 7 days above 4% of merged PRs).
