/**
 * `@ems/agent-flue` — the default {@link AgentRuntime}, backed by the flue
 * harness (`@flue/runtime`).
 *
 * `spawn` selects a role profile by `options.agent` (the {@link Phase}), then
 * runs that flue agent against `options.prompt` inside a `local()` sandbox
 * rooted at `options.policy.cwd`. Every flue/async failure is mapped into a
 * `@ems/core` `AgentSpawnError` — no thrown exception crosses the boundary.
 *
 * Running a flue agent headlessly requires initializing a root harness with a
 * registered model provider (a real network-backed model call). That live path
 * is isolated in {@link defaultSessionRunner} so tests can inject an offline
 * runner and never touch the network.
 */
import {
  AgentSpawnError,
  type AgentRuntime,
  Runtime,
  type SpawnAgentOptions,
  type SpawnAgentResult,
} from "@ems/core";
import { Effect, Layer } from "effect";
import { DEFAULT_MODEL, type FlueRoleProfile, selectProfile } from "./profiles.ts";

/** Provider label stamped on every result this adapter produces. */
export const PROVIDER = "flue";

/** What a session runner receives. */
export interface FlueRunInput {
  readonly profile: FlueRoleProfile;
  readonly options: SpawnAgentOptions;
  /** Resolved model id (override wins over the profile default). */
  readonly model: string;
}

/** What a session runner returns: the agent's text result and optional summary. */
export interface FlueRunOutput {
  readonly output: string;
  readonly summary?: string;
}

/**
 * Drives a flue session for one spawn. Async; may reject. The default
 * implementation talks to a real model; tests inject an offline fake.
 */
export type FlueSessionRunner = (input: FlueRunInput) => Promise<FlueRunOutput>;

/**
 * The live runner. Initializes a flue root harness for the selected profile,
 * opens a session rooted at the policy cwd, and prompts it.
 *
 * Running a flue agent for real requires three pieces of live infrastructure
 * that this offline-by-default package does not own:
 *   1. a registered model provider (`registerProvider`) with credentials,
 *   2. a session store + sandbox env built from the profile's `local()` factory,
 *   3. an initialized root harness (`initializeRootHarness` from
 *      `@flue/runtime/internal`) to obtain a session and call `session.prompt()`.
 *
 * Wiring that into `spawn` here would couple the adapter to a network-backed
 * model call, which the package contract forbids by default. The live harness
 * binding is therefore isolated as the (replaceable) {@link defaultSessionRunner}:
 * the real deployment supplies a runner that calls a configured harness, and
 * tests supply an offline fake. Out of the box it fails fast with an actionable
 * message, so `spawn` surfaces a clean `AgentSpawnError` rather than a silent
 * network attempt.
 */
export const defaultSessionRunner: FlueSessionRunner = (input) =>
  Promise.reject(
    new Error(
      `flue harness not bound for phase '${input.profile.phase}': register a model ` +
        `provider and supply a FlueSessionRunner via makeFlueRuntime(runner). The ` +
        `profile (model '${input.model}', sandbox local(${input.options.policy.cwd})) is ready; ` +
        `only the live harness/session binding is missing.`,
    ),
  );

/** Resolve the model id for a spawn: explicit override beats the profile default. */
const resolveModel = (profile: FlueRoleProfile, options: SpawnAgentOptions): string =>
  options.model ?? profile.model ?? DEFAULT_MODEL;

/**
 * Construct a {@link FlueRuntime}. Pass a custom `runner` (e.g. in tests) to
 * avoid real model calls; defaults to {@link defaultSessionRunner}.
 */
export const makeFlueRuntime = (
  runner: FlueSessionRunner = defaultSessionRunner,
): AgentRuntime => ({
  spawn: (options: SpawnAgentOptions): Effect.Effect<SpawnAgentResult, AgentSpawnError> =>
    Effect.gen(function* () {
      const profile = selectProfile(options.agent);
      const model = resolveModel(profile, options);
      const start = Date.now();
      const result = yield* Effect.tryPromise({
        try: () => runner({ profile, options, model }),
        catch: (cause) =>
          new AgentSpawnError({
            provider: PROVIDER,
            agent: options.agent,
            cause: cause instanceof Error ? cause.message : String(cause),
          }),
      });
      return {
        provider: PROVIDER,
        model,
        output: result.output,
        ...(result.summary !== undefined ? { summary: result.summary } : {}),
        durationMs: Date.now() - start,
      } satisfies SpawnAgentResult;
    }),
});

/** The default flue runtime instance (live runner). */
export const FlueRuntime: AgentRuntime = makeFlueRuntime();

/** An Effect `Layer` providing the `@ems/core` `Runtime` service with {@link FlueRuntime}. */
export const FlueRuntimeLayer: Layer.Layer<Runtime> = Layer.succeed(Runtime, FlueRuntime);

/** Build a `Runtime` layer backed by a custom session runner (tests / alt providers). */
export const makeFlueRuntimeLayer = (runner: FlueSessionRunner): Layer.Layer<Runtime> =>
  Layer.succeed(Runtime, makeFlueRuntime(runner));
