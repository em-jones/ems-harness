import { defineTool } from "@flue/runtime";
import * as v from "valibot";

/**
 * Custom, role-scoped tools for the flue role agents.
 *
 * flue distinguishes two layers of capability:
 *   1. The built-in *sandbox* tools (bash / file read+write) supplied by the
 *      `local()` sandbox — these are how the model touches the workspace.
 *   2. Custom *application* tools registered via `defineAgent({ tools })` —
 *      bounded functions whose `run` receives only `{ input, signal }` (NOT a
 *      filesystem/shell handle). They structure the agent's output.
 *
 * Read-only vs. read-write for a phase is therefore expressed by the phase's
 * `sandbox` (see `profiles.ts`, which records a `readOnly` flag), not by these
 * tools. The tools below are the small, role-appropriate structured-output
 * surface each phase reports through.
 */

/** Scout records a structured finding instead of free text. */
export const recordFinding = defineTool({
  name: "record_finding",
  description: "Record one investigation finding: a file path and what it means for the task.",
  input: v.object({
    path: v.string(),
    note: v.string(),
    relevance: v.picklist(["root-cause", "related", "context"]),
  }),
  output: v.object({ recorded: v.boolean() }),
  run: ({ input }) => ({ recorded: input.note.length > 0 }),
});

/** Implementer / verifier report the outcome of a command they ran. */
export const reportResult = defineTool({
  name: "report_result",
  description:
    "Report the result of a command or test run: the command, whether it passed, and a summary.",
  input: v.object({
    command: v.string(),
    passed: v.boolean(),
    summary: v.string(),
  }),
  output: v.object({ accepted: v.boolean() }),
  run: ({ input }) => ({ accepted: input.command.length > 0 }),
});

/** Reviewer files a single review comment against the diff. */
export const reviewComment = defineTool({
  name: "review_comment",
  description:
    "File one review comment: a location, a severity, and the concern with a suggested fix.",
  input: v.object({
    location: v.string(),
    severity: v.picklist(["blocker", "warning", "nit"]),
    comment: v.string(),
  }),
  output: v.object({ filed: v.boolean() }),
  run: ({ input }) => ({ filed: input.comment.length > 0 }),
});

/** Closer records the opened PR. */
export const recordPullRequest = defineTool({
  name: "record_pull_request",
  description: "Record the pull request that was opened: its title and URL.",
  input: v.object({ title: v.string(), url: v.string() }),
  output: v.object({ recorded: v.boolean() }),
  run: ({ input }) => ({ recorded: input.url.length > 0 }),
});

/** Retrospective records a single durable learning. */
export const recordLearning = defineTool({
  name: "record_learning",
  description: "Record one durable learning from this task so future runs benefit.",
  input: v.object({ learning: v.string(), tags: v.optional(v.array(v.string())) }),
  output: v.object({ recorded: v.boolean() }),
  run: ({ input }) => ({ recorded: input.learning.length > 0 }),
});
