import { Schema } from "effect";
import { EvidenceStrategy } from "./evidence.ts";
import { Profile } from "./phase.ts";

/**
 * The lifecycle position of a task, derived from pipeline state.
 * Distinct from {@link PipelineState}, which is the full reconstructible object.
 */
export const Status = Schema.Literal(
  "active",
  "scouting",
  "implementing",
  "verifying",
  "reviewing",
  "quality-gating",
  "evaluating",
  "closing",
  "pr-opened",
  // The closer merged the change locally (merge mode) instead of opening a PR.
  // Like `pr-opened`, non-terminal: the retrospective still runs after it.
  "merged",
  // Terminal success: the final phase (retrospective) completed. Distinguishes a
  // finished run from one mid-`closing`, so a re-run routes to `done` instead of
  // re-entering the close/retrospective tail (which share the `closing` status).
  "completed",
  "aborted",
);
export type Status = Schema.Schema.Type<typeof Status>;

/**
 * A unit of agent work dispatched by the pipeline. Backed by a `td` issue
 * (its `taskId` is the `td-…` issue handle), never a standalone JSON file.
 */
export class Task extends Schema.Class<Task>("Task")({
  /** The `td-…` issue handle that identifies this task. */
  taskId: Schema.String,
  title: Schema.String,
  description: Schema.String,
  /** Slug used for the on-disk `.ems/<task-slug>/` workspace. */
  slug: Schema.String,
  /** Target repo name as listed in projects.json. */
  repo: Schema.String,
  profile: Schema.optionalWith(Profile, { default: () => "standard" }),
  /** Concrete artifacts the verifier must produce. Written by the orchestrator. */
  evidenceExpectations: Schema.Array(Schema.String),
  evidenceStrategy: EvidenceStrategy,
  status: Schema.optionalWith(Status, { default: () => "active" }),
}) {}

/** A derived, serialisable view of a task. */
export const TaskJson = Schema.parseJson(Task);
