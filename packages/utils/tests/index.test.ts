import { expect, test } from "vite-plus/test";
import { fingerprint, sha256, slugify, truncate } from "../src/index.ts";

test("sha256 matches the known empty-string digest", () => {
  expect(sha256("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
});

test("sha256 is hex, 64 chars, and deterministic", () => {
  const out = sha256("hello");
  expect(out).toMatch(/^[0-9a-f]{64}$/);
  expect(sha256("hello")).toBe(out);
  expect(sha256("hellp")).not.toBe(out);
});

test("sha256 handles unicode and very long input", () => {
  expect(sha256("café 🚀")).toMatch(/^[0-9a-f]{64}$/);
  expect(sha256("a".repeat(1_000_000))).toMatch(/^[0-9a-f]{64}$/);
});

test("fingerprint is order-independent", () => {
  expect(fingerprint(["a", "b", "c"])).toBe(fingerprint(["c", "a", "b"]));
});

test("fingerprint distinguishes different sets", () => {
  expect(fingerprint(["a", "b"])).not.toBe(fingerprint(["a", "c"]));
  expect(fingerprint([])).toMatch(/^[0-9a-f]{64}$/);
});

test("fingerprint does not collapse multiplicity or boundaries", () => {
  // ["ab"] vs ["a","b"] must not collide, and duplicates matter.
  expect(fingerprint(["ab"])).not.toBe(fingerprint(["a", "b"]));
  expect(fingerprint(["a"])).not.toBe(fingerprint(["a", "a"]));
});

test("slugify lowercases, hyphenates, and strips non-alnum", () => {
  expect(slugify("Hello, World!")).toBe("hello-world");
  expect(slugify("Fix #42: the Bug")).toBe("fix-42-the-bug");
});

test("slugify collapses repeats and trims edge hyphens", () => {
  expect(slugify("  --Foo___Bar--  ")).toBe("foo-bar");
  expect(slugify("a   b")).toBe("a-b");
});

test("slugify handles empty and all-symbol input", () => {
  expect(slugify("")).toBe("");
  expect(slugify("!!!")).toBe("");
  expect(slugify("é ñ ü")).toBe("");
});

test("slugify caps length without a trailing hyphen", () => {
  // slice(0, 6) lands mid-word ("aaaa-b") — no trailing hyphen to trim.
  expect(slugify("aaaa-bbbb-cccc", 6)).toBe("aaaa-b");
  // slice(0, 5) lands on a hyphen ("aaaa-") which must be trimmed.
  expect(slugify("aaaa-bbbb-cccc", 5)).toBe("aaaa");
});

test("truncate returns short text unchanged", () => {
  expect(truncate("hello", 10)).toBe("hello");
  expect(truncate("hello", 5)).toBe("hello");
});

test("truncate inserts a middle ellipsis within budget", () => {
  const out = truncate("abcdefghij", 7);
  expect(Array.from(out).length).toBe(7);
  expect(out).toContain("…");
  expect(out.startsWith("a")).toBe(true);
  expect(out.endsWith("j")).toBe(true);
});

test("truncate handles tiny and zero budgets", () => {
  expect(truncate("hello", 0)).toBe("");
  expect(truncate("hello", 1)).toBe("…");
});

test("truncate counts unicode by code point, not bytes", () => {
  const out = truncate("🚀🚀🚀🚀🚀🚀", 5);
  expect(Array.from(out).length).toBe(5);
  expect(out).toContain("…");
});
