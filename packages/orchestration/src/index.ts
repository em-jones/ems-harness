/**
 * @ems/orchestration — the event-sourced pipeline layer.
 *
 * An append-only JSONL {@link EventLog} is the source of truth; `reduceEvents`
 * (from `@ems/core`) folds it into `PipelineState`. {@link nextPhase} is the pure
 * deterministic phase router, {@link evidenceGate} the closer's pre-PR gate, and
 * {@link buildPipeline}/{@link runPipeline} wire the phases into a LangGraph
 * `StateGraph` whose nodes spawn agents through the injected `Runtime`.
 */
export {
  EVENT_LOG_FILE,
  EventLog,
  EventLogLive,
  type EventLogService,
  makeEventLog,
} from "./event-log.ts";
export { evidenceGate, requiredMarkers } from "./evidence-gate.ts";
export { MAX_REVISION_CYCLES, nextPhase, type RouteTarget } from "./router.ts";
export {
  evaluatorVerdict,
  extractMergeRef,
  extractPrUrl,
  isEvaluator,
  revisionFeedback,
  revisionFingerprint,
  type Verdict,
} from "./verdict.ts";
export { buildPipeline, type PipelineDeps, runPipeline } from "./pipeline.ts";
