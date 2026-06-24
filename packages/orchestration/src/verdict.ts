import { EVALUATOR_PHASES, type Phase, type SpawnAgentResult } from "@ems/core";
import { sha256 } from "@ems/utils";

/**
 * The runner reads each phase's result to decide what cross-cutting event to
 * emit. The structured `result.report` (a fenced JSON block the agent emits,
 * parsed by `@ems/core`'s `parseAgentReport`) is authoritative — evaluators
 * report `verdict`, the closer reports `prUrl`. When the report is absent (an
 * agent that didn't follow the contract) these interpreters fall back to a
 * heuristic scan of the prose: PASS/FAIL (verify, quality), APPROVE/
 * REQUEST_CHANGES (review), and the first URL for the closer.
 */

/** An evaluator's pass/revise verdict. */
export type Verdict = "pass" | "revise";

/** True when `phase` is one of the evaluators that can request a revision. */
export const isEvaluator = (phase: Phase): boolean => EVALUATOR_PHASES.includes(phase);

/** The prose the heuristics inspect: the structured summary if present, else the full output. */
const verdictText = (result: SpawnAgentResult): string => result.summary ?? result.output;

/** Every verdict token an evaluator might emit, in document order. */
const VERDICT_RE = /\b(PASS|FAIL(?:ED|URE)?|APPROVED?|REQUEST[_\s-]?CHANGES|REJECT(?:ED)?)\b/gi;
/** A leading token that means "send it back to the implementer". */
const REVISE_TOKEN = /^(FAIL|REQUEST|REJECT)/i;

/** Heuristic fallback: scan prose for the last verdict token. */
const verdictFromProse = (result: SpawnAgentResult): Verdict => {
  const tokens = verdictText(result).match(VERDICT_RE);
  if (!tokens || tokens.length === 0) return "pass";
  return REVISE_TOKEN.test(tokens[tokens.length - 1]) ? "revise" : "pass";
};

/**
 * Read an evaluator's verdict. The structured report wins when present;
 * otherwise the prose heuristic applies — the *last* verdict token wins (so an
 * agent narrating "checked for failures (none); PASS" lands on PASS), and no
 * token at all defaults to `pass` so a silent evaluator can't wedge the loop.
 */
export const evaluatorVerdict = (result: SpawnAgentResult): Verdict =>
  result.report?.verdict ?? verdictFromProse(result);

/** The PR URL the closer reported — structured `prUrl`, else the first URL in prose. */
export const extractPrUrl = (result: SpawnAgentResult): string | undefined =>
  result.report?.prUrl ?? verdictText(result).match(/https?:\/\/\S+/)?.[0];

/** The merge commit SHA the closer reported in merge mode — structured `ref`, else a 7-40 char hex SHA in prose. */
export const extractMergeRef = (result: SpawnAgentResult): string | undefined =>
  result.report?.ref ?? verdictText(result).match(/\b[0-9a-f]{7,40}\b/)?.[0];

/** The revision feedback handed to the implementer — structured `feedback`, else the prose. */
export const revisionFeedback = (result: SpawnAgentResult): string =>
  result.report?.feedback ?? verdictText(result);

/**
 * Fingerprint a revision request: SHA-256 over the phase + normalized feedback.
 * Two consecutive identical fingerprints mean the same failure recurred, which
 * `isStuck` treats as unrecoverable and aborts.
 *
 * ponytail: hashes the whole feedback blob (no structured failure categories);
 * narrow to categories when the report carries them.
 */
export const revisionFingerprint = (phase: Phase, result: SpawnAgentResult): string =>
  sha256(`${phase}\n${revisionFeedback(result).trim().toLowerCase()}`);
