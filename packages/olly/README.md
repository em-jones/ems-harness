# @ems/olly

Observability for the ems harness. `olly` exists to use **the correct amount** of
`effect` and `langfuse` — each only where it is genuinely best — rather
than letting one of them own everything.

| Concern                                               | Owner        | Why                                                                                                                                                    |
| ----------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Service, layers, config, typed errors, span lifetimes | **effect**   | The whole package is Effect-composed. Spans are `Scope`-bound; config is `Config`; the active span lives in a `FiberRef`.                              |
| Event-sourcing ↔ observability bridge                 | **effect**   | The same append-only `PipelineEvent` stream that reduces to `PipelineState` also annotates the trace (`eventToSpanEvent`). The two views cannot drift. |
| Trace backend (OTLP sink)                             | **langfuse** | Langfuse ingests OTLP at `/api/public/otel` (Basic auth). olly derives the endpoint + headers; the **app** owns the exporter.                          |
| Rubric / eval scores                                  | **langfuse** | The one signal OTLP cannot carry. olly posts to `/api/public/scores` over `HttpClient` — no Langfuse SDK.                                              |

A library uses the `@opentelemetry/api` facade and **never** instantiates the SDK;
the application registers the one global exporter. So olly's only hard OTel
dependency is `@opentelemetry/api` — spans are no-ops until the app wires an SDK,
which makes "keys absent → observability disabled, zero overhead" fall out for free.

## Pipeline usage

```ts
import { Observability } from "@ems/olly";

const observed = Effect.gen(function* () {
  const olly = yield* Observability;
  return yield* runPhase(deps, phase).pipe(olly.phase(phase, cycle));
});
//                                              ^ span opens/closes with the phase
// inside runPhase, after each append:  yield* olly.record(event)
// from a verifier/reviewer node:        yield* olly.score({ name: "correctness", value: 0.9 })
```

Provide the layer:

```ts
import { OllyLiveLayer, OllyNoopLayer } from "@ems/olly";
import { NodeHttpClient } from "@effect/platform-node";

// Enabled when LANGFUSE_* keys are set; needs an HttpClient for the scores seam.
const Olly = OllyLiveLayer.pipe(Layer.provide(NodeHttpClient.layer));
// or, to force-disable: OllyNoopLayer
```

## App-side OTel SDK (the part olly does not own)

Register one exporter at process start, pointed at olly's Langfuse OTLP config.
Optional peer deps: `@effect/opentelemetry`, `@opentelemetry/sdk-trace-node`,
`@opentelemetry/exporter-trace-otlp-http`.

```ts
import { NodeSdk } from "@effect/opentelemetry";
import { BatchSpanProcessor } from "@opentelemetry/sdk-trace-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { OllyConfig } from "@ems/olly";

const cfg = yield * OllyConfig; // { otlpEndpoint, otlpHeaders, enabled, ... }

const Tracing = NodeSdk.layer(() => ({
  resource: { serviceName: "ems-harness" },
  spanProcessor: new BatchSpanProcessor(
    new OTLPTraceExporter({ url: `${cfg.otlpEndpoint}/v1/traces`, headers: cfg.otlpHeaders }),
  ),
}));
```

## Disabled by default

No `LANGFUSE_PUBLIC_KEY` / `LANGFUSE_SECRET_KEY` → `OllyLiveLayer` resolves to the
inert tracer: phase effects pass through untouched, `record`/`score` are no-ops,
and nothing reaches the network. The event log remains the source of truth either
way — observability is a read-only projection of it.
