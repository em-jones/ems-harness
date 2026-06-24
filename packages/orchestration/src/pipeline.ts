import {
  type CloseStrategy,
  type DecodeError,
  isStuck,
  loadAgentPrompt,
  loadCloserPrompt,
  MergeCompleted,
  PHASES_BY_PROFILE,
  PhaseCompleted,
  PhaseFailed,
  PhaseStarted,
  type Phase,
  phaseIsWritable,
  type PipelineState,
  PullRequestOpened,
  RevisionRequested,
  RunAborted,
  Runtime as AgentRuntimeTag,
  type SpawnAgentOptions,
  type Status,
  type Task,
  WorkspaceError,
} from "@ems/core";
import { END, START, StateGraph } from "@langchain/langgraph";
import { Annotation } from "@langchain/langgraph";
import { truncate } from "@ems/utils";
import { Effect, Runtime as EffectRuntime } from "effect";
import { EventLog, type EventLogService } from "./event-log.ts";
import { nextPhase, type RouteTarget } from "./router.ts";
import {
  evaluatorVerdict,
  extractMergeRef,
  extractPrUrl,
  isEvaluator,
  revisionFeedback,
  revisionFingerprint,
} from "./verdict.ts";

/** Every phase node and the synthetic terminal nodes the graph adds. */
const PHASE_NODES: ReadonlyArray<Phase> = [
  "scout",
  "implement",
  "verify",
  "review",
  "quality",
  "close",
  "retrospective",
];

/**
 * LangGraph channel state. The authoritative pipeline state lives in the event
 * log; the graph only threads the latest reduced {@link PipelineState} plus the
 * routing decision so conditional edges stay pure.
 */
const PipelineAnnotation = Annotation.Root({
  state: Annotation<PipelineState>({
    reducer: (_prev, next) => next,
  }),
  route: Annotation<RouteTarget>({
    reducer: (_prev, next) => next,
    default: () => "scout" as RouteTarget,
  }),
});

type GraphState = typeof PipelineAnnotation.State;

/** A LangGraph node returns a partial state update, possibly async. */
type NodeFn = (state: GraphState) => Promise<Partial<GraphState>>;

/**
 * Structural view of the `StateGraph` builder that accepts arbitrary string
 * node names. The fluent builder's static node-name typing is unusable when
 * nodes are added in a loop, so we drive it through this relaxed surface.
 */
interface GraphBuilder {
  addNode: (name: string, fn: NodeFn) => unknown;
  addConditionalEdges: (
    source: string,
    path: (state: GraphState) => string,
    mapping: Record<string, string>,
  ) => unknown;
  compile: () => CompiledPipeline;
}

/** The compiled graph: invoke it with an initial channel state. */
interface CompiledPipeline {
  invoke: (input: Partial<GraphState>) => Promise<GraphState>;
}

/** Dependencies a phase node needs to do real work. */
export interface PipelineDeps {
  readonly task: Task;
  /** The injected agent runtime; spawns the LLM work for a phase. */
  readonly runtime: AgentRuntimeTag["Type"];
  /** The event log for this run's workspace. */
  readonly log: EventLogService;
  /**
   * The Effect runtime used to discharge a node's Effect to a Promise inside the
   * LangGraph callback. Carries no required services — `runtime`/`log` are passed
   * directly — so `Runtime.defaultRuntime` is sufficient.
   */
  readonly effectRuntime?: EffectRuntime.Runtime<never>;
  /** How the closer lands the change: open a PR (default) or merge locally. */
  readonly closeStrategy?: CloseStrategy;
  /**
   * Optional sink that mirrors phase progress into the task tracker (`td`). The
   * core event log stays the source of truth; this is a best-effort shadow, so
   * its failures are logged and swallowed, never faulting the run. Bound to a
   * single task by the caller — methods take no `taskId`.
   */
  readonly tasks?: {
    readonly setStatus: (status: Status) => Effect.Effect<void, unknown>;
    readonly log: (message: string) => Effect.Effect<void, unknown>;
  };
}

/**
 * Build a {@link SpawnAgentOptions} for a phase from the task. The prompt is a
 * thin assembly here; richer context assembly belongs to the caller that owns
 * the workspace.
 */
const spawnOptionsFor = (
  task: Task,
  phase: Phase,
  closeStrategy: CloseStrategy,
): SpawnAgentOptions => ({
  agent: phase,
  // The role's instructions live in `agents/<phase>.md` (single source of truth);
  // the prompt carries only the per-spawn task context. The closer is the one
  // role with two specs — PR (`close.md`) vs local merge (`close-merge.md`) —
  // selected by the run's close strategy.
  systemPrompt: phase === "close" ? loadCloserPrompt(closeStrategy) : loadAgentPrompt(phase),
  prompt: `Phase ${phase} for task ${task.taskId}: ${task.title}\n\n${task.description}`,
  policy: {
    cwd: `.ems/${task.slug}`,
    // Only the implementer mutates the tree; scout, the evaluators, the closer
    // and retrospective stay read-only (see `phaseIsWritable` in @ems/core).
    writable: phaseIsWritable(phase),
  },
  timeoutMs: 600_000,
});

