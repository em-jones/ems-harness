import { describe, expect, it } from "vite-plus/test";
import { Effect } from "effect";
import type { SpawnAgentOptions } from "@ems/core";
import { PiRuntime } from "../src/index.ts";

/**
 * Agent integration — Tier 2: a REAL pi agent against a REAL model. Guide:
 * case's `langfuse-llm-smoke.e2e`.
 *
 * Spawns through the production `PiRuntime` (real `ModelRegistry`, real
 * `@mariozechner/pi-*` agent loop) and asserts a non-empty text result — the one
 * thing only a live provider call proves. Non-deterministic and billable, so it
 * is gated behind its own flag and never runs in the default suite.
 *
 * Gate: `AGENT_E2E=1` + working model auth (the pi auth store / provider API key
 * the registry resolves). Run from this package with the env exported, e.g.
 *   AGENT_E2E=1 vp test agent-llm-smoke
 * The `scout` role is read-only, so it is safe to spawn in any cwd.
 */

const enabled = (): boolean => process.env.AGENT_E2E === "1";

describe.skipIf(!enabled())("agent-pi e2e — real model spawn", () => {
  it("spawns a real pi agent and returns its text output", async () => {
    const runtime = new PiRuntime();

    const options: SpawnAgentOptions = {
      agent: "scout",
      prompt: "Reply with EXACTLY the word OK and nothing else.",
      policy: { cwd: process.cwd(), writable: false },
      timeoutMs: 120_000,
    };

    const res = await Effect.runPromise(runtime.spawn(options));

    expect(res.provider).toBe("pi");
    expect(res.output.length).toBeGreaterThan(0);
    expect(res.durationMs).toBeGreaterThan(0);
  }, 180_000);
});
