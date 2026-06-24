/**
 * `@ems/agent-copilot` — an {@link AgentRuntime} adapter backed by the GitHub
 * Copilot CLI (`@github/copilot`), ported to Effect.
 *
 * The installed `@github/copilot` package is **CLI-only**: it ships a `copilot`
 * bin (`npm-loader.js` → a platform-specific native binary) with no JS API and
 * no type declarations. We therefore drive it as a subprocess in
 * non-interactive mode (`-p/--prompt`), wrapped in Effect via
 * `node:child_process`. Every failure maps to a `@ems/core` `AgentSpawnError`;
 * no thrown exception crosses the boundary.
 *
 * Permission seam (matches the Claude/pi adapters): writable roles run with
 * `--allow-all-tools --allow-all-paths` so Copilot may mutate the tree;
 * read-only roles (scout) get an explicit read+shell tool allowlist and only
 * `--add-dir <cwd>` for path access — write/edit tools and `--allow-all-paths`
 * are withheld, so the agent can explore (rg/find/git-status) but never write.
 */
import { spawn } from "node:child_process";
import { Effect, Layer } from "effect";
import {
  AgentSpawnError,
  type AgentRuntime,
  makeAgentResult,
  Runtime,
  type SpawnAgentOptions,
  type SpawnAgentResult,
} from "@ems/core";

/** Provider label stamped on every result this adapter produces. */
const PROVIDER = "copilot";

/** The bin name resolved off the installed `@github/copilot` package. */
export const COPILOT_BIN = "copilot";

/**
 * Default model when `options.model` is absent. `auto` lets Copilot pick its
 * own current default (Claude Sonnet at time of writing) rather than pinning a
 * model id the CLI may stop serving.
 */
export const DEFAULT_MODEL = "auto";

/**
 * Read-only tool allowlist (scout). Copilot's built-in tool ids for reading
 * files, searching, and running shell exploration (rg/find/git-status) — but
 * no `write`/`edit`. Granted via repeated `--allow-tool` flags.
 */
export const READ_ONLY_TOOLS = ["view", "glob", "grep", "shell"];

/**
 * A model override may carry a `provider/model` prefix (e.g.
 * `copilot/claude-sonnet-4-6`). The CLI wants the bare model id, so strip a
 * leading `provider/` segment when present.
 */
const stripProvider = (model: string): string => {
  const slash = model.indexOf("/");
  return slash === -1 ? model : model.slice(slash + 1);
};

/** The resolved (provider-stripped) model id for a spawn. */
export const resolveModel = (options: SpawnAgentOptions): string =>
  options.model ? stripProvider(options.model) : DEFAULT_MODEL;

/** The fully-built Copilot CLI invocation. The unit-tested seam. */
export interface CopilotInvocation {
  /** The executable to run. */
  readonly command: string;
  /** Argument vector (no shell interpolation; passed directly to `spawn`). */
  readonly args: ReadonlyArray<string>;
  /** Working directory the CLI runs in (from `policy.cwd`). */
  readonly cwd: string;
}

/**
 * Pure mapping from the harness's {@link SpawnAgentOptions} onto a Copilot CLI
 * invocation. This is the deterministic, unit-tested core: it spawns nothing
 * and reads no environment.
 *
 * - `--prompt`/`--silent`: non-interactive, agent-response-only output.
 * - `--output-format text`: stable scriptable output.
 * - `--no-remote-export`: keep the session local (no GitHub web/mobile export).
 * - `--model`: resolved via {@link resolveModel}.
 * - `policy.writable` selects the permission surface: writable roles get
 *   `--allow-all-tools --allow-all-paths` (mutation allowed); read-only (scout)
 *   gets `--add-dir <cwd>` plus an explicit read+shell `--allow-tool` list with
 *   write/edit withheld.
 */
export const toCopilotArgs = (options: SpawnAgentOptions): CopilotInvocation => {
  const cwd = options.policy.cwd;
  const args: string[] = [
    "--prompt",
    options.prompt,
    "--silent",
    "--no-remote-export",
    "--output-format",
    "text",
    "--model",
    resolveModel(options),
  ];

  if (options.policy.writable) {
    // Mutable roles (implement/retrospective): full tool + path access so
    // Copilot can write the tree non-interactively.
    args.push("--allow-all-tools", "--allow-all-paths");
  } else {
    // Read-only roles (scout): grant read access to the workspace and an
    // explicit read+shell tool allowlist. Write/edit tools and
    // `--allow-all-paths` are deliberately omitted, so the agent may explore
    // but cannot mutate files.
    args.push("--add-dir", cwd);
    for (const tool of READ_ONLY_TOOLS) args.push("--allow-tool", tool);
  }

  return { command: COPILOT_BIN, args, cwd };
};

/**
 * Run the Copilot CLI subprocess. Resolves with stdout on a clean exit (0),
 * rejects with an `Error` otherwise. `signal` bridges Effect interruption /
 * the spawn timeout to process termination.
 */
const runCopilot = (invocation: CopilotInvocation, signal: AbortSignal): Promise<string> =>
  new Promise<string>((resolve, reject) => {
    const child = spawn(invocation.command, invocation.args as string[], {
      cwd: invocation.cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    const onAbort = () => child.kill("SIGTERM");
    signal.addEventListener("abort", onAbort, { once: true });

    child.on("error", (err) => {
      signal.removeEventListener("abort", onAbort);
      reject(err);
    });
    child.on("close", (code) => {
      signal.removeEventListener("abort", onAbort);
      if (code === 0) {
        resolve(stdout.trim());
      } else {
        const detail = stderr.trim() || stdout.trim();
        reject(new Error(`copilot exited with code ${code}${detail ? `: ${detail}` : ""}`));
      }
    });
  });

/**
 * The GitHub Copilot CLI adapter. `spawn` builds the invocation via
 * {@link toCopilotArgs}, runs the CLI subprocess under `options.timeoutMs`, and
 * maps every failure into {@link AgentSpawnError}.
 */
export class CopilotRuntime implements AgentRuntime {
  spawn(options: SpawnAgentOptions): Effect.Effect<SpawnAgentResult, AgentSpawnError> {
    const model = resolveModel(options);
    const invocation = toCopilotArgs(options);

    return Effect.gen(function* () {
      const start = Date.now();

      const output = yield* Effect.tryPromise({
        try: (signal) => runCopilot(invocation, signal),
        catch: (cause) =>
          new AgentSpawnError({
            provider: PROVIDER,
            agent: options.agent,
            cause: cause instanceof Error ? cause.message : String(cause),
          }),
      }).pipe(
        Effect.timeoutFail({
          duration: `${options.timeoutMs} millis`,
          onTimeout: () =>
            new AgentSpawnError({
              provider: PROVIDER,
              agent: options.agent,
              cause: `Copilot CLI timed out after ${options.timeoutMs}ms`,
            }),
        }),
      );

      return makeAgentResult({
        provider: PROVIDER,
        model,
        output,
        durationMs: Date.now() - start,
      });
    });
  }
}

/** Effect `Layer` providing the `@ems/core` `Runtime` tag with {@link CopilotRuntime}. */
export const CopilotRuntimeLayer: Layer.Layer<Runtime> = Layer.succeed(
  Runtime,
  new CopilotRuntime(),
);
