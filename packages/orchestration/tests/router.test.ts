import {
  initialState,
  type PipelineState,
  reduceEvents,
  PhaseCompleted,
  PhaseStarted,
  MergeCompleted,
  PullRequestOpened,
  RevisionRequested,
  Task,
} from "@ems/core";
import { describe, expect, test } from "vite-plus/test";
import { MAX_REVISION_CYCLES, nextPhase } from "../src/router.ts";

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
    const order = [
      "scout",
      "implement",
      "verify",
      "review",
      "quality",
      "close",
      "retrospective",
    ] as const;
    const expectedNext = [
      "implement",
      "verify",
      "review",
      "quality",
      "close",
      "retrospective",
      "done",
    ];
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

  test("after retrospective completes the run is done, not looping back", () => {
    // Regression: close and retrospective share the `closing` status. Once
    // retrospective COMPLETES (currentPhase cleared) the reduced status must be
    // terminal `completed` so a resumed/re-run log routes to "done" instead of
    // deriving the frontier as `close` and re-running retrospective forever.
    const state = reduceEvents([
      new PhaseStarted({ phase: "close", cycle: 0, at: 1 }),
      new PhaseCompleted({ phase: "close", cycle: 0, summary: "pr", at: 2 }),
      new PhaseStarted({ phase: "retrospective", cycle: 0, at: 3 }),
      new PhaseCompleted({ phase: "retrospective", cycle: 0, summary: "learned", at: 4 }),
    ]);
    expect(state.status).toBe("completed");
    expect(nextPhase(state, task())).toBe("done");
  });

  test("pr-opened advances to retrospective (not terminal — learnings still run)", () => {
    // The closer opened the PR, but retrospective records learnings before the
    // run ends. A resumed pr-opened run must continue, not restart or stop.
    const state: PipelineState = { ...initialState(), status: "pr-opened" };
    expect(nextPhase(state, task())).toBe("retrospective");
  });

  test("close emitting PullRequestOpened still routes to retrospective", () => {
    const state = reduceEvents([
      new PhaseStarted({ phase: "close", cycle: 0, at: 1 }),
      new PhaseCompleted({ phase: "close", cycle: 0, summary: "opened", at: 2 }),
      new PullRequestOpened({ url: "https://example.test/pr/1", at: 3 }),
    ]);
    expect(state.status).toBe("pr-opened");
    expect(state.prUrl).toBe("https://example.test/pr/1");
    expect(nextPhase(state, task())).toBe("retrospective");
  });

  test("merge mode: close emitting MergeCompleted routes to retrospective (not terminal)", () => {
    const state = reduceEvents([
      new PhaseStarted({ phase: "close", cycle: 0, at: 1 }),
      new PhaseCompleted({ phase: "close", cycle: 0, summary: "merged", at: 2 }),
      new MergeCompleted({ ref: "abc1234", at: 3 }),
    ]);
    expect(state.status).toBe("merged");
    expect(state.mergeRef).toBe("abc1234");
    expect(nextPhase(state, task())).toBe("retrospective");
  });

  test("revision budget exhausted aborts even with distinct fingerprints", () => {
    // MAX_REVISION_CYCLES caps the loop when feedback differs each cycle (so
    // isStuck never trips). cycle is bumped once per RevisionRequested.
    const events = Array.from(
      { length: MAX_REVISION_CYCLES + 1 },
      (_, i) =>
        new RevisionRequested({
          from: "verify",
          cycle: i,
          feedback: `attempt ${i}`,
          fingerprint: `fp-${i}`,
          at: i + 1,
        }),
    );
    const state = reduceEvents(events);
    expect(state.cycle).toBe(MAX_REVISION_CYCLES + 1);
    expect(nextPhase(state, task())).toBe("abort");
  });

  test("aborted state is abort", () => {
    const state: PipelineState = { ...initialState(), status: "aborted" };
    expect(nextPhase(state, task())).toBe("abort");
  });
});
