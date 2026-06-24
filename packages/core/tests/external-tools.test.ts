import { expect, test } from "vite-plus/test";
import {
  describeMissing,
  EXTERNAL_TOOLS,
  externalToolsForAgent,
  missingTools,
  PONYTAIL,
  UNDERSTAND_ANYTHING,
} from "../src/index.ts";

test("the active registry maps each external tool to the agent that needs it", () => {
  expect(EXTERNAL_TOOLS).toContain(PONYTAIL);
  expect(externalToolsForAgent("quality")).toEqual([PONYTAIL]);
});

test("understand-anything is planned: defined but not active", () => {
  // The architect integration is planned, not yet active — the tool const
  // exists for an easy activation, but it must not be active (installed/
  // preflighted/required) until then.
  expect(EXTERNAL_TOOLS).not.toContain(UNDERSTAND_ANYTHING);
  expect(externalToolsForAgent("architect")).toEqual([]);
});

test("agents with no external dependency require nothing", () => {
  for (const agent of ["scout", "implement", "verify", "review", "close", "retrospective"]) {
    expect(externalToolsForAgent(agent)).toEqual([]);
  }
});

test("ponytail is a cli tool, understand-anything is an mcp tool", () => {
  expect(PONYTAIL.kind).toBe("cli");
  expect(UNDERSTAND_ANYTHING.kind).toBe("mcp");
});

test("missingTools returns the required tools absent from the available set", () => {
  const required = [PONYTAIL, UNDERSTAND_ANYTHING];
  expect(missingTools(required, new Set())).toEqual(required);
  expect(missingTools(required, new Set([PONYTAIL.probe]))).toEqual([UNDERSTAND_ANYTHING]);
  expect(missingTools(required, new Set([PONYTAIL.probe, UNDERSTAND_ANYTHING.probe]))).toEqual([]);
});

test("describeMissing names each tool, its install command, and the setup:pi hint", () => {
  const text = describeMissing([PONYTAIL]);
  expect(text).toContain("ponytail");
  expect(text).toContain(PONYTAIL.install);
  expect(text).toContain("setup:pi");
  expect(describeMissing([])).toBe("");
});
