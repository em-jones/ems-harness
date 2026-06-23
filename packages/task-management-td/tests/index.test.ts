import { Effect, Exit } from "effect";
import { expect, test } from "vite-plus/test";
import { parseTdIssue } from "../src/index.ts";

/**
 * Sanitized fixture captured from a real `td show <id> --json` run during
 * development. Extra fields td emits (created_at, priority, points, …) are
 * present to prove the decoder ignores unknown keys.
 */
const tdShowJson = JSON.stringify({
  acceptance: "",
  created_at: "2026-06-23T13:18:19.928429617-07:00",
  description: "JSONL log, reduceEvents persistence, evidence gates.",
  id: "td-f6b415",
  implementer_session: "",
  labels: ["harness", "pipeline"],
  minor: true,
  parent_id: "",
  points: 0,
  priority: "P2",
  reviewer_session: "",
  status: "in_progress",
  title: "orchestration: event-sourced pipeline",
  type: "task",
  updated_at: "2026-06-23T13:18:19.928429617-07:00",
});

const run = <A, E>(eff: Effect.Effect<A, E>) => Effect.runSyncExit(eff);

test("parseTdIssue decodes a real td JSON string into a Task", () => {
  const exit = run(parseTdIssue(tdShowJson));
  expect(Exit.isSuccess(exit)).toBe(true);
  if (Exit.isSuccess(exit)) {
    const task = exit.value;
    expect(task.taskId).toBe("td-f6b415");
    expect(task.title).toBe("orchestration: event-sourced pipeline");
    expect(task.description).toBe("JSONL log, reduceEvents persistence, evidence gates.");
    // first label becomes the repo
    expect(task.repo).toBe("harness");
    // slug derived from the issue id
    expect(task.slug).toBe("td-f6b415");
    // td in_progress maps to the core "implementing" status
    expect(task.status).toBe("implementing");
    // synthesised fields
    expect(task.evidenceStrategy).toBe("test-output");
    expect(task.evidenceExpectations).toEqual([]);
  }
});

test("parseTdIssue accepts an already-parsed object", () => {
  const exit = run(parseTdIssue({ id: "td-abc", title: "t", status: "open", labels: [] }));
  expect(Exit.isSuccess(exit)).toBe(true);
  if (Exit.isSuccess(exit)) {
    expect(exit.value.repo).toBe("unknown"); // no labels → fallback
    expect(exit.value.status).toBe("active"); // td open → active
    expect(exit.value.description).toBe(""); // optional default
  }
});

test("unknown td status falls back to active", () => {
  const exit = run(parseTdIssue({ id: "td-x", title: "t", status: "weird", labels: [] }));
  expect(Exit.isSuccess(exit)).toBe(true);
  if (Exit.isSuccess(exit)) {
    expect(exit.value.status).toBe("active");
  }
});

test("parseTdIssue fails with DecodeError on malformed JSON", () => {
  const exit = run(parseTdIssue("{ not json"));
  expect(Exit.isFailure(exit)).toBe(true);
  if (Exit.isFailure(exit) && exit.cause._tag === "Fail") {
    expect(exit.cause.error._tag).toBe("DecodeError");
    expect(exit.cause.error.what).toBe("td issue");
  }
});

test("parseTdIssue fails with DecodeError on missing required fields", () => {
  // missing `id` and `status` — violates the TdIssue schema
  const exit = run(parseTdIssue(JSON.stringify({ title: "no id" })));
  expect(Exit.isFailure(exit)).toBe(true);
  if (Exit.isFailure(exit) && exit.cause._tag === "Fail") {
    expect(exit.cause.error._tag).toBe("DecodeError");
  }
});

test("parseTdIssue fails with DecodeError when given a non-object", () => {
  const exit = run(parseTdIssue(JSON.stringify(42)));
  expect(Exit.isFailure(exit)).toBe(true);
  if (Exit.isFailure(exit) && exit.cause._tag === "Fail") {
    expect(exit.cause.error._tag).toBe("DecodeError");
  }
});