/** One phase run's outcome: the freshly reduced state, and whether the agent
 * crashed (so the caller can route a failure to the retrospective). */
interface PhaseOutcome {
  readonly state: PipelineState;
  readonly failed: boolean;
}

/**
 * Run one phase as an Effect: append `PhaseStarted`, spawn the agent, then
 * event-source the result. A clean run appends `PhaseCompleted` and interprets
 * the agent's verdict into the one cross-cutting event it implies — an
 * evaluator's revise verdict → `RevisionRequested`, the closer's PR URL →
 * `PullRequestOpened`. A spawn crash appends `PhaseFailed` and returns
 * `failed: true` rather than faulting the run, so the caller can still record a
 * retrospective (case parity) instead of tearing the graph down.
 */
const runPhase = (
  deps: PipelineDeps,
  phase: Phase,
): Effect.Effect<PhaseOutcome, WorkspaceError | DecodeError> =>
  Effect.gen(function* () {
    const td = deps.tasks;
    // Best-effort td mirror: log+swallow so a tracker hiccup never tears the run
    // down. The core event log remains the source of truth.
    const mirror = (eff: Effect.Effect<void, unknown>): Effect.Effect<void> =>
      eff.pipe(
        Effect.catchAll((cause) =>
          Effect.logWarning("td mirror failed").pipe(
            Effect.annotateLogs({ phase, cause: String(cause) }),
          ),
        ),
      );

    const current = yield* deps.log.state();
    const cycle = current.cycle;
    yield* Effect.logInfo("phase started").pipe(
      Effect.annotateLogs({
        phase,
        cycle,
        task: deps.task.taskId,
        writable: phaseIsWritable(phase),
      }),
    );
    yield* deps.log.append(new PhaseStarted({ phase, cycle, at: Date.now() }));
    if (td) yield* mirror(td.log(`▶ ${phase} started (cycle ${cycle})`));

    // A spawn crash is recorded, not thrown: `catchTag` swaps the failure for
    // `undefined` so the run keeps going (→ retrospective) instead of faulting.
    const result = yield* deps.runtime
      .spawn(spawnOptionsFor(deps.task, phase, deps.closeStrategy ?? "pr"))
      .pipe(
        Effect.catchTag("AgentSpawnError", (error) =>
          Effect.logError("phase failed")
            .pipe(
              Effect.annotateLogs({
                phase,
                cycle,
                category: error._tag,
                error: String(error.cause),
              }),
            )
            .pipe(
              Effect.zipRight(
                deps.log.append(
                  new PhaseFailed({
                    phase,
                    cycle,
                    category: error._tag,
                    error: error.cause,
                    at: Date.now(),
                  }),
                ),
              ),
            )
            .pipe(Effect.as(undefined)),
        ),
      );

    if (result === undefined) {
      const failState = yield* deps.log.state();
      if (td)
        yield* mirror(Effect.zipRight(td.log(`✗ ${phase} failed`), td.setStatus(failState.status)));
      return { state: failState, failed: true };
    }

    const summary = result.summary ?? result.output;
    yield* Effect.logInfo("phase completed").pipe(
      Effect.annotateLogs({ phase, cycle, summary: truncate(summary, 200) }),
    );
    yield* deps.log.append(new PhaseCompleted({ phase, cycle, summary, at: Date.now() }));

    if (isEvaluator(phase) && evaluatorVerdict(result) === "revise") {
      const fingerprint = revisionFingerprint(phase, result);
      yield* Effect.logInfo("revision requested").pipe(
        Effect.annotateLogs({ phase, cycle, fingerprint }),
      );
      yield* deps.log.append(
        new RevisionRequested({
          from: phase,
          cycle,
          feedback: truncate(revisionFeedback(result), 500),
          fingerprint,
          at: Date.now(),
        }),
      );
    } else if (phase === "close") {
      if ((deps.closeStrategy ?? "pr") === "merge") {
        const ref = extractMergeRef(result);
        if (ref) yield* deps.log.append(new MergeCompleted({ ref, at: Date.now() }));
      } else {
        const url = extractPrUrl(result);
        if (url) yield* deps.log.append(new PullRequestOpened({ url, at: Date.now() }));
      }
    }

    const finalState = yield* deps.log.state();
    if (td) {
      const note =
        phase === "close" && finalState.mergeRef
          ? `✓ ${phase} → merged ${finalState.mergeRef}`
          : phase === "close" && finalState.prUrl
            ? `✓ ${phase} → ${finalState.prUrl}`
            : `✓ ${phase}`;
      yield* mirror(Effect.zipRight(td.log(note), td.setStatus(finalState.status)));
    }
    return { state: finalState, failed: false };
  });

