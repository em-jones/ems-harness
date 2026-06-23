/**
 * @ems/plugin-claude — Claude Code plugin surface for the ems harness.
 *
 * The plugin layout (`.claude-plugin/plugin.json`, `commands/*.md`) is the
 * runtime artifact Claude Code loads. This module is the unit-tested core: a
 * typed mirror of the manifest plus a pure builder for the `ems` CLI
 * invocations the slash-command bodies run.
 */

/** Actions the plugin's slash commands delegate to on the `ems` CLI. */
export type EmsAction = "run" | "status" | "watch";

/** Shape of the Claude Code plugin manifest (`.claude-plugin/plugin.json`). */
export interface PluginManifest {
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly author: {
    readonly name: string;
    readonly email: string;
  };
}

/**
 * The plugin manifest, inlined to keep `pluginManifest()` synchronous and
 * dependency-free. Must stay in sync with `.claude-plugin/plugin.json`.
 */
const MANIFEST: PluginManifest = {
  name: "ems",
  version: "0.0.0",
  description:
    "Claude Code plugin surfacing the ems agent harness — run, inspect, and watch harness pipelines from slash commands.",
  author: {
    name: "Em Jones",
    email: "emjonesdev@gmail.com",
  },
};

/** Return the parsed Claude Code plugin manifest object. */
export function pluginManifest(): PluginManifest {
  return MANIFEST;
}

/**
 * Build the `ems` CLI invocation string for a harness action.
 *
 * Pure: given an action and trailing args (typically a single td-id), produce
 * the exact shell command the slash-command body runs. Empty/whitespace-only
 * args are dropped so `emsCommand("status")` yields a bare `ems status`.
 *
 * @example emsCommand("run", "td-42") // "ems run td-42"
 */
export function emsCommand(action: EmsAction, args = ""): string {
  const tokens = args
    .trim()
    .split(/\s+/u)
    .filter((token) => token.length > 0);
  return ["ems", action, ...tokens].join(" ");
}
