/**
 * @ems/cli — the `ems` binary. The command tree and the runtime selector are
 * re-exported here for testing; the executable entry point is `./cli.ts`.
 */
export {
  completionCommand,
  emsCommand,
  initCommand,
  installSkillsCommand,
  lsCommand,
  markReviewedCommand,
  markTestedCommand,
  runCommand,
  statusCommand,
  SUBCOMMANDS,
  watchCommand,
} from "./commands.ts";
export { RUNTIME_NAMES, type RuntimeName, runtimeLayerFor } from "./runtime-selector.ts";
