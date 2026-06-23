import { Schema } from "effect";
import { Phase } from "./domain/phase.ts";

/** A provider + model pair, e.g. `{ provider: "anthropic", model: "claude-sonnet-4-6" }`. */
export const ModelRef = Schema.Struct({
  provider: Schema.Literal("anthropic", "openrouter", "copilot", "pi", "google"),
  model: Schema.String,
});
export type ModelRef = Schema.Schema.Type<typeof ModelRef>;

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
  runtime: Schema.optionalWith(Schema.Literal("flue", "claude", "pi", "langchain", "copilot"), {
    default: () => "flue",
  }),
}) {}

export const ConfigJson = Schema.parseJson(HarnessConfig);

export const resolveModel = (config: HarnessConfig, phase: Phase): ModelRef =>
  config.models.byPhase?.[phase] ?? config.models.default;
