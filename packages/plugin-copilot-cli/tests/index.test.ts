import { expect, test } from "vite-plus/test";
import {
  copilotManifest,
  EMS_BIN,
  EMS_MCP_SERVER_NAME,
  EMS_TOOLS,
  emsArgsFor,
} from "../src/index.ts";

test("emsArgsFor: run with only a taskId emits no extra flags", () => {
  expect(emsArgsFor("run", { taskId: "td-42" })).toEqual(["run", "td-42"]);
});

test("emsArgsFor: run threads profile and model flags in order", () => {
  expect(emsArgsFor("run", { taskId: "td-7", profile: "tiny", model: "anthropic/claude" })).toEqual(
    ["run", "td-7", "--profile", "tiny", "--model", "anthropic/claude"],
  );
});

test("emsArgsFor: status ignores profile (not meaningful) but keeps model", () => {
  expect(emsArgsFor("status", { taskId: "td-9", profile: "tiny", model: "gpt-5" })).toEqual([
    "status",
    "td-9",
    "--model",
    "gpt-5",
  ]);
});

test("copilotManifest: registers an mcpServers entry under the ems key", () => {
  const manifest = copilotManifest();
  expect(Object.keys(manifest.mcpServers)).toEqual([EMS_MCP_SERVER_NAME]);
  const server = manifest.mcpServers[EMS_MCP_SERVER_NAME];
  expect(server.type).toBe("local");
  expect(server.command).toBe(EMS_BIN);
  expect(server.args).toEqual(["mcp"]);
});

test("copilotManifest: advertises one tool per ems action", () => {
  const server = copilotManifest().mcpServers[EMS_MCP_SERVER_NAME];
  expect(server.tools).toEqual(EMS_TOOLS.map((t) => t.name));
  expect(server.tools).toContain("ems_run");
  expect(server.tools).toContain("ems_status");
});

test("copilotManifest: honours command/args overrides", () => {
  const manifest = copilotManifest({ command: "bunx", args: ["ems", "mcp", "--stdio"] });
  const server = manifest.mcpServers[EMS_MCP_SERVER_NAME];
  expect(server.command).toBe("bunx");
  expect(server.args).toEqual(["ems", "mcp", "--stdio"]);
});

test("copilotManifest: is JSON-serialisable for ~/.copilot/mcp-config.json", () => {
  const manifest = copilotManifest();
  expect(JSON.parse(JSON.stringify(manifest))).toEqual(manifest);
});
