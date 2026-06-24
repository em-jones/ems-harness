import type { ModelRef } from "@ems/core";
import { expect, test } from "vite-plus/test";
import { chatRequestBody, openrouterModelId, parseModelRef, responseText } from "../src/index.ts";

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

// openrouterModelId — vendor/model namespacing.

test("openrouterModelId: prefixes the provider when the model has no slash", () => {
  expect(openrouterModelId({ provider: "anthropic", model: "claude-sonnet-4-6" })).toBe(
    "anthropic/claude-sonnet-4-6",
  );
});

test("openrouterModelId: passes through a model that already carries a vendor slash", () => {
  expect(openrouterModelId({ provider: "openrouter", model: "google/gemini-2.5-pro" })).toBe(
    "google/gemini-2.5-pro",
  );
});

// chatRequestBody — single-shot request shape.

test("chatRequestBody: wraps the prompt as a single user message", () => {
  expect(chatRequestBody("openai/gpt-4o-mini", "hello")).toEqual({
    model: "openai/gpt-4o-mini",
    messages: [{ role: "user", content: "hello" }],
  });
});

// responseText — assistant text extraction.

test("responseText: reads string content from the first choice", () => {
  expect(responseText({ choices: [{ message: { content: "hi there" } }] })).toBe("hi there");
});

test("responseText: concatenates content blocks", () => {
  expect(
    responseText({ choices: [{ message: { content: [{ text: "a" }, { text: "b" }] } }] }),
  ).toBe("ab");
});

test("responseText: returns empty string for a malformed/empty body", () => {
  expect(responseText({})).toBe("");
  expect(responseText(null)).toBe("");
  expect(responseText({ choices: [] })).toBe("");
});
