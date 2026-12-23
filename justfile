# justfile for skills repository

default: verify

# The thin delivery loop (`just loop <epic>`)
import 'plugins/common/workflow/loop/loop.just'

# Validate the plugin manifests, the marketplace catalog and the one plugin version
verify:
    #!/usr/bin/env bash
    set -euo pipefail
    fail() { echo "verify: $*" >&2; exit 1; }
    for f in .claude-plugin/marketplace.json plugins/common/*/package-metadata.json plugins/common/*/.claude-plugin/plugin.json; do
      jq -e 'type == "object"' "$f" >/dev/null || fail "$f is not a JSON object"
    done
    for pkg in plugins/common/*/; do
      name=$(jq -r .name "$pkg/package-metadata.json")
      [ "$name" = "$(jq -r .name "$pkg/.claude-plugin/plugin.json")" ] || fail "$pkg: package and plugin names differ"
      [ "$name" = "$(basename "$pkg")" ] || fail "$pkg: the name is not the directory name"
      [ "$(jq -r .description "$pkg/package-metadata.json")" = "$(jq -r .description "$pkg/.claude-plugin/plugin.json")" ] || fail "$pkg: descriptions differ"
      [ "$(jq -r --arg s "./$pkg" '[.plugins[] | select(.source + "/" == $s)] | length' .claude-plugin/marketplace.json)" = 1 ] || fail "$pkg: not listed once in the marketplace"
      for skill in "$pkg"skills/*/; do [ -f "$skill/SKILL.md" ] || fail "$skill has no SKILL.md"; done
    done
    versions=$(jq -r .version plugins/common/*/package-metadata.json plugins/common/*/.claude-plugin/plugin.json | sort -u)
    [ "$(echo "$versions" | wc -l | tr -d ' ')" = 1 ] || fail "plugin versions differ: $(echo $versions)"
    [[ $versions =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "version $versions is not semantic"
    node --test scripts/tests/*.test.mjs >/dev/null || fail "scripts/tests failed (run: node --test scripts/tests/*.test.mjs)"
    echo "verify: ok ($versions)"

# Release from main: bump the version from conventional commits since the last tag, commit it and tag it
release:
    #!/usr/bin/env bash
    set -euo pipefail
    last=$(git tag --list 'v*' --sort=-v:refname | head -1)
    [ -z "$last" ] || [ -n "$(git rev-list "$last..HEAD")" ] || { echo "Nothing to release: $last is HEAD."; exit 0; }
    cur=${last#v}; cur=${cur:-$(jq -r .version plugins/common/workflow/package-metadata.json)}
    log=$(git log ${last:+"$last..HEAD"} --pretty=format:%B---SEP---)
    IFS=. read -r ma mi pa <<<"$cur"
    if grep -qE 'BREAKING CHANGE:|^[a-z]+(\([^)]+\))?!:' <<<"$log"; then v="$((ma+1)).0.0"
    elif grep -qE '^feat(\([^)]+\))?:' <<<"$log"; then v="$ma.$((mi+1)).0"; else v="$ma.$mi.$((pa+1))"; fi
    for f in plugins/common/*/package-metadata.json plugins/common/*/.claude-plugin/plugin.json; do
      jq --arg v "$v" '.version = $v' "$f" >"$f.tmp" && mv "$f.tmp" "$f"
    done
    git add plugins/common
    git commit -q --allow-empty -m "chore(release): bump version to $v"
    git tag -a "v$v" -m "Release v$v"
    echo "Released v$v"
