import { type AgentDefinition, defineAgent, type ToolDefinition } from "@flue/runtime";
import { local } from "@flue/runtime/node";
import type { Phase } from "@ems/core";
import {
  recordFinding,
  recordLearning,
  recordPullRequest,
  reportResult,
  reviewComment,
} from "./tools.ts";

/** Default model when a spawn does not override it. */
export const DEFAULT_MODEL = "anthropic/claude-sonnet-4-6";

/**
 * A flue role profile: the `defineAgent` definition for a {@link Phase} plus
 * the metadata the runtime and tests need without initializing a harness.
 *
 * `readOnly` records the sandbox write policy. flue's `local()` sandbox has no
 * "writable" switch, so the scout (exploration) phase is read-only by contract:
 * its definition carries no write-capable custom tools and the runtime denies
 * it write access at spawn time.
 */
export interface FlueRoleProfile {
  readonly phase: Phase;
  readonly model: string;
  readonly instructions: string;
  /** True when this phase runs read-only (scout). */
  readonly readOnly: boolean;
  readonly tools: ReadonlyArray<ToolDefinition>;
  /** The flue agent definition; initialized lazily by the runtime. */
  readonly definition: AgentDefinition;
}

interface RoleSpec {
  readonly instructions: string;
  readonly readOnly: boolean;
  readonly tools: ReadonlyArray<ToolDefinition>;
}

const ROLE_SPECS: Record<Phase, RoleSpec> = {
  scout: {
    readOnly: true,
    tools: [recordFinding],
    instructions: [
      "You are the SCOUT. The workspace is READ-ONLY: never modify files.",
      "Explore the codebase to locate the code relevant to the task and its root cause.",
      "Use the read and search tools only. For each relevant file, call record_finding.",
      "Return a concise findings report: where the change must happen and why. Do not write code.",
    ].join(" "),
  },
  implement: {
    readOnly: false,
    tools: [reportResult],
    instructions: [
      "You are the IMPLEMENTER. Make the smallest correct change that satisfies the task.",
      "Edit files in the workspace, then run the project's tests/build to confirm the fix.",
      "Call report_result for each command you run. If tests fail, iterate until they pass.",
      "Return a summary of what you changed and the final test outcome.",
    ].join(" "),
  },
  verify: {
    readOnly: false,
    tools: [reportResult],
    instructions: [
      "You are the VERIFIER. Independently confirm the specific scenario from the task is fixed.",
      "Construct and run the exact test or reproduction the task describes; do not trust prior claims.",
      "Call report_result with the command, pass/fail, and a summary. Return PASS or FAIL with evidence.",
    ].join(" "),
  },
  review: {
    readOnly: false,
    tools: [reviewComment],
    instructions: [
      "You are the REVIEWER. Review the diff for correctness, scope creep, and regressions.",
      "Inspect the changed files and the surrounding code. File each concern via review_comment.",
      "Skip style nits unless they change behavior. Return APPROVE or REQUEST_CHANGES with reasons.",
    ].join(" "),
  },
  close: {
    readOnly: false,
    tools: [recordPullRequest],
    instructions: [
      "You are the CLOSER. Open the pull request for the completed change.",
      "Write a clear title and a body summarizing the task, the fix, and the verification evidence.",
      "Call record_pull_request with the resulting title and URL. Return the PR URL.",
    ].join(" "),
  },
  retrospective: {
    readOnly: false,
    tools: [recordLearning],
    instructions: [
      "You are the RETROSPECTIVE. Record durable learnings so future runs go better.",
      "Note what was hard, what misled earlier phases, and any harness or context gaps.",
      "Call record_learning for each insight. Return a short bullet list of the learnings.",
    ].join(" "),
  },
};

const buildProfile = (phase: Phase, spec: RoleSpec): FlueRoleProfile => {
  const definition = defineAgent(() => ({
    model: DEFAULT_MODEL,
    instructions: spec.instructions,
    tools: [...spec.tools],
    sandbox: local(),
  }));
  return {
    phase,
    model: DEFAULT_MODEL,
    instructions: spec.instructions,
    readOnly: spec.readOnly,
    tools: spec.tools,
    definition,
  };
};

/** The frozen profile registry: exactly one profile per {@link Phase}. */
export const FLUE_PROFILES: Record<Phase, FlueRoleProfile> = Object.freeze(
  Object.fromEntries(
    (Object.keys(ROLE_SPECS) as Phase[]).map((phase) => [
      phase,
      buildProfile(phase, ROLE_SPECS[phase]),
    ]),
  ) as Record<Phase, FlueRoleProfile>,
);

/** Select the role profile for a phase. */
export const selectProfile = (phase: Phase): FlueRoleProfile => FLUE_PROFILES[phase];
