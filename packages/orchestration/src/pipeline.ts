import {
  type AgentSpawnError,
  type DecodeError,
  type EvidenceGateError,
  PhaseCompleted,
  PhaseFailed,
  PhaseStarted,
  type Phase,
  phaseIsWritable,
  type PipelineState,
  Runtime as AgentRuntimeTag,
  type SpawnAgentOptions,
  type Task,
  WorkspaceError,
} from "@ems/core";
import { END, START, StateGraph } from "@langchain/langgraph";
import { Annotation } from "@langchain/langgraph";
import { Effect, Runtime as EffectRuntime } from "effect";
import { EventLog, type EventLogService } from "./event-log.ts";
import { nextPhase, type RouteTarget } from "./router.ts";

/** Every phase node and the synthetic terminal nodes the graph adds. */
const PHASE_NODES: ReadonlyArray<Phase> = [
  "scout",
  "implement",
  "verify",
  "review",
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
}

/**
 * Build a {@link SpawnAgentOptions} for a phase from the task. The prompt is a
 * thin assembly here; richer context assembly belongs to the caller that owns
 * the workspace.
 */
const spawnOptionsFor = (task: Task, phase: Phase): SpawnAgentOptions => ({
  agent: phase,
  prompt: `Phase ${phase} for task ${task.taskId}: ${task.title}\n\n${task.description}`,
  policy: {
    cwd: `.ems/${task.slug}`,
    // Only the implementer mutates the tree; scout, the evaluators, the closer
    // and retrospective stay read-only (see `phaseIsWritable` in @ems/core).
    writable: phaseIsWritable(phase),
  },
  timeoutMs: 600_000,
});

/**
 * Run one phase as an Effect: append `PhaseStarted`, spawn the agent, then append
 * `PhaseCompleted` (or `PhaseFailed`) and return the freshly reduced state.
 */
const runPhase = (
  deps: PipelineDeps,
  phase: Phase,
): Effect.Effect<
  PipelineState,
  AgentSpawnError | WorkspaceError | DecodeError | EvidenceGateError
> =>
  Effect.gen(function* () {
    const current = yield* deps.log.state();
    const cycle = current.cycle;
    yield* deps.log.append(new PhaseStarted({ phase, cycle, at: Date.now() }));

    const result = yield* deps.runtime.spawn(spawnOptionsFor(deps.task, phase)).pipe(
      Effect.tapError((error) =>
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
    );

    yield* deps.log.append(
      new PhaseCompleted({
        phase,
        cycle,
        summary: result.summary ?? result.output,
        at: Date.now(),
      }),
    );
    return yield* deps.log.state();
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
    async (_state: GraphState): Promise<Partial<GraphState>> => {
      const state = await EffectRuntime.runPromise(effectRuntime)(runPhase(deps, phase));
      // Route off the phase that just ran. `PhaseCompleted` clears
      // `currentPhase`, so re-anchor it here to keep advancement unambiguous
      // (close and retrospective otherwise share the `closing` status).
      const anchored: PipelineState =
        state.currentPhase === undefined ? { ...state, currentPhase: phase } : state;
      return { state, route: nextPhase(anchored, deps.task) };
    };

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
): Effect.Effect<PipelineState, WorkspaceError | DecodeError, AgentRuntimeTag | EventLog> =>
  Effect.gen(function* () {
    const runtime = yield* AgentRuntimeTag;
    const log = yield* EventLog;
    const app = buildPipeline({ task, runtime, log });

    const initial = yield* log.state();
    yield* Effect.tryPromise({
      try: () => app.invoke({ state: initial, route: nextPhase(initial, task) }),
      catch: (cause) => new WorkspaceError({ path: `.ems/${task.slug}`, cause: String(cause) }),
    });

    return yield* log.state();
  });
