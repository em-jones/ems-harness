/**
 * @ems/plugin-vscode — VS Code extension surface for the ems harness.
 *
 * This barrel re-exports only the host-free pieces so they can be unit-tested
 * without the `vscode` runtime module. The activation entry point lives in
 * `extension.ts` (the package's `main`), which the VS Code host loads directly.
 */
export { emsCommand, COMMAND_IDS } from "./commands.ts";
export type { EmsAction, EmsInvocation } from "./commands.ts";
