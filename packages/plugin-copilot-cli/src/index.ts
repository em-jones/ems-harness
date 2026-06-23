/**
 * @ems/plugin-copilot-cli — surfaces the ems agent harness inside GitHub
 * Copilot CLI (`@github/copilot`).
 *
 * ## The real extension mechanism
 *
 * Copilot CLI has no bespoke "plugin" API. Its documented, supported
 * extensibility surface is **MCP servers**: the coding agent ships GitHub's
 * MCP server by default and loads *custom* MCP servers from a JSON config.
 *
 * `copilot --help` confirms it:
 *
 * ```
 * --additional-mcp-config <json>  Additional MCP servers configuration as a
 *                                 JSON string or file path (prefix @);
 *                                 augments ~/.copilot/mcp-config.json
 * ```
 *
 * So a copilot-cli user invokes the harness by registering an MCP server that
 * exposes harness *tools*. This package emits that config ({@link copilotManifest})
 * and provides the thin bridge each tool runs: {@link emsRun} / {@link emsStatus}
 * shell out to the `ems` CLI built by `apps/cli`. {@link emsArgsFor} is the pure
 * argv builder both tools share.
 *
 * The same object also slots into a repo-level `.github/mcp.json` or is passed
 * inline via `copilot --additional-mcp-config @<path>`.
 */
import { Data, Effect } from "effect";
import { spawn } from "node:child_process";

/** The binary name of the harness CLI (`apps/cli`, `@ems/cli`). */
export const EMS_BIN = "ems";

/** Stable identifier of the MCP server entry copilot-cli registers. */
export const EMS_MCP_SERVER_NAME = "ems";

/** Path copilot-cli reads user-level MCP servers from. */
export const COPILOT_MCP_CONFIG_PATH = "~/.copilot/mcp-config.json";

/**
 * A harness action the copilot surface can trigger. Each maps to an `ems`
 * subcommand and to one MCP tool.
 *
 * - `run` — drive a task (a `td-…` issue) through the pipeline.
 * - `status` — report the task's lifecycle position.
 */
export type EmsAction = "run" | "status";

/** Parameters accepted by {@link emsArgsFor}. `taskId` is required. */
export interface EmsActionParams {
  /** The `td` issue handle, e.g. `td-42`. */
  readonly taskId: string;
  /** Pipeline profile (`standard` | `tiny`). Only meaningful for `run`. */
  readonly profile?: string;
  /** Provider/model override, e.g. `anthropic/claude-sonnet-4-6`. */
  readonly model?: string;
}

/**
 * Build the `ems` CLI argv for a harness action. Pure — no IO, deterministic,
 * unit-tested. Flags are emitted only when their option is supplied so the CLI
 * keeps its own defaults.
 *
 * @example
 * emsArgsFor("run", { taskId: "td-42", profile: "tiny" })
 * // → ["run", "td-42", "--profile", "tiny"]
 */
export const emsArgsFor = (action: EmsAction, params: EmsActionParams): ReadonlyArray<string> => {
  const argv: string[] = [action, params.taskId];
  if (action === "run" && params.profile !== undefined) {
    argv.push("--profile", params.profile);
  }
  if (params.model !== undefined) {
    argv.push("--model", params.model);
  }
  return argv;
};

/** One MCP tool the harness server advertises to copilot-cli. */
export interface CopilotToolSpec {
  readonly name: string;
  readonly description: string;
  /** The {@link EmsAction} this tool dispatches. */
  readonly action: EmsAction;
}

/** A single MCP server entry (`stdio`/local transport) in copilot-cli's config. */
export interface CopilotMcpServer {
  readonly type: "local";
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly tools: ReadonlyArray<string>;
}

/**
 * The integration manifest copilot-cli loads: an `mcpServers` map keyed by
 * server name. This is the object placed in `~/.copilot/mcp-config.json` (or a
 * repo-level `.github/mcp.json`, or passed to `--additional-mcp-config`).
 */
export interface CopilotManifest {
  readonly mcpServers: Readonly<Record<string, CopilotMcpServer>>;
}

/** The tools the ems MCP bridge exposes to copilot-cli, one per action. */
export const EMS_TOOLS: ReadonlyArray<CopilotToolSpec> = [
  {
    name: "ems_run",
    description: "Drive an ems task (a td issue) through the agent pipeline and open a PR.",
    action: "run",
  },
  {
    name: "ems_status",
    description: "Report the lifecycle status of an ems task.",
    action: "status",
  },
];

/** Options for {@link copilotManifest}. */
export interface CopilotManifestOptions {
  /**
   * Command copilot-cli runs to start the bridge server. Defaults to the `ems`
   * binary's `mcp` subcommand, which serves the harness tools over stdio.
   */
  readonly command?: string;
  /** Args for {@link CopilotManifestOptions.command}. */
  readonly args?: ReadonlyArray<string>;
}

/**
 * Build the copilot-cli MCP-server manifest that registers the ems harness as
 * a tool provider. The returned object is JSON-serialisable and is what the
 * unit test asserts on.
 */
export const copilotManifest = (options: CopilotManifestOptions = {}): CopilotManifest => ({
  mcpServers: {
    [EMS_MCP_SERVER_NAME]: {
      type: "local",
      command: options.command ?? EMS_BIN,
      args: options.args ?? ["mcp"],
      tools: EMS_TOOLS.map((t) => t.name),
    },
  },
});

/** Failure shelling out to the `ems` CLI from an MCP tool handler. */
export class EmsCommandError extends Data.TaggedError("EmsCommandError")<{
  readonly action: EmsAction;
  readonly argv: ReadonlyArray<string>;
  readonly exitCode: number | null;
  readonly stderr: string;
}> {}

/** Result of a successful harness action. */
export interface EmsCommandResult {
  readonly stdout: string;
  readonly stderr: string;
}

/** Options for the bridge runners. */
export interface RunEmsOptions {
  /** Override the `ems` binary path. Defaults to {@link EMS_BIN}. */
  readonly bin?: string;
  /** Working directory the harness runs in. */
  readonly cwd?: string;
}

/**
 * Run a harness action by shelling to the `ems` CLI. Fallible IO, so it lives
 * in the Effect error channel ({@link EmsCommandError}) rather than throwing.
 * This is the thin bridge each MCP tool delegates to.
 */
export const runEmsAction = (
  action: EmsAction,
  params: EmsActionParams,
  options: RunEmsOptions = {},
): Effect.Effect<EmsCommandResult, EmsCommandError> => {
  const argv = emsArgsFor(action, params);
  const bin = options.bin ?? EMS_BIN;
  return Effect.async<EmsCommandResult, EmsCommandError>((resume) => {
    const child = spawn(bin, [...argv], { cwd: options.cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", (err) => {
      resume(
        Effect.fail(
          new EmsCommandError({ action, argv, exitCode: null, stderr: stderr || String(err) }),
        ),
      );
    });
    child.on("close", (code) => {
      if (code === 0) {
        resume(Effect.succeed({ stdout, stderr }));
      } else {
        resume(Effect.fail(new EmsCommandError({ action, argv, exitCode: code, stderr })));
      }
    });
  });
};

/** MCP tool: run a task through the pipeline. */
export const emsRun = (
  params: EmsActionParams,
  options?: RunEmsOptions,
): Effect.Effect<EmsCommandResult, EmsCommandError> => runEmsAction("run", params, options ?? {});

/** MCP tool: report a task's lifecycle status. */
export const emsStatus = (
  params: EmsActionParams,
  options?: RunEmsOptions,
): Effect.Effect<EmsCommandResult, EmsCommandError> =>
  runEmsAction("status", params, options ?? {});
