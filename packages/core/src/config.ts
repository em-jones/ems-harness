import { Schema } from "effect";
import { Phase } from "./domain/phase.ts";

/** A provider + model pair, e.g. `{ provider: "anthropic", model: "claude-sonnet-4-6" }`. */
export const ModelRef = Schema.Struct({
  provider: Schema.Literal("anthropic", "openrouter", "copilot", "pi", "google"),
  model: Schema.String,
});
export type ModelRef = Schema.Schema.Type<typeof ModelRef>;

/** How the closer lands the change: a GitHub PR, or a local git merge. */
export const CloseStrategy = Schema.Literal("pr", "merge");
export type CloseStrategy = Schema.Schema.Type<typeof CloseStrategy>;

/**
 * Harness configuration. Model resolution priority (highest first):
 * `--model` flag > `EMS_MODEL_OVERRIDE` env > per-agent config > default.
 */
export class HarnessConfig extends Schema.Class<HarnessConfig>("HarnessConfig")({
  models: Schema.Struct({
    default: ModelRef,
    /** Per-phase overrides; a null/absent entry falls back to `default`. */
    byPhase: Schema.optionalWith(
      Schema.partial(Schema.Record({ key: Phase, value: Schema.NullOr(ModelRef) })),
      { default: () => ({}) },
    ),
  }),
  /** Which agent runtime backs spawns by default. */
  runtime: Schema.optionalWith(Schema.Literal("claude", "pi", "openrouter", "copilot"), {
    default: () => "claude",
  }),
  /**
   * How the closer lands the change: `pr` opens a pull request via `gh`
   * (default); `merge` merges the change into the base branch locally with
   * `git`, for repos without a GitHub remote or a PR workflow.
   */
  closeStrategy: Schema.optionalWith(CloseStrategy, { default: () => "pr" }),
}) {}

export const ConfigJson = Schema.parseJson(HarnessConfig);

export const resolveModel = (config: HarnessConfig, phase: Phase): ModelRef =>
  config.models.byPhase?.[phase] ?? config.models.default;
