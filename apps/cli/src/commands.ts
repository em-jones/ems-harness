import { Evidence, EvidenceRecorded, type Marker, type PipelineState } from "@ems/core";
import { EventLog, EventLogLive, runPipeline } from "@ems/orchestration";
import { TaskStore, TaskStoreLive } from "@ems/task-management-td";
import { FileSystem, Path } from "@effect/platform";
import { Args, Command, Options } from "@effect/cli";
import { Console, Effect, Option } from "effect";
import { fileURLToPath } from "node:url";

import { runtimeLayerFor } from "./runtime-selector.ts";

// ---------------------------------------------------------------------------
// shared args / options
// ---------------------------------------------------------------------------

const taskIdArg = Args.text({ name: "td-id" }).pipe(
  Args.withDescription("The `td-…` issue handle identifying the task."),
);

const taskSlugArg = Args.text({ name: "task-slug" }).pipe(
  Args.withDescription("The on-disk `.ems/<task-slug>/` workspace slug."),
);

/** Global `--model` override; also honours the `EMS_MODEL_OVERRIDE` env var. */
const modelOption = Options.text("model").pipe(
  Options.withAlias("m"),
  Options.withDescription("Override the resolved model (provider/model)."),
  Options.optional,
);

const repoPathOption = Options.directory("repo-path", { exists: "either" }).pipe(
  Options.withDescription("Path to the target repository checkout."),
  Options.optional,
);

const runtimeOption = Options.choice("runtime", ["claude", "pi", "openrouter", "copilot"]).pipe(
  Options.withDescription("Agent runtime that backs phase spawns."),
  Options.withDefault("claude" as const),
);

const criticalOption = Options.integer("critical").pipe(
  Options.withDescription("Number of critical review findings."),
  Options.withDefault(0),
);

/** `--merge`: the closer merges into the base branch locally instead of opening a PR. */
const mergeOption = Options.boolean("merge").pipe(
  Options.withDescription(
    "Close by merging into the base branch locally with git (no-ff, no push) instead of " +
      "opening a GitHub PR. Use for repos without a GitHub remote or PR workflow. The " +
      "evidence gate (tested/reviewed) still applies. Default: open a PR.",
  ),
);

/** Resolve the effective model override: `--model` flag beats the env var. */
const resolveModelOverride = (flag: Option.Option<string>): string | undefined =>
  Option.getOrElse(flag, () => process.env["EMS_MODEL_OVERRIDE"] ?? "") || undefined;

/** The workspace directory for a task slug. */
const workspaceDir = (slug: string): string => `.ems/${slug}`;

const printState = (state: PipelineState): Effect.Effect<void> =>
  Console.log(
    [
      `status:   ${state.status}`,
      `phase:    ${state.currentPhase ?? "(none)"}`,
      `cycle:    ${state.cycle}`,
      `evidence: ${state.evidence.map((e) => e.marker).join(", ") || "(none)"}`,
      `pr:       ${state.prUrl ?? "(none)"}`,
      ...(state.mergeRef ? [`merged:   ${state.mergeRef}`] : []),
      ...(state.abortReason ? [`aborted:  ${state.abortReason}`] : []),
    ].join("\n"),
  );

// ---------------------------------------------------------------------------
// ems run  — the keystone, wired to TaskStore + orchestration
// ---------------------------------------------------------------------------

