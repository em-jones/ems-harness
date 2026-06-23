import { FileSystem } from "@effect/platform";
import {
  DecodeError,
  decodePipelineEvent,
  encodePipelineEvent,
  type PipelineEvent,
  type PipelineState,
  reduceEvents,
  WorkspaceError,
} from "@ems/core";
import { Context, Effect, Layer } from "effect";

/** Filename of the append-only JSONL event log within the workspace dir. */
export const EVENT_LOG_FILE = "events.jsonl";

/**
 * An append-only JSONL event log scoped to a single workspace directory.
 *
 * Events are the source of truth; {@link PipelineState} is always reconstructed
 * from them via `reduceEvents`. Append is the only mutation — the log is never
 * rewritten in place, which is what makes runs resumable.
 */
export interface EventLogService {
  /** Append one event as a JSONL line. */
  readonly append: (event: PipelineEvent) => Effect.Effect<void, WorkspaceError | DecodeError>;
  /** Read and decode every event in document order. */
  readonly read: () => Effect.Effect<ReadonlyArray<PipelineEvent>, WorkspaceError | DecodeError>;
  /** Read the log and fold it into the current pipeline state. */
  readonly state: () => Effect.Effect<PipelineState, WorkspaceError | DecodeError>;
}

/** Effect service tag for the active {@link EventLogService}. */
export class EventLog extends Context.Tag("@ems/orchestration/EventLog")<
  EventLog,
  EventLogService
>() {}

const joinPath = (dir: string, file: string): string =>
  dir.endsWith("/") ? `${dir}${file}` : `${dir}/${file}`;

/**
 * Build an {@link EventLogService} backed by an `@effect/platform` FileSystem
 * over the JSONL log at `<workspaceDir>/events.jsonl`.
 */
export const makeEventLog = (
  workspaceDir: string,
): Effect.Effect<EventLogService, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = joinPath(workspaceDir, EVENT_LOG_FILE);

    const append: EventLogService["append"] = (event) =>
      Effect.gen(function* () {
        const encoded = yield* Effect.try({
          try: () => `${JSON.stringify(encodePipelineEvent(event))}\n`,
          catch: (cause) => new DecodeError({ what: "PipelineEvent", cause: String(cause) }),
        });
        yield* fs
          .makeDirectory(workspaceDir, { recursive: true })
          .pipe(
            Effect.mapError(
              (cause) => new WorkspaceError({ path: workspaceDir, cause: String(cause) }),
            ),
          );
        yield* fs
          .writeFileString(path, encoded, { flag: "a" })
          .pipe(Effect.mapError((cause) => new WorkspaceError({ path, cause: String(cause) })));
      });

    const read: EventLogService["read"] = () =>
      Effect.gen(function* () {
        const exists = yield* fs
          .exists(path)
          .pipe(Effect.mapError((cause) => new WorkspaceError({ path, cause: String(cause) })));
        if (!exists) return [] as ReadonlyArray<PipelineEvent>;
        const contents = yield* fs
          .readFileString(path)
          .pipe(Effect.mapError((cause) => new WorkspaceError({ path, cause: String(cause) })));
        const lines = contents.split("\n").filter((line) => line.trim().length > 0);
        return yield* Effect.forEach(lines, (line) =>
          Effect.try({
            try: () => decodePipelineEvent(JSON.parse(line) as unknown),
            catch: (cause) => new DecodeError({ what: "PipelineEvent", cause: String(cause) }),
          }),
        );
      });

    const state: EventLogService["state"] = () => Effect.map(read(), reduceEvents);

    return { append, read, state } satisfies EventLogService;
  });

/**
 * Live layer providing {@link EventLog} for a given workspace directory. Requires
 * a `FileSystem` in context (e.g. `NodeFileSystem.layer`).
 */
export const EventLogLive = (
  workspaceDir: string,
): Layer.Layer<EventLog, never, FileSystem.FileSystem> =>
  Layer.effect(EventLog, makeEventLog(workspaceDir));
