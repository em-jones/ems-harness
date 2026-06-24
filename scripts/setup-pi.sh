#!/usr/bin/env bash
# setup-pi.sh — install the external tools the pi-based agent harness depends on.
#
# Two agents reach outside the workspace for capability the runtime can't
# provide itself:
#   - the `quality` gate shells out to the **ponytail** CLI suite, and
#   - the `architect` companion queries the **understand-anything** MCP server.
#
# `vp install` does not install these (they aren't npm deps), so a fresh checkout
# can spawn an agent that needs a tool which isn't there. Run this once after
# cloning: `bun run setup:pi`.
#
# Re-runnable: every step tolerates an already-installed tool. The registry of
# which agent needs which tool lives in packages/core/src/agent/external-tools.ts;
# keep the install commands here in sync with each tool's `install` field.
set -euo pipefail

# --- locate repo root (this script lives in <repo>/scripts) -----------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

# --- helpers ----------------------------------------------------------------
have() { command -v "$1" >/dev/null 2>&1; }

require() {
  # require <bin> <how-to-install> — abort with a clear message if absent.
  if ! have "$1"; then
    echo "error: required tool '$1' is not on PATH." >&2
    echo "       install it first: $2" >&2
    exit 1
  fi
}

echo "==> ems harness: installing external agent tools"

# --- prerequisites ----------------------------------------------------------
require bun "https://bun.sh"
require claude "https://docs.claude.com/claude-code (npm i -g @anthropic-ai/claude-code)"
require pi "https://github.com/mariozechner/pi"

# --- workspace deps ---------------------------------------------------------
echo "==> bun install"
bun install

# --- expose vendored skills to Claude Code ----------------------------------
# Skills live canonically under .agents/skills/; Claude reads .claude/skills/.
# Mirror them as symlinks (idempotent) so a fresh checkout / consumer repo
# surfaces every skill without a second copy.
echo "==> linking skills into .claude/skills"
bash "$REPO_ROOT/scripts/link-claude-skills.sh"

# --- understand-anything (MCP, needed by the architect agent) — PLANNED ------
# The architect integration is planned, not yet active. Enable this block (and
# add UNDERSTAND_ANYTHING back to EXTERNAL_TOOLS in core) to activate it:
#   claude "/plugin marketplace add Egonex-AI/Understand-Anything" || true
#   claude "/plugin install understand-anything" || true

# --- understand-anything dashboard (built once, used by /understand-dashboard) ---
# Resolve the dashboard package and build it here so the skill never installs
# packages at invocation time. Tolerant: the plugin may not be present yet
# (architect integration is planned), in which case we skip with a note.
DASHBOARD_SETUP="$REPO_ROOT/.agents/skills/understand-dashboard/scripts/setup-dashboard.sh"
if [[ -x "$DASHBOARD_SETUP" ]]; then
  echo "==> building understand-anything dashboard"
  if bash "$DASHBOARD_SETUP" --build >/dev/null; then
    echo "ok: dashboard built"
  else
    echo "skip: understand-anything plugin not installed — dashboard build deferred."
  fi
fi

# --- ponytail (CLI, needed by the quality gate) -----------------------------
echo "==> installing ponytail (CLI)"
pi install git:github.com/DietrichGebert/ponytail

# --- verify -----------------------------------------------------------------
status=0

if have ponytail; then
  echo "ok: ponytail installed ($(command -v ponytail))"
else
  echo "error: ponytail not on PATH after install — the quality gate will fail." >&2
  status=1
fi

# understand-anything verification is deferred — architect integration is planned.

if [[ "$status" -eq 0 ]]; then
  echo "==> setup:pi complete — all external agent tools are installed."
else
  echo "==> setup:pi finished with warnings (see above)." >&2
fi
exit "$status"
