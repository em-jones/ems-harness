import { Schema } from "effect";
import { Evidence, type Marker } from "./evidence.ts";
import type { PipelineEvent } from "./event.ts";
import { Phase } from "./phase.ts";
import { Status } from "./task.ts";

/**
 * The full reconstructible pipeline state object, produced by
 * {@link reduceEvents}. A projection (status, evidence markers, metrics) is
 * any derived view computed from this.
 *
 * Modelled as a plain struct (not a class) so the reducer can spread it
 * without losing a prototype — folding immutable copies is the whole point.
 */
export const PipelineState = Schema.Struct({
  status: Status,
  /** Phase currently executing, if any. */
  currentPhase: Schema.optional(Phase),
  /** Revision cycle counter, bumped each time the implementer re-runs. */
  cycle: Schema.Number,
  /** Evidence markers recorded so far. */
  evidence: Schema.Array(Evidence),
  /** Revision feedback fingerprints seen, newest last. Repeats trigger abort. */
  fingerprints: Schema.Array(Schema.String),
  prUrl: Schema.optional(Schema.String),
  abortReason: Schema.optional(Schema.String),
});
export type PipelineState = Schema.Schema.Type<typeof PipelineState>;

const PHASE_STATUS: Record<Phase, Status> = {
  scout: "scouting",
  implement: "implementing",
  verify: "verifying",
  review: "reviewing",
  close: "closing",
  retrospective: "closing",
};

export const initialState = (): PipelineState => ({
  status: "active",
  cycle: 0,
  evidence: [],
  fingerprints: [],
});

/**
 * Fold the event log into the current {@link PipelineState}. Pure: the same
 * events always reduce to the same state, which is what makes runs resumable.
 */
export const reduceEvent = (state: PipelineState, event: PipelineEvent): PipelineState => {
  switch (event._tag) {
    case "PhaseStarted":
      return {
        ...state,
        currentPhase: event.phase,
        cycle: event.cycle,
        status: PHASE_STATUS[event.phase],
      };
    case "PhaseCompleted":
      return { ...state, currentPhase: undefined };
    case "PhaseFailed":
      return state;
    case "EvidenceRecorded":
      return {
        ...state,
        evidence: [...state.evidence, event.evidence],
      };
    case "RevisionRequested":
      return {
        ...state,
        status: "evaluating",
        fingerprints: [...state.fingerprints, event.fingerprint],
      };
    case "PullRequestOpened":
      return {
        ...state,
        status: "pr-opened",
        prUrl: event.url,
      };
    case "RunAborted":
      return {
        ...state,
        status: "aborted",
        abortReason: event.reason,
      };
  }
};

export const reduceEvents = (events: ReadonlyArray<PipelineEvent>): PipelineState =>
  events.reduce(reduceEvent, initialState());

/** Projection: has this marker been recorded? */
export const hasMarker = (state: PipelineState, marker: Marker): boolean =>
  state.evidence.some((e) => e.marker === marker);

/**
 * Projection: the implementer has burned its revision budget when the latest
 * two fingerprints are identical (identical-failure abort heuristic).
 */
export const isStuck = (state: PipelineState): boolean => {
  const n = state.fingerprints.length;
  return n >= 2 && state.fingerprints[n - 1] === state.fingerprints[n - 2];
};
