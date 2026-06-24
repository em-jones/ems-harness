import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Effect } from "effect";
import { expect, test } from "vite-plus/test";
import type { ModelRegistry } from "@mariozechner/pi-coding-agent";
import type { Phase, SpawnAgentOptions } from "@ems/core";
import { PONYTAIL, UNDERSTAND_ANYTHING } from "@ems/core";
import {
  availableToolSet,
  mcpPluginEnabled,
  onPath,
  PiRuntime,
  type ToolProbe,
} from "../src/index.ts";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SETTINGS = join(REPO_ROOT, ".claude", "settings.json");

/** A registry whose model lookup always misses — exercises the post-preflight path. */
const emptyRegistry = { find: () => undefined } as unknown as ModelRegistry;

const spawnOptions = (agent: Phase): SpawnAgentOptions => ({
  agent,
  prompt: "noop",
  policy: { cwd: "/tmp/work", writable: false },
  timeoutMs: 1000,
});

// --- the real probe mechanism (genuine environment integration) -------------

test("onPath finds a binary that exists and rejects one that doesn't", () => {
  // `sh` is present on every POSIX runner; the bogus name never is.
  expect(onPath("sh")).toBe(true);
  expect(onPath("ems-definitely-not-a-real-binary-xyz")).toBe(false);
});

test("mcpPluginEnabled reads the real .claude/settings.json", () => {
  expect(mcpPluginEnabled("understand-anything", SETTINGS)).toBe(true);
  expect(mcpPluginEnabled("ponytail", SETTINGS)).toBe(true);
  expect(mcpPluginEnabled("not-an-enabled-plugin", SETTINGS)).toBe(false);
  expect(mcpPluginEnabled("understand-anything", "/no/such/settings.json")).toBe(false);
});

test("availableToolSet probes only the required tools", () => {
  const probe: ToolProbe = (tool) => tool === PONYTAIL;
  const set = availableToolSet([PONYTAIL, UNDERSTAND_ANYTHING], probe);
  expect(set.has(PONYTAIL.probe)).toBe(true);
  expect(set.has(UNDERSTAND_ANYTHING.probe)).toBe(false);
});

// --- preflight wiring in PiRuntime.spawn ------------------------------------

const absent: ToolProbe = () => false;
const present: ToolProbe = () => true;

test("spawn fails fast with an actionable error when the quality gate's tool is missing", async () => {
  const runtime = new PiRuntime(emptyRegistry, absent);
  const error = await Effect.runPromise(Effect.flip(runtime.spawn(spawnOptions("quality"))));
  expect(error._tag).toBe("AgentSpawnError");
  expect(error.agent).toBe("quality");
  expect(error.cause).toContain("ponytail");
  expect(error.cause).toContain("setup:pi");
});

test("phases with no external dependency skip preflight entirely", async () => {
  // `implement` needs no external tool, so even with every tool absent it gets
  // past preflight — and fails later at model resolution, proving preflight let
  // it through rather than blocking it.
  const runtime = new PiRuntime(emptyRegistry, absent);
  const error = await Effect.runPromise(Effect.flip(runtime.spawn(spawnOptions("implement"))));
  expect(error.cause).toContain("Model not found");
  expect(error.cause).not.toContain("setup:pi");
});

test("preflight passes when the required tool is present", async () => {
  // quality with the tool present should advance past preflight to model
  // resolution (same model-not-found terminus), not the missing-tool error.
  const runtime = new PiRuntime(emptyRegistry, present);
  const error = await Effect.runPromise(Effect.flip(runtime.spawn(spawnOptions("quality"))));
  expect(error.cause).toContain("Model not found");
  expect(error.cause).not.toContain("ponytail");
});
