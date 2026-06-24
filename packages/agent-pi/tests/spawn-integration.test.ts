import { describe, expect, it, vi } from "vite-plus/test";
import { Effect, Exit } from "effect";
import type { ModelRegistry } from "@mariozechner/pi-coding-agent";
import type { SpawnAgentOptions } from "@ems/core";

/**
 * Agent integration — the `PiRuntime.spawn` seam, deterministic (no LLM, no
 * network). Guide: case's `langfuse-mocked-agent.e2e` Tier 1.
 *
 * The unit spec (`index.test.ts`) only covers the *pure* seams — `toolsetFor`,
 * `resolveModelRef`. It never drives `spawn`, so the actual integration the
 * adapter exists for is untested: build a pi `Agent`, subscribe to its event
 * stream, run `agent.prompt`, fold the transcript into a `SpawnAgentResult`, and
 * map failures to `AgentSpawnError`. This spec mocks ONLY `@mariozechner/pi-agent-core`'s
 * `Agent` (the one network boundary) with a class that replays a scripted event
 * sequence, then asserts the real adapter wired it through correctly. The tool
 * constructors and `makeAgentResult` parsing stay REAL.
 */

// Mock pi's Agent: a real `class` (so `new Agent()` works under Bun) that records
// the prompt and emits the exact event shapes `PiRuntime` subscribes to.
const { MockAgent, captured } = vi.hoisted(() => {
  const captured = { prompt: "", aborted: false };
  class MockAgent {
    private listeners: Array<(e: unknown) => unknown> = [];
    constructor(public opts: unknown) {}
    subscribe(cb: (e: unknown) => unknown): () => void {
      this.listeners.push(cb);
      return () => {};
    }
    async prompt(input: string): Promise<void> {
      captured.prompt = input;
      for (const cb of this.listeners) {
        // Streamed deltas first (the fallback), then the terminal transcript.
        cb({
          type: "message_update",
          assistantMessageEvent: { type: "text_delta", delta: "verified " },
        });
        cb({
          type: "message_update",
          assistantMessageEvent: { type: "text_delta", delta: "the change" },
        });
        cb({
          type: "agent_end",
          messages: [
            { role: "user", content: [{ type: "text", text: "verify the change" }] },
            {
              role: "assistant",
              content: [
                { type: "text", text: 'verified the change\n\n```json\n{"verdict":"pass"}\n```' },
              ],
            },
          ],
        });
      }
    }
    abort(): void {
      captured.aborted = true;
    }
  }
  return { MockAgent, captured };
});

vi.mock("@mariozechner/pi-agent-core", () => ({ Agent: MockAgent }));

const { PiRuntime } = await import("../src/index.ts");

/** A registry whose `find` resolves a model — the real metadata lookup is out of
 *  scope for the event→result wiring this spec exercises. */
const registryFinding = (model: unknown): ModelRegistry =>
  ({ find: () => model }) as unknown as ModelRegistry;

const optionsFor = (over: Partial<SpawnAgentOptions> = {}): SpawnAgentOptions => ({
  agent: "verify", // read-only phase → no external-tool preflight to satisfy
  prompt: "verify the change",
  policy: { cwd: process.cwd(), writable: false },
  timeoutMs: 5_000,
  ...over,
});

describe("PiRuntime.spawn integration (mocked pi Agent)", () => {
  it("folds the agent transcript into a completed result with provider/model/duration", async () => {
    const runtime = new PiRuntime(registryFinding({ id: "claude-sonnet-4-6" }));

    const res = await Effect.runPromise(runtime.spawn(optionsFor()));

    expect(res.provider).toBe("pi");
    expect(res.model).toBe("anthropic/claude-sonnet-4-6");
    expect(res.output).toContain("verified the change");
    expect(res.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("parses the agent's fenced report block through the real makeAgentResult", async () => {
    const runtime = new PiRuntime(registryFinding({ id: "claude-sonnet-4-6" }));

    const res = await Effect.runPromise(runtime.spawn(optionsFor()));

    expect(res.report).toEqual({ verdict: "pass" });
  });

  it("forwards the assembled prompt to the pi agent", async () => {
    const runtime = new PiRuntime(registryFinding({ id: "claude-sonnet-4-6" }));

    await Effect.runPromise(runtime.spawn(optionsFor({ prompt: "scout the repo" })));

    expect(captured.prompt).toBe("scout the repo");
  });

  it("honours a provider/model override in the result's model field", async () => {
    const runtime = new PiRuntime(registryFinding({ id: "claude-opus-4-5" }));

    const res = await Effect.runPromise(runtime.spawn(optionsFor({ model: "pi/claude-opus-4-5" })));

    expect(res.model).toBe("pi/claude-opus-4-5");
  });

  it("maps an unresolvable model to AgentSpawnError instead of throwing", async () => {
    const runtime = new PiRuntime(registryFinding(undefined));

    const exit = await Effect.runPromiseExit(runtime.spawn(optionsFor()));

    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const err = exit.cause.toJSON() as { _tag?: string };
      // The failure is the typed AgentSpawnError carrying an actionable cause.
      expect(JSON.stringify(err)).toContain("Model not found");
    }
  });
});
