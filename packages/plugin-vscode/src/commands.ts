/**
 * Pure, host-free command construction for the ems VS Code surface.
 *
 * The extension shells out to the `ems` CLI binary. Everything in this module
 * is a plain function so it can be unit-tested without the `vscode` host or a
 * live subprocess — the extension layer in `extension.ts` is the only part that
 * touches the VS Code API.
 */

/** The VS Code command ids contributed by this extension. */
export const COMMAND_IDS = {
  run: "ems.run",
  status: "ems.status",
  watch: "ems.watch",
} as const;

/** A harness action surfaced in the command palette. */
export type EmsAction = keyof typeof COMMAND_IDS;

/** The shell argv the extension runs for a given action. */
export interface EmsInvocation {
  /** The binary to execute. */
  readonly bin: string;
  /** Arguments passed to {@link bin}, already split into argv tokens. */
  readonly args: ReadonlyArray<string>;
}

/** The CLI sub-command each action maps to. */
const SUBCOMMANDS: Record<EmsAction, string> = {
  run: "run",
  status: "status",
  watch: "watch",
};

/**
 * Build the argv the extension hands to the `ems` CLI for a harness action.
 *
 * @param action - the harness action (`run` / `status` / `watch`).
 * @param tdId - the td issue id to target (e.g. `ems-12`).
 * @throws if {@link tdId} is empty after trimming — the extension prompts for it.
 */
export function emsCommand(action: EmsAction, tdId: string): EmsInvocation {
  const id = tdId.trim();
  if (id.length === 0) {
    throw new Error("emsCommand: a non-empty td-id is required");
  }
  return {
    bin: "ems",
    args: [SUBCOMMANDS[action], id],
  };
}
