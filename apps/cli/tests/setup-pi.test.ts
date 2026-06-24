import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EXTERNAL_TOOLS, UNDERSTAND_ANYTHING } from "@ems/core";
import { expect, test } from "vite-plus/test";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SCRIPT = join(REPO_ROOT, "scripts", "setup-pi.sh");
const script = readFileSync(SCRIPT, "utf-8");

test("setup-pi.sh is valid bash", () => {
  const result = spawnSync("bash", ["-n", SCRIPT], { encoding: "utf-8" });
  expect(result.status, result.stderr).toBe(0);
});

test("setup-pi.sh fails loudly on errors (set -euo pipefail)", () => {
  expect(script).toContain("set -euo pipefail");
});

test("setup-pi.sh installs every active external tool with its registered command", () => {
  // The script's active install lines must stay in sync with the core registry.
  for (const tool of EXTERNAL_TOOLS) expect(script).toContain(tool.install);
});

test("the architect's understand-anything install is planned, not active", () => {
  // Its install command may only appear inside a commented-out / PLANNED block.
  const active = script
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n");
  expect(active).not.toContain(UNDERSTAND_ANYTHING.install);
});

test("setup-pi.sh verifies the tools after installing them", () => {
  expect(script).toContain("ponytail");
});

test("the setup:pi npm script points at the bash setup script", () => {
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf-8")) as {
    scripts: Record<string, string>;
  };
  expect(pkg.scripts["setup:pi"]).toBe("bash scripts/setup-pi.sh");
});
