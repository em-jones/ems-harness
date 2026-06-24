import { trace } from "@opentelemetry/api";
import {
  Evidence,
  EvidenceRecorded,
  PhaseFailed,
  PhaseStarted,
  PullRequestOpened,
  RunAborted,
} from "@ems/core";
import { Effect, Option } from "effect";
import { expect, test } from "vite-plus/test";
import { OllyError } from "../src/errors.ts";
import { eventToSpanEvent, makeObservability, noopObservability } from "../src/index.ts";

test("eventToSpanEvent projects each event onto a span event (source-of-truth bridge)", () => {
  expect(
    eventToSpanEvent(
      new PhaseFailed({ phase: "verify", cycle: 1, category: "PhaseError", error: "boom", at: 1 }),
    ),
  ).toMatchObject({
    name: "phase.failed",
    error: true,
    attributes: { phase: "verify", cycle: 1, category: "PhaseError" },
  });
  expect(eventToSpanEvent(new PullRequestOpened({ url: "https://x/pr/1", at: 1 }))).toMatchObject({
    name: "pull_request.opened",
    error: false,
    attributes: { url: "https://x/pr/1" },
  });
  expect(eventToSpanEvent(new RunAborted({ reason: "stuck", at: 1 })).error).toBe(true);
  expect(
    eventToSpanEvent(
      new EvidenceRecorded({
        evidence: new Evidence({ marker: "tested", hash: "h", recordedAt: 1 }),
      }),
    ).attributes.marker,
  ).toBe("tested");
});

test("noop observability passes effects through and never traces", async () => {
  const out = await Effect.runPromise(noopObservability.phase("scout", 0)(Effect.succeed(42)));
  expect(out).toBe(42);
  await Effect.runPromise(
    noopObservability.record(new PhaseStarted({ phase: "scout", cycle: 0, at: 1 })),
  );
  await Effect.runPromise(noopObservability.score({ name: "x", value: 1 }));
  expect(await Effect.runPromise(noopObservability.traceId)).toStrictEqual(Option.none());
});

test("a failing score sink is a no-op for the run (fire-and-forget)", async () => {
  const obs = makeObservability({
    tracer: trace.getTracer("test"),
    scoreSink: () => Effect.fail(new OllyError({ op: "score", cause: "unreachable" })),
  });
  // Resolves (does not reject) even though the sink fails.
  await expect(
    Effect.runPromise(obs.score({ name: "correctness", value: 0.9, traceId: "abc123" })),
  ).resolves.toBeUndefined();
});

test("record inside an active phase span does not throw", async () => {
  const obs = makeObservability({ tracer: trace.getTracer("test"), scoreSink: () => Effect.void });
  await expect(
    Effect.runPromise(
      obs.phase(
        "verify",
        1,
      )(
        obs.record(
          new PhaseFailed({ phase: "verify", cycle: 1, category: "PhaseError", error: "x", at: 1 }),
        ),
      ),
    ),
  ).resolves.toBeUndefined();
});
