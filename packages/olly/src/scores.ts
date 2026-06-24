import { HttpClient, HttpClientRequest } from "@effect/platform";
import { Effect, Schema } from "effect";
import { OllyError } from "./errors.ts";

/**
 * A rubric/eval score destined for Langfuse. This is the one observability
 * signal OTLP cannot carry — the OTel trace pipeline has no score concept — so
 * it travels the separate `POST /api/public/scores` REST seam. No Langfuse SDK
 * is involved; the body below is the public API contract.
 */
export const Score = Schema.Struct({
  /** Score name, e.g. "correctness". Used as the idempotency suffix. */
  name: Schema.String,
  /** Numeric for NUMERIC/BOOLEAN, string label for CATEGORICAL. */
  value: Schema.Union(Schema.Number, Schema.String),
  dataType: Schema.optional(Schema.Literal("NUMERIC", "CATEGORICAL", "BOOLEAN")),
  comment: Schema.optional(Schema.String),
  /** Trace to attach to. When omitted, the live tracer fills the active phase trace. */
  traceId: Schema.optional(Schema.String),
  /** Optional specific observation (span) within the trace. */
  observationId: Schema.optional(Schema.String),
});
export type Score = Schema.Schema.Type<typeof Score>;

/** The wire body for `POST /api/public/scores`. */
export interface ScoreBody {
  readonly id: string;
  readonly traceId: string;
  readonly name: string;
  readonly value: number | string;
  readonly dataType: "NUMERIC" | "CATEGORICAL" | "BOOLEAN";
  readonly environment: string;
  readonly comment?: string;
  readonly observationId?: string;
}

/**
 * Build the Langfuse scores payload. Pure — the testable core of the seam.
 *
 * - `id` is a deterministic idempotency key (`<traceId>-<name>`) so a retried or
 *   re-emitted score updates in place instead of duplicating.
 * - `dataType` defaults from the value's runtime type when the caller omits it.
 */
export const toScoreBody = (
  score: Score & { readonly traceId: string },
  environment: string,
): ScoreBody => ({
  id: `${score.traceId}-${score.name}`,
  traceId: score.traceId,
  name: score.name,
  value: score.value,
  dataType: score.dataType ?? (typeof score.value === "number" ? "NUMERIC" : "CATEGORICAL"),
  environment,
  ...(score.comment !== undefined ? { comment: score.comment } : {}),
  ...(score.observationId !== undefined ? { observationId: score.observationId } : {}),
});

/**
 * A sink that pushes one resolved score. Abstracted so the tracer can be built
 * with a real HTTP sink in production and a fake (or failing) one in tests
 * without an HttpClient in scope.
 */
export type ScoreSink = (
  score: Score & { readonly traceId: string },
) => Effect.Effect<void, OllyError>;

/** A sink that drops every score — used when observability is disabled. */
export const noopScoreSink: ScoreSink = () => Effect.void;

/**
 * Live sink: `POST <baseUrl>/api/public/scores` with Basic auth via the
 * `@effect/platform` HttpClient. Failures surface as {@link OllyError}; the
 * tracer swallows them so a flaky Langfuse never breaks a run.
 */
export const makeLangfuseScoreSink =
  (
    cfg: { readonly baseUrl: string; readonly basicAuth: string; readonly environment: string },
    client: HttpClient.HttpClient,
  ): ScoreSink =>
  (score) =>
    Effect.gen(function* () {
      const request = yield* HttpClientRequest.post(`${cfg.baseUrl}/api/public/scores`).pipe(
        HttpClientRequest.setHeader("Authorization", `Basic ${cfg.basicAuth}`),
        HttpClientRequest.bodyJson(toScoreBody(score, cfg.environment)),
      );
      yield* client.execute(request);
    }).pipe(
      Effect.mapError(
        (cause) =>
          new OllyError({
            op: "score",
            cause: cause instanceof Error ? cause.message : cause._tag,
          }),
      ),
    );
