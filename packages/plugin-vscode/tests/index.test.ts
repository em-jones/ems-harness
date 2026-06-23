import { test, expect } from "vite-plus/test";
import { COMMAND_IDS, emsCommand, type EmsAction } from "../src/index.ts";

test("command ids are stable, ems-namespaced strings", () => {
  expect(COMMAND_IDS).toEqual({
    run: "ems.run",
    status: "ems.status",
    watch: "ems.watch",
  });
});

test("emsCommand maps each action to the matching CLI sub-command", () => {
  expect(emsCommand("run", "ems-12")).toEqual({
    bin: "ems",
    args: ["run", "ems-12"],
  });
  expect(emsCommand("status", "ems-12")).toEqual({
    bin: "ems",
    args: ["status", "ems-12"],
  });
  expect(emsCommand("watch", "ems-12")).toEqual({
    bin: "ems",
    args: ["watch", "ems-12"],
  });
});

test("emsCommand trims surrounding whitespace from the td id", () => {
  expect(emsCommand("run", "  ems-7  ").args).toEqual(["run", "ems-7"]);
});

test("emsCommand rejects an empty or whitespace-only td id", () => {
  expect(() => emsCommand("run", "")).toThrow();
  expect(() => emsCommand("status", "   ")).toThrow();
});

test("every command id has a corresponding action key", () => {
  const actions: ReadonlyArray<EmsAction> = ["run", "status", "watch"];
  for (const action of actions) {
    expect(COMMAND_IDS[action]).toBe(`ems.${action}`);
  }
});
