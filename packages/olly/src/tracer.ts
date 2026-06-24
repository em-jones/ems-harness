import { type Span, SpanStatusCode, type Tracer } from "@opentelemetry/api";
import type { Phase, PipelineEvent } from "@ems/core";
import { truncate } from "@ems/utils";
import { Cause, Context, Effect, Exit, FiberRef, Option } from "effect";
import type { Score, ScoreSink } from "./scores.ts";

/**
 * The active phase span for the current fiber. Held in an Effect `FiberRef` (not
 * OTel's callback-scoped context) so it threads through the pipeline the
 * Effect-native way: `record`/`score` read it. `Option.none()` means no span is
 * open → every method is inert.
 */
export const CurrentSpan: FiberRef.FiberRef<Option.Option<Span>> = FiberRef.unsafeMake(
  Option.none<Span>(),
);

const MAX_ATTR = 512;
const isAllZero = (id: string): boolean => /^0+$/.test(id);

/** A flattened, testable view of how a domain event maps onto a span event. */
export interface SpanEventView {
  readonly name: string;
  readonly attributes: Record<string, string | number | boolean>;
  /** Marks the span's status ERROR (failures, aborts). */
  readonly error: boolean;
}

/**
 * Project a source-of-truth {@link PipelineEvent} onto a span event. Pure: this
 * is the bridge between event sourcing and observability — the *same* append-only
 * events that reduce to `PipelineState` also annotate the trace, so the two views
 * can never drift. Tested directly without an SDK.
 */
export const eventToSpanEvent = (event: PipelineEvent): SpanEventView => {
  switch (event._tag) {
    case "PhaseStarted":
      return {
        name: "phase.started",
        attributes: { phase: event.phase, cycle: event.cycle },
        error: false,
      };
    case "PhaseCompleted":
      return {
        name: "phase.completed",
        attributes: {
          phase: event.phase,
          cycle: event.cycle,
          summary: truncate(event.summary, MAX_ATTR),
        },
        error: false,
      };
    case "PhaseFailed":
      return {
        name: "phase.failed",
        attributes: {
          phase: event.phase,
          cycle: event.cycle,
          category: event.category,
          error: truncate(event.error, MAX_ATTR),
        },
        error: true,
      };
    case "EvidenceRecorded":
      return {
        name: "evidence.recorded",
        attributes: { marker: event.evidence.marker },
        error: false,
      };
    case "RevisionRequested":
      return {
        name: "revision.requested",
        attributes: { from: event.from, cycle: event.cycle, fingerprint: event.fingerprint },
        error: false,
      };
    case "PullRequestOpened":
      return { name: "pull_request.opened", attributes: { url: event.url }, error: false };
    case "MergeCompleted":
      return { name: "merge.completed", attributes: { ref: event.ref }, error: false };
    case "RunAborted":
      return {
        name: "run.aborted",
        attributes: { reason: truncate(event.reason, MAX_ATTR) },
        error: true,
      };
  }
};

/**
 * The observability surface threaded through the pipeline. Every method is
 * **fire-and-forget**: the error channel is `never`, so a failing sink can never
 * fault a run. The control path never reads back from any sink.
 */
export interface ObservabilityService {
  /** Wrap a phase effect in a span (Scope-bound: ends on success, error, or
   *  interrupt) and make it the {@link CurrentSpan} for the duration. */
  readonly phase: (
    phase: Phase,
    cycle: number,
  ) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  /** Annotate the active span with a domain event. */
  readonly record: (event: PipelineEvent) => Effect.Effect<void>;
  /** Emit a rubric score to Langfuse (REST), defaulting its trace to the active phase. */
  readonly score: (score: Score) => Effect.Effect<void>;
  /** The active trace id, when a recording span is open. */
  readonly traceId: Effect.Effect<Option.Option<string>>;
}

/** Effect service tag for the active {@link ObservabilityService}. */
export class Observability extends Context.Tag("@ems/olly/Observability")<
  Observability,
  ObservabilityService
>() {}

/** Inert observability — the default when keys are absent or in tests. */
export const noopObservability: ObservabilityService = {
  phase: () => (effect) => effect,
  record: () => Effect.void,
  score: () => Effect.void,
  traceId: Effect.succeed(Option.none()),
};

const applyEvent = (span: Span, event: PipelineEvent): void => {
  const view = eventToSpanEvent(event);
  span.addEvent(view.name, view.attributes);
  if (view.error) span.setStatus({ code: SpanStatusCode.ERROR, message: view.name });
};

/**
 * Build a live observability surface over an OpenTelemetry {@link Tracer} and a
 * {@link ScoreSink}. The tracer comes from the `@opentelemetry/api` facade, so
 * its spans are no-ops until the *application* registers an SDK/exporter — olly
 * stays out of the process-global SDK by design.
 */
export const makeObservability = (deps: {
  readonly tracer: Tracer;
  readonly scoreSink: ScoreSink;
}): ObservabilityService => {
  const { tracer, scoreSink } = deps;

  const phase: ObservabilityService["phase"] = (phaseName, cycle) => (effect) =>
    Effect.acquireUseRelease(
      Effect.sync(() =>
        tracer.startSpan(`ems.phase.${phaseName}`, {
          attributes: { "ems.phase": phaseName, "ems.cycle": cycle },
        }),
      ),
      (span) =>
        effect.pipe(
          Effect.locally(CurrentSpan, Option.some(span)),
          Effect.tapErrorCause((cause) =>
            Effect.sync(() =>
              span.setStatus({ code: SpanStatusCode.ERROR, message: Cause.pretty(cause) }),
            ),
          ),
        ),
      (span, exit) =>
        Effect.sync(() => {
          if (Exit.isSuccess(exit)) span.setStatus({ code: SpanStatusCode.OK });
          span.end();
        }),
    );

  const record: ObservabilityService["record"] = (event) =>
    FiberRef.get(CurrentSpan).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.void,
          onSome: (span) => Effect.sync(() => applyEvent(span, event)),
        }),
      ),
      Effect.catchAllDefect((defect) =>
        Effect.logWarning(`olly.record dropped: ${String(defect)}`),
      ),
    );

  const score: ObservabilityService["score"] = (s) =>
    FiberRef.get(CurrentSpan).pipe(
      Effect.flatMap((spanOpt) => {
        const fromSpan = Option.getOrUndefined(
          Option.map(spanOpt, (sp) => sp.spanContext().traceId),
        );
        const traceId = s.traceId ?? fromSpan;
        if (traceId === undefined || isAllZero(traceId)) {
          return Effect.logDebug(`olly.score skipped (no active trace): ${s.name}`);
        }
        return scoreSink({ ...s, traceId }).pipe(Effect.timeout("5 seconds"));
      }),
      Effect.catchAll((error) => Effect.logWarning(`olly.score dropped: ${String(error)}`)),
      Effect.catchAllDefect((defect) => Effect.logWarning(`olly.score defect: ${String(defect)}`)),
    );

  const traceId: ObservabilityService["traceId"] = FiberRef.get(CurrentSpan).pipe(
    Effect.map(
      Option.flatMap((sp) => {
        const id = sp.spanContext().traceId;
        return isAllZero(id) ? Option.none() : Option.some(id);
      }),
    ),
  );

  return { phase, record, score, traceId };
};
