#!/usr/bin/env bash
# dev-claude-plugin.sh — build, link, and launch Claude Code to test the
# ems harness integration end to end.
#
#   1. Build the Claude Code plugin (@ems/plugin-claude) and its workspace
#      dependencies, plus the `ems` CLI the plugin's slash commands shell out to.
#   2. Symlink the `ems` binary onto PATH and register the local plugin
#      marketplace so Claude Code can install the `ems` plugin.
#   3. Start a Claude Code session in the repo so you can drive /ems-run etc.
#
# Re-runnable: every step is idempotent. Run from anywhere.
set -euo pipefail

# --- locate repo root (this script lives in <repo>/scripts) -----------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

BIN_DIR="${EMS_BIN_DIR:-$HOME/.local/bin}"
MARKETPLACE="ems-dev-harness"   # must match .claude-plugin/marketplace.json `name`
PLUGIN="ems"                    # must match packages/plugin-claude/.claude-plugin/plugin.json `name`

step() { printf '\n\033[1;36m▸ %s\033[0m\n' "$*"; }

# --- 0. preconditions -------------------------------------------------------
command -v vp     >/dev/null || { echo "vp not found — install Vite+ first." >&2; exit 1; }
command -v claude >/dev/null || { echo "claude not found — install Claude Code first." >&2; exit 1; }

# --- 1. build ---------------------------------------------------------------
step "Installing workspace deps (vp install)"
vp install

step "Building all packages (vp run -r build)"
# The CLI is not bundled — it imports @ems/core, @ems/orchestration,
# @ems/task-management-td and the lazily-loaded runtime adapters as bare
# specifiers, so every workspace dist/ must exist. Build the whole graph.
vp run -r build

CLI_ENTRY="$REPO_ROOT/apps/cli/dist/cli.mjs"
[ -x "$CLI_ENTRY" ] || { echo "build did not produce an executable $CLI_ENTRY" >&2; exit 1; }

# --- 2. link the `ems` binary onto PATH -------------------------------------
# cli.mjs has a `#!/usr/bin/env bun` shebang and is self-executable. Bun
# resolves node_modules from the symlink's REAL path (apps/cli → repo root),
# so a plain symlink runs with the workspace deps already wired.
step "Symlinking ems -> $BIN_DIR/ems"
mkdir -p "$BIN_DIR"
ln -sfn "$CLI_ENTRY" "$BIN_DIR/ems"
ems_resolved="$(command -v ems || true)"
if [ -z "$ems_resolved" ]; then
  echo "WARNING: $BIN_DIR is not on PATH. Add it, e.g. (fish):" >&2
  echo "  fish_add_path $BIN_DIR" >&2
else
  echo "ems on PATH: $ems_resolved -> $(readlink "$BIN_DIR/ems")"
fi

# --- 2b. register the local marketplace + install the plugin ----------------
# Claude Code v2 loads plugins from marketplaces, not drop-in dirs. The repo's
# root .claude-plugin/marketplace.json points at ./packages/plugin-claude.
step "Registering marketplace '$MARKETPLACE' (local path)"
if claude plugin marketplace list 2>/dev/null | grep -q "$MARKETPLACE"; then
  claude plugin marketplace update "$MARKETPLACE" || true
else
  claude plugin marketplace add "$REPO_ROOT" --scope user
fi

step "Installing plugin '$PLUGIN@$MARKETPLACE'"
claude plugin install "$PLUGIN@$MARKETPLACE" --scope user || \
  echo "(plugin already installed — continuing)"

# --- 3. launch a Claude Code session ----------------------------------------
# A fresh session picks up the just-installed plugin. Slash commands available:
#   /ems-run <td-id>   /ems-status <td-id>   /ems-watch <task-slug>
step "Starting Claude Code — try: /ems-run td-1   |   ems status td-1"
exec claude
