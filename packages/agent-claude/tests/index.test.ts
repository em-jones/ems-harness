import { expect, test } from "vite-plus/test";
import type { SpawnAgentOptions } from "@ems/core";
import { DEFAULT_MODEL, resolveModel, toQueryOptions } from "../src/index.ts";

const baseOptions = (over: Partial<SpawnAgentOptions> = {}): SpawnAgentOptions => ({
  agent: "implement",
  prompt: "fix the bug",
  policy: { cwd: "/work/repo", writable: true },
  timeoutMs: 600_000,
  ...over,
});

test("writable policy maps to bypassPermissions with mutable tools", () => {
  const opts = toQueryOptions(baseOptions({ policy: { cwd: "/work/repo", writable: true } }));
  expect(opts.permissionMode).toBe("bypassPermissions");
  expect(opts.allowedTools).toContain("Write");
  expect(opts.allowedTools).toContain("Edit");
  expect(opts.disallowedTools).toEqual([]);
  expect(opts.allowDangerouslySkipPermissions).toBe(true);
});

test("read-only (scout) policy is default mode with Write/Edit disallowed", () => {
  const opts = toQueryOptions(
    baseOptions({ agent: "scout", policy: { cwd: "/work/repo", writable: false } }),
  );
  expect(opts.permissionMode).toBe("default");
  expect(opts.allowedTools).not.toContain("Write");
  expect(opts.allowedTools).not.toContain("Edit");
  expect(opts.allowedTools).toContain("Read");
  expect(opts.disallowedTools).toEqual(["Write", "Edit"]);
  expect(opts.allowDangerouslySkipPermissions).toBe(false);
});

test("model defaults when absent", () => {
  const opts = toQueryOptions(baseOptions({ model: undefined }));
  expect(opts.model).toBe(DEFAULT_MODEL);
});

test("model override passes through", () => {
  const opts = toQueryOptions(baseOptions({ model: "claude-opus-4-1" }));
  expect(opts.model).toBe("claude-opus-4-1");
});

test("provider-prefixed model override is stripped to the bare id", () => {
  const opts = toQueryOptions(baseOptions({ model: "anthropic/claude-sonnet-4-6" }));
  expect(opts.model).toBe("claude-sonnet-4-6");
  expect(resolveModel(baseOptions({ model: "anthropic/claude-sonnet-4-6" }))).toBe(
    "claude-sonnet-4-6",
  );
});

test("cwd passes through from policy", () => {
  const opts = toQueryOptions(baseOptions({ policy: { cwd: "/some/other/dir", writable: true } }));
  expect(opts.cwd).toBe("/some/other/dir");
});

test("timeoutMs is not leaked into SDK options", () => {
  // toQueryOptions is the pure SDK mapping; timeout is enforced in spawn(), not here.
  const opts = toQueryOptions(baseOptions({ timeoutMs: 1234 }));
  expect("timeoutMs" in opts).toBe(false);
  expect("timeout" in opts).toBe(false);
});
