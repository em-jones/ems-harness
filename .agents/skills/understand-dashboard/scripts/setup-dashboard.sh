#!/usr/bin/env bash
# Resolve the understand-anything plugin root and print the dashboard directory
# as the final stdout line (DASHBOARD_DIR=<path>) for the caller to use.
#
# By default this ONLY resolves the path — no package install runs, so the
# skill can call it safely at invocation time. Pass --build to also install
# dashboard deps and build the core package; the repo setup script
# (scripts/setup-pi.sh) does this once so the skill never has to.
set -euo pipefail

BUILD=0
[ "${1:-}" = "--build" ] && BUILD=1

SKILL_REAL=$(realpath ~/.agents/skills/understand-dashboard 2>/dev/null || readlink -f ~/.agents/skills/understand-dashboard 2>/dev/null || echo "")
SELF_RELATIVE=$([ -n "$SKILL_REAL" ] && cd "$SKILL_REAL/../.." 2>/dev/null && pwd || echo "")
COPILOT_SKILL_REAL=$(realpath ~/.copilot/skills/understand-dashboard 2>/dev/null || readlink -f ~/.copilot/skills/understand-dashboard 2>/dev/null || echo "")
COPILOT_SELF_RELATIVE=$([ -n "$COPILOT_SKILL_REAL" ] && cd "$COPILOT_SKILL_REAL/../.." 2>/dev/null && pwd || echo "")

PLUGIN_ROOT=""
for candidate in \
  "${CLAUDE_PLUGIN_ROOT:-}" \
  "$HOME/.understand-anything-plugin" \
  "$SELF_RELATIVE" \
  "$COPILOT_SELF_RELATIVE" \
  "$HOME/.codex/understand-anything/understand-anything-plugin" \
  "$HOME/.opencode/understand-anything/understand-anything-plugin" \
  "$HOME/.pi/understand-anything/understand-anything-plugin" \
  "$HOME/understand-anything/understand-anything-plugin"; do
  if [ -n "$candidate" ] && [ -d "$candidate/packages/dashboard" ]; then
    PLUGIN_ROOT="$candidate"; break
  fi
done

if [ -z "$PLUGIN_ROOT" ]; then
  echo "Error: Cannot find the understand-anything plugin root." >&2
  echo "Checked:" >&2
  echo "  - ${CLAUDE_PLUGIN_ROOT:-<unset CLAUDE_PLUGIN_ROOT>}" >&2
  echo "  - $HOME/.understand-anything-plugin" >&2
  echo "  - ${SELF_RELATIVE:-<unresolved path derived from ~/.agents/skills/understand-dashboard>}" >&2
  echo "  - ${COPILOT_SELF_RELATIVE:-<unresolved path derived from ~/.copilot/skills/understand-dashboard>}" >&2
  echo "  - $HOME/.codex/understand-anything/understand-anything-plugin" >&2
  echo "  - $HOME/.opencode/understand-anything/understand-anything-plugin" >&2
  echo "  - $HOME/.pi/understand-anything/understand-anything-plugin" >&2
  echo "  - $HOME/understand-anything/understand-anything-plugin" >&2
  echo "Make sure you followed the installation instructions for your platform." >&2
  exit 1
fi

DASHBOARD_DIR="$PLUGIN_ROOT/packages/dashboard"

if [ "$BUILD" -eq 1 ]; then
  # Install dashboard deps (frozen first, fall back to a normal install).
  cd "$DASHBOARD_DIR" && pnpm install --frozen-lockfile 2>/dev/null || pnpm install
  # The dashboard imports the core package; build it.
  cd "$PLUGIN_ROOT" && pnpm --filter @understand-anything/core build
fi

echo "DASHBOARD_DIR=$DASHBOARD_DIR"
