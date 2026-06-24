/**
 * Loads a phase's system prompt from its authored markdown (`agents/<phase>.md`).
 *
 * The markdown is the single source of truth for each role's instructions. The
 * orchestrator injects the loaded body as the spawn's `systemPrompt`, and any
 * adapter sources its profile instructions from the same file — so a role's
 * behavior is edited in exactly one place.
 */
import type { CloseStrategy } from "../config.ts";
import type { Phase } from "../domain/phase.ts";
import { readPackageAssetSync } from "../package-assets.ts";

/** Strip a leading YAML frontmatter block (`--- … ---`) if present. */
const stripFrontmatter = (raw: string): string => raw.replace(/^---[\s\S]*?---\n*/, "").trim();

/**
 * Load and return the system-prompt body for `phase` (frontmatter removed).
 * Synchronous so module-level profile registries (e.g. an adapter) can
 * build at import time. Throws if the asset is neither on disk nor embedded.
 */
export const loadAgentPrompt = (phase: Phase): string =>
  stripFrontmatter(readPackageAssetSync(`agents/${phase}.md`));

/**
 * Load the closer's system prompt for `strategy`. The closer is the one role
 * with two specs: `agents/close.md` (open a PR via `gh`) and
 * `agents/close-merge.md` (merge into the base branch locally via `git`).
 */
export const loadCloserPrompt = (strategy: CloseStrategy): string =>
  stripFrontmatter(
    readPackageAssetSync(strategy === "merge" ? "agents/close-merge.md" : "agents/close.md"),
  );
