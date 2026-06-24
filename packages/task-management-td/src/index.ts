/**
 * @ems/task-management-td — an Effect {@link TaskStore} service backed by the
 * `td` task CLI.
 *
 * `td` is "a minimalist local task and session management CLI" whose issues are
 * the harness's tasks (a task's `taskId` is the `td-…` issue handle). This
 * package shells out to `td` through `@effect/platform` `Command` and maps its
 * issue model onto the `@ems/core` {@link Task} shape.
 *
 * ## Real `td` interface used
 * - `td show <id> --json` — a single issue object (machine-readable).
 * - `td list --all --json` — array of every issue.
 * - `td update <id> --status <s>` — workflow transition.
 * - `td log <id> <message>` — append a progress log entry to an issue.
 *
 * `td` exposes `--json` on `show`/`list` and `--status` on `update`. Its status
 * workflow is `open | in_progress | blocked | in_review | closed`; the
 * `@ems/core` {@link Status} vocabulary is richer (scouting/implementing/…), so
 * we map between the two below. The core status is the source of truth in the
 * harness; `td`'s status is the persisted shadow. `td` has no concept of a
 * workspace slug, target repo, or evidence strategy, so {@link parseTdIssue}
 * synthesises those (see its docs) to produce a sound, fully-decodable `Task`.
 */
import { DecodeError, Status, Task, TaskStoreError } from "@ems/core";
import { slugify } from "@ems/utils";
import { Command, CommandExecutor } from "@effect/platform";
import { Context, Effect, Layer, Schema, Stream } from "effect";

// ---------------------------------------------------------------------------
// td wire model
// ---------------------------------------------------------------------------

/** The subset of `td`'s issue JSON we consume. Extra fields are ignored. */
export const TdIssue = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  description: Schema.optionalWith(Schema.String, { default: () => "" }),
  status: Schema.String,
  labels: Schema.optionalWith(Schema.Array(Schema.String), {
    default: () => [],
    nullable: true,
  }),
});
export type TdIssue = Schema.Schema.Type<typeof TdIssue>;

const TdIssueFromJson = Schema.parseJson(TdIssue);
const TdIssueArrayFromJson = Schema.parseJson(Schema.Array(TdIssue));

/** `td` workflow status → `@ems/core` {@link Status}. */
const tdToCoreStatus: Record<string, Status> = {
  open: "active",
  in_progress: "implementing",
  blocked: "active",
  in_review: "reviewing",
  closed: "merged",
};

/** `@ems/core` {@link Status} → the nearest `td` workflow status. */
const coreToTdStatus: Record<Status, string> = {
  active: "open",
  scouting: "in_progress",
  implementing: "in_progress",
  verifying: "in_progress",
  reviewing: "in_review",
  "quality-gating": "in_review",
  evaluating: "in_review",
  closing: "in_review",
  "pr-opened": "in_review",
  merged: "closed",
  completed: "closed",
  aborted: "closed",
};

// ---------------------------------------------------------------------------
// pure decoder (the unit-tested core)
// ---------------------------------------------------------------------------

/** Derive a filesystem-safe workspace slug from a `td-…` issue id. */
const slugFromId = (id: string): string => slugify(id) || "task";

/**
 * Pure decoder: a single `td` issue — either its raw JSON string (as emitted by
 * `td show --json`) or an already-parsed object — → a `@ems/core` {@link Task}.
 *
 * `td` has no workspace slug, target repo, or evidence strategy, so those are
 * synthesised: `slug` is derived from the issue id, `repo` from the first label
 * (falling back to `"unknown"`), `evidenceExpectations` is empty, and
 * `evidenceStrategy` defaults to `"test-output"`. The harness orchestrator owns
 * those fields elsewhere; here we emit a sound, decodable `Task` so downstream
 * schema consumers never see a partial object.
 *
 * Malformed input (bad JSON or a shape that violates {@link TdIssue}/{@link
 * Task}) fails in the Effect error channel with a {@link DecodeError}.
 */
export const parseTdIssue = (raw: unknown): Effect.Effect<Task, DecodeError> =>
  Effect.gen(function* () {
    const issue = yield* (
      typeof raw === "string"
        ? Schema.decodeUnknown(TdIssueFromJson)(raw)
        : Schema.decodeUnknown(TdIssue)(raw)
    ).pipe(Effect.mapError((cause) => new DecodeError({ what: "td issue", cause: String(cause) })));

    const status = tdToCoreStatus[issue.status] ?? "active";
    const repo = issue.labels[0] ?? "unknown";

    return yield* Schema.decode(Task)({
      taskId: issue.id,
      title: issue.title,
      description: issue.description,
      slug: slugFromId(issue.id),
      repo,
      evidenceExpectations: [],
      evidenceStrategy: "test-output",
      status,
    }).pipe(Effect.mapError((cause) => new DecodeError({ what: "Task", cause: String(cause) })));
  });

