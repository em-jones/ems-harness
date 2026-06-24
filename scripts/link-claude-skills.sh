#!/usr/bin/env bash
# link-claude-skills.sh — expose the vendored skills to Claude Code.
#
# Skills are installed once, canonically, under `.agents/skills/` (runtime-
# agnostic). Claude Code discovers skills under `.claude/skills/`, so this
# script mirrors each `.agents/skills/<name>` into `.claude/skills/<name>` as a
# relative symlink — no second copy, no drift. Run it after adding/removing a
# skill, or to bootstrap a fresh checkout/consumer repo.
#
# Idempotent: re-running re-points existing links and prunes stale ones.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SRC="$REPO_ROOT/.agents/skills"
DEST="$REPO_ROOT/.claude/skills"

[ -d "$SRC" ] || { echo "error: $SRC does not exist — install skills there first." >&2; exit 1; }
mkdir -p "$DEST"

# Prune dangling symlinks (skill removed from .agents/skills).
for link in "$DEST"/*; do
  [ -L "$link" ] || continue
  [ -e "$link" ] || { echo "prune: $(basename "$link")"; rm -f "$link"; }
done

# Link every skill dir (one holding a SKILL.md) into the Claude location.
count=0
for dir in "$SRC"/*/; do
  name="$(basename "$dir")"
  [ -f "$dir/SKILL.md" ] || { echo "skip: $name (no SKILL.md)"; continue; }
  ln -sfn "../../.agents/skills/$name" "$DEST/$name"
  count=$((count + 1))
done

echo "linked $count skill(s): $SRC -> $DEST"
