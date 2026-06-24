import { Data } from "effect";

/**
 * Internal failure of an observability side effect (a score POST, an exporter
 * flush). These never escape the {@link Observability} surface: every public
 * method catches them and continues, because observability is **fire-and-forget**
 * — a dropped, slow, or unreachable sink must be a no-op for the run, never a
 * fault in the control path.
 */
export class OllyError extends Data.TaggedError("OllyError")<{
  /** Which observability op failed, e.g. "score". */
  readonly op: string;
  readonly cause: string;
}> {}
