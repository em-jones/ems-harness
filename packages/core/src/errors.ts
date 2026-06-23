import { Data } from "effect";
import type { Phase } from "./domain/phase.ts";

/**
 * Typed errors for the harness. Every fallible operation fails with one of
 * these in its Effect error channel — no thrown exceptions cross a boundary.
 */

/** An agent spawn failed or timed out. */
export class AgentSpawnError extends Data.TaggedError("AgentSpawnError")<{
  readonly provider: string;
  readonly agent: string;
  readonly cause: string;
}> {}

/** A phase produced no usable result or violated its contract. */
export class PhaseError extends Data.TaggedError("PhaseError")<{
  readonly phase: Phase;
  readonly cycle: number;
  readonly category: string;
  readonly message: string;
}> {}

/** Reading or writing the event log / workspace failed. */
export class WorkspaceError extends Data.TaggedError("WorkspaceError")<{
  readonly path: string;
  readonly cause: string;
}> {}

/** A required evidence gate was not satisfied before the closer ran. */
export class EvidenceGateError extends Data.TaggedError("EvidenceGateError")<{
  readonly missing: ReadonlyArray<string>;
}> {}

/** Schema decode of an event, task, or config failed. */
export class DecodeError extends Data.TaggedError("DecodeError")<{
  readonly what: string;
  readonly cause: string;
}> {}

/** The td task store could not be queried or updated. */
export class TaskStoreError extends Data.TaggedError("TaskStoreError")<{
  readonly op: string;
  readonly cause: string;
}> {}

export type HarnessError =
  | AgentSpawnError
  | PhaseError
  | WorkspaceError
  | EvidenceGateError
  | DecodeError
  | TaskStoreError;