export const runCommand = Command.make(
  "run",
  {
    task: taskIdArg,
    repoPath: repoPathOption,
    model: modelOption,
    runtime: runtimeOption,
    merge: mergeOption,
  },
  ({ task, runtime, merge }) =>
    Effect.gen(function* () {
      const store = yield* TaskStore;
      const resolved = yield* store.get(task);
      const closeStrategy = merge ? "merge" : "pr";
      yield* Console.log(
        `Running ${resolved.taskId} (${resolved.title}) via ${runtime} (close: ${closeStrategy})…`,
      );
      // Mirror phase progress into td (best-effort; core event log stays truth).
      const tasks = {
        setStatus: (status: PipelineState["status"]) => store.setStatus(resolved.taskId, status),
        log: (message: string) => store.log(resolved.taskId, message),
      };
      const final = yield* runPipeline(resolved, closeStrategy, tasks).pipe(
        Effect.provide(EventLogLive(workspaceDir(resolved.slug))),
        Effect.provide(runtimeLayerFor(runtime)),
      );
      yield* printState(final);
    }).pipe(Effect.provide(TaskStoreLive)),
).pipe(Command.withDescription("Load a task and drive the harness pipeline to completion."));

// ---------------------------------------------------------------------------
// ems status <td-id>  — project the event log
// ---------------------------------------------------------------------------

export const statusCommand = Command.make("status", { task: taskIdArg }, ({ task }) =>
  Effect.gen(function* () {
    const store = yield* TaskStore;
    const resolved = yield* store.get(task);
    const state = yield* Effect.gen(function* () {
      const log = yield* EventLog;
      return yield* log.state();
    }).pipe(Effect.provide(EventLogLive(workspaceDir(resolved.slug))));
    yield* printState(state);
  }).pipe(Effect.provide(TaskStoreLive)),
).pipe(Command.withDescription("Print the projected pipeline state for a task."));

// ---------------------------------------------------------------------------
// ems ls  — list tasks the harness can run
// ---------------------------------------------------------------------------

export const lsCommand = Command.make("ls", {}, () =>
  Effect.gen(function* () {
    const store = yield* TaskStore;
    const tasks = yield* store.list();
    if (tasks.length === 0) {
      yield* Console.log("No tasks found.");
      return;
    }
    yield* Effect.forEach(tasks, (t) => Console.log(`${t.taskId}  [${t.status}]  ${t.title}`));
  }).pipe(Effect.provide(TaskStoreLive)),
).pipe(Command.withDescription("List the tasks the harness can run."));

// ---------------------------------------------------------------------------
// ems watch <task-slug>  — print the event log (poll-and-print)
// ---------------------------------------------------------------------------

export const watchCommand = Command.make("watch", { slug: taskSlugArg }, ({ slug }) =>
  Effect.gen(function* () {
    const log = yield* EventLog;
    const events = yield* log.read();
    if (events.length === 0) {
      yield* Console.log(`No events yet in ${workspaceDir(slug)}.`);
      return;
    }
    yield* Effect.forEach(events, (event) => {
      const at = event._tag === "EvidenceRecorded" ? event.evidence.recordedAt : event.at;
      return Console.log(`[${new Date(at).toISOString()}] ${event._tag}`);
    });
  }).pipe(Effect.provide(EventLogLive(workspaceDir(slug)))),
).pipe(Command.withDescription("Tail the event log for a task workspace."));

// ---------------------------------------------------------------------------
// ems mark-tested / mark-reviewed  — append an EvidenceRecorded event
// ---------------------------------------------------------------------------

const appendEvidence = (
  taskId: string,
  marker: Marker,
): Effect.Effect<void, unknown, TaskStore | FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const store = yield* TaskStore;
    const resolved = yield* store.get(taskId);
    yield* Effect.gen(function* () {
      const log = yield* EventLog;
      yield* log.append(
        new EvidenceRecorded({
          evidence: new Evidence({ marker, hash: "", recordedAt: Date.now() }),
        }),
      );
    }).pipe(Effect.provide(EventLogLive(workspaceDir(resolved.slug))));
    yield* Console.log(`Recorded ${marker} evidence for ${resolved.taskId}.`);
  });

export const markTestedCommand = Command.make("mark-tested", { task: taskIdArg }, ({ task }) =>
  appendEvidence(task, "tested").pipe(Effect.provide(TaskStoreLive)),
).pipe(Command.withDescription("Record a `tested` evidence marker for a task."));

