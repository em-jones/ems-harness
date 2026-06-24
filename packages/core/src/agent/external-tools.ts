/**
 * External tool integrations the agents depend on but the harness does not ship.
 *
 * Two agents reach outside the workspace for capability the runtime can't
 * provide itself:
 *
 *   - the `quality` gate shells out to the **ponytail** CLI suite, and
 *   - the `architect` companion queries the **understand-anything** MCP server.
 *
 * Both are installed by the `setup:pi` script, not by `vp install`, so a fresh
 * checkout can spawn an agent that needs a tool which isn't there. This module
 * is the single source of truth for *which* agent needs *which* tool and *how*
 * it is installed, so an adapter can preflight the environment and fail with an
 * actionable message instead of letting the agent flail against a missing binary
 * or absent MCP server.
 *
 * Everything here is pure data + pure functions; the impure part — actually
 * probing the environment — lives in the adapter that runs agents (see
 * `@ems/agent-pi`), which injects an availability set into {@link missingTools}.
 */

/** How an external tool is reached, which decides how its presence is probed. */
export type ExternalToolKind = "cli" | "mcp";

/** A capability an agent needs that the harness does not bundle. */
export interface ExternalTool {
  /** Display name, e.g. `"ponytail"`. */
  readonly name: string;
  /** `"cli"` → a binary on `PATH`; `"mcp"` → an enabled MCP plugin. */
  readonly kind: ExternalToolKind;
  /**
   * The token a prober looks for: the binary name for a `cli` tool, or the MCP
   * plugin id (the part before `@` in `.claude/settings.json` `enabledPlugins`)
   * for an `mcp` tool.
   */
  readonly probe: string;
  /** Agent names (e.g. `"quality"`, `"architect"`) that require this tool. */
  readonly neededBy: ReadonlyArray<string>;
  /** The exact command `setup:pi` runs to install it — quoted in error text. */
  readonly install: string;
}

/** The ponytail maintainability suite — the `quality` gate's CLI. */
export const PONYTAIL: ExternalTool = {
  name: "ponytail",
  kind: "cli",
  probe: "ponytail",
  neededBy: ["quality"],
  install: "pi install git:github.com/DietrichGebert/ponytail",
};

/**
 * The understand-anything MCP server — the `architect` companion's semantic
 * index.
 *
 * PLANNED: the architect integration is planned, not yet active, so this is
 * intentionally left out of {@link EXTERNAL_TOOLS} — nothing installs,
 * preflights, or requires it. Activate by adding it back to that array (and
 * re-enabling its block in `scripts/setup-pi.sh`).
 */
export const UNDERSTAND_ANYTHING: ExternalTool = {
  name: "understand-anything",
  kind: "mcp",
  probe: "understand-anything",
  neededBy: ["architect"],
  install: 'claude "/plugin install understand-anything"',
};

/** Every external tool the harness actively integrates with (architect planned). */
export const EXTERNAL_TOOLS: ReadonlyArray<ExternalTool> = [PONYTAIL];

/** The external tools `agent` needs, in registry order ([] for most agents). */
export const externalToolsForAgent = (agent: string): ReadonlyArray<ExternalTool> =>
  EXTERNAL_TOOLS.filter((tool) => tool.neededBy.includes(agent));

/**
 * Pure: of `required`, the tools whose {@link ExternalTool.probe} token is not
 * in `available`. The adapter builds `available` by probing the environment and
 * passes it here, keeping this function deterministic and unit-testable.
 */
export const missingTools = (
  required: ReadonlyArray<ExternalTool>,
  available: ReadonlySet<string>,
): ReadonlyArray<ExternalTool> => required.filter((tool) => !available.has(tool.probe));

/**
 * A human-readable, actionable description of missing tools for an error
 * message: each tool, why it's needed, its install command, and the one-shot
 * `setup:pi` that installs them all. Returns `""` when nothing is missing.
 */
export const describeMissing = (missing: ReadonlyArray<ExternalTool>): string => {
  if (missing.length === 0) return "";
  const lines = missing.map(
    (tool) =>
      `  - ${tool.name} (${tool.kind}, needed by ${tool.neededBy.join("/")}): ${tool.install}`,
  );
  return [
    `Missing required external tool${missing.length > 1 ? "s" : ""}:`,
    ...lines,
    "Run `bun run setup:pi` (or the commands above) to install, then retry.",
  ].join("\n");
};
