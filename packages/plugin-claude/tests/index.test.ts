import { expect, test } from "vite-plus/test";
import { emsCommand, pluginManifest } from "../src/index.ts";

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
