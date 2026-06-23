/**
 * `@ems/plugin-pi` — the **pi** surface for the ems harness.
 *
 * Loads the ems harness into a pi host as real {@link AgentTool}s so a pi user
 * can drive the pipeline (`ems_run`) and inspect it (`ems_status`) from inside
 * pi. The pi-facing tools shell out to the `ems` CLI; the argv is built by the
 * pure {@link emsArgsFor} helper (the unit-tested core).
 *
 * Entry points:
 * - {@link registerEmsTools} — the tool array a pi host loads.
 * - {@link emsArgsFor} — pure `ems` argv builder.
 */
export { emsArgsFor, type EmsAction, type EmsRunParams, type EmsStatusParams } from "./args.ts";
export {
  EMS_BIN,
  EmsCommandError,
  type EmsCommandOutput,
  type EmsToolOptions,
  createEmsRunTool,
  createEmsStatusTool,
  registerEmsTools,
} from "./tools.ts";