export const markReviewedCommand = Command.make(
  "mark-reviewed",
  { task: taskIdArg, critical: criticalOption },
  ({ task, critical }) =>
    Effect.gen(function* () {
      if (critical > 0) {
        yield* Console.log(`Recording review with ${critical} critical finding(s).`);
      }
      yield* appendEvidence(task, "reviewed");
    }).pipe(Effect.provide(TaskStoreLive)),
).pipe(Command.withDescription("Record a `reviewed` evidence marker for a task."));

// ---------------------------------------------------------------------------
// ems init  — one-shot setup: home config + project .ems/ + harness skills
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG = {
  models: { default: { provider: "anthropic", model: "claude-sonnet-4-6" }, byPhase: {} },
  runtime: "claude",
  closeStrategy: "pr",
};

/** Write ~/.config/ems/config.json with the default HarnessConfig (idempotent). */
const writeHomeConfig = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = process.env["HOME"] ?? process.env["USERPROFILE"] ?? ".";
  const dir = path.join(home, ".config", "ems");
  const file = path.join(dir, "config.json");
  yield* fs.makeDirectory(dir, { recursive: true });
  if (yield* fs.exists(file)) {
    yield* Console.log(`Config already exists at ${file}; leaving it untouched.`);
    return;
  }
  yield* fs.writeFileString(file, `${JSON.stringify(DEFAULT_CONFIG, null, 2)}\n`);
  yield* Console.log(`Wrote default HarnessConfig to ${file}.`);
});

/**
 * Walk up from the running CLI module to the harness checkout that vendors the
 * skills under `.agents/skills/`. `@ems/cli` is never published standalone
 * (private, workspace deps), so it always runs from a harness checkout — the
 * canonical skills are reachable relative to this module.
 */
const findHarnessSkills = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const candidate = path.join(dir, ".agents", "skills");
    if (yield* fs.exists(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) {
      return yield* Effect.dieMessage(
        "could not locate .agents/skills relative to the ems CLI module",
      );
    }
    dir = parent;
  }
});

/** Install the canonical skills into <target>/.agents/skills and symlink them for Claude. */
const installSkillsInto = (target: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const source = yield* findHarnessSkills;
    const destSkills = path.join(target, ".agents", "skills");
    const claudeSkills = path.join(target, ".claude", "skills");

    // 1. Install the canonical tree into <target>/.agents/skills — unless the
    //    target already *is* the harness checkout we read from (relink only).
    const srcReal = yield* fs.realPath(source);
    const destReal = (yield* fs.exists(destSkills)) ? yield* fs.realPath(destSkills) : "";
    if (srcReal !== destReal) {
      yield* fs.makeDirectory(path.dirname(destSkills), { recursive: true });
      yield* fs.remove(destSkills, { recursive: true, force: true });
      yield* fs.copy(source, destSkills);
    }

    // 2. Symlink each skill into <target>/.claude/skills for Claude Code.
    yield* fs.makeDirectory(claudeSkills, { recursive: true });
    const entries = yield* fs.readDirectory(destSkills);
    let linked = 0;
    for (const name of entries) {
      const skillDir = path.join(destSkills, name);
      const info = yield* fs.stat(skillDir);
      if (info.type !== "Directory") continue;
      if (!(yield* fs.exists(path.join(skillDir, "SKILL.md")))) continue;
      const link = path.join(claudeSkills, name);
      yield* fs.remove(link, { force: true });
      yield* fs.symlink(path.join("..", "..", ".agents", "skills", name), link);
      linked += 1;
    }

    yield* Console.log(
      `Installed ${linked} skill(s) to ${destSkills} and linked them into ${claudeSkills}.`,
    );
  });

