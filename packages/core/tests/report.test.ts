import { describe, expect, test } from "vite-plus/test";
import { makeAgentResult, parseAgentReport } from "../src/index.ts";

describe("parseAgentReport", () => {
  test("parses a fenced json verdict block", () => {
    const out = 'Ran the repro.\n\n```json\n{ "verdict": "pass" }\n```';
    expect(parseAgentReport(out)).toEqual({ verdict: "pass" });
  });

  test("parses revise with feedback", () => {
    const out = 'FAIL\n```json\n{ "verdict": "revise", "feedback": "fix the off-by-one" }\n```';
    expect(parseAgentReport(out)).toEqual({ verdict: "revise", feedback: "fix the off-by-one" });
  });

  test("parses a closer prUrl block", () => {
    const out = '```json\n{ "prUrl": "https://github.com/o/r/pull/9" }\n```';
    expect(parseAgentReport(out)).toEqual({ prUrl: "https://github.com/o/r/pull/9" });
  });

  test("the last meaningful block wins; prose code samples are skipped", () => {
    const out = [
      "Example config:",
      '```json\n{ "foo": 1 }\n```', // decodes to empty report → skipped
      "Verdict:",
      '```json\n{ "verdict": "revise" }\n```',
    ].join("\n");
    expect(parseAgentReport(out)).toEqual({ verdict: "revise" });
  });

  test("invalid verdict value is ignored", () => {
    expect(parseAgentReport('```json\n{ "verdict": "maybe" }\n```')).toBeUndefined();
  });

  test("no block → undefined", () => {
    expect(parseAgentReport("just prose, PASS, no block")).toBeUndefined();
  });

  test("non-JSON code fence is skipped, not thrown", () => {
    expect(parseAgentReport("```\nnot json at all\n```")).toBeUndefined();
  });
});

describe("makeAgentResult", () => {
  const base = { provider: "p", model: "m", durationMs: 1 };

  test("attaches the parsed report when present", () => {
    const r = makeAgentResult({ ...base, output: '```json\n{ "verdict": "pass" }\n```' });
    expect(r.report).toEqual({ verdict: "pass" });
  });

  test("omits report when the agent emitted none", () => {
    const r = makeAgentResult({ ...base, output: "no block here" });
    expect(r.report).toBeUndefined();
    expect(r.output).toBe("no block here");
  });
});
