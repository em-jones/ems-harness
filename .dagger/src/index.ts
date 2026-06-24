/**
 * EmsDevHarness — Dagger pipeline for the `ems` CLI (apps/cli).
 *
 * Unit-test, build, and distribute the CLI in a hermetic container so local
 * runs and GitHub Actions execute the exact same steps. Toolchain is Vite+
 * (`vp`) on the Bun runtime, matching the repo's devEngines.
 *
 * Call from the CLI:
 *   dagger call check
 *   dagger call test
 *   dagger call build export --path ./dist
 *   dagger call binary export --path ./ems.mjs
 *   dagger call image publish --address ttl.sh/ems-cli
 *   dagger call ci
 */
import { dag, Container, Directory, File, Secret, argument, object, func } from "@dagger.io/dagger";

// Bun base satisfies the CLI's `#!/usr/bin/env bun` shebang and the repo's
// `runtime: bun` devEngine. Pinned to the packageManager version in package.json.
const BUN_IMAGE = "oven/bun:1.3.14-slim";

@object()
export class EmsDevHarness {
  source: Directory;

  constructor(
    /**
     * Repo root. node_modules/dist/.git are rebuilt in-container, so we skip
     * them — smaller upload, no host artifacts leaking into the build.
     */
    @argument({
      defaultPath: "/",
      // Skip rebuilt artifacts and agent/CI tooling dirs that aren't build
      // inputs (and that carry their own vendored lint noise).
      ignore: [
        "**/node_modules",
        "**/dist",
        ".git",
        ".github",
        ".dagger",
        ".todos",
        ".ems",
        ".sidecar*",
      ],
    })
    source: Directory,
  ) {
    this.source = source;
  }

  /**
   * Base container: Bun + Vite+ (`vp`), deps installed, workspace built.
   * The `-r build` is required before `check`: typecheck resolves `@ems/*`
   * via each package's emitted `dist/*.d.mts`, absent from a clean install.
   * Every other function builds on this; the Bun download cache is a volume so
   * re-installs are fast even when the source layer busts.
   */
  base(): Container {
    return (
      dag
        .container()
        .from(BUN_IMAGE)
        .withExec(["apt-get", "update"])
        .withExec([
          "apt-get",
          "install",
          "-y",
          "--no-install-recommends",
          "curl",
          "ca-certificates",
          "git",
          "bash",
        ])
        .withMountedCache("/root/.bun/install/cache", dag.cacheVolume("ems-bun-cache"))
        // Vite+ global CLI; installs to ~/.vite-plus/bin.
        .withExec(["bash", "-c", "curl -fsSL https://vite.plus | bash"])
        .withEnvVariable("PATH", "/root/.vite-plus/bin:$PATH", { expand: true })
        .withWorkdir("/work")
        .withDirectory("/work", this.source)
        .withExec(["vp", "install"])
        .withExec(["vp", "run", "-r", "build"])
    );
  }

  /** Format check, lint, and type-check the whole workspace (`vp check`). */
  @func()
  async check(): Promise<string> {
    return this.base().withExec(["vp", "check"]).stdout();
  }

  /**
   * Unit tests across every package (`vp run -r test`). The `.e2e.spec.ts`
   * acceptance specs self-skip without secrets, so this stays hermetic.
   */
  @func()
  async test(): Promise<string> {
    return this.base().withExec(["vp", "run", "-r", "test"]).stdout();
  }

  /** The `ems` CLI's built `dist/` directory (built in `base`). */
  @func()
  build(): Directory {
    return this.base().directory("/work/apps/cli/dist");
  }

  /** The packaged CLI entry — `dist/cli.mjs`, ready for a release upload. */
  @func()
  binary(): File {
    return this.build().file("cli.mjs");
  }

  /**
   * Runnable distribution image with `ems` on PATH. Bun runs the shebang
   * bundle; the workspace `node_modules` under /work resolves its deps.
   *
   * ponytail: ships dev deps too. Slim with a prod-only install if image size
   * matters.
   */
  @func()
  image(): Container {
    return this.base()
      .withExec(["ln", "-sf", "/work/apps/cli/dist/cli.mjs", "/usr/local/bin/ems"])
      .withEntrypoint(["ems"]);
  }

  /**
   * Push the distribution image to a registry, returning the pinned ref.
   * Pass username + token (e.g. GHCR: `--username $actor --token env:GH_TOKEN`)
   * for authed registries; omit both for anonymous targets like ttl.sh.
   */
  @func()
  async publish(address: string, username?: string, token?: Secret): Promise<string> {
    let img = this.image();
    if (username && token) {
      img = img.withRegistryAuth(address.split("/")[0], username, token);
    }
    return img.publish(address);
  }

  /** Full CI gate: check + test in parallel, then build. One call for CI. */
  @func()
  async ci(): Promise<string> {
    const [check, test] = await Promise.all([this.check(), this.test()]);
    const dist = await this.build().entries();
    return `## check\n${check}\n## test\n${test}\n## build\n${dist.join("\n")}\n`;
  }
}
