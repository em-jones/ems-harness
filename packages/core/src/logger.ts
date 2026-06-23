import { Effect, Logger } from "effect";

/**
 * Structured logger for the harness. Phases annotate their logs with the
 * task and phase so the event stream is greppable.
 *
 * Use Effect's logging API (`Effect.log*`) everywhere; this layer just sets
 * the format. Swap to `Logger.json` for machine-readable output.
 */
export const HarnessLogger = Logger.replace(Logger.defaultLogger, Logger.prettyLogger());

/** Annotate an effect with the task + phase it belongs to. */
export const withPhaseLog =
  (taskId: string, phase: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    effect.pipe(Effect.annotateLogs({ task: taskId, phase }), Effect.withLogSpan(`phase:${phase}`));
