/**
 * `@ems/agent-claude` — an {@link AgentRuntime} adapter backed by the Claude
 * Agent SDK (`@anthropic-ai/claude-agent-sdk`), ported to Effect.
 *
 * The SDK exposes a `query({ prompt, options })` call that yields an async
 * stream of `SDKMessage` frames. We collect assistant text into
 * `SpawnAgentResult.output`, prefer the canonical `result` frame when present,
 * and map every failure into a `@ems/core` `AgentSpawnError` — no thrown
 * exceptions cross the boundary.
 */
import {
  query,
  type Options,
  type PermissionMode,
  type SDKMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { Effect, Layer } from "effect";
import {
  AgentSpawnError,
  type AgentRuntime,
  makeAgentResult,
  Runtime,
  type SpawnAgentOptions,
  type SpawnAgentResult,
} from "@ems/core";

/** Provider label stamped on every result this adapter produces. */
const PROVIDER = "anthropic";

/** Default model when `options.model` is absent. A current Claude family id. */
export const DEFAULT_MODEL = "claude-sonnet-4-6";

/** Read-only tool allowlist (scout). Bash covers rg/find for exploration. */
const READ_ONLY_TOOLS = ["Read", "Bash", "Grep", "Glob"];
/** Mutable roles add file mutation on top of the read-only set. */
const MUTABLE_TOOLS = [...READ_ONLY_TOOLS, "Write", "Edit"];

/**
 * A model override may carry a `provider/model` prefix (e.g.
 * `anthropic/claude-sonnet-4-6`). The SDK wants the bare model id, so strip a
 * leading `provider/` segment when present.
 */
const stripProvider = (model: string): string => {
  const slash = model.indexOf("/");
  return slash === -1 ? model : model.slice(slash + 1);
};

/** The resolved (provider-stripped) model id for a spawn. */
export const resolveModel = (options: SpawnAgentOptions): string =>
  options.model ? stripProvider(options.model) : DEFAULT_MODEL;

/**
 * Pure mapping from the harness's {@link SpawnAgentOptions} onto the SDK's
 * {@link Options} object. This is the unit-tested seam: it makes no network
 * call and constructs no `AbortController`, so it is deterministic.
 *
 * - `policy.writable` selects the permission mode + tool surface: writable
 *   roles get `bypassPermissions` + Write/Edit; read-only (scout) is pinned to
 *   `default` with Write/Edit explicitly disallowed.
 * - `model` is resolved with {@link resolveModel}.
 * - `cwd` passes through from `policy.cwd`.
 */
export const toQueryOptions = (options: SpawnAgentOptions): Options => {
  const writable = options.policy.writable;
  const permissionMode: PermissionMode = writable ? "bypassPermissions" : "default";
  return {
    model: resolveModel(options),
    cwd: options.policy.cwd,
    permissionMode,
    allowedTools: writable ? MUTABLE_TOOLS : READ_ONLY_TOOLS,
    disallowedTools: writable ? [] : ["Write", "Edit"],
    allowDangerouslySkipPermissions: writable,
    // The role's system prompt (body of `agents/<phase>.md`) when the spawn carries one.
    ...(options.systemPrompt ? { systemPrompt: options.systemPrompt } : {}),
  };
};

/** Pull assistant text out of one SDK frame; "" for non-text frames. */
const assistantText = (message: SDKMessage): string => {
  if (message.type !== "assistant") return "";
  let text = "";
  for (const block of message.message.content) {
    if (block.type === "text") text += block.text;
  }
  return text;
};

/**
 * The Claude Agent SDK adapter. `spawn` wraps the SDK's streaming `query` in an
 * Effect, enforces `options.timeoutMs` via an `AbortController`, accumulates
 * assistant text, and maps every failure into {@link AgentSpawnError}.
 */
export class ClaudeRuntime implements AgentRuntime {
  spawn(options: SpawnAgentOptions): Effect.Effect<SpawnAgentResult, AgentSpawnError> {
    const model = resolveModel(options);
    const sdkOptions = toQueryOptions(options);

    return Effect.gen(function* () {
      const start = Date.now();

      const output = yield* Effect.tryPromise({
        try: async (signal) => {
          const abortController = new AbortController();
          // Bridge Effect's interruption / our timeout to the SDK abort.
          signal.addEventListener("abort", () => abortController.abort(), { once: true });

          let collected = "";
          for await (const message of query({
            prompt: options.prompt,
            options: { ...sdkOptions, abortController },
          })) {
            collected += assistantText(message);
            // The result frame carries the canonical final text + usage.
            if (message.type === "result") {
              if (message.subtype === "success" && message.result) collected = message.result;
              break;
            }
          }
          return collected;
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
              cause: `Claude Agent SDK timed out after ${options.timeoutMs}ms`,
            }),
        }),
      );

      return makeAgentResult({
        provider: PROVIDER,
        model,
        output,
        durationMs: Date.now() - start,
      });
    });
  }
}

/** Effect `Layer` providing the `@ems/core` `Runtime` tag with {@link ClaudeRuntime}. */
export const ClaudeRuntimeLayer: Layer.Layer<Runtime> = Layer.succeed(Runtime, new ClaudeRuntime());
