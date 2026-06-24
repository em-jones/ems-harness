import type { Runtime } from "@ems/core";
import { Effect, Layer } from "effect";

/**
 * The runtime names selectable on the `--runtime` option. Kept in sync with the
 * CLI `Options.choice` list and the `HarnessConfig.runtime` schema literal so
 * every advertised name resolves; the selector stays total over every agent
 * adapter we ship.
 */
export const RUNTIME_NAMES = ["claude", "pi", "openrouter", "copilot"] as const;

export type RuntimeName = (typeof RUNTIME_NAMES)[number];

/**
 * Each agent adapter is imported lazily so that merely constructing the command
 * tree never loads every runtime up front — some adapters pull heavy modules at
 * import time (e.g. `node:sqlite`). Deferring the import behind
 * `Layer.unwrapEffect` means the heavy module is only touched when the selected
 * layer is actually built during an `ems run`.
 */
const lazyLayer = (load: () => Promise<Layer.Layer<Runtime>>): Layer.Layer<Runtime> =>
  Layer.unwrapEffect(Effect.promise(load));

const LAYERS: Record<RuntimeName, () => Layer.Layer<Runtime>> = {
  claude: () => lazyLayer(() => import("@ems/agent-claude").then((m) => m.ClaudeRuntimeLayer)),
  pi: () => lazyLayer(() => import("@ems/agent-pi").then((m) => m.PiRuntimeLayer)),
  openrouter: () =>
    lazyLayer(() => import("@ems/agent-openrouter").then((m) => m.OpenrouterRuntimeLayer)),
  copilot: () => lazyLayer(() => import("@ems/agent-copilot").then((m) => m.CopilotRuntimeLayer)),
};

/**
 * Pure selector: map a runtime name onto the agent `Layer` that satisfies the
 * `@ems/core` `Runtime` tag. Unknown names fall back to the claude default so
 * the pipeline always has a runtime to spawn against.
 */
export const runtimeLayerFor = (name: string): Layer.Layer<Runtime> =>
  (LAYERS[name as RuntimeName] ?? LAYERS.claude)();
