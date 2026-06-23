import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    // The `ems` bin: emit `dist/cli.mjs` from the shebang entry. `exports`
    // auto-rewriting is left off so pack does not clobber the hand-authored
    // `bin: { ems: "./dist/cli.mjs" }` with an entry-basename-derived `cli`.
    entry: ["src/cli.ts"],
    format: ["esm"],
    dts: {
      tsgo: true,
    },
  },
  lint: {
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  fmt: {},
});
