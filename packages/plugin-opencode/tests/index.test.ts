import { expect, test } from "vite-plus/test";
import type { PluginInput } from "@opencode-ai/plugin";
import emsPlugin, { EMS_BIN, emsArgsFor, emsRunTool, emsStatusTool } from "../src/index.ts";

// --- emsArgsFor (pure core) --------------------------------------------------

test("run: emits action + task", () => {
  expect(emsArgsFor("run", { task: "T-1" })).toEqual(["run", "T-1"]);
});

test("run: includes profile, model, dry-run, json in order", () => {
  expect(
    emsArgsFor("run", {
      task: "T-9",
      profile: "tiny",
      model: "claude-x",
      dryRun: true,
      json: true,
    }),
  ).toEqual(["run", "T-9", "--profile", "tiny", "--model", "claude-x", "--dry-run", "--json"]);
});

test("run: trims whitespace from task", () => {
  expect(emsArgsFor("run", { task: "  T-2  " })).toEqual(["run", "T-2"]);
});

test("run: throws when task missing", () => {
  expect(() => emsArgsFor("run")).toThrow(RangeError);
  expect(() => emsArgsFor("run", { task: "   " })).toThrow(RangeError);
});

test("run: omits flags that are absent/false", () => {
  expect(emsArgsFor("run", { task: "T-3", dryRun: false })).toEqual(["run", "T-3"]);
});

test("status: bare action when no task", () => {
  expect(emsArgsFor("status")).toEqual(["status"]);
});

test("status: scoped to task with json", () => {
  expect(emsArgsFor("status", { task: "T-4", json: true })).toEqual(["status", "T-4", "--json"]);
});

test("EMS_BIN is the ems binary", () => {
  expect(EMS_BIN).toBe("ems");
});

// --- tool shape --------------------------------------------------------------

test("emsRunTool / emsStatusTool produce opencode ToolDefinitions", () => {
  const fakeShell = (() => undefined) as unknown as PluginInput["$"];
  for (const def of [emsRunTool(fakeShell), emsStatusTool(fakeShell)]) {
    expect(typeof def.description).toBe("string");
    expect(def.description.length).toBeGreaterThan(0);
    expect(typeof def.args).toBe("object");
    expect(typeof def.execute).toBe("function");
  }
});

// --- plugin shape ------------------------------------------------------------

test("default export is a plugin function returning the ems tools", async () => {
  expect(typeof emsPlugin).toBe("function");

  const fakeInput = {
    $: (() => undefined) as unknown,
  } as unknown as PluginInput;

  const hooks = await emsPlugin(fakeInput);
  expect(hooks.tool).toBeDefined();
  expect(Object.keys(hooks.tool ?? {}).sort()).toEqual(["ems_run", "ems_status"]);
  expect(typeof hooks.tool?.ems_run?.execute).toBe("function");
  expect(typeof hooks.tool?.ems_status?.execute).toBe("function");
});
