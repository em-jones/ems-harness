import { Context, type Effect, Schema } from "effect";
import type { AgentSpawnError } from "./errors.ts";
import { Phase } from "./domain/phase.ts";

/**
 * Where the spawned agent may touch the filesystem. An adapter maps this to
 * its sandbox model (virtual / local / remote container).
 */
export const WorkspacePolicy = Schema.Struct({
  cwd: Schema.String,
  /** When false, the agent runs read-only (every phase except `implement`). */
  writable: Schema.Boolean,
});
export type WorkspacePolicy = Schema.Schema.Type<typeof WorkspacePolicy>;

export const SpawnAgentOptions = Schema.Struct({
  /** Pipeline role to spawn; selects the agent profile / system prompt. */
  agent: Phase,
  /** Fully-assembled instructions for this spawn (task + context + feedback). */
  prompt: Schema.String,
  /**
   * The role's system prompt — the body of `agents/<phase>.md`, loaded via
   * `loadAgentPrompt`. Each adapter forwards it to its provider's system-prompt
   * slot (e.g. claude `customSystemPrompt`). Optional
   * so an adapter or test may spawn without a role prompt.
   */
  systemPrompt: Schema.optional(Schema.String),
  policy: WorkspacePolicy,
  /** Provider/model override, e.g. "anthropic/claude-sonnet-4-6". */
  model: Schema.optional(Schema.String),
  timeoutMs: Schema.optionalWith(Schema.Number, { default: () => 600_000 }),
});
export type SpawnAgentOptions = Schema.Schema.Type<typeof SpawnAgentOptions>;

/**
 * The machine-readable verdict an agent appends to its output as a fenced JSON
 * block (parsed by `parseAgentReport`). It is the structured signal the pipeline
 * routes on — evaluators emit `verdict` (+ `feedback` on revise), the closer
 * emits `prUrl`. Every field is optional so a non-emitting agent still produces
 * a valid (empty) report and the runner falls back to its text heuristic.
 */
export const PhaseReport = Schema.Struct({
  /** Evaluator decision: `pass` advances, `revise` bounces back to implement. */
  verdict: Schema.optional(Schema.Literal("pass", "revise")),
  /** On `revise`, the actionable feedback handed to the implementer. */
  feedback: Schema.optional(Schema.String),
  /** The pull-request URL the closer opened. */
  prUrl: Schema.optional(Schema.String),
  /** The merge commit SHA the closer produced in merge mode (no PR). */
  ref: Schema.optional(Schema.String),
});
export type PhaseReport = Schema.Schema.Type<typeof PhaseReport>;

export const SpawnAgentResult = Schema.Struct({
  provider: Schema.String,
  model: Schema.String,
  /** The agent's final textual result. */
  output: Schema.String,
  /** Structured summary the phase router consumes, when the agent emits one. */
  summary: Schema.optional(Schema.String),
  /** Parsed structured verdict, when the agent emitted a report block. */
  report: Schema.optional(PhaseReport),
  durationMs: Schema.Number,
});
export type SpawnAgentResult = Schema.Schema.Type<typeof SpawnAgentResult>;

/**
 * The runtime contract that abstracts agent spawn across providers. A concrete
 * implementation for a specific provider (claude-agent-sdk, pi, openrouter,
 * copilot) is an *adapter*. The claude adapter is the default runtime;
 * provider-routing dispatches each spawn to the right adapter.
 */
export interface AgentRuntime {
  readonly spawn: (options: SpawnAgentOptions) => Effect.Effect<SpawnAgentResult, AgentSpawnError>;
}

/** Effect service tag for the active {@link AgentRuntime}. */
export class Runtime extends Context.Tag("@ems/core/Runtime")<Runtime, AgentRuntime>() {}
