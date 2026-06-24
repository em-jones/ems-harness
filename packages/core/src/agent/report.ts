import { Option, Schema } from "effect";
import { PhaseReport, type SpawnAgentResult } from "../runtime.ts";

/**
 * Structured agent results: an agent ends its output with a fenced JSON block
 * carrying its {@link PhaseReport} (verdict / feedback / prUrl). The adapters
 * parse it once via {@link makeAgentResult} so the pipeline routes on the
 * structured signal instead of scraping prose. When no block is present the
 * field is simply absent and the runner falls back to its text heuristic.
 */

/** Every fenced code block in `output`, inner text only, in document order. */
const fencedBlocks = (output: string): ReadonlyArray<string> =>
  [...output.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((m) => m[1]);

const decodeReport = Schema.decodeUnknownOption(PhaseReport);

/** True when a decoded report carries a field the pipeline acts on. */
const isMeaningful = (report: PhaseReport): boolean =>
  report.verdict !== undefined ||
  report.prUrl !== undefined ||
  report.ref !== undefined ||
  report.feedback !== undefined;

/**
 * Parse the structured {@link PhaseReport} an agent appended to its output. The
 * **last** fenced block that parses as JSON and decodes to a meaningful report
 * wins — agents narrate first and emit the verdict block last, and a stray
 * prose/code block (e.g. `{ "foo": 1 }`, which decodes to an empty report)
 * is skipped rather than mistaken for a verdict. Returns `undefined` when no
 * block qualifies.
 */
export const parseAgentReport = (output: string): PhaseReport | undefined => {
  const blocks = fencedBlocks(output);
  for (let i = blocks.length - 1; i >= 0; i--) {
    let json: unknown;
    try {
      json = JSON.parse(blocks[i]);
    } catch {
      continue; // not JSON — a real code sample, skip it
    }
    const decoded = decodeReport(json);
    if (Option.isSome(decoded) && isMeaningful(decoded.value)) return decoded.value;
  }
  return undefined;
};

/**
 * Build a {@link SpawnAgentResult} from an adapter's raw fields, attaching the
 * parsed {@link PhaseReport} when the agent emitted one. Every adapter returns
 * through here so structured-result parsing lives in exactly one place.
 */
export const makeAgentResult = (base: {
  readonly provider: string;
  readonly model: string;
  readonly output: string;
  readonly durationMs: number;
  readonly summary?: string;
}): SpawnAgentResult => {
  const report = parseAgentReport(base.output);
  return report ? { ...base, report } : base;
};
