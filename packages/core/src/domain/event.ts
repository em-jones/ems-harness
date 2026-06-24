import { Schema } from "effect";
import { Evidence } from "./evidence.ts";
import { Phase } from "./phase.ts";

/**
 * An immutable past-tense fact appended to the event log. Events are the
 * source of truth; {@link PipelineState} is reconstructed from them via
 * `reduceEvents`.
 *
 * Each variant is a tagged struct so it round-trips through JSONL.
 */

export class PhaseStarted extends Schema.TaggedClass<PhaseStarted>()("PhaseStarted", {
  phase: Phase,
  /** Revision cycle index; `implement_0`, `verify_1`, … */
  cycle: Schema.Number,
  at: Schema.Number,
}) {}

export class PhaseCompleted extends Schema.TaggedClass<PhaseCompleted>()("PhaseCompleted", {
  phase: Phase,
  cycle: Schema.Number,
  /** Free-form summary the phase agent returned. */
  summary: Schema.String,
  at: Schema.Number,
}) {}

export class PhaseFailed extends Schema.TaggedClass<PhaseFailed>()("PhaseFailed", {
  phase: Phase,
  cycle: Schema.Number,
  /** Stable identifier for the failure category, used for fingerprinting. */
  category: Schema.String,
  error: Schema.String,
  at: Schema.Number,
}) {}

export class EvidenceRecorded extends Schema.TaggedClass<EvidenceRecorded>()("EvidenceRecorded", {
  evidence: Evidence,
}) {}

/** An evaluator sent structured feedback back to the implementer. */
export class RevisionRequested extends Schema.TaggedClass<RevisionRequested>()(
  "RevisionRequested",
  {
    from: Phase,
    cycle: Schema.Number,
    feedback: Schema.String,
    /** SHA-256 of failed categories + error summary; aborts on repeats. */
    fingerprint: Schema.String,
    at: Schema.Number,
  },
) {}

export class PullRequestOpened extends Schema.TaggedClass<PullRequestOpened>()(
  "PullRequestOpened",
  {
    url: Schema.String,
    at: Schema.Number,
  },
) {}

/** The closer merged the change locally (merge mode) instead of opening a PR. */
export class MergeCompleted extends Schema.TaggedClass<MergeCompleted>()("MergeCompleted", {
  /** The resulting merge commit SHA on the base branch. */
  ref: Schema.String,
  at: Schema.Number,
}) {}

export class RunAborted extends Schema.TaggedClass<RunAborted>()("RunAborted", {
  reason: Schema.String,
  at: Schema.Number,
}) {}

/** The discriminated union of every pipeline event. */
export const PipelineEvent = Schema.Union(
  PhaseStarted,
  PhaseCompleted,
  PhaseFailed,
  EvidenceRecorded,
  RevisionRequested,
  PullRequestOpened,
  MergeCompleted,
  RunAborted,
);
export type PipelineEvent = Schema.Schema.Type<typeof PipelineEvent>;

/** Decode a single JSONL event-log line. */
export const decodePipelineEvent = Schema.decodeUnknownSync(PipelineEvent);
/** Encode an event for the JSONL log. */
export const encodePipelineEvent = Schema.encodeSync(PipelineEvent);
