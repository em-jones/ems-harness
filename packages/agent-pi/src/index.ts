/**
 * `@ems/agent-pi` — an {@link AgentRuntime} adapter backed by Mario Zechner's
 * pi coding agent (`@mariozechner/pi-*`), ported to Effect.
 *
 * The pi `Agent` (from `@mariozechner/pi-agent-core`) is a stateful wrapper
 * around the agent loop: we construct it with a `streamSimple` stream function,
 * a resolved `Model`, and a per-phase tool set, drive it with `agent.prompt()`,
 * and collect the final assistant text into `SpawnAgentResult.output`. Every
 * failure maps into a `@ems/core` `AgentSpawnError` — no thrown exception
 * crosses the boundary.
 */
import { Agent } from "@mariozechner/pi-agent-core";
import type { AgentEvent, AgentTool } from "@mariozechner/pi-agent-core";
import { streamSimple } from "@mariozechner/pi-ai";
import type { Api, Model } from "@mariozechner/pi-ai";
import {
  AuthStorage,
  ModelRegistry,
  createBashTool,
  createEditTool,
  createReadTool,
  createWriteTool,
} from "@mariozechner/pi-coding-agent";
import { Effect, Layer } from "effect";
import {
  AgentSpawnError,
  type AgentRuntime,
  describeMissing,
  externalToolsForAgent,
  makeAgentResult,
  missingTools,
  type Phase,
  phaseIsWritable,
  Runtime,
  type SpawnAgentOptions,
  type SpawnAgentResult,
} from "@ems/core";
import { availableToolSet, nodeToolProbe, type ToolProbe } from "./tool-probe.ts";

export { phaseIsWritable } from "@ems/core";
export {
  availableToolSet,
  mcpPluginEnabled,
  nodeToolProbe,
  onPath,
  type ToolProbe,
} from "./tool-probe.ts";

/** Provider label stamped on every result this adapter produces. */
const PROVIDER = "pi";

/**
 * Default `provider/model` when `options.model` is absent. pi resolves models
 * through its registry, so the provider half matters as much as the id.
 */
export const DEFAULT_PROVIDER = "anthropic";
export const DEFAULT_MODEL = "claude-sonnet-4-6";

/**
 * The pi tool set for a phase, rooted at `cwd`.
 *
 * - Read-only base (every phase): `read` + `bash`. Glob/grep are reached
 *   through the bash tool.
 * - Writable phases (`implement`) additionally get `write` + `edit`.
 *
 * This is the pure, unit-tested seam: it constructs tool definitions but makes
 * no network call and spawns no agent, so it is deterministic.
 */
export const toolsetFor = (phase: Phase, cwd: string): AgentTool[] => {
  const base: AgentTool[] = [createReadTool(cwd), createBashTool(cwd)];
  if (phaseIsWritable(phase)) {
    base.push(createWriteTool(cwd), createEditTool(cwd));
  }
  return base;
};

/**
 * Split a model override into `{ provider, model }`. A `provider/model` prefix
 * (e.g. `anthropic/claude-sonnet-4-6`) is honoured; a bare id keeps the
 * default provider.
 */
export const resolveModelRef = (model: string | undefined): { provider: string; model: string } => {
  if (!model) return { provider: DEFAULT_PROVIDER, model: DEFAULT_MODEL };
  const slash = model.indexOf("/");
  if (slash === -1) return { provider: DEFAULT_PROVIDER, model };
  return { provider: model.slice(0, slash), model: model.slice(slash + 1) };
};

/** Concatenate the text content of an assistant message. */
const assistantText = (content: ReadonlyArray<{ type: string }>): string => {
  let text = "";
  for (const block of content) {
    if (block.type === "text") text += (block as { type: "text"; text: string }).text;
  }
  return text;
};

/**
 * Pull the final assistant text out of the agent's terminal `agent_end` event.
 * Falls back to the last assistant message anywhere in the transcript.
 */
const finalText = (messages: ReadonlyArray<{ role?: string; content?: unknown }>): string => {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role === "assistant" && Array.isArray(m.content)) {
      return assistantText(m.content as ReadonlyArray<{ type: string }>);
    }
  }
  return "";
};

