import { ChatAnthropic } from "@langchain/anthropic";
import { ChatOpenAI } from "@langchain/openai";
import type { ModelRef } from "@ems/core";
import { expect, test } from "vite-plus/test";
import { chatModelFor, OPENROUTER_BASE_URL, parseModelRef } from "../src/index.ts";

// chatModelFor — model class per provider (no network: constructing a chat
// model only configures a client, it does not make a request).

test("chatModelFor: anthropic → ChatAnthropic", () => {
  const m = chatModelFor({ provider: "anthropic", model: "claude-sonnet-4-6" });
  expect(m).toBeInstanceOf(ChatAnthropic);
  expect((m as ChatAnthropic).model).toBe("claude-sonnet-4-6");
});

test("chatModelFor: openrouter → ChatOpenAI pointed at the OpenRouter base URL", () => {
  const m = chatModelFor({
    provider: "openrouter",
    model: "google/gemini-2.5-pro",
  });
  expect(m).toBeInstanceOf(ChatOpenAI);
  // The OpenRouter branch must override the OpenAI client base URL.
  expect((m as ChatOpenAI).clientConfig.baseURL).toBe(OPENROUTER_BASE_URL);
});

test("chatModelFor: google → ChatOpenAI (OpenAI-compatible default)", () => {
  const m = chatModelFor({ provider: "google", model: "gemini-2.5-flash" });
  expect(m).toBeInstanceOf(ChatOpenAI);
  // The default branch does NOT set the OpenRouter base URL.
  expect((m as ChatOpenAI).clientConfig.baseURL).not.toBe(OPENROUTER_BASE_URL);
});

test("chatModelFor: copilot/pi fall through to the OpenAI-compatible default", () => {
  expect(chatModelFor({ provider: "copilot", model: "x" })).toBeInstanceOf(ChatOpenAI);
  expect(chatModelFor({ provider: "pi", model: "y" })).toBeInstanceOf(ChatOpenAI);
});

// parseModelRef — "provider/model" string parsing.

test("parseModelRef: splits provider from model", () => {
  expect(parseModelRef("anthropic/claude-sonnet-4-6")).toEqual({
    provider: "anthropic",
    model: "claude-sonnet-4-6",
  } satisfies ModelRef);
});

test("parseModelRef: only the first segment is the provider", () => {
  expect(parseModelRef("openrouter/google/gemini-2.5-pro")).toEqual({
    provider: "openrouter",
    model: "google/gemini-2.5-pro",
  } satisfies ModelRef);
});

test("parseModelRef: bare string defaults to openrouter", () => {
  expect(parseModelRef("gpt-4o-mini")).toEqual({
    provider: "openrouter",
    model: "gpt-4o-mini",
  } satisfies ModelRef);
});

test("parseModelRef: unknown provider prefix defaults to openrouter, keeping the full string as the model", () => {
  expect(parseModelRef("mistral/large")).toEqual({
    provider: "openrouter",
    model: "mistral/large",
  } satisfies ModelRef);
});
