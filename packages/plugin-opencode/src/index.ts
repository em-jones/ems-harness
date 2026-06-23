/**
 * @ems/plugin-opencode — the opencode surface for the ems agent harness.
 *
 * Exposes the harness as an opencode {@link Plugin}: a default-exported plugin
 * function that registers two custom tools, `ems_run` and `ems_status`, which
 * shell out to the `ems` CLI binary (see `apps/cli`). The argv for each call is
 * built by the pure, unit-tested {@link emsArgsFor} helper so the command shape
 * is testable offline without spawning a subprocess.
 *
 * Built against the real `@opencode-ai/plugin` API (v1.17.9):
 * `Plugin = (input: PluginInput, options?) => Promise<Hooks>`, where
 * `Hooks.tool` is a record of `ToolDefinition`s produced by the `tool()` helper,
 * and `PluginInput.$` is a Bun shell used to invoke the binary.
 */
import type { Plugin, PluginInput, ToolDefinition } from "@opencode-ai/plugin";
import { tool } from "@opencode-ai/plugin";

/** The CLI binary the harness is driven through (see `apps/cli` `bin.ems`). */
export const EMS_BIN = "ems";

/** Harness actions the opencode surface exposes as tools. */
export type EmsAction = "run" | "status";

/** Parameters accepted by {@link emsArgsFor}. Flat, JSON-serialisable. */
export interface EmsArgsParams {
  /** The `td` issue / task id to operate on. Required for `run`. */
  readonly task?: string;
  /** Pipeline profile selecting which phases run. */
  readonly profile?: "standard" | "tiny";
  /** Override the model the harness drives the agent with. */
  readonly model?: string;
  /** Plan only — do not let the harness write to the target repo. */
  readonly dryRun?: boolean;
  /** Emit machine-readable JSON instead of human output. */
  readonly json?: boolean;
}

/**
 * Build the `ems` CLI argument vector for a harness action.
 *
 * Pure: no IO, no environment access — given the same inputs it always returns
 * the same argv. The binary name is intentionally excluded so callers can pass
 * the result straight to a shell with the binary chosen separately.
 *
 * @param action - `"run"` to execute the pipeline on a task, `"status"` to
 *   query the current pipeline state.
 * @param params - Action parameters; `task` is required for `"run"`.
 * @returns The argv (without the leading `ems` binary).
 * @throws {RangeError} If `action` is `"run"` and no `task` is supplied.
 */
export function emsArgsFor(action: EmsAction, params: EmsArgsParams = {}): ReadonlyArray<string> {
  const args: string[] = [action];

  if (action === "run") {
    const task = params.task?.trim();
    if (!task) {
      throw new RangeError("emsArgsFor: 'run' requires a non-empty 'task'");
    }
    args.push(task);
    if (params.profile) args.push("--profile", params.profile);
    if (params.model) args.push("--model", params.model);
    if (params.dryRun) args.push("--dry-run");
  } else {
    // status: optionally scoped to a single task.
    if (params.task?.trim()) args.push(params.task.trim());
  }

  if (params.json) args.push("--json");

  return args;
}

/**
 * Run the `ems` binary with the given argv via the opencode Bun shell and
 * return its captured stdout (stderr appended on failure). Lives here rather
 * than in {@link emsArgsFor} so the argv builder stays pure and offline-testable.
 */
async function runEms($: PluginInput["$"], args: ReadonlyArray<string>): Promise<string> {
  const result = await $`${EMS_BIN} ${args}`.nothrow();
  const stdout = result.stdout.toString().trim();
  if (result.exitCode !== 0) {
    const stderr = result.stderr.toString().trim();
    return [`ems exited with code ${result.exitCode}`, stdout, stderr].filter(Boolean).join("\n");
  }
  return stdout || "(no output)";
}

/**
 * The `ems_run` opencode tool: execute the harness pipeline on a task.
 */
export const emsRunTool = ($: PluginInput["$"]): ToolDefinition =>
  tool({
    description:
      "Run the ems agent harness pipeline on a td task/issue. Drives the " +
      "scout→implement→verify→review→close phases to produce a reviewed PR.",
    args: {
      task: tool.schema.string().describe("The td issue / task id to run the harness on."),
      profile: tool.schema
        .enum(["standard", "tiny"])
        .optional()
        .describe("Pipeline profile: 'standard' (full) or 'tiny' (mechanical)."),
      model: tool.schema
        .string()
        .optional()
        .describe("Override the model the harness drives the agent with."),
      dryRun: tool.schema
        .boolean()
        .optional()
        .describe("Plan only — do not write to the target repo."),
    },
    async execute(args) {
      const argv = emsArgsFor("run", {
        task: args.task,
        profile: args.profile,
        model: args.model,
        dryRun: args.dryRun,
      });
      return runEms($, argv);
    },
  });

/**
 * The `ems_status` opencode tool: query the harness pipeline state.
 */
export const emsStatusTool = ($: PluginInput["$"]): ToolDefinition =>
  tool({
    description:
      "Query the ems harness pipeline status — which phases have run and the " +
      "current state. Optionally scope to a single task.",
    args: {
      task: tool.schema
        .string()
        .optional()
        .describe("Optional td issue / task id to scope the status to."),
    },
    async execute(args) {
      const argv = emsArgsFor("status", { task: args.task });
      return runEms($, argv);
    },
  });

/**
 * The ems opencode plugin.
 *
 * Registers the `ems_run` and `ems_status` tools, each wired to the `ems` CLI
 * through the opencode-provided Bun shell (`input.$`). Conforms to the real
 * `@opencode-ai/plugin` `Plugin` signature.
 */
const emsPlugin: Plugin = async (input: PluginInput) => ({
  tool: {
    ems_run: emsRunTool(input.$),
    ems_status: emsStatusTool(input.$),
  },
});

export default emsPlugin;
