/**
 * Environment probing for the external tools agents depend on — the impure half
 * of the integration whose pure half (the registry + {@link missingTools}) lives
 * in `@ems/core`.
 *
 * A `cli` tool is "available" when its binary is found on `PATH`; an `mcp` tool
 * is "available" when its plugin id is enabled in `.claude/settings.json`. The
 * default probe reads the real environment; tests inject their own
 * {@link ToolProbe} so preflight is deterministic without installing anything.
 */
import { accessSync, constants, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import type { ExternalTool } from "@ems/core";

/** Decides whether a single {@link ExternalTool} is present. */
export type ToolProbe = (tool: ExternalTool) => boolean;

/** True when `bin` is an executable file on `PATH`. */
export const onPath = (bin: string, path = process.env.PATH ?? ""): boolean => {
  for (const dir of path.split(delimiter)) {
    if (dir.length === 0) continue;
    try {
      accessSync(join(dir, bin), constants.X_OK);
      return true;
    } catch {
      // Not in this directory (or not executable) — keep looking.
    }
  }
  return false;
};

/**
 * True when MCP plugin `id` is enabled in `settingsPath`. `enabledPlugins` keys
 * are `"<id>@<source>"`, so we match on the `id` half. A missing or unparsable
 * settings file means "not enabled" rather than an error — preflight then
 * reports the tool as missing and points at `setup:pi`.
 */
export const mcpPluginEnabled = (
  id: string,
  settingsPath = join(process.cwd(), ".claude", "settings.json"),
): boolean => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(settingsPath, "utf-8"));
  } catch {
    return false;
  }
  const enabled = (parsed as { enabledPlugins?: Record<string, unknown> }).enabledPlugins;
  if (!enabled) return false;
  return Object.entries(enabled).some(
    ([key, value]) => value === true && (key === id || key.startsWith(`${id}@`)),
  );
};

/** The default probe: `PATH` for `cli` tools, `settings.json` for `mcp` tools. */
export const nodeToolProbe: ToolProbe = (tool) =>
  tool.kind === "cli" ? onPath(tool.probe) : mcpPluginEnabled(tool.probe);

/**
 * Build the set of probe tokens that are present, for the pure `missingTools`.
 * Only `required` tools are probed — no point checking what this agent doesn't
 * need.
 */
export const availableToolSet = (
  required: ReadonlyArray<ExternalTool>,
  probe: ToolProbe = nodeToolProbe,
): Set<string> => {
  const available = new Set<string>();
  for (const tool of required) if (probe(tool)) available.add(tool.probe);
  return available;
};