/**
 * The pi adapter. `spawn` builds a pi `Agent` with the resolved model and the
 * per-phase tool set, runs `options.prompt`, accumulates assistant text (final
 * `agent_end` transcript preferred, streamed text deltas as a fallback), and
 * maps every failure into {@link AgentSpawnError}. Tests exercise the
 * deterministic seams — {@link toolsetFor}, tool preflight, and model
 * resolution — and stop at the first failure; only the live agent run reaches
 * the network, which tests never trigger.
 */
export class PiRuntime implements AgentRuntime {
  private readonly registry: ModelRegistry;
  private readonly probe: ToolProbe;

  constructor(registry?: ModelRegistry, probe: ToolProbe = nodeToolProbe) {
    this.registry = registry ?? ModelRegistry.create(AuthStorage.create());
    this.probe = probe;
  }

  /**
   * Fail fast when an agent's required external tools (ponytail, understand-
   * anything — see `@ems/core` external-tools) are absent, so the spawn returns
   * an actionable `AgentSpawnError` pointing at `setup:pi` instead of letting
   * the agent burn a turn discovering a missing binary or MCP server.
   */
  private preflightTools(options: SpawnAgentOptions): AgentSpawnError | undefined {
    const required = externalToolsForAgent(options.agent);
    if (required.length === 0) return undefined;
    const missing = missingTools(required, availableToolSet(required, this.probe));
    if (missing.length === 0) return undefined;
    return new AgentSpawnError({
      provider: PROVIDER,
      agent: options.agent,
      cause: describeMissing(missing),
    });
  }

  spawn(options: SpawnAgentOptions): Effect.Effect<SpawnAgentResult, AgentSpawnError> {
    const ref = resolveModelRef(options.model);
    const tools = toolsetFor(options.agent, options.policy.cwd);
    const registry = this.registry;
    const preflightError = this.preflightTools(options);

    return Effect.gen(function* () {
      if (preflightError) return yield* Effect.fail(preflightError);
      const start = Date.now();

      const model: Model<Api> = yield* Effect.sync(() =>
        registry.find(ref.provider, ref.model),
      ).pipe(
        Effect.flatMap((found) =>
          found
            ? Effect.succeed(found)
            : Effect.fail(
                new AgentSpawnError({
                  provider: PROVIDER,
                  agent: options.agent,
                  cause: `Model not found: ${ref.provider}/${ref.model}`,
                }),
              ),
        ),
      );

      const output = yield* Effect.tryPromise({
        try: async (signal) => {
          const agent = new Agent({
            initialState: { systemPrompt: "", model, tools },
            streamFn: streamSimple,
          });
          // Bridge Effect interruption / our timeout to the pi agent abort.
          signal.addEventListener("abort", () => agent.abort(), { once: true });

          let streamed = "";
          let collected = "";
          agent.subscribe((event: AgentEvent) => {
            if (
              event.type === "message_update" &&
              event.assistantMessageEvent.type === "text_delta"
            ) {
              streamed += event.assistantMessageEvent.delta;
            }
            if (event.type === "agent_end") {
              collected = finalText(
                event.messages as ReadonlyArray<{ role?: string; content?: unknown }>,
              );
            }
          });

          await agent.prompt(options.prompt);
          return collected || streamed;
        },
        catch: (cause) =>
          new AgentSpawnError({
            provider: PROVIDER,
            agent: options.agent,
            cause: cause instanceof Error ? cause.message : String(cause),
          }),
      }).pipe(
        Effect.timeoutFail({
          duration: `${options.timeoutMs} millis`,
          onTimeout: () =>
            new AgentSpawnError({
              provider: PROVIDER,
              agent: options.agent,
              cause: `pi agent timed out after ${options.timeoutMs}ms`,
            }),
        }),
      );

      return makeAgentResult({
        provider: PROVIDER,
        model: `${ref.provider}/${ref.model}`,
        output,
        durationMs: Date.now() - start,
      });
    });
  }
}

/** Effect `Layer` providing the `@ems/core` `Runtime` tag with {@link PiRuntime}. */
export const PiRuntimeLayer: Layer.Layer<Runtime> = Layer.succeed(Runtime, new PiRuntime());
