import { Schema } from "effect";

/**
 * A named pipeline stage that produces one {@link AgentResult}.
 *
 * `scout` is read-only exploration;
 * `implement` writes the fix; `verify`, `review`, and `quality` are the
 * evaluators; `close` opens the PR; `retrospective` records learnings.
 *
 * `quality` is a read-only maintainability gate: it runs the `ponytail` suite
 * (lint / format / complexity) over the change and reports PASS/FAIL — it never
 * edits the code it assesses.
 */
export const Phase = Schema.Literal(
  "scout",
  "implement",
  "verify",
  "review",
  "quality",
  "close",
  "retrospective",
);
export type Phase = Schema.Schema.Type<typeof Phase>;

/**
 * A pipeline profile selects which phases run.
 *
 * - `standard`: scout, implement, verify, review, quality, close, retrospective.
 * - `tiny`: implement, review, close, retrospective — docs/typos/mechanical only.
 *   The `quality` gate is omitted from `tiny`: the ponytail suite is overkill
 *   for mechanical/doc changes, the same reasoning that drops scout and verify.
 */
export const Profile = Schema.Literal("standard", "tiny");
export type Profile = Schema.Schema.Type<typeof Profile>;

export const PHASES_BY_PROFILE: Record<Profile, ReadonlyArray<Phase>> = {
  standard: ["scout", "implement", "verify", "review", "quality", "close", "retrospective"],
  tiny: ["implement", "review", "close", "retrospective"],
};

/** The phases that assess implementation quality, all strictly read-only. */
export const EVALUATOR_PHASES: ReadonlyArray<Phase> = ["verify", "review", "quality"];

/**
 * The only phases allowed to mutate the working tree via Write/Edit. Just
 * `implement` writes the fix; scout explores, the evaluators (verify/review)
 * judge, the closer opens a PR through bash (`git`/`gh`), and retrospective
 * records learnings — all read-only so an evaluator can never quietly "fix"
 * what it is supposed to assess. This is the single source of truth the
 * pipeline and every adapter route their workspace `writable` flag through.
 */
export const WRITABLE_PHASES: ReadonlySet<Phase> = new Set<Phase>(["implement"]);

/** True when `phase` is allowed Write/Edit tools (mutates the working tree). */
export const phaseIsWritable = (phase: Phase): boolean => WRITABLE_PHASES.has(phase);
