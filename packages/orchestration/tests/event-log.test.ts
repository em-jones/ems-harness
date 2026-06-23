import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import {
  Evidence,
  EvidenceRecorded,
  PhaseCompleted,
  PhaseStarted,
  type PipelineEvent,
  PullRequestOpened,
} from "@ems/core";
import { Effect } from "effect";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { EVENT_LOG_FILE, makeEventLog } from "../src/event-log.ts";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ems-eventlog-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const run = <A, E>(
  eff: Effect.Effect<A, E, import("@effect/platform").FileSystem.FileSystem>,
): Promise<A> => Effect.runPromise(eff.pipe(Effect.provide(NodeFileSystem.layer)));

describe("EventLog round-trip", () => {
  test("append → read returns events in order", async () => {
    const events: ReadonlyArray<PipelineEvent> = [
      new PhaseStarted({ phase: "scout", cycle: 0, at: 1 }),
      new PhaseCompleted({ phase: "scout", cycle: 0, summary: "scouted", at: 2 }),
      new PhaseStarted({ phase: "implement", cycle: 0, at: 3 }),
    ];

    const read = await run(
      Effect.gen(function* () {
        const log = yield* makeEventLog(dir);
        for (const e of events) yield* log.append(e);
        return yield* log.read();
      }),
    );

    expect(read).toHaveLength(3);
    expect(read.map((e) => e._tag)).toEqual(["PhaseStarted", "PhaseCompleted", "PhaseStarted"]);
    expect((read[0] as PhaseStarted).phase).toBe("scout");
  });

  test("state folds the appended events", async () => {
    const state = await run(
      Effect.gen(function* () {
        const log = yield* makeEventLog(dir);
        yield* log.append(new PhaseStarted({ phase: "implement", cycle: 1, at: 1 }));
        yield* log.append(
          new EvidenceRecorded({
            evidence: new Evidence({ marker: "tested", hash: "deadbeef", recordedAt: 2 }),
          }),
        );
        yield* log.append(new PullRequestOpened({ url: "https://example/pr/1", at: 3 }));
        return yield* log.state();
      }),
    );

    expect(state.cycle).toBe(1);
    expect(state.status).toBe("pr-opened");
    expect(state.prUrl).toBe("https://example/pr/1");
    expect(state.evidence).toHaveLength(1);
    expect(state.evidence[0]?.marker).toBe("tested");
  });

  test("reading an absent log yields empty state", async () => {
    const events = await run(
      Effect.gen(function* () {
        const log = yield* makeEventLog(dir);
        return yield* log.read();
      }),
    );
    expect(events).toEqual([]);
  });

  test("log file lives at <dir>/events.jsonl", () => {
    expect(EVENT_LOG_FILE).toBe("events.jsonl");
  });
});
