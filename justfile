# justfile for skills repository

default: verify

# The thin delivery loop (`just loop <epic>`); drive stays until the final slice
import 'plugins/common/workflow/loop/loop.just'

# Run Node.js tests across workflow tooling
unit:
    node --test scripts/tests/*.test.mjs

# Reviewer benchmark: validates the snapshot and lists the replay; `just review-bench --run` spends model budget
review-bench *args:
    node plugins/common/workflow/scripts/workflow.mjs bench {{args}}

# Install the headless workflow runner's launchd job for this repo (idempotent)
runner-install:
    node plugins/common/workflow/scripts/workflow.mjs runner install

# Remove the workflow runner's launchd job for this repo
runner-uninstall:
    node plugins/common/workflow/scripts/workflow.mjs runner uninstall

# Validate plugin definitions and package manifests
verify: unit
    node plugins/common/workflow/scripts/workflow.mjs manifests verify

# Synchronize all host plugin manifests and marketplace catalogs from canonical package metadata
sync-manifests:
    node plugins/common/workflow/scripts/workflow.mjs manifests sync

# Validate plugins with Antigravity CLI if available
validate-agy:
    #!/usr/bin/env bash
    set -euo pipefail
    if command -v agy >/dev/null 2>&1; then
      for dir in plugins/common/*; do
        [ -d "$dir" ] || continue
        agy plugin validate "$dir"
      done
    else
      echo "Antigravity CLI (agy) not found in PATH; skipping native validation."
    fi
# Display verifier status and detected lifecycle tasks
status:
    node plugins/common/workflow/scripts/workflow.mjs project status

# Explicitly link common packages into the selected Antigravity IDE plugin directory
link-agy:
    #!/usr/bin/env bash
    set -euo pipefail
    repo_root="$(pwd -P)"
    target_dir="${AGY_IDE_PLUGIN_DIR:-"$HOME/.gemini/config/plugins"}"
    for dir in "$repo_root"/plugins/common/*; do
      [ -d "$dir" ] || continue
      target="$target_dir/filipkrawiec-$(basename "$dir")"
      if [ -e "$target" ] && [ ! -L "$target" ]; then
        echo "Refusing to replace existing path: $target" >&2
        exit 1
      fi
    done
    mkdir -p "$target_dir"
    for dir in "$repo_root"/plugins/common/*; do
      [ -d "$dir" ] || continue
      target="$target_dir/filipkrawiec-$(basename "$dir")"
      if [ -L "$target" ]; then
        rm -- "$target"
      fi
      ln -s -- "$dir" "$target"
    done
    echo "Linked plugins into $target_dir"
