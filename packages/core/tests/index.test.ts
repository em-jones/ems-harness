import { expect, test } from "vite-plus/test";
import {
  Evidence,
  EvidenceRecorded,
  hasMarker,
  isStuck,
  PHASES_BY_PROFILE,
  type Phase,
  phaseIsWritable,
  PhaseStarted,
  PullRequestOpened,
  reduceEvents,
  RevisionRequested,
} from "../src/index.ts";

test("profiles select phases", () => {
  expect(PHASES_BY_PROFILE.standard).toContain("scout");
  expect(PHASES_BY_PROFILE.tiny).not.toContain("scout");
});

test("only implement is writable; evaluators and closer stay read-only", () => {
  expect(phaseIsWritable("implement")).toBe(true);
  const readOnly: ReadonlyArray<Phase> = [
    "scout",
    "verify",
    "review",
    "quality",
    "close",
    "retrospective",
  ];
  for (const phase of readOnly) expect(phaseIsWritable(phase)).toBe(false);
});

test("reduceEvents folds the log into status", () => {
  const state = reduceEvents([new PhaseStarted({ phase: "implement", cycle: 0, at: 1 })]);
  expect(state.status).toBe("implementing");
  expect(state.currentPhase).toBe("implement");
});

test("evidence markers project from the log", () => {
  const state = reduceEvents([
    new EvidenceRecorded({
      evidence: new Evidence({ marker: "tested", hash: "abc", recordedAt: 2 }),
    }),
  ]);
  expect(hasMarker(state, "tested")).toBe(true);
  expect(hasMarker(state, "reviewed")).toBe(false);
});

test("PR url is captured and status advances", () => {
  const state = reduceEvents([new PullRequestOpened({ url: "https://example/pr/1", at: 3 })]);
  expect(state.status).toBe("pr-opened");
  expect(state.prUrl).toBe("https://example/pr/1");
});

test("identical revision fingerprints mark the run stuck", () => {
  const rev = (fingerprint: string) =>
    new RevisionRequested({
      from: "verify",
      cycle: 1,
      feedback: "fix",
      fingerprint,
      at: 4,
    });
  expect(isStuck(reduceEvents([rev("x"), rev("y")]))).toBe(false);
  expect(isStuck(reduceEvents([rev("x"), rev("x")]))).toBe(true);
});
