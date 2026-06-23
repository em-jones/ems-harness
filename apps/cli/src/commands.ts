import { Evidence, EvidenceRecorded, type Marker, type PipelineState } from "@ems/core";
import { EventLog, EventLogLive, runPipeline } from "@ems/orchestration";
import { TaskStore, TaskStoreLive } from "@ems/task-management-td";
import { FileSystem, Path } from "@effect/platform";
import { Args, Command, Options } from "@effect/cli";
import { Console, Effect, Option } from "effect";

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

const runtimeOption = Options.choice("runtime", [
  "flue",
  "claude",
  "pi",
  "langchain",
  "copilot",
]).pipe(
  Options.withDescription("Agent runtime that backs phase spawns."),
  Options.withDefault("flue" as const),
);

const criticalOption = Options.integer("critical").pipe(
  Options.withDescription("Number of critical review findings."),
  Options.withDefault(0),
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
      ...(state.abortReason ? [`aborted:  ${state.abortReason}`] : []),
    ].join("\n"),
  );

// ---------------------------------------------------------------------------
// ems run  — the keystone, wired to TaskStore + orchestration
// ---------------------------------------------------------------------------

export const runCommand = Command.make(
  "run",
  { task: taskIdArg, repoPath: repoPathOption, model: modelOption, runtime: runtimeOption },
  ({ task, runtime }) =>
    Effect.gen(function* () {
      const store = yield* TaskStore;
      const resolved = yield* store.get(task);
      yield* Console.log(`Running ${resolved.taskId} (${resolved.title}) via ${runtime}…`);
      const final = yield* runPipeline(resolved).pipe(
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
// ems init  — write ~/.config/ems/config.json with a default HarnessConfig
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG = {
  models: { default: { provider: "anthropic", model: "claude-sonnet-4-6" }, byPhase: {} },
  runtime: "flue",
};

export const initCommand = Command.make("init", {}, () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = process.env["HOME"] ?? process.env["USERPROFILE"] ?? ".";
    const dir = path.join(home, ".config", "ems");
    const file = path.join(dir, "config.json");
    yield* fs.makeDirectory(dir, { recursive: true });
    const exists = yield* fs.exists(file);
    if (exists) {
      yield* Console.log(`Config already exists at ${file}; leaving it untouched.`);
      return;
    }
    yield* fs.writeFileString(file, `${JSON.stringify(DEFAULT_CONFIG, null, 2)}\n`);
    yield* Console.log(`Wrote default HarnessConfig to ${file}.`);
  }),
).pipe(Command.withDescription("Create ~/.config/ems/ with a default HarnessConfig."));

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
    watchCommand,
    markTestedCommand,
    markReviewedCommand,
    initCommand,
  ]),
);

/** The full set of subcommands, exported for tests. */
export const SUBCOMMANDS = [
  runCommand,
  statusCommand,
  watchCommand,
  markTestedCommand,
  markReviewedCommand,
  initCommand,
] as const;
