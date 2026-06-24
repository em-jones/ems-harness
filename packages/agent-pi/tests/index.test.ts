import { expect, test } from "vite-plus/test";
import type { Phase } from "@ems/core";
import { phaseIsWritable, resolveModelRef, toolsetFor } from "../src/index.ts";

const CWD = "/work/repo";
const ALL_PHASES: ReadonlyArray<Phase> = [
  "scout",
  "implement",
  "verify",
  "review",
  "quality",
  "close",
  "retrospective",
];

/** Names of the pi tools in a set, lower-cased for stable comparison. */
const toolNames = (phase: Phase): string[] =>
  toolsetFor(phase, CWD).map((t) => t.name.toLowerCase());

test("scout is read-only: read + bash, no write/edit", () => {
  const names = toolNames("scout");
  expect(names).toContain("read");
  expect(names).toContain("bash");
  expect(names).not.toContain("write");
  expect(names).not.toContain("edit");
});

test("implement is writable: includes write + edit on top of read + bash", () => {
  const names = toolNames("implement");
  expect(names).toContain("read");
  expect(names).toContain("bash");
  expect(names).toContain("write");
  expect(names).toContain("edit");
});

test("evaluators (verify, review) are read-only", () => {
  for (const phase of ["verify", "review"] as const) {
    const names = toolNames(phase);
    expect(names).toContain("read");
    expect(names).toContain("bash");
    expect(names).not.toContain("write");
    expect(names).not.toContain("edit");
  }
});

test("only implement is writable; all other phases are read-only", () => {
  for (const phase of ALL_PHASES) {
    expect(phaseIsWritable(phase)).toBe(phase === "implement");
  }
});

test("every phase produces a non-empty tool set", () => {
  for (const phase of ALL_PHASES) {
    expect(toolsetFor(phase, CWD).length).toBeGreaterThan(0);
  }
});

test("read-only phases get exactly the base set (read + bash)", () => {
  for (const phase of ALL_PHASES) {
    if (phaseIsWritable(phase)) continue;
    expect(toolsetFor(phase, CWD).length).toBe(2);
  }
});

test("resolveModelRef defaults provider + model when override absent", () => {
  expect(resolveModelRef(undefined)).toEqual({
    provider: "anthropic",
    model: "claude-sonnet-4-6",
  });
});

test("resolveModelRef splits a provider/model override", () => {
  expect(resolveModelRef("pi/claude-opus-4-5")).toEqual({
    provider: "pi",
    model: "claude-opus-4-5",
  });
});

test("resolveModelRef keeps the default provider for a bare model id", () => {
  expect(resolveModelRef("claude-opus-4-5")).toEqual({
    provider: "anthropic",
    model: "claude-opus-4-5",
  });
});
