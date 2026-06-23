#!/usr/bin/env bun
import { Command } from "@effect/cli";
import * as NodeCommandExecutor from "@effect/platform-node/NodeCommandExecutor";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeTerminal from "@effect/platform-node/NodeTerminal";
import { Effect, Layer } from "effect";

import { emsCommand } from "./commands.ts";

/**
 * Platform layer for the CLI: FileSystem + Path + Terminal satisfy
 * `CliApp.Environment`; CommandExecutor backs the `td`-shelling `TaskStore`.
 * We compose these leaf layers directly instead of `NodeContext.layer` so the
 * bundle never pulls in `NodeWorker` (which imports `node:sqlite`, unavailable
 * on this runtime).
 */
const PlatformLayer = Layer.mergeAll(
  NodePath.layer,
  NodeTerminal.layer,
  NodeCommandExecutor.layer,
  NodeFileSystem.layer,
).pipe(Layer.provideMerge(NodeFileSystem.layer));

const run = Command.run(emsCommand, {
  name: "ems",
  version: "0.0.0",
});

run(process.argv).pipe(Effect.provide(PlatformLayer), NodeRuntime.runMain);
