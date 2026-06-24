/**
 * `@ems/olly` — observability for the ems harness, dividing labor by what each
 * tool is genuinely best at:
 *
 * - **effect** — the spine. The {@link Observability} service, `Layer`
 *   composition, `Config`, typed {@link OllyError}, and the
 *   `Scope`-bound span lifetimes. Crucially, the event-sourcing↔observability
 *   bridge: the same append-only {@link PipelineEvent} stream that reduces to
 *   pipeline state also annotates the trace ({@link eventToSpanEvent}), so the
 *   two can never drift.
 * - **langfuse** — the backend. The OTLP sink config (endpoint + Basic auth,
 *   see {@link OllyConfig}) that the app feeds to its exporter, plus the one
 *   thing OTLP cannot carry: rubric {@link Score}s via the `/api/public/scores`
 *   REST seam. No Langfuse SDK.
 *
 * A library uses the `@opentelemetry/api` facade and never owns the global SDK;
 * the application registers the exporter (README has the ~6-line wiring).
 */
export { OllyConfig, type ResolvedOllyConfig } from "./config.ts";
export { OllyError } from "./errors.ts";
export { OllyLiveLayer, OllyNoopLayer } from "./layer.ts";
export {
  makeLangfuseScoreSink,
  noopScoreSink,
  Score,
  type ScoreBody,
  type ScoreSink,
  toScoreBody,
} from "./scores.ts";
export {
  CurrentSpan,
  eventToSpanEvent,
  makeObservability,
  noopObservability,
  Observability,
  type ObservabilityService,
  type SpanEventView,
} from "./tracer.ts";
