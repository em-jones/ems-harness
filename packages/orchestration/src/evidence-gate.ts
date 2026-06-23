import {
  EvidenceGateError,
  hasMarker,
  type Marker,
  type PipelineState,
  type Task,
} from "@ems/core";
import { Effect } from "effect";

/**
 * Evidence strategies that demand a manual verification artifact (a screenshot
 * or a scenario-script run) in addition to automated tests.
 */
const MANUAL_STRATEGIES = new Set(["ui-screenshot", "scenario-script"]);

/**
 * The markers the closer requires before opening a PR, given a task's evidence
 * strategy. `tested` and `reviewed` are always required; `manual-tested` only
 * when the strategy is `ui-screenshot` or `scenario-script`.
 */
export const requiredMarkers = (task: Task): ReadonlyArray<Marker> => {
  const markers: Array<Marker> = ["tested"];
  if (MANUAL_STRATEGIES.has(task.evidenceStrategy)) markers.push("manual-tested");
  markers.push("reviewed");
  return markers;
};

/**
 * The evidence gate the closer must pass. Fails with {@link EvidenceGateError}
 * listing every required marker absent from `state.evidence`; succeeds (void)
 * when all required markers are present.
 */
export const evidenceGate = (
  state: PipelineState,
  task: Task,
): Effect.Effect<void, EvidenceGateError> => {
  const missing = requiredMarkers(task).filter((marker) => !hasMarker(state, marker));
  return missing.length === 0 ? Effect.void : Effect.fail(new EvidenceGateError({ missing }));
};
