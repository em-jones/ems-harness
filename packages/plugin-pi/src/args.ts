/**
 * Pure argv builder for the `ems` CLI.
 *
 * This is the unit-tested seam of the pi surface: every pi tool's `run`
 * function delegates here to turn a structured action + params into the exact
 * argument vector to hand to the `ems` binary. No IO, no subprocess, no Effect
 * — given the same inputs it always returns the same `string[]`, which makes
 * the surface trivially testable offline.
 */

/** The harness actions the pi surface can drive. */
export type EmsAction = "run" | "resume" | "status";

/** Parameters accepted by {@link emsArgsFor}, keyed by action. */
export interface EmsRunParams {
  /** The `td` issue id, e.g. `td-42`. */
  readonly task: string;
  /** Optional pipeline profile (`standard` | `tiny`). */
  readonly profile?: string;
  /** Optional model override, e.g. `anthropic/claude-sonnet-4-6`. */
  readonly model?: string;
  /** Plan only — do not mutate the working tree. */
  readonly dryRun?: boolean;
}

/** Parameters for the `status` action. */
export interface EmsStatusParams {
  /** The `td` issue id whose pipeline state to report. */
  readonly task: string;
}

/**
 * Map an action + params to the `ems` CLI argv (without the leading binary
 * name). The shapes are stable and order-deterministic so tests can assert on
 * them exactly:
 *
 * - `run`    → `["run", "--task", id, ...flags]`
 * - `resume` → `["resume", "--task", id, ...flags]`
 * - `status` → `["status", id]`
 *
 * `run` and `resume` share the flag-bearing shape (they differ only in the
 * leading subcommand); `status` is a bare positional lookup.
 */
export function emsArgsFor(action: "run" | "resume", params: EmsRunParams): string[];
export function emsArgsFor(action: "status", params: EmsStatusParams): string[];
export function emsArgsFor(action: EmsAction, params: EmsRunParams | EmsStatusParams): string[] {
  if (action === "status") {
    return ["status", (params as EmsStatusParams).task];
  }

  const p = params as EmsRunParams;
  const argv: string[] = [action, "--task", p.task];
  if (p.profile !== undefined) argv.push("--profile", p.profile);
  if (p.model !== undefined) argv.push("--model", p.model);
  if (p.dryRun === true) argv.push("--dry-run");
  return argv;
}
