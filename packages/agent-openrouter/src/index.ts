/**
 * `@ems/agent-openrouter` — the broad-provider fallback {@link AgentRuntime}.
 *
 * A thin, dependency-free adapter over OpenRouter's OpenAI-compatible
 * chat-completions endpoint: `spawn` builds a request from the prompt, POSTs it
 * with the platform `fetch`, and reports the assistant text. No LangChain, no
 * provider SDK — OpenRouter fronts Anthropic, OpenAI, Google, Mistral, … so one
 * HTTP call buys provider breadth. Every failure maps into a `@ems/core`
 * `AgentSpawnError`; no thrown exception crosses the boundary.
 *
 * Single-shot by design, exactly like the LangChain adapter it replaces: no
 * tools, no sandbox. claude/pi remain the per-node executors; this is the
 * reach-any-model fallback that satisfies the same `@ems/core` `Runtime` tag.
 */
import {
  AgentSpawnError,
  type AgentRuntime,
  makeAgentResult,
  type ModelRef,
  Runtime,
  type SpawnAgentOptions,
} from "@ems/core";
import { Effect, Layer } from "effect";

/** Base URL for OpenRouter's OpenAI-compatible endpoint. */
export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

/** The chat-completions endpoint this adapter POSTs to. */
export const CHAT_COMPLETIONS_URL = `${OPENROUTER_BASE_URL}/chat/completions`;

/** Provider label stamped on every result this adapter produces. */
const PROVIDER = "openrouter";

/** Default model when a spawn does not override it. */
export const DEFAULT_MODEL = "openai/gpt-4o-mini";

/** Identifying headers OpenRouter attributes requests with. */
const ATTRIBUTION_HEADERS = {
  "HTTP-Referer": "https://github.com/ems-dev-harness",
  "X-Title": "ems-dev-harness",
} as const;

/** The provider literals {@link ModelRef} accepts. */
type Provider = ModelRef["provider"];

const PROVIDERS: ReadonlyArray<Provider> = ["anthropic", "openrouter", "copilot", "pi", "google"];

const isProvider = (value: string): value is Provider =>
  (PROVIDERS as ReadonlyArray<string>).includes(value);

/**
 * Parse a `"provider/model"` string into a {@link ModelRef}. The model portion
 * may itself contain slashes (e.g. `"openrouter/google/gemini-2.5-pro"`); only
 * the first segment is treated as the provider. A bare string with no provider
 * prefix, or an unrecognised provider, defaults to `openrouter`.
 */
export const parseModelRef = (raw: string): ModelRef => {
  const slash = raw.indexOf("/");
  if (slash === -1) {
    return { provider: "openrouter", model: raw };
  }
  const head = raw.slice(0, slash);
  const rest = raw.slice(slash + 1);
  if (isProvider(head)) {
    return { provider: head, model: rest };
  }
  return { provider: "openrouter", model: raw };
};

/**
 * The OpenRouter model id for a ref. OpenRouter namespaces models as
 * `vendor/model` (e.g. `anthropic/claude-sonnet-4-6`). A ref whose model
 * already carries a slash is passed through unchanged; otherwise the provider
 * is prefixed so a bare id still resolves.
 */
export const openrouterModelId = (ref: ModelRef): string =>
  ref.model.includes("/") ? ref.model : `${ref.provider}/${ref.model}`;

/** Pure: the JSON request body for a single-shot chat completion. */
export const chatRequestBody = (
  model: string,
  prompt: string,
): { model: string; messages: ReadonlyArray<{ role: "user"; content: string }> } => ({
  model,
  messages: [{ role: "user", content: prompt }],
});

/** Pure: pull assistant text out of an OpenRouter chat-completions response. */
export const responseText = (body: unknown): string => {
  const choices = (body as { choices?: ReadonlyArray<{ message?: { content?: unknown } }> })
    ?.choices;
  const content = choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((block) =>
        typeof block === "string" ? block : ((block as { text?: string }).text ?? ""),
      )
      .join("");
  }
  return "";
};

/**
 * Concrete {@link AgentRuntime} backed by OpenRouter. `spawn` resolves a model
 * from `options.model` (or {@link DEFAULT_MODEL}), single-shot POSTs the prompt
 * to {@link CHAT_COMPLETIONS_URL}, and reports the response text. The live
 * `fetch` is never exercised in tests, which drive the pure helpers directly.
 */
export const OpenrouterRuntime: AgentRuntime = {
  spawn: (options: SpawnAgentOptions) =>
    Effect.gen(function* () {
      const ref: ModelRef = options.model
        ? parseModelRef(options.model)
        : { provider: "openrouter", model: DEFAULT_MODEL };
      const modelId = openrouterModelId(ref);
      const start = Date.now();

      const output = yield* Effect.tryPromise({
        try: async (signal) => {
          const res = await fetch(CHAT_COMPLETIONS_URL, {
            method: "POST",
            signal,
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${process.env["OPENROUTER_API_KEY"] ?? ""}`,
              ...ATTRIBUTION_HEADERS,
            },
            body: JSON.stringify(chatRequestBody(modelId, options.prompt)),
          });
          if (!res.ok) {
            const detail = await res.text().catch(() => "");
            throw new Error(
              `OpenRouter ${res.status} ${res.statusText}${detail ? `: ${detail.slice(0, 500)}` : ""}`,
            );
          }
          return responseText(await res.json());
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
              cause: `OpenRouter request timed out after ${options.timeoutMs}ms`,
            }),
        }),
      );

      return makeAgentResult({
        provider: PROVIDER,
        model: modelId,
        output,
        durationMs: Date.now() - start,
      });
    }),
};

/** Effect `Layer` providing the `@ems/core` `Runtime` with {@link OpenrouterRuntime}. */
export const OpenrouterRuntimeLayer: Layer.Layer<Runtime> = Layer.succeed(
  Runtime,
  OpenrouterRuntime,
);
