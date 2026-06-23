/**
 * VS Code activation entry point for the ems harness surface.
 *
 * Registers the `ems.run` / `ems.status` / `ems.watch` palette commands. Each
 * prompts for a td issue id, builds the CLI argv via the host-free
 * {@link emsCommand} helper, and runs it in an integrated terminal so the
 * harness output streams live to the developer.
 *
 * The `vscode` module is provided by the host at runtime; its types come from
 * `@types/vscode` (see `vscode.d.ts`). It is never bundled as a dependency.
 */
import * as vscode from "vscode";
import { type EmsAction, COMMAND_IDS, emsCommand } from "./commands.ts";

/** Human-readable prompts shown when collecting the td issue id. */
const PROMPTS: Record<EmsAction, string> = {
  run: "Run the ems harness for which td issue?",
  status: "Show ems harness status for which td issue?",
  watch: "Watch the ems harness for which td issue?",
};

/** Reuse a single terminal across invocations so output stays in one place. */
const TERMINAL_NAME = "ems";

function getTerminal(): vscode.Terminal {
  const existing = vscode.window.terminals.find((t) => t.name === TERMINAL_NAME);
  return existing ?? vscode.window.createTerminal(TERMINAL_NAME);
}

/** Quote an argv token for the integrated shell. */
function quote(token: string): string {
  return /^[\w./@:-]+$/.test(token) ? token : `'${token.replace(/'/g, "'\\''")}'`;
}

function makeHandler(action: EmsAction): () => Promise<void> {
  return async () => {
    const tdId = await vscode.window.showInputBox({
      prompt: PROMPTS[action],
      placeHolder: "td issue id (e.g. ems-12)",
      ignoreFocusOut: true,
    });
    if (tdId === undefined || tdId.trim().length === 0) {
      return; // user dismissed the prompt
    }

    let invocation;
    try {
      invocation = emsCommand(action, tdId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await vscode.window.showErrorMessage(`ems: ${message}`);
      return;
    }

    const terminal = getTerminal();
    terminal.show(true);
    terminal.sendText([invocation.bin, ...invocation.args].map(quote).join(" "));
  };
}

export function activate(context: vscode.ExtensionContext): void {
  for (const action of Object.keys(COMMAND_IDS) as ReadonlyArray<EmsAction>) {
    context.subscriptions.push(
      vscode.commands.registerCommand(COMMAND_IDS[action], makeHandler(action)),
    );
  }
}

export function deactivate(): void {
  // Subscriptions are disposed by the host via `context.subscriptions`.
}
