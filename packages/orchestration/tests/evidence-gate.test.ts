import { Evidence, EvidenceRecorded, type Marker, reduceEvents, Task } from "@ems/core";
import { Effect, Exit } from "effect";
import { describe, expect, test } from "vite-plus/test";
import { evidenceGate, requiredMarkers } from "../src/evidence-gate.ts";

const task = (strategy: Task["evidenceStrategy"]): Task =>
  new Task({
    taskId: "td-1",
    title: "t",
    description: "d",
    slug: "t",
    repo: "demo",
    evidenceExpectations: [],
    evidenceStrategy: strategy,
  });

const stateWith = (markers: ReadonlyArray<Marker>) =>
  reduceEvents(
    markers.map(
      (marker, i) =>
        new EvidenceRecorded({
          evidence: new Evidence({ marker, hash: `h${i}`, recordedAt: i }),
        }),
    ),
  );

const runGate = (markers: ReadonlyArray<Marker>, t: Task) =>
  Effect.runSyncExit(evidenceGate(stateWith(markers), t));

describe("requiredMarkers", () => {
  test("test-output requires tested + reviewed only", () => {
    expect(requiredMarkers(task("test-output"))).toEqual(["tested", "reviewed"]);
  });

  test("ui-screenshot adds manual-tested", () => {
    expect(requiredMarkers(task("ui-screenshot"))).toEqual(["tested", "manual-tested", "reviewed"]);
  });

  test("scenario-script adds manual-tested", () => {
    expect(requiredMarkers(task("scenario-script"))).toEqual([
      "tested",
      "manual-tested",
      "reviewed",
    ]);
  });
});

describe("evidenceGate", () => {
  test("test-output passes with tested + reviewed", () => {
    const exit = runGate(["tested", "reviewed"], task("test-output"));
    expect(Exit.isSuccess(exit)).toBe(true);
  });

  test("test-output does not require manual-tested", () => {
    const exit = runGate(["tested", "reviewed"], task("test-output"));
    expect(Exit.isSuccess(exit)).toBe(true);
  });

  test("test-output fails listing missing reviewed", () => {
    const exit = runGate(["tested"], task("test-output"));
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const err = exit.cause;
      // extract the typed error
      const missing = Effect.runSync(
        evidenceGate(stateWith(["tested"]), task("test-output")).pipe(
          Effect.flip,
          Effect.map((e) => e.missing),
        ),
      );
      expect(missing).toEqual(["reviewed"]);
      expect(err).toBeDefined();
    }
  });

  test("ui-screenshot fails when manual-tested missing", () => {
    const missing = Effect.runSync(
      evidenceGate(stateWith(["tested", "reviewed"]), task("ui-screenshot")).pipe(
        Effect.flip,
        Effect.map((e) => e.missing),
      ),
    );
    expect(missing).toEqual(["manual-tested"]);
  });

  test("ui-screenshot passes with all three markers", () => {
    const exit = runGate(["tested", "manual-tested", "reviewed"], task("ui-screenshot"));
    expect(Exit.isSuccess(exit)).toBe(true);
  });

  test("scenario-script passes with all three markers", () => {
    const exit = runGate(["tested", "manual-tested", "reviewed"], task("scenario-script"));
    expect(Exit.isSuccess(exit)).toBe(true);
  });

  test("empty evidence fails listing every required marker", () => {
    const missing = Effect.runSync(
      evidenceGate(stateWith([]), task("scenario-script")).pipe(
        Effect.flip,
        Effect.map((e) => e.missing),
      ),
    );
    expect(missing).toEqual(["tested", "manual-tested", "reviewed"]);
  });
});
