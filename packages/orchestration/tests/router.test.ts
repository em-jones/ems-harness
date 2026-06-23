import {
  initialState,
  type PipelineState,
  reduceEvents,
  PhaseCompleted,
  PhaseStarted,
  RevisionRequested,
  Task,
} from "@ems/core";
import { describe, expect, test } from "vite-plus/test";
import { nextPhase } from "../src/router.ts";

const task = (overrides: Partial<ConstructorParameters<typeof Task>[0]> = {}): Task =>
  new Task({
    taskId: "td-1",
    title: "Fix the thing",
    description: "do it",
    slug: "fix-the-thing",
    repo: "demo",
    evidenceExpectations: [],
    evidenceStrategy: "test-output",
    ...overrides,
  });

describe("nextPhase", () => {
  test("standard profile starts at scout", () => {
    expect(nextPhase(initialState(), task())).toBe("scout");
  });

  test("tiny profile starts at implement (skips scout/verify)", () => {
    expect(nextPhase(initialState(), task({ profile: "tiny" }))).toBe("implement");
  });

  test("advances through the standard profile in order", () => {
    // Route off the started phase (the graph re-anchors currentPhase to the
    // phase that just ran), so each step yields the next phase, and the last
    // yields "done".
    const order = ["scout", "implement", "verify", "review", "close", "retrospective"] as const;
    const expectedNext = ["implement", "verify", "review", "close", "retrospective", "done"];
    const transitions = order.map((phase) =>
      nextPhase(reduceEvents([new PhaseStarted({ phase, cycle: 0, at: 1 })]), task()),
    );
    expect(transitions).toEqual(expectedNext);
  });

  test("after scout completes, next is implement", () => {
    const state = reduceEvents([
      new PhaseStarted({ phase: "scout", cycle: 0, at: 1 }),
      new PhaseCompleted({ phase: "scout", cycle: 0, summary: "scouted", at: 2 }),
    ]);
    expect(nextPhase(state, task())).toBe("implement");
  });

  test("after review completes (tiny), next is close", () => {
    const state = reduceEvents([
      new PhaseStarted({ phase: "review", cycle: 0, at: 1 }),
      new PhaseCompleted({ phase: "review", cycle: 0, summary: "ok", at: 2 }),
    ]);
    expect(nextPhase(state, task({ profile: "tiny" }))).toBe("close");
  });

  test("revision request routes back to implement", () => {
    const state = reduceEvents([
      new PhaseStarted({ phase: "verify", cycle: 0, at: 1 }),
      new RevisionRequested({
        from: "verify",
        cycle: 0,
        feedback: "tests failing",
        fingerprint: "abc",
        at: 2,
      }),
    ]);
    expect(state.status).toBe("evaluating");
    expect(nextPhase(state, task())).toBe("implement");
  });

  test("two identical fingerprints abort the run", () => {
    const state = reduceEvents([
      new RevisionRequested({
        from: "verify",
        cycle: 0,
        feedback: "x",
        fingerprint: "same",
        at: 1,
      }),
      new RevisionRequested({
        from: "verify",
        cycle: 1,
        feedback: "x",
        fingerprint: "same",
        at: 2,
      }),
    ]);
    expect(nextPhase(state, task())).toBe("abort");
  });

  test("pr-opened state is done", () => {
    const state: PipelineState = { ...initialState(), status: "pr-opened" };
    expect(nextPhase(state, task())).toBe("done");
  });

  test("aborted state is abort", () => {
    const state: PipelineState = { ...initialState(), status: "aborted" };
    expect(nextPhase(state, task())).toBe("abort");
  });
});
