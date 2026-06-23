import { Schema } from "effect";

/**
 * Drives what kind of verification evidence the pipeline requires.
 * Declared per project.
 */
export const EvidenceStrategy = Schema.Literal("ui-screenshot", "scenario-script", "test-output");
export type EvidenceStrategy = Schema.Schema.Type<typeof EvidenceStrategy>;

/** A file written as proof a phase completed. */
export const Marker = Schema.Literal("tested", "manual-tested", "reviewed");
export type Marker = Schema.Schema.Type<typeof Marker>;

/**
 * Proof a phase completed successfully. The verifier produces evidence
 * the closer checks before opening a PR.
 */
export class Evidence extends Schema.Class<Evidence>("Evidence")({
  marker: Marker,
  /** SHA-256 of the underlying artifact (test output, screenshot bytes, script result). */
  hash: Schema.String,
  /** Optional path to the artifact, relative to the target repo's `.ems/<task-slug>/`. */
  path: Schema.optional(Schema.String),
  recordedAt: Schema.Number,
}) {}
