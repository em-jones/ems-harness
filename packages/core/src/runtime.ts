import { Context, type Effect, Schema } from "effect";
import type { AgentSpawnError } from "./errors.ts";
import { Phase } from "./domain/phase.ts";

/**
 * Where the spawned agent may touch the filesystem. The flue harness maps
 * this to a sandbox (virtual / local / remote container).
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
  policy: WorkspacePolicy,
  /** Provider/model override, e.g. "anthropic/claude-sonnet-4-6". */
  model: Schema.optional(Schema.String),
  timeoutMs: Schema.optionalWith(Schema.Number, { default: () => 600_000 }),
});
export type SpawnAgentOptions = Schema.Schema.Type<typeof SpawnAgentOptions>;

export const SpawnAgentResult = Schema.Struct({
  provider: Schema.String,
  model: Schema.String,
  /** The agent's final textual result. */
  output: Schema.String,
  /** Structured summary the phase router consumes, when the agent emits one. */
  summary: Schema.optional(Schema.String),
  durationMs: Schema.Number,
});
export type SpawnAgentResult = Schema.Schema.Type<typeof SpawnAgentResult>;

/**
 * The runtime contract that abstracts agent spawn across providers. A concrete
 * implementation for a specific provider (claude-agent-sdk, pi, langchain,
 * copilot, openrouter) is an *adapter*. The flue harness is the default
 * runtime; provider-routing dispatches each spawn to the right adapter.
 */
export interface AgentRuntime {
  readonly spawn: (options: SpawnAgentOptions) => Effect.Effect<SpawnAgentResult, AgentSpawnError>;
}

/** Effect service tag for the active {@link AgentRuntime}. */
export class Runtime extends Context.Tag("@ems/core/Runtime")<Runtime, AgentRuntime>() {}
