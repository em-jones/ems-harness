import { afterAll, describe, expect, it } from "vite-plus/test";
import { BatchSpanProcessor, NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { FetchHttpClient } from "@effect/platform";
import { Effect, Layer, Option } from "effect";
import { Evidence, EvidenceRecorded, PhaseCompleted, PhaseStarted } from "@ems/core";
import { Observability, OllyConfig, OllyLiveLayer } from "../src/index.ts";
import {
  byName,
  langfuseE2eEnabled,
  ofType,
  pollScores,
  pollTrace,
  readConfig,
} from "./readback.ts";

/**
 * Langfuse integration — the REAL olly observability surface against a LIVE
 * Langfuse, read back over the public API. Guide: case's `langfuse-mocked-agent.e2e`.
 *
 * Wires the two Langfuse seams olly owns and drives them through `Observability`:
 *   - the OTLP **trace** sink — an `@opentelemetry/api` tracer fed by an OTel SDK
 *     exporter pointed at the endpoint+headers `OllyConfig` derives. `olly.phase`
 *     opens the span; `olly.record` annotates it with domain events.
 *   - the **scores** REST seam — `olly.score` posts to `/api/public/scores` over
 *     the live `HttpClient`, defaulting its traceId to the active phase span.
 * Then reads the trace + score back and asserts the wire carried what olly sent.
 *
 * olly itself never instantiates the OTel SDK (the app does); this spec plays the
 * app, registering a `NodeTracerProvider` so the facade tracer's spans become real.
 *
 * Gate: `LANGFUSE_E2E=1` + Langfuse keys in the environment (e.g.
 * `podman-compose up -d` then `set -a; source .env; set +a`). Run from this
 * package: `LANGFUSE_E2E=1 vp test langfuse-integration`. The default suite skips
 * this describe entirely, so offline CI stays green.
 */

let shutdown: (() => Promise<void>) | undefined;
afterAll(async () => {
  await shutdown?.();
});

describe.skipIf(!langfuseE2eEnabled())("olly e2e — live Langfuse trace + score", () => {
  it("dispatches a phase span (with recorded events) and a score, and reads both back", async () => {
    const cfg = await Effect.runPromise(OllyConfig);
    expect(cfg.enabled).toBe(true);
    // OllyConfig owns the OTLP/score *write* contract; readConfig is the separate
    // read-only client (publicKey/secretKey) for reading the result back.
    const read = readConfig();
    expect(read).not.toBeNull();

    // App-side OTel wiring (the part olly does not own): an exporter aimed at
    // olly's derived Langfuse OTLP endpoint, registered as the global provider so
    // the facade tracer inside `OllyLiveLayer` emits real spans.
    const exporter = new OTLPTraceExporter({
      url: `${cfg.otlpEndpoint}/v1/traces`,
      headers: cfg.otlpHeaders,
    });
    const provider = new NodeTracerProvider({ spanProcessors: [new BatchSpanProcessor(exporter)] });
    provider.register();
    shutdown = () => provider.shutdown();

    const Olly = OllyLiveLayer.pipe(Layer.provide(FetchHttpClient.layer));

    // Drive the real observability surface: span → events → score.
    const traceId = await Effect.runPromise(
      Effect.gen(function* () {
        const olly = yield* Observability;
        const phase = Effect.gen(function* () {
          yield* olly.record(new PhaseStarted({ phase: "verify", cycle: 0, at: Date.now() }));
          yield* olly.record(
            new EvidenceRecorded({
              evidence: new Evidence({
                marker: "tested",
                hash: "deadbeef",
                recordedAt: Date.now(),
              }),
            }),
          );
          yield* olly.record(
            new PhaseCompleted({ phase: "verify", cycle: 0, summary: "e2e", at: Date.now() }),
          );
          yield* olly.score({ name: "e2e-correctness", value: 0.91, comment: "olly e2e" });
          return Option.getOrThrow(yield* olly.traceId);
        });
        return yield* phase.pipe(olly.phase("verify", 0));
      }).pipe(Effect.provide(Olly)),
    );

    // The active phase span produced a real (non-zero) OTel trace id.
    expect(traceId).toMatch(/^[0-9a-f]{32}$/);

    // Force the batched span out before reading back.
    await provider.forceFlush();

    // Trace: the phase span landed as a SPAN observation named by olly's convention.
    const trace = await pollTrace(read!, traceId, { minObservations: 1, timeoutMs: 30_000 });
    const phaseSpan = byName(trace.observations, "ems.phase.verify");
    expect(phaseSpan).toBeDefined();
    expect(ofType(trace.observations, "SPAN").length).toBeGreaterThanOrEqual(1);

    // Score: the rubric score landed on the same trace, typed + environment-stamped.
    const scores = await pollScores(read!, traceId, { minScores: 1, timeoutMs: 30_000 });
    const correctness = scores.find((s) => s.name === "e2e-correctness");
    expect(correctness).toBeDefined();
    expect(correctness?.value).toBe(0.91);
    expect(correctness?.dataType).toBe("NUMERIC");
    expect(correctness?.environment).toBe(cfg.environment);
  }, 60_000);
});
