/**
 * `init` acceptance test.
 *
 * `ems init` is one command that sets up everything, run black-box against a
 * throwaway HOME + repo folder (like setup-pi.test.ts spawns bash):
 *   1. home    — ~/.config/ems/config.json (the HarnessConfig)
 *   2. project — <repo>/.ems/ workspace root
 *   3. skills  — <repo>/.agents/skills + the <repo>/.claude/skills symlinks
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";

const CLI = resolve(dirname(fileURLToPath(import.meta.url)), "..", "src", "cli.ts");

/** Run the real CLI (`bun run src/cli.ts …`) with an overridden HOME. */
const ems = (args: string[], home: string) =>
  spawnSync("bun", ["run", CLI, ...args], {
    encoding: "utf-8",
    env: { ...process.env, HOME: home, USERPROFILE: home },
  });

// One temp folder, one `ems init` run, asserted from every angle below.
let scratch: string;
let home: string;
let repo: string;

beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), "ems-init-"));
  home = join(scratch, "home");
  repo = join(scratch, "repo");
  const result = ems(["init", "--repo-path", repo], home);
  expect(result.status, result.stderr).toBe(0);
});

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

// ---------------------------------------------------------------------------
// 1. home — ~/.config/ems/config.json holds a valid HarnessConfig
// ---------------------------------------------------------------------------

test("init writes ~/.config/ems/config.json with a valid HarnessConfig", () => {
  const file = join(home, ".config", "ems", "config.json");
  expect(existsSync(file)).toBe(true);

  const config = JSON.parse(readFileSync(file, "utf-8"));
  expect(config.models.default.provider).toBe("anthropic");
  expect(typeof config.models.default.model).toBe("string");
  expect(config.runtime).toBe("claude");
  expect(config.closeStrategy).toBe("pr");
});

// ---------------------------------------------------------------------------
// 2. project — the .ems/ workspace root exists
// ---------------------------------------------------------------------------

test("init creates the project .ems/ workspace root", () => {
  expect(statSync(join(repo, ".ems")).isDirectory()).toBe(true);
});

// ---------------------------------------------------------------------------
// 3. skills — .agents/skills populated, each symlinked into .claude/skills
// ---------------------------------------------------------------------------

test("init sets up .agents/skills and the .claude/skills symlinks", () => {
  const agentsSkills = join(repo, ".agents", "skills");
  const claudeSkills = join(repo, ".claude", "skills");
  expect(statSync(agentsSkills).isDirectory()).toBe(true);
  expect(statSync(claudeSkills).isDirectory()).toBe(true);

  const linked = readdirSync(claudeSkills).filter((name) =>
    lstatSync(join(claudeSkills, name)).isSymbolicLink(),
  );
  expect(linked.length).toBeGreaterThan(0);

  for (const name of linked) {
    const link = join(claudeSkills, name);
    // Each link is relative (../../.agents/skills/<name>) and resolves to a real
    // skill directory carrying a SKILL.md — the contract Claude Code relies on.
    expect(readlinkSync(link)).toBe(join("..", "..", ".agents", "skills", name));
    expect(existsSync(join(link, "SKILL.md"))).toBe(true);
    expect(statSync(join(agentsSkills, name, "SKILL.md")).isFile()).toBe(true);
  }
});

// ---------------------------------------------------------------------------
// idempotence — re-running init over an existing setup is safe
// ---------------------------------------------------------------------------

test("re-running init leaves an existing config untouched", () => {
  const second = ems(["init", "--repo-path", repo], home);
  expect(second.status, second.stderr).toBe(0);
  expect(second.stdout).toContain("already exists");
});
