import { isStuck, type Phase, PHASES_BY_PROFILE, type PipelineState, type Task } from "@ems/core";

/** Terminal routing outcomes the graph understands beyond a concrete {@link Phase}. */
export type RouteTarget = Phase | "done" | "abort";

/**
 * Deterministic phase router. Given the reduced {@link PipelineState} and the
 * {@link Task}, decide which phase runs next:
 *
 * - `"abort"` when the run is stuck (identical revision fingerprints) or already
 *   aborted.
 * - `"implement"` when the latest evaluator requested a revision (status
 *   `evaluating`) — the implementer re-runs to spend a cycle.
 * - `"done"` when a PR has been opened or every phase in the profile has run.
 * - otherwise the next phase in `PHASES_BY_PROFILE[profile]`, advancing past the
 *   phase that just completed.
 *
 * All transitions are pure TypeScript — the LLM work happens inside each phase
 * node, never in the router.
 */
export const nextPhase = (state: PipelineState, task: Task): RouteTarget => {
  if (state.status === "aborted" || isStuck(state)) return "abort";
  if (state.status === "pr-opened" || state.status === "merged") return "done";

  const phases = PHASES_BY_PROFILE[task.profile];

  // An evaluator bounced the work back: re-run the implementer.
  if (state.status === "evaluating") {
    return phases.includes("implement") ? "implement" : "abort";
  }

  // No phase has started yet → start at the first phase of the profile.
  if (state.currentPhase === undefined && state.status === "active") {
    return phases[0] ?? "done";
  }

  // Advance past the phase that just completed (currentPhase is cleared on
  // PhaseCompleted, so fall back to deriving the frontier from status).
  const completed = state.currentPhase ?? frontierFromStatus(state, phases);
  if (completed === undefined) return phases[0] ?? "done";

  const index = phases.indexOf(completed);
  if (index === -1) return phases[0] ?? "done";

  const next = phases[index + 1];
  return next ?? "done";
};

/**
 * When `currentPhase` is cleared (the phase completed), recover which phase was
 * last active from the derived status so routing can advance to the next one.
 */
const frontierFromStatus = (
  state: PipelineState,
  phases: ReadonlyArray<Phase>,
): Phase | undefined => {
  const byStatus: Partial<Record<PipelineState["status"], Phase>> = {
    scouting: "scout",
    implementing: "implement",
    verifying: "verify",
    reviewing: "review",
    closing: "close",
  };
  const candidate = byStatus[state.status];
  return candidate !== undefined && phases.includes(candidate) ? candidate : undefined;
};
