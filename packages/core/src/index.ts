/**
 * @ems/core — the Effect domain model and runtime contract for the ems
 * agent harness. Every other package imports its types from here.
 *
 * Event-sourced pipeline (events → `reduceEvents` → `PipelineState` →
 * projections), phases, evidence gates, and a provider-agnostic
 * runtime/adapter boundary.
 */
export * from "./domain/phase.ts";
export * from "./domain/evidence.ts";
export * from "./domain/task.ts";
export * from "./domain/event.ts";
export * from "./domain/state.ts";
export * from "./errors.ts";
export * from "./runtime.ts";
export * from "./config.ts";
export * from "./logger.ts";
export { loadAgentPrompt, loadCloserPrompt } from "./agent/prompt-loader.ts";
export { makeAgentResult, parseAgentReport } from "./agent/report.ts";
export {
  describeMissing,
  EXTERNAL_TOOLS,
  type ExternalTool,
  type ExternalToolKind,
  externalToolsForAgent,
  missingTools,
  PONYTAIL,
  UNDERSTAND_ANYTHING,
} from "./agent/external-tools.ts";
export {
  normalizePackageAssetPath,
  packageAssetExistsSync,
  type PackageAssetOptions,
  readPackageAssetSync,
} from "./package-assets.ts";