/**
 * Decide where the graph goes after `phase` ran. A crashed phase routes to the
 * retrospective (so the failure is still recorded), unless retrospective itself
 * crashed or the profile omits it. A clean run delegates to the pure
 * {@link nextPhase} router; when that returns `abort` we persist a `RunAborted`
 * so a re-run sees the terminal status.
 */
const decideRoute = (
  deps: PipelineDeps,
  phase: Phase,
  state: PipelineState,
  failed: boolean,
): Effect.Effect<RouteTarget, WorkspaceError | DecodeError> =>
  Effect.gen(function* () {
    if (failed) {
      const phases = PHASES_BY_PROFILE[deps.task.profile];
      return phase !== "retrospective" && phases.includes("retrospective")
        ? "retrospective"
        : "done";
    }
    // `PhaseCompleted` clears `currentPhase`; re-anchor to the phase that just
    // ran so advancement is unambiguous (close/retrospective share `closing`).
    const anchored: PipelineState =
      state.currentPhase === undefined ? { ...state, currentPhase: phase } : state;
    const route = nextPhase(anchored, deps.task);
    if (route === "abort") {
      const reason = isStuck(state)
        ? "identical revision feedback repeated"
        : `revision budget exhausted after ${state.cycle} cycle(s)`;
      yield* deps.log.append(new RunAborted({ reason, at: Date.now() }));
    }
    return route;
  });

/**
 * Construct the LangGraph `StateGraph` for a run. Each phase is a node that
 * spawns the agent and event-sources its lifecycle; conditional edges call the
 * pure {@link nextPhase} router. The graph compiles; the LLM work happens inside
 * `Runtime.spawn` (injected via `deps`), never in the routing layer.
 */
export const buildPipeline = (deps: PipelineDeps) => {
  const effectRuntime = deps.effectRuntime ?? EffectRuntime.defaultRuntime;

  const makeNode =
    (phase: Phase) =>
    async (_state: GraphState): Promise<Partial<GraphState>> =>
      EffectRuntime.runPromise(effectRuntime)(
        Effect.gen(function* () {
          const { state, failed } = yield* runPhase(deps, phase);
          const route = yield* decideRoute(deps, phase, state, failed);
          yield* Effect.logInfo("phase routed").pipe(
            Effect.annotateLogs({ phase, route, status: state.status, cycle: state.cycle }),
          );
          return { state, route };
        }),
      );

  const router = (state: GraphState): RouteTarget => state.route;

  // The fluent StateGraph builder threads node names through its type
  // parameter; constructing nodes in a loop erases that, so we drive the
  // builder through a structurally-typed view that accepts any node name.
  const graph = new StateGraph(PipelineAnnotation) as unknown as GraphBuilder;
  for (const phase of PHASE_NODES) graph.addNode(phase, makeNode(phase));

  // Entry: route from the initial reduced state into the first real phase.
  graph.addConditionalEdges(
    START,
    (state: GraphState) => {
      const target = nextPhase(state.state, deps.task);
      return target === "done" || target === "abort" ? END : target;
    },
    { ...nodeMap(), [END]: END },
  );

  // Each phase routes onward through the pure router.
  for (const phase of PHASE_NODES) {
    graph.addConditionalEdges(phase, router, {
      ...nodeMap(),
      done: END,
      abort: END,
    });
  }

  return graph.compile();
};

/** Map every routable phase target onto its node name for conditional edges. */
const nodeMap = (): Record<string, string> =>
  Object.fromEntries(PHASE_NODES.map((phase) => [phase, phase]));

/**
 * Top-level driver: build the pipeline for `task` and run it to completion,
 * requiring the agent {@link AgentRuntimeTag} and {@link EventLog} in context.
 * Returns the final reduced {@link PipelineState}.
 */
export const runPipeline = (
  task: Task,
  closeStrategy: CloseStrategy = "pr",
  tasks?: PipelineDeps["tasks"],
): Effect.Effect<PipelineState, WorkspaceError | DecodeError, AgentRuntimeTag | EventLog> =>
  Effect.gen(function* () {
    const runtime = yield* AgentRuntimeTag;
    const log = yield* EventLog;
    const app = buildPipeline({ task, runtime, log, closeStrategy, tasks });

    const initial = yield* log.state();
    yield* Effect.logInfo("pipeline starting").pipe(
      Effect.annotateLogs({
        task: task.taskId,
        title: task.title,
        profile: task.profile,
        firstPhase: nextPhase(initial, task),
      }),
    );
    yield* Effect.tryPromise({
      try: () => app.invoke({ state: initial, route: nextPhase(initial, task) }),
      catch: (cause) => new WorkspaceError({ path: `.ems/${task.slug}`, cause: String(cause) }),
    });

    const final = yield* log.state();
    yield* Effect.logInfo("pipeline finished").pipe(
      Effect.annotateLogs({
        task: task.taskId,
        status: final.status,
        cycle: final.cycle,
        pr: final.prUrl ?? "(none)",
        ...(final.abortReason ? { aborted: final.abortReason } : {}),
      }),
    );
    return final;
  });
