import { HttpClient } from "@effect/platform";
import { trace } from "@opentelemetry/api";
import { Effect, Layer, Option } from "effect";
import { OllyConfig } from "./config.ts";
import { makeLangfuseScoreSink } from "./scores.ts";
import { makeObservability, noopObservability, Observability } from "./tracer.ts";

const TRACER_NAME = "@ems/olly";
const TRACER_VERSION = "0.0.0";

/** Disabled, zero-overhead observability: provides the tag with the inert impl. */
export const OllyNoopLayer: Layer.Layer<Observability> = Layer.succeed(
  Observability,
  noopObservability,
);

/**
 * Config-driven observability.
 *
 * - Langfuse keys absent  → no-op (identical to {@link OllyNoopLayer}).
 * - keys present → an `@opentelemetry/api` tracer (spans stay no-ops until the
 *   *application* registers an OTel SDK/exporter — see the README wiring) plus a
 *   live Langfuse scores sink over `HttpClient`.
 *
 * `HttpClient` is only consumed on the enabled path; supply it with
 * `@effect/platform-node`'s `NodeHttpClient.layer`.
 */
export const OllyLiveLayer: Layer.Layer<Observability, never, HttpClient.HttpClient> = Layer.effect(
  Observability,
  Effect.gen(function* () {
    const cfg = yield* OllyConfig.pipe(Effect.orDie);
    if (!cfg.enabled) return noopObservability;
    const client = yield* HttpClient.HttpClient;
    const basicAuth = Option.getOrThrow(cfg.basicAuth); // enabled ⇒ Some
    const scoreSink = makeLangfuseScoreSink(
      { baseUrl: cfg.baseUrl, basicAuth, environment: cfg.environment },
      client,
    );
    const tracer = trace.getTracer(TRACER_NAME, TRACER_VERSION);
    return makeObservability({ tracer, scoreSink });
  }),
);
