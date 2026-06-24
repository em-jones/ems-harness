import type { PhaseReport, Phase, SpawnAgentResult } from "@ems/core";
import { describe, expect, test } from "vite-plus/test";
import {
  evaluatorVerdict,
  extractMergeRef,
  extractPrUrl,
  isEvaluator,
  revisionFeedback,
  revisionFingerprint,
} from "../src/verdict.ts";

const result = (text: string, summary?: string): SpawnAgentResult => ({
  provider: "test",
  model: "test",
  output: text,
  ...(summary === undefined ? {} : { summary }),
  durationMs: 1,
});

const withReport = (
  report: PhaseReport,
  text = "prose the heuristic would misread",
): SpawnAgentResult => ({
  provider: "test",
  model: "test",
  output: text,
  report,
  durationMs: 1,
});

describe("structured report wins over prose heuristic", () => {
  test("report.verdict overrides conflicting prose", () => {
    // Prose says FAIL, but the structured verdict is pass — structure wins.
    expect(evaluatorVerdict(withReport({ verdict: "pass" }, "FAIL everywhere"))).toBe("pass");
    expect(evaluatorVerdict(withReport({ verdict: "revise" }, "PASS, all good"))).toBe("revise");
  });

  test("report.prUrl overrides any URL in prose", () => {
    expect(
      extractPrUrl(withReport({ prUrl: "https://x.test/pr/1" }, "see https://wrong.test/pr/9")),
    ).toBe("https://x.test/pr/1");
  });

  test("report.feedback is the revision feedback when present", () => {
    expect(revisionFeedback(withReport({ verdict: "revise", feedback: "fix X" }, "noise"))).toBe(
      "fix X",
    );
  });
});

describe("evaluatorVerdict", () => {
  test("PASS / APPROVE → pass", () => {
    expect(evaluatorVerdict(result("Ran the repro. PASS — fixed."))).toBe("pass");
    expect(evaluatorVerdict(result("Diff looks correct. APPROVE"))).toBe("pass");
  });

  test("FAIL / REQUEST_CHANGES → revise", () => {
    expect(evaluatorVerdict(result("Reproduced. FAIL: scenario diverged"))).toBe("revise");
    expect(evaluatorVerdict(result("src/x.ts:4: off-by-one. REQUEST_CHANGES"))).toBe("revise");
  });

  test("last verdict token wins — narrating 'failures' before a PASS is still pass", () => {
    expect(evaluatorVerdict(result("Checked for failures (none found). PASS"))).toBe("pass");
  });

  test("no verdict token defaults to pass (a silent evaluator can't wedge the loop)", () => {
    expect(evaluatorVerdict(result("ran some commands, output attached"))).toBe("pass");
  });

  test("prefers the structured summary over the full output", () => {
    expect(evaluatorVerdict(result("...long log with the word fail...", "PASS"))).toBe("pass");
  });
});

describe("isEvaluator", () => {
  test("verify/review/quality are evaluators; others are not", () => {
    const evaluators: Phase[] = ["verify", "review", "quality"];
    const others: Phase[] = ["scout", "implement", "close", "retrospective"];
    expect(evaluators.every(isEvaluator)).toBe(true);
    expect(others.some(isEvaluator)).toBe(false);
  });
});

describe("extractPrUrl", () => {
  test("pulls the first URL the closer reported", () => {
    expect(extractPrUrl(result("Opened https://github.com/o/r/pull/7 titled 'Fix'"))).toBe(
      "https://github.com/o/r/pull/7",
    );
  });
  test("no URL → undefined", () => {
    expect(extractPrUrl(result("Could not open PR: missing remote"))).toBeUndefined();
  });
});

describe("extractMergeRef", () => {
  test("structured report.ref wins over any SHA in prose", () => {
    expect(extractMergeRef(withReport({ ref: "deadbee" }, "merged at cafef00"))).toBe("deadbee");
  });
  test("falls back to a hex SHA in prose", () => {
    expect(extractMergeRef(result("Merged into main as a1b2c3d4"))).toBe("a1b2c3d4");
  });
  test("no SHA → undefined", () => {
    expect(extractMergeRef(result("Could not merge: conflict in foo.ts"))).toBeUndefined();
  });
});

describe("revisionFingerprint", () => {
  test("identical feedback → identical fingerprint (drives isStuck)", () => {
    expect(revisionFingerprint("verify", result("FAIL: x"))).toBe(
      revisionFingerprint("verify", result("FAIL: x")),
    );
  });
  test("different feedback or phase → different fingerprint", () => {
    expect(revisionFingerprint("verify", result("FAIL: x"))).not.toBe(
      revisionFingerprint("verify", result("FAIL: y")),
    );
    expect(revisionFingerprint("verify", result("FAIL: x"))).not.toBe(
      revisionFingerprint("review", result("FAIL: x")),
    );
  });
});