export const initCommand = Command.make("init", { repoPath: repoPathOption }, ({ repoPath }) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const target = Option.getOrElse(repoPath, () => process.cwd());

    yield* writeHomeConfig;

    // Project workspace root the pipeline writes each task's `.ems/<slug>/` under.
    const emsDir = path.join(target, ".ems");
    yield* fs.makeDirectory(emsDir, { recursive: true });
    yield* Console.log(`Ensured workspace root ${emsDir}.`);

    yield* installSkillsInto(target);
  }),
).pipe(
  Command.withDescription(
    "Set up the harness: write ~/.config/ems/, create the project .ems/ workspace root, " +
      "and install the skills (.agents/skills + .claude/skills).",
  ),
);

// ---------------------------------------------------------------------------
// ems install-skills  — materialise the harness skills into a target repo
// ---------------------------------------------------------------------------

export const installSkillsCommand = Command.make(
  "install-skills",
  { repoPath: repoPathOption },
  ({ repoPath }) => installSkillsInto(Option.getOrElse(repoPath, () => process.cwd())),
).pipe(
  Command.withDescription(
    "Install the harness skills into a repo (.agents/skills) and symlink them for Claude (.claude/skills).",
  ),
);

// ---------------------------------------------------------------------------
// completion  — generate shell completion scripts
// ---------------------------------------------------------------------------

/**
 * Forward reference: set to `emsCommand` after it is defined so that
 * completion subcommands can generate scripts for the full command tree.
 */
// eslint-disable-next-line prefer-const
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _rootCommand: Command.Command<string, any, any, any>;

const completionBashCommand = Command.make("bash", {}, () =>
  Effect.gen(function* () {
    const lines = yield* Command.getBashCompletions(_rootCommand, "ems");
    yield* Console.log(lines.join("\n"));
  }),
).pipe(Command.withDescription("Generate the autocompletion script for bash."));

const completionFishCommand = Command.make("fish", {}, () =>
  Effect.gen(function* () {
    const lines = yield* Command.getFishCompletions(_rootCommand, "ems");
    yield* Console.log(lines.join("\n"));
  }),
).pipe(Command.withDescription("Generate the autocompletion script for fish."));

const completionZshCommand = Command.make("zsh", {}, () =>
  Effect.gen(function* () {
    const lines = yield* Command.getZshCompletions(_rootCommand, "ems");
    yield* Console.log(lines.join("\n"));
  }),
).pipe(Command.withDescription("Generate the autocompletion script for zsh."));

export const completionCommand = Command.make("completion", {}, () =>
  Console.log(
    "Specify a shell: ems completion bash | fish | zsh\n\nSee each sub-command's help for installation instructions.",
  ),
).pipe(
  Command.withDescription(
    "Generate an autocompletion script for the specified shell.\n\nSee each sub-command's help for details on how to use the generated script.",
  ),
  Command.withSubcommands([completionBashCommand, completionFishCommand, completionZshCommand]),
);

// ---------------------------------------------------------------------------
// root command tree
// ---------------------------------------------------------------------------

export const emsCommand = Command.make("ems", { model: modelOption }, ({ model }) =>
  Effect.gen(function* () {
    const override = resolveModelOverride(model);
    if (override) {
      yield* Console.log(`Model override active: ${override}`);
    }
    yield* Console.log("ems — run `ems --help` for available commands.");
  }),
).pipe(
  Command.withDescription("The ems agent harness CLI."),
  Command.withSubcommands([
    runCommand,
    statusCommand,
    lsCommand,
    watchCommand,
    markTestedCommand,
    markReviewedCommand,
    initCommand,
    installSkillsCommand,
    completionCommand,
  ]),
);

// Resolve the forward reference now that `emsCommand` is fully constructed.
_rootCommand = emsCommand as typeof _rootCommand;

/** The full set of subcommands, exported for tests. */
export const SUBCOMMANDS = [
  runCommand,
  statusCommand,
  lsCommand,
  watchCommand,
  markTestedCommand,
  markReviewedCommand,
  initCommand,
  installSkillsCommand,
  completionCommand,
] as const;
