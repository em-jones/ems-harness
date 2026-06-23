import { Phase } from "@ems/core";
import { Effect } from "effect";
import { expect, test } from "vite-plus/test";
import {
  DEFAULT_MODEL,
  FLUE_PROFILES,
  type FlueSessionRunner,
  makeFlueRuntime,
  PROVIDER,
  selectProfile,
} from "../src/index.ts";

const ALL_PHASES = Phase.literals;

const policy = { cwd: "/tmp/work", writable: true } as const;

/** An offline runner: echoes the phase + prompt, never touches a model. */
const fakeRunner: FlueSessionRunner = (input) =>
  Promise.resolve({
    output: `${input.profile.phase}:${input.options.prompt}`,
    summary: `ran ${input.model}`,
  });

test("a profile exists for every Phase", () => {
  for (const phase of ALL_PHASES) {
    const profile = FLUE_PROFILES[phase];
    expect(profile, `missing profile for ${phase}`).toBeDefined();
    expect(profile.phase).toBe(phase);
  }
  expect(Object.keys(FLUE_PROFILES).sort()).toEqual([...ALL_PHASES].sort());
});

test("every profile has a non-empty instructions string and the default model", () => {
  for (const phase of ALL_PHASES) {
    const profile = FLUE_PROFILES[phase];
    expect(profile.instructions.trim().length).toBeGreaterThan(0);
    expect(profile.model).toBe(DEFAULT_MODEL);
    expect(profile.tools.length).toBeGreaterThan(0);
  }
});

test("scout's sandbox is read-only; all other phases are writable", () => {
  expect(selectProfile("scout").readOnly).toBe(true);
  for (const phase of ALL_PHASES) {
    if (phase !== "scout") {
      expect(selectProfile(phase).readOnly, `${phase} should be writable`).toBe(false);
    }
  }
});

test("scout carries no PR-capable tools", () => {
  const names = selectProfile("scout").tools.map((t) => t.name);
  expect(names).not.toContain("record_pull_request");
  expect(names).toContain("record_finding");
});

test("selectProfile maps each Phase to its own flue definition", () => {
  for (const phase of ALL_PHASES) {
    const profile = selectProfile(phase);
    expect(profile.phase).toBe(phase);
    expect(profile.definition.__flueAgentDefinition).toBe(true);
  }
});

test("spawn selects the profile by options.agent and returns a SpawnAgentResult", async () => {
  const runtime = makeFlueRuntime(fakeRunner);
  const result = await Effect.runPromise(
    runtime.spawn({ agent: "implement", prompt: "fix the bug", policy, timeoutMs: 1000 }),
  );
  expect(result.provider).toBe(PROVIDER);
  expect(result.model).toBe(DEFAULT_MODEL);
  expect(result.output).toBe("implement:fix the bug");
  expect(result.summary).toBe(`ran ${DEFAULT_MODEL}`);
  expect(result.durationMs).toBeGreaterThanOrEqual(0);
});

test("spawn honors an explicit model override", async () => {
  const seen: string[] = [];
  const runtime = makeFlueRuntime((input) => {
    seen.push(input.model);
    return Promise.resolve({ output: "ok" });
  });
  const result = await Effect.runPromise(
    runtime.spawn({
      agent: "scout",
      prompt: "explore",
      policy: { cwd: "/tmp/work", writable: false },
      model: "anthropic/claude-opus-4-6",
      timeoutMs: 1000,
    }),
  );
  expect(seen).toEqual(["anthropic/claude-opus-4-6"]);
  expect(result.model).toBe("anthropic/claude-opus-4-6");
});

test("spawn maps a runner rejection into an AgentSpawnError", async () => {
  const runtime = makeFlueRuntime(() => Promise.reject(new Error("boom")));
  const error = await Effect.runPromise(
    runtime.spawn({ agent: "review", prompt: "review", policy, timeoutMs: 1000 }).pipe(Effect.flip),
  );
  expect(error._tag).toBe("AgentSpawnError");
  expect(error.provider).toBe(PROVIDER);
  expect(error.agent).toBe("review");
  expect(error.cause).toContain("boom");
});
