import { Command } from "@effect/cli";
import { HashMap, HashSet, Layer } from "effect";
import { expect, test } from "vite-plus/test";

import {
  completionCommand,
  emsCommand,
  initCommand,
  installSkillsCommand,
  lsCommand,
  markReviewedCommand,
  markTestedCommand,
  runCommand,
  statusCommand,
  SUBCOMMANDS,
  watchCommand,
} from "../src/index.ts";
import { RUNTIME_NAMES, runtimeLayerFor } from "../src/runtime-selector.ts";

// ---------------------------------------------------------------------------
// runtimeLayerFor — the pure selector
// ---------------------------------------------------------------------------

test("runtimeLayerFor returns a Layer for each known runtime name", () => {
  for (const name of RUNTIME_NAMES) {
    expect(Layer.isLayer(runtimeLayerFor(name))).toBe(true);
  }
});

test("runtimeLayerFor falls back to a Layer for unknown names", () => {
  expect(Layer.isLayer(runtimeLayerFor("nope"))).toBe(true);
  expect(Layer.isLayer(runtimeLayerFor(""))).toBe(true);
});

// ---------------------------------------------------------------------------
// command tree construction
// ---------------------------------------------------------------------------

const nameOf = <Name extends string, R, E, A>(command: Command.Command<Name, R, E, A>): string =>
  Array.from(HashSet.values(Command.getNames(command)))[0] ?? "";

test("the root command is named ems", () => {
  expect(nameOf(emsCommand)).toBe("ems");
});

test("each leaf command has its expected name", () => {
  expect(nameOf(runCommand)).toBe("run");
  expect(nameOf(statusCommand)).toBe("status");
  expect(nameOf(lsCommand)).toBe("ls");
  expect(nameOf(watchCommand)).toBe("watch");
  expect(nameOf(markTestedCommand)).toBe("mark-tested");
  expect(nameOf(markReviewedCommand)).toBe("mark-reviewed");
  expect(nameOf(initCommand)).toBe("init");
  expect(nameOf(installSkillsCommand)).toBe("install-skills");
  expect(nameOf(completionCommand)).toBe("completion");
});

test("the root command wires every subcommand", () => {
  const names = Array.from(HashMap.keys(Command.getSubcommands(emsCommand))).sort();
  expect(names).toEqual(
    [
      "init",
      "install-skills",
      "ls",
      "mark-reviewed",
      "mark-tested",
      "run",
      "status",
      "watch",
      "completion",
    ].sort(),
  );
});

test("SUBCOMMANDS lists all nine leaf commands", () => {
  expect(SUBCOMMANDS).toHaveLength(9);
});
