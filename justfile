# justfile for skills repository

default: verify

# The thin delivery loop (`just loop <epic>`); drive stays until the final slice
import 'plugins/common/workflow/loop/loop.just'

# Run Node.js tests across workflow tooling
unit:
    node --test scripts/tests/*.test.mjs

# Install the headless workflow runner's launchd job for this repo (idempotent)
runner-install:
    node plugins/common/workflow/scripts/workflow.mjs runner install

# Remove the workflow runner's launchd job for this repo
runner-uninstall:
    node plugins/common/workflow/scripts/workflow.mjs runner uninstall

# Validate plugin definitions and package manifests
verify: unit
    node plugins/common/workflow/scripts/workflow.mjs manifests verify

# Synchronize the Claude plugin manifests and marketplace catalog from canonical package metadata
sync-manifests:
    node plugins/common/workflow/scripts/workflow.mjs manifests sync

# Display verifier status and detected lifecycle tasks
status:
    node plugins/common/workflow/scripts/workflow.mjs project status
