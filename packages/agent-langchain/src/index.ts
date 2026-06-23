/**
 * `@ems/agent-langchain` — the fallback {@link AgentRuntime} for non-Claude
 * providers. Pairs a LangChain chat model (`chatModelFor`) with a single-shot
 * `.invoke` and exposes it through the `@ems/core` `Runtime` service tag.
 *
 * OpenRouter is reached through the OpenAI-compatible client: `ChatOpenAI`
 * pointed at `https://openrouter.ai/api/v1` with `OPENROUTER_API_KEY`.
 */
import { ChatAnthropic } from "@langchain/anthropic";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { ChatOpenAI } from "@langchain/openai";
import {
  AgentSpawnError,
  type AgentRuntime,
  type ModelRef,
  Runtime,
  type SpawnAgentOptions,
  type SpawnAgentResult,
} from "@ems/core";
import { Effect, Layer } from "effect";

/** Base URL for OpenRouter's OpenAI-compatible endpoint. */
export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

/** The provider literals {@link ModelRef} accepts. */
type Provider = ModelRef["provider"];

const PROVIDERS: ReadonlyArray<Provider> = ["anthropic", "openrouter", "copilot", "pi", "google"];

const isProvider = (value: string): value is Provider =>
  (PROVIDERS as ReadonlyArray<string>).includes(value);

/**
 * Pure factory: build a configured LangChain chat model from a {@link ModelRef}.
 *
 * - `anthropic` → {@link ChatAnthropic}
 * - `openrouter` → {@link ChatOpenAI} pointed at {@link OPENROUTER_BASE_URL}
 * - `google` / everything else → {@link ChatOpenAI} (OpenAI-compatible default)
 *
 * Constructing a model never touches the network; a placeholder `apiKey` is
 * supplied when the matching env var is absent so the factory stays pure and
 * unit-testable offline.
 */
export const chatModelFor = (model: ModelRef): BaseChatModel => {
  switch (model.provider) {
    case "anthropic":
      return new ChatAnthropic({
        model: model.model,
        apiKey: process.env["ANTHROPIC_API_KEY"] ?? "missing-api-key",
      });
    case "openrouter":
      return new ChatOpenAI({
        model: model.model,
        apiKey: process.env["OPENROUTER_API_KEY"] ?? "missing-api-key",
        configuration: {
          baseURL: OPENROUTER_BASE_URL,
          defaultHeaders: {
            "HTTP-Referer": "https://github.com/ems-dev-harness",
            "X-Title": "ems-dev-harness",
          },
        },
      });
    default:
      // `google` and any other provider route through the OpenAI-compatible
      // client — OpenRouter fronts those models too, so this is a safe default.
      return new ChatOpenAI({
        model: model.model,
        apiKey: process.env["OPENAI_API_KEY"] ?? "missing-api-key",
      });
  }
};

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

/** Coerce a LangChain message's content (string | content blocks) to text. */
const textOf = (message: { text?: string; content?: unknown }): string => {
  if (typeof message.text === "string") return message.text;
  const { content } = message;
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
 * Concrete {@link AgentRuntime} backed by LangChain. `spawn` resolves a model
 * from `options.model` (or a default), single-shot invokes it with the prompt,
 * and reports the response text. The live `.invoke` is never exercised in tests.
 */
export const LangchainRuntime: AgentRuntime = {
  spawn: (options: SpawnAgentOptions) =>
    Effect.gen(function* () {
      const ref: ModelRef = options.model
        ? parseModelRef(options.model)
        : { provider: "openrouter", model: "openai/gpt-4o-mini" };
      const chat = chatModelFor(ref);
      const start = Date.now();

      const message = yield* Effect.tryPromise({
        try: () => chat.invoke(options.prompt),
        catch: (cause) =>
          new AgentSpawnError({
            provider: ref.provider,
            agent: options.agent,
            cause: cause instanceof Error ? cause.message : String(cause),
          }),
      });

      const result: SpawnAgentResult = {
        provider: ref.provider,
        model: ref.model,
        output: textOf(message),
        durationMs: Date.now() - start,
      };
      return result;
    }),
};

/** Effect `Layer` providing the `@ems/core` `Runtime` with {@link LangchainRuntime}. */
export const LangchainRuntimeLayer: Layer.Layer<Runtime> = Layer.succeed(Runtime, LangchainRuntime);
