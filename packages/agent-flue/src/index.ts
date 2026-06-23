/**
 * `@ems/agent-flue` — the default {@link AgentRuntime} for the ems harness,
 * backed by the flue agent framework (`@flue/runtime`).
 *
 * - {@link FLUE_PROFILES} / {@link selectProfile}: one `defineAgent` role
 *   profile per {@link Phase} (scout is read-only), each with role-accurate
 *   instructions, a default model, a `local()` sandbox, and a small tool set.
 * - {@link FlueRuntime}: implements `@ems/core`'s `AgentRuntime`; its `spawn`
 *   selects the profile by phase and runs the flue agent against the prompt.
 * - {@link FlueRuntimeLayer}: an Effect `Layer` providing the `Runtime` tag.
 */
export { DEFAULT_MODEL, FLUE_PROFILES, type FlueRoleProfile, selectProfile } from "./profiles.ts";
export {
  defaultSessionRunner,
  type FlueRunInput,
  type FlueRunOutput,
  FlueRuntime,
  FlueRuntimeLayer,
  type FlueSessionRunner,
  makeFlueRuntime,
  makeFlueRuntimeLayer,
  PROVIDER,
} from "./runtime.ts";
export {
  recordFinding,
  recordLearning,
  recordPullRequest,
  reportResult,
  reviewComment,
} from "./tools.ts";
