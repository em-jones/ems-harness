import { defineConfig } from "vite-plus";

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  fmt: {
    // Generated asset embeds are rewritten by `generate:assets`; hand-formatting
    // them would be undone on the next regeneration. dist is build output.
    // `**/skills/**` is the vendored skill mirror (.agents/skills + its symlinks
    // under .claude and packages/*) — third-party content, not authored here.
    ignorePatterns: ["**/src/generated/**", "dist/**", "**/skills/**", ".dagger/**"],
  },
  lint: {
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
    ignorePatterns: ["**/src/generated/**", "dist/**", "**/skills/**", ".dagger/**"],
  },
  run: {
    cache: true,
  },
});
