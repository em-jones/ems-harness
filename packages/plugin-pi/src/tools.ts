/**
 * pi tool surface for the ems harness.
 *
 * Exposes the harness to a pi host as real {@link AgentTool}s (the shape pi's
 * agent loop consumes: `name` / `description` / `parameters` / `execute`).
 * Each tool's `execute` shells out to the `ems` CLI binary; the argv is built
 * by the pure {@link emsArgsFor} helper, and the spawn itself runs through the
 * Effect error channel so no thrown exception crosses the harness boundary —
 * failures surface to the model as an `isError`-style text result instead.
 */
import { spawn } from "node:child_process";
import type { AgentTool, AgentToolResult } from "@mariozechner/pi-agent-core";
import { Data, Effect } from "effect";
import { Type } from "typebox";
import { emsArgsFor } from "./args.ts";

/** Name of the harness binary the tools drive. Overridable for tests/hosts. */
export const EMS_BIN = "ems";

/** A failed `ems` invocation, kept in the Effect error channel. */
export class EmsCommandError extends Data.TaggedError("EmsCommandError")<{
  readonly argv: ReadonlyArray<string>;
  readonly exitCode: number | null;
  readonly stderr: string;
  readonly cause?: unknown;
}> {}

/** Captured output of a completed `ems` invocation. */
export interface EmsCommandOutput {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

/** Options threaded into {@link registerEmsTools} by a pi host. */
export interface EmsToolOptions {
  /** Working directory for the spawned `ems` process. Defaults to `cwd()`. */
  readonly cwd?: string;
  /** Binary to invoke. Defaults to {@link EMS_BIN}. */
  readonly bin?: string;
  /**
   * Override the executor — the seam tests and alternate hosts use to avoid a
   * real subprocess. Receives the argv (sans binary) and yields captured
   * output or fails with {@link EmsCommandError}.
   */
  readonly exec?: (argv: ReadonlyArray<string>) => Effect.Effect<EmsCommandOutput, EmsCommandError>;
}

/**
 * Default executor: spawn the `ems` binary and capture stdout/stderr. The
 * whole spawn is wrapped in {@link Effect.async}; a non-zero exit or spawn
 * error fails the effect with {@link EmsCommandError} rather than throwing.
 */
const spawnEms =
  (bin: string, cwd: string) =>
  (argv: ReadonlyArray<string>): Effect.Effect<EmsCommandOutput, EmsCommandError> =>
    Effect.async<EmsCommandOutput, EmsCommandError>((resume) => {
      const child = spawn(bin, [...argv], { cwd });
      let stdout = "";
      let stderr = "";
      child.stdout?.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
      child.stderr?.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
      child.on("error", (cause) => {
        resume(Effect.fail(new EmsCommandError({ argv, exitCode: null, stderr, cause })));
      });
      child.on("close", (code) => {
        if (code === 0) {
          resume(Effect.succeed({ stdout, stderr, exitCode: 0 }));
        } else {
          resume(Effect.fail(new EmsCommandError({ argv, exitCode: code, stderr })));
        }
      });
    });

/** Render an unknown spawn cause into a single human-readable line. */
const formatCause = (cause: unknown): string => {
  if (cause instanceof Error) return cause.message;
  if (typeof cause === "string") return cause;
  return "unknown error";
};

/**
 * Run one `ems` invocation and render it as an {@link AgentToolResult}. Both
 * the success and failure paths resolve the pi promise — the model sees the
 * captured output or a formatted error line, never an exception.
 */
const runEms = (
  exec: (argv: ReadonlyArray<string>) => Effect.Effect<EmsCommandOutput, EmsCommandError>,
  argv: ReadonlyArray<string>,
): Promise<AgentToolResult<EmsCommandOutput | EmsCommandError>> =>
  Effect.runPromise(
    exec(argv).pipe(
      Effect.match({
        onSuccess: (out): AgentToolResult<EmsCommandOutput | EmsCommandError> => ({
          content: [{ type: "text", text: out.stdout.trim() || "(no output)" }],
          details: out,
        }),
        onFailure: (err): AgentToolResult<EmsCommandOutput | EmsCommandError> => ({
          content: [
            {
              type: "text",
              text: `ems ${argv.join(" ")} failed (exit ${String(err.exitCode)}):\n${
                err.stderr.trim() || formatCause(err.cause)
              }`,
            },
          ],
          details: err,
        }),
      }),
    ),
  );

/** typebox parameter schema for `ems_run` / resume. */
const runSchema = Type.Object({
  task: Type.String({ description: "td issue id to run, e.g. td-42" }),
  resume: Type.Optional(
    Type.Boolean({ description: "Resume an in-progress pipeline instead of starting fresh" }),
  ),
  profile: Type.Optional(Type.String({ description: "Pipeline profile: standard | tiny" })),
  model: Type.Optional(
    Type.String({ description: "Model override, e.g. anthropic/claude-sonnet-4-6" }),
  ),
  dryRun: Type.Optional(Type.Boolean({ description: "Plan only; do not mutate the working tree" })),
});

/** typebox parameter schema for `ems_status`. */
const statusSchema = Type.Object({
  task: Type.String({ description: "td issue id whose pipeline state to report" }),
});

/**
 * The `ems_run` tool: start (or resume) the harness pipeline for a `td` task.
 * Pure argv construction is delegated to {@link emsArgsFor}.
 */
export const createEmsRunTool = (
  exec: (argv: ReadonlyArray<string>) => Effect.Effect<EmsCommandOutput, EmsCommandError>,
): AgentTool<typeof runSchema> => ({
  name: "ems_run",
  label: "ems run",
  description:
    "Run the ems harness pipeline for a td task (scout → implement → verify → review → close). " +
    "Pass resume:true to continue an in-progress run. Returns the harness's stdout.",
  parameters: runSchema,
  execute: (_toolCallId, params) => {
    const action = params.resume === true ? "resume" : "run";
    const argv = emsArgsFor(action, {
      task: params.task,
      profile: params.profile,
      model: params.model,
      dryRun: params.dryRun,
    });
    return runEms(exec, argv);
  },
});

/**
 * The `ems_status` tool: report the current pipeline state for a `td` task.
 */
export const createEmsStatusTool = (
  exec: (argv: ReadonlyArray<string>) => Effect.Effect<EmsCommandOutput, EmsCommandError>,
): AgentTool<typeof statusSchema> => ({
  name: "ems_status",
  label: "ems status",
  description:
    "Show the ems harness pipeline state for a td task: current phase, status, and recorded evidence.",
  parameters: statusSchema,
  execute: (_toolCallId, params) => runEms(exec, emsArgsFor("status", { task: params.task })),
});

/**
 * Build the full pi tool array for the ems surface. A pi host calls this to
 * load the harness tools; the returned array is what gets handed to the agent
 * loop's tool set.
 *
 * The executor defaults to spawning the real `ems` binary, but a host (or a
 * test) may inject {@link EmsToolOptions.exec} to drive the harness any other
 * way.
 */
export const registerEmsTools = (options: EmsToolOptions = {}): AgentTool[] => {
  const bin = options.bin ?? EMS_BIN;
  const cwd = options.cwd ?? process.cwd();
  const exec = options.exec ?? spawnEms(bin, cwd);
  return [createEmsRunTool(exec), createEmsStatusTool(exec)] as AgentTool[];
};
