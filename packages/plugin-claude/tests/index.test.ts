import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";
import { emsCommand, pluginManifest } from "../src/index.ts";

const here = fileURLToPath(new URL(".", import.meta.url));

// The plugin ships the harness skills via a `skills/` symlink to the canonical
// `.agents/skills/` tree, so installing the plugin makes every vendored skill
// available to the consumer's Claude runtime. Guard against the symlink going
// stale (dangling, renamed, or a skill added to .agents/skills but not exposed).
// ponytail: symlink works because marketplace-add clones the whole repo; if a
// packaging mode ever copies the plugin dir in isolation, swap it for a `cp -r`
// build step that materializes the mirror.
test("plugin exposes every vendored skill through skills/", () => {
  const skillDir = (root: string) =>
    readdirSync(new URL(root, `file://${here}`), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  const exposed = skillDir("../skills/");
  const canonical = skillDir("../../../.agents/skills/");
  expect(exposed).toEqual(canonical);
  expect(exposed.length).toBeGreaterThan(0);
  for (const name of exposed) {
    expect(readdirSync(new URL(`../skills/${name}/`, `file://${here}`))).toContain("SKILL.md");
  }
});

test("emsCommand builds run/status/watch invocations with a td-id", () => {
  expect(emsCommand("run", "td-42")).toBe("ems run td-42");
  expect(emsCommand("status", "td-42")).toBe("ems status td-42");
  expect(emsCommand("watch", "td-42")).toBe("ems watch td-42");
});

test("emsCommand drops empty/whitespace args", () => {
  expect(emsCommand("status")).toBe("ems status");
  expect(emsCommand("run", "   ")).toBe("ems run");
  expect(emsCommand("watch", "  td-7  ")).toBe("ems watch td-7");
});

test("pluginManifest returns an object with required keys", () => {
  const manifest = pluginManifest();
  expect(manifest.name).toBe("ems");
  expect(typeof manifest.version).toBe("string");
  expect(typeof manifest.description).toBe("string");
  expect(manifest).toHaveProperty("name");
  expect(manifest).toHaveProperty("version");
  expect(manifest).toHaveProperty("description");
});