// ---------------------------------------------------------------------------
// service
// ---------------------------------------------------------------------------

/** The methods exposed by the {@link TaskStore} service. */
export interface TaskStoreService {
  /** Fetch a single task by its `td-…` issue handle. */
  readonly get: (taskId: string) => Effect.Effect<Task, TaskStoreError>;
  /** List every task known to `td`. */
  readonly list: () => Effect.Effect<ReadonlyArray<Task>, TaskStoreError>;
  /** Transition a task to the nearest `td` workflow status for `status`. */
  readonly setStatus: (taskId: string, status: Status) => Effect.Effect<void, TaskStoreError>;
  /** Append a progress log entry to a task. */
  readonly log: (taskId: string, message: string) => Effect.Effect<void, TaskStoreError>;
}

/** Effect service tag for the `td`-backed task store. */
export class TaskStore extends Context.Tag("@ems/task-management-td/TaskStore")<
  TaskStore,
  TaskStoreService
>() {}

// ---------------------------------------------------------------------------
// live layer
// ---------------------------------------------------------------------------

/** Collect a `td` process byte stream into a UTF-8 string. */
const collect = (
  stream: Stream.Stream<Uint8Array, unknown, never>,
): Effect.Effect<string, unknown> => stream.pipe(Stream.decodeText("utf-8"), Stream.mkString);

/**
 * Run a `td` subcommand. Returns stdout on exit 0; maps any non-zero exit,
 * spawn failure, or stream error to a {@link TaskStoreError} tagged with `op`.
 */
const runTd = (
  op: string,
  args: ReadonlyArray<string>,
): Effect.Effect<string, TaskStoreError, CommandExecutor.CommandExecutor> =>
  Effect.scoped(
    Effect.gen(function* () {
      const process = yield* Command.start(Command.make("td", ...args));
      const [exitCode, stdout, stderr] = yield* Effect.all(
        [process.exitCode, collect(process.stdout), collect(process.stderr)],
        { concurrency: "unbounded" },
      );
      if (exitCode !== 0) {
        return yield* Effect.fail(
          new TaskStoreError({
            op,
            cause: `td ${args.join(" ")} exited ${exitCode}: ${stderr.trim()}`,
          }),
        );
      }
      return stdout;
    }),
  ).pipe(
    Effect.catchAll((e) =>
      e instanceof TaskStoreError
        ? Effect.fail(e)
        : Effect.fail(new TaskStoreError({ op, cause: String(e) })),
    ),
  );

/**
 * Live {@link TaskStore} `Layer`. Shells out to the `td` CLI on `PATH` via
 * `@effect/platform` `Command`; requires a `CommandExecutor` (provide
 * `@effect/platform-node`'s `NodeContext.layer` for a live executor).
 */
export const TaskStoreLive: Layer.Layer<TaskStore, never, CommandExecutor.CommandExecutor> =
  Layer.effect(
    TaskStore,
    Effect.gen(function* () {
      const executor = yield* CommandExecutor.CommandExecutor;

      const exec = (
        op: string,
        args: ReadonlyArray<string>,
      ): Effect.Effect<string, TaskStoreError> =>
        runTd(op, args).pipe(Effect.provideService(CommandExecutor.CommandExecutor, executor));

      const decodeFail = (op: string) => (e: DecodeError) =>
        new TaskStoreError({ op, cause: e.cause });

      return TaskStore.of({
        get: (taskId) =>
          exec("get", ["show", taskId, "--json"]).pipe(
            Effect.flatMap((out) => parseTdIssue(out).pipe(Effect.mapError(decodeFail("get")))),
          ),
        list: () =>
          exec("list", ["list", "--all", "--json"]).pipe(
            Effect.flatMap((out) =>
              Schema.decodeUnknown(TdIssueArrayFromJson)(out).pipe(
                Effect.mapError(
                  (cause) => new TaskStoreError({ op: "list", cause: String(cause) }),
                ),
              ),
            ),
            Effect.flatMap((issues) =>
              Effect.forEach(issues, (issue) =>
                parseTdIssue(issue).pipe(Effect.mapError(decodeFail("list"))),
              ),
            ),
          ),
        setStatus: (taskId, status) =>
          exec("setStatus", ["update", taskId, "--status", coreToTdStatus[status]]).pipe(
            Effect.asVoid,
          ),
        log: (taskId, message) => exec("log", ["log", taskId, message]).pipe(Effect.asVoid),
      });
    }),
  );
