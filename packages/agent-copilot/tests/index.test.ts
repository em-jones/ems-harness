import { expect, test } from "vite-plus/test";
import type { SpawnAgentOptions } from "@ems/core";
import {
  COPILOT_BIN,
  DEFAULT_MODEL,
  READ_ONLY_TOOLS,
  resolveModel,
  toCopilotArgs,
} from "../src/index.ts";

const baseOptions = (over: Partial<SpawnAgentOptions> = {}): SpawnAgentOptions => ({
  agent: "implement",
  prompt: "fix the bug",
  policy: { cwd: "/work/repo", writable: true },
  timeoutMs: 600_000,
  ...over,
});

/** Find the value following the first occurrence of a flag in an arg vector. */
const flagValue = (args: ReadonlyArray<string>, flag: string): string | undefined => {
  const i = args.indexOf(flag);
  return i === -1 ? undefined : args[i + 1];
};

/** Collect every value following each occurrence of a repeated flag. */
const flagValues = (args: ReadonlyArray<string>, flag: string): string[] => {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === flag && i + 1 < args.length) out.push(args[i + 1] as string);
  }
  return out;
};

test("invocation targets the copilot bin in the policy cwd", () => {
  const inv = toCopilotArgs(baseOptions({ policy: { cwd: "/some/other/dir", writable: true } }));
  expect(inv.command).toBe(COPILOT_BIN);
  expect(inv.cwd).toBe("/some/other/dir");
});

test("prompt passes through via --prompt (non-interactive)", () => {
  const inv = toCopilotArgs(baseOptions({ prompt: "do the thing" }));
  expect(flagValue(inv.args, "--prompt")).toBe("do the thing");
  expect(inv.args).toContain("--silent");
  expect(flagValue(inv.args, "--output-format")).toBe("text");
});

test("session is kept local (no remote export)", () => {
  const inv = toCopilotArgs(baseOptions());
  expect(inv.args).toContain("--no-remote-export");
});

test("writable policy grants all tools and all paths", () => {
  const inv = toCopilotArgs(baseOptions({ policy: { cwd: "/work/repo", writable: true } }));
  expect(inv.args).toContain("--allow-all-tools");
  expect(inv.args).toContain("--allow-all-paths");
  // No scoped read-only seam when writable.
  expect(inv.args).not.toContain("--add-dir");
});

test("read-only (scout) policy is scoped read+shell with no write access", () => {
  const inv = toCopilotArgs(
    baseOptions({ agent: "scout", policy: { cwd: "/work/repo", writable: false } }),
  );
  // No blanket write/path grants.
  expect(inv.args).not.toContain("--allow-all-tools");
  expect(inv.args).not.toContain("--allow-all-paths");
  // Workspace is added read-only and only read/shell tools are allowed.
  expect(flagValue(inv.args, "--add-dir")).toBe("/work/repo");
  expect(flagValues(inv.args, "--allow-tool").sort()).toEqual([...READ_ONLY_TOOLS].sort());
  expect(flagValues(inv.args, "--allow-tool")).not.toContain("write");
  expect(flagValues(inv.args, "--allow-tool")).not.toContain("edit");
});

test("model defaults to 'auto' when absent", () => {
  const inv = toCopilotArgs(baseOptions({ model: undefined }));
  expect(flagValue(inv.args, "--model")).toBe(DEFAULT_MODEL);
  expect(DEFAULT_MODEL).toBe("auto");
});

test("model override passes through", () => {
  const inv = toCopilotArgs(baseOptions({ model: "gpt-5" }));
  expect(flagValue(inv.args, "--model")).toBe("gpt-5");
});

test("provider-prefixed model override is stripped to the bare id", () => {
  const inv = toCopilotArgs(baseOptions({ model: "copilot/claude-sonnet-4-6" }));
  expect(flagValue(inv.args, "--model")).toBe("claude-sonnet-4-6");
  expect(resolveModel(baseOptions({ model: "copilot/claude-sonnet-4-6" }))).toBe(
    "claude-sonnet-4-6",
  );
});

test("timeoutMs is not leaked into the CLI args", () => {
  // toCopilotArgs is the pure invocation builder; timeout is enforced in
  // spawn() via Effect.timeoutFail, never as a CLI flag.
  const inv = toCopilotArgs(baseOptions({ timeoutMs: 1234 }));
  expect(inv.args).not.toContain("1234");
  expect(inv.args).not.toContain("--timeout");
});
