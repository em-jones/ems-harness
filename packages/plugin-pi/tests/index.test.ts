import { expect, test } from "vite-plus/test";
import { emsArgsFor, registerEmsTools } from "../src/index.ts";

test("emsArgsFor: run builds run --task with id", () => {
  expect(emsArgsFor("run", { task: "td-42" })).toEqual(["run", "--task", "td-42"]);
});

test("emsArgsFor: resume builds resume --task with id", () => {
  expect(emsArgsFor("resume", { task: "td-7" })).toEqual(["resume", "--task", "td-7"]);
});

test("emsArgsFor: run appends profile, model, dry-run flags in order", () => {
  expect(
    emsArgsFor("run", {
      task: "td-42",
      profile: "tiny",
      model: "anthropic/claude-sonnet-4-6",
      dryRun: true,
    }),
  ).toEqual([
    "run",
    "--task",
    "td-42",
    "--profile",
    "tiny",
    "--model",
    "anthropic/claude-sonnet-4-6",
    "--dry-run",
  ]);
});

test("emsArgsFor: dryRun:false omits the flag", () => {
  expect(emsArgsFor("run", { task: "td-1", dryRun: false })).toEqual(["run", "--task", "td-1"]);
});

test("emsArgsFor: status is a bare positional lookup", () => {
  expect(emsArgsFor("status", { task: "td-42" })).toEqual(["status", "td-42"]);
});

test("registerEmsTools: exposes ems_run and ems_status with non-empty descriptions", () => {
  const tools = registerEmsTools();
  const names = tools.map((t) => t.name);
  expect(names).toContain("ems_run");
  expect(names).toContain("ems_status");
  for (const t of tools) {
    expect(t.description.length).toBeGreaterThan(0);
    expect(typeof t.execute).toBe("function");
    expect(t.parameters).toBeDefined();
  }
});

test("registerEmsTools: tool registry has exactly the two ems tools", () => {
  expect(registerEmsTools().length).toBe(2);
});
