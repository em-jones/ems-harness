/**
 * Package asset loader — disk-first with an embedded fallback.
 *
 * Authored assets (the agent prompts under `agents/`) ship as plain markdown so
 * they can be edited without touching code. At runtime two read paths exist:
 *
 *   1. **Disk** — read the file relative to the package root. This wins so a
 *      developer editing `agents/scout.md` sees the change immediately, with no
 *      rebuild or regeneration step.
 *   2. **Embedded** — a generated module (`generated/agent-assets.ts`) carries
 *      every asset inline as an escaped string literal. This is the reliable
 *      path once the package is bundled to `dist/`, where the loose `agents/`
 *      directory may not be resolvable.
 *
 * The embed encodes contents as string literals (not `import ... with { type:
 * 'text' }`) so it is toolchain-agnostic: it bundles identically under bun,
 * rolldown/tsdown, and vitest with no import-attribute support required.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { embeddedPackageAssets } from "./generated/agent-assets.ts";

export interface PackageAssetOptions {
  /** Override the disk root the asset is resolved against (defaults to the package root). */
  readonly packageRoot?: string;
}

/**
 * Resolve the package root on disk. Works whether this module runs from source
 * (`packages/core/src/package-assets.ts` → `../..`) or from the bundled output
 * (`packages/core/dist/index.mjs` → `..`): try both candidates and keep the one
 * whose `agents/` directory exists. Returns `null` when neither does (the
 * published/installed case), leaving the embedded fallback as the only path.
 */
const detectPackageRoot = (): string | null => {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const candidate of [resolve(here, ".."), resolve(here, "..", "..")]) {
    if (existsSync(resolve(candidate, "agents"))) return candidate;
  }
  return null;
};

const DEFAULT_PACKAGE_ROOT = detectPackageRoot();

export function normalizePackageAssetPath(relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!normalized || normalized.startsWith("/") || normalized.split("/").includes("..")) {
    throw new Error(`Invalid package asset path: ${relativePath}`);
  }
  return normalized;
}

function diskPackageAssetPath(relativePath: string, packageRoot: string | null): string | null {
  if (!packageRoot) return null;
  const path = resolve(packageRoot, relativePath);
  return existsSync(path) ? path : null;
}

/** Read a package asset as text. Disk wins; the embedded copy is the fallback. */
export function readPackageAssetSync(relativePath: string, opts: PackageAssetOptions = {}): string {
  const normalized = normalizePackageAssetPath(relativePath);

  const diskPath = diskPackageAssetPath(normalized, opts.packageRoot ?? DEFAULT_PACKAGE_ROOT);
  if (diskPath) return readFileSync(diskPath, "utf-8");

  const embedded = embeddedPackageAssets[normalized];
  if (embedded !== undefined) return embedded;

  throw new Error(`Package asset not found: ${normalized}`);
}

/** True when the asset is resolvable on disk or embedded. */
export function packageAssetExistsSync(
  relativePath: string,
  opts: PackageAssetOptions = {},
): boolean {
  const normalized = normalizePackageAssetPath(relativePath);
  if (diskPackageAssetPath(normalized, opts.packageRoot ?? DEFAULT_PACKAGE_ROOT)) return true;
  return embeddedPackageAssets[normalized] !== undefined;
}
