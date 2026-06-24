# ems-dev-harness — Architecture

The reliability layer for agent-authored pull requests. Humans steer, agents
execute, the harness is the product. This document maps the packages, the CLI,
and how they relate.

## Dependency graph

```mermaid
graph TD
    subgraph entry["ENTRY TIER"]
        CLI["apps/cli — the <code>ems</code> binary<br/>@effect/cli · runtime-selector · commands<br/>depends on everything below"]
        PLUGINS["plugin surfaces (alt entry points)<br/>claude · pi · opencode · vscode · copilot-cli<br/>each depends on @ems/core only"]
    end

    subgraph middle["MIDDLE TIER"]
        AGENTS["agent-* adapters<br/>claude (default) · pi<br/>openrouter · copilot<br/>each exports a Layer&lt;Runtime&gt;"]
        ORCH["@ems/orchestration<br/>JSONL event log · reduceEvents persist<br/>LangGraph StateGraph · router · evidence gates"]
        UTILS["@ems/utils<br/>hashing · fingerprint · slug"]
        TD["@ems/task-management-td<br/>TaskStore service · wraps the <code>td</code> CLI"]
        OLLY["@ems/olly — observability seam<br/>Effect OTel tracing · Langfuse OTLP sink + scores<br/>built, not yet wired into any consumer"]
    end

    subgraph foundation["FOUNDATION TIER"]
        CORE["@ems/core — the hub, imported by all<br/>Effect Schema · phases · events · PipelineState · projections<br/>AgentRuntime interface · Runtime service tag (provider-agnostic seam)"]
    end

    EFFECT["effect (only external dep of @ems/core + @ems/utils)"]

    CLI --> AGENTS
    CLI --> ORCH
    CLI --> UTILS
    CLI --> TD
    PLUGINS --> CORE

    AGENTS --> CORE
    ORCH --> CORE
    UTILS --> CORE
    TD --> CORE
    OLLY --> CORE
    OLLY --> UTILS

    CORE --> EFFECT
```

Strict DAG, no cycles. `@ems/core` is the hub: every package imports its types.
`apps/cli` is the only node that depends on everything. `@ems/olly` is the one
package no other node imports yet — it exists and builds, but the pipeline is not
wired to emit through it (dashed-future edge, not a live dependency).

## The seam: one contract, many adapters

`@ems/core` defines a single provider-agnostic interface and an Effect service
tag. This is the pivot the whole system turns on.

```ts
interface AgentRuntime {
  spawn(opts: SpawnAgentOptions): Effect<SpawnAgentResult, AgentSpawnError>;
}
class Runtime extends Context.Tag("@ems/core/Runtime")<Runtime, AgentRuntime>() {}

// SpawnAgentOptions = { agent: Phase, prompt, policy: WorkspacePolicy, model?, timeoutMs }
// SpawnAgentResult  = { provider, model, output, summary?, durationMs }
```

Each `agent-*` package implements `AgentRuntime` and exports an Effect `Layer`
that satisfies the `Runtime` tag. The pipeline asks Effect for `Runtime`; it
never names a provider.

```
   ems run --runtime claude
            │
            ▼
   ┌─────────────────────┐   maps name → Layer (lazy import, claude fallback)
   │ runtime-selector.ts │
   └─────────┬───────────┘
             │ provides Layer<Runtime>
             ▼
   ┌─────────────────────┐   spawn(opts) resolves the Runtime tag
   │ orchestration graph │ ─────────────┐
   └─────────────────────┘              │
                                        ▼
        ┌──────────┬──────────┬────────────┬──────────┐
        │ Claude   │ Pi       │ OpenRouter │ Copilot  │
        │ Runtime  │ Runtime  │ Runtime    │ Runtime  │
        │ Layer    │ Layer    │ Layer      │ Layer    │
        └──────────┴──────────┴────────────┴──────────┘
        (default)     pi       any model    github
        claude-sdk             1 HTTP call   copilot
```

Provider routing is the one edge resolved at runtime, not compile time — chosen
Layer satisfies the tag, pipeline stays provider-blind.

## Package roles

| Package                   | Role                                                                                            | Depends on            |
| ------------------------- | ----------------------------------------------------------------------------------------------- | --------------------- |
| `@ems/core`               | Domain model + `Runtime` contract. The hub; imported by all.                                    | `effect`              |
| `@ems/utils`              | Shared helpers — hashing, fingerprint, slug. Standalone.                                        | `effect`              |
| `@ems/orchestration`      | JSONL event log + `reduceEvents` + LangGraph `StateGraph` phase router + gates.                 | core, langgraph       |
| `@ems/agent-claude`       | Default `AgentRuntime` adapter — Claude Agent SDK.                                              | core, claude-sdk      |
| `@ems/agent-pi`           | `AgentRuntime` adapter — pi coding agent.                                                       | core, pi              |
| `@ems/agent-openrouter`   | `AgentRuntime` adapter — thin OpenRouter fetch, broad-provider fallback.                        | core (no SDK)         |
| `@ems/agent-copilot`      | `AgentRuntime` adapter — GitHub Copilot.                                                        | core, copilot         |
| `@ems/task-management-td` | `TaskStore` Effect service wrapping the `td` task CLI.                                          | core, utils, platform |
| `@ems/olly`               | Observability seam — Effect OTel tracing → Langfuse OTLP sink + scores. Built, no consumer yet. | core, utils, otel     |
| `@ems/plugin-*`           | Surfaces: pi, opencode, vscode, copilot-cli, claude. Alt entry points.                          | core (+ host sdk)     |
| `apps/cli`                | The `ems` binary (`@effect/cli`). Wires agents + engine + tasks together.                       | everything            |
| `apps/website`            | Docs/marketing site for the harness.                                                            | —                     |

## How a run flows

```
  td issue ──▶ @ems/task-management-td (TaskStore) ──▶ apps/cli
                                                          │
                                                          ▼
                                          @ems/orchestration pipeline
                                          ┌─────────────────────────────┐
   scout ─▶ implement ─▶ verify ─▶ review ─▶ close ─▶ retrospective       │
   each phase:                                                            │
     1. router picks next phase (pure, from reduced PipelineState)        │
     2. spawn(opts) ─▶ Runtime tag ─▶ selected agent adapter             │
     3. agent result ─▶ append event (JSONL)                              │
     4. evidence gate checks proof before advancing                       │
   └─────────────────────────────────────────────────────────────────────┘
                                                          │
                                                          ▼
                                          event log is source of truth;
                                          reduceEvents ─▶ PipelineState
```

- **task** = a `td` issue. **phase** = a pipeline role. **event** = immutable
  past-tense fact. **state** = `PipelineState` reduced from events.
- The graph threads the latest reduced state; the JSONL event log holds truth.
- `WorkspacePolicy.writable` is false for every phase except `implement` — agents
  run read-only unless they are there to change code.
- After `review`, the `standard` profile runs a read-only **`quality`** gate
  (omitted in `tiny`): it runs the `ponytail` suite over the change and reports
  PASS/FAIL on maintainability — so the chain is scout ─▶ implement ─▶ verify ─▶
  review ─▶ quality ─▶ close ─▶ retrospective.

## Layering rules

- **core + utils** at the bottom — only `effect`, no project deps.
- **orchestration / agents / td / olly / plugins** all fan out from core, never
  from each other. An adapter knows the contract, not its siblings.
- **olly** is a seam built ahead of its wiring: it depends only on core + utils
  and is imported by nothing yet. When the pipeline emits through it, the consumer
  edge belongs above orchestration, not inside it — olly stays leaf-level.
- **cli** at the top, binding everything. Adapters are imported lazily so the
  command tree builds without loading every runtime (some adapters pull heavy
  modules like `node:sqlite` at import time).
- No thrown exceptions across boundaries — failures travel the Effect error
  channel.

## Appendix: claude the executor, OpenRouter the fallback, LangGraph the router

Two adapters sit at opposite ends of the executor spectrum: `@ems/agent-claude`
(the default — a full tool-using coding loop via the Claude Agent SDK) and
`@ems/agent-openrouter` (the broad-provider fallback — one HTTP call, no tools).
LangGraph appears separately inside `@ems/orchestration` as the phase router.
This appendix records why claude is the default node executor, why the fallback
is a thin adapter rather than a framework, and why LangGraph stays confined to
orchestration.

| Dimension         | claude (`@anthropic-ai/claude-agent-sdk`)                        | OpenRouter fallback (`@ems/agent-openrouter`)          |
| ----------------- | ---------------------------------------------------------------- | ------------------------------------------------------ |
| Category          | Agent SDK — tool-using coding loop owned by the model provider   | Plain OpenAI-compatible HTTP client, no SDK            |
| Core bet          | Ships loop, tools, and filesystem access built-in                | Buys provider breadth for the cost of one `fetch`      |
| Agent definition  | `customSystemPrompt` + the SDK's tool/permission surface         | single `{ messages: [user] }` request body             |
| Sandbox           | tool-mediated filesystem access, read-only by contract per phase | none — single-shot, never touches the filesystem       |
| Execution model   | autonomous coding loop — edit, run, verify, iterate              | single-shot completion — prompt in, text out           |
| Dependencies      | `@anthropic-ai/claude-agent-sdk`                                 | none beyond `@ems/core` + `effect`                     |
| Role in this repo | **default** per-node executor                                    | reach-any-model fallback behind the same `Runtime` tag |

**Why claude is the default.** A dev harness must edit files, run tests, and
iterate. The Claude Agent SDK ships that tool-using loop; the OpenRouter fallback
is a single-shot completion with no tools and no filesystem. claude fills exactly
the per-node gap with the least plumbing, and aligns with the default
`anthropic` model already configured in `HarnessConfig`.

**Why the fallback is thin, not LangChain.** The fallback exists for one thing —
reach any model OpenRouter fronts when claude/pi don't fit. That is an HTTP
POST to an OpenAI-compatible endpoint. The earlier `@ems/agent-langchain` adapter
pulled `langchain` + three `@langchain/*` packages to wrap the same single-shot
`.invoke`; it was replaced with a dependency-free `fetch` adapter that satisfies
the identical `Runtime` tag. Same provider breadth, none of the dependency tree.

**Why not lean on LangGraph for everything.** Its main edge — graph/state
orchestration — is already owned by `@ems/orchestration` (the `StateGraph` phase
router + event log + gates). Delegating orchestration to an agent framework would
duplicate what the harness owns. LangGraph stays in the orchestration tier; the
agent adapters only execute a single spawn each.

## Pipeline Workflows — State Transitions

Every run is event-sourced: the log folds (`reduceEvent`) into a `PipelineState`,
and the pure `nextPhase` router decides what runs next. Because the fold is
deterministic, a run is **resumable** — it can be re-entered at _any_ persisted
status. So the transitions are documented as one state machine **per initial
state**: given a run sitting in status `X`, where can it go?

### Vocabulary

**Statuses** (`packages/core/src/domain/task.ts`):

`active` · `scouting` · `implementing` · `verifying` · `reviewing` ·
`quality-gating` · `evaluating` · `closing` · `pr-opened` · `merged` ·
`completed` · `aborted`

**Phases** (`phase.ts`) and the status each `PhaseStarted` sets
(`PHASE_STATUS` in `state.ts`):

| Phase           | Status on start  | Writable | Role                               |
| --------------- | ---------------- | -------- | ---------------------------------- |
| `scout`         | `scouting`       | no       | read-only exploration              |
| `implement`     | `implementing`   | **yes**  | writes the fix                     |
| `verify`        | `verifying`      | no       | evaluator                          |
| `review`        | `reviewing`      | no       | evaluator                          |
| `quality`       | `quality-gating` | no       | evaluator (ponytail lint/fmt gate) |
| `close`         | `closing`        | no       | opens the PR / merges locally      |
| `retrospective` | `closing`        | no       | records learnings                  |

**Profiles** (`PHASES_BY_PROFILE`) select which phases run:

- `standard`: scout → implement → verify → review → quality → close → retrospective
- `tiny`: implement → review → close → retrospective (docs/typos/mechanical)

**Structured agent results.** Each agent ends its reply with a fenced `json`
**report block** — its machine-readable verdict (`@ems/core`'s `PhaseReport`):

```json
{ "verdict": "pass" }
```

The adapters parse it once (`parseAgentReport` → `makeAgentResult`) and attach it
to `SpawnAgentResult.report`; the runner routes on that. Evaluators emit
`verdict` (`pass` | `revise`, plus `feedback` on revise); the closer emits
`prUrl` in `pr` mode or `ref` (the merge commit SHA) in `merge` mode. When the
block is missing the runner falls back to a prose heuristic (`verdict.ts`):
PASS/FAIL, APPROVE/REQUEST_CHANGES, the first URL, or a bare commit SHA.

**Cross-cutting events** — the runner appends these from each phase's result:

- `RevisionRequested` → status `evaluating`, bumps the revision `cycle`; router
  bounces back to `implement`. Emitted when an evaluator (`verify` / `review` /
  `quality`) reports `verdict: "revise"` (or prose reads as `FAIL` /
  `REQUEST_CHANGES`). Its `feedback` carries forward to the implementer.
- `PullRequestOpened` → status `pr-opened`. **Not terminal**: the run still
  continues into `retrospective`. Emitted when the `close` report carries a
  `prUrl` (or its output contains a URL). The `pr` close strategy (default).
- `MergeCompleted` → status `merged`. The merge-mode twin: also **not
  terminal**, also continues into `retrospective`. Emitted when the `close`
  report carries a `ref` (the local merge commit SHA) under the `merge` close
  strategy — used by repos without a GitHub/PR workflow.
- `PhaseFailed` (agent crash / timeout) is recorded and the runner routes the
  run straight to `retrospective` so the failure is still captured — it never
  faults the graph.
- `RunAborted` → status `aborted`; router returns `abort`. Persisted by the
  runner when the router decides to abort (below).

**Router abort conditions** (`router.ts`):

- `isStuck` — the latest two revision fingerprints are identical (the same
  failure recurred).
- `cycle > MAX_REVISION_CYCLES` (= 2) — the revision budget is spent even when
  the feedback changed each cycle.

> Mermaid state ids below use underscores for the hyphenated statuses
> (`quality_gating` = `quality-gating`, `pr_opened` = `pr-opened`).

### End-to-end orientation

#### `standard` profile

```mermaid
stateDiagram-v2
    [*] --> active
    active --> scouting: scout
    scouting --> implementing: implement
    implementing --> verifying: verify
    verifying --> reviewing: pass
    verifying --> evaluating: RevisionRequested
    reviewing --> quality_gating: pass
    reviewing --> evaluating: RevisionRequested
    quality_gating --> closing: pass
    quality_gating --> evaluating: RevisionRequested
    evaluating --> implementing: re-run implement
    evaluating --> aborted: isStuck / budget
    closing --> pr_opened: close opens PR (pr mode)
    closing --> merged: close merges locally (merge mode)
    pr_opened --> completed: retrospective done
    merged --> completed: retrospective done
    closing --> completed: retrospective done (no PR/merge)
    completed --> [*]
    aborted --> [*]
    note right of aborted: RunAborted may fire from any non-terminal status
    note left of completed: an agent crash routes to retrospective → completed
```

### `tiny` profile

```mermaid
stateDiagram-v2
    [*] --> active
    active --> implementing: implement
    implementing --> reviewing: review
    reviewing --> closing: pass
    reviewing --> evaluating: RevisionRequested
    evaluating --> implementing: re-run implement
    evaluating --> aborted: isStuck / budget
    closing --> pr_opened: close opens PR (pr mode)
    closing --> merged: close merges locally (merge mode)
    pr_opened --> completed: retrospective done
    merged --> completed: retrospective done
    closing --> completed: retrospective done (no PR/merge)
    completed --> [*]
    aborted --> [*]
```

---

### State machines per initial state

One diagram per status: the valid outgoing transitions when a run begins (or
resumes) in that state. Edge labels in parentheses note the triggering event or
the profile the edge belongs to. `RunAborted → aborted` is possible from every
non-terminal status and is omitted from individual diagrams except where it is
the primary exit.

#### `active`

First dispatch: the first phase of the profile.

```mermaid
stateDiagram-v2
    [*] --> active
    active --> scouting: standard (scout)
    active --> implementing: tiny (implement)
    active --> aborted: RunAborted
```

#### `scouting`

Only reachable in `standard`. Scout is read-only; it always advances.

```mermaid
stateDiagram-v2
    [*] --> scouting
    scouting --> implementing: implement
    scouting --> aborted: RunAborted
```

#### `implementing`

The fix is written, then the first evaluator runs. Implement never self-revises.
A crash here (or in any phase) routes to `retrospective`, not `aborted`.

```mermaid
stateDiagram-v2
    [*] --> implementing
    implementing --> verifying: standard (verify)
    implementing --> reviewing: tiny (review)
    implementing --> retrospective: PhaseFailed (agent crash)
    implementing --> aborted: RunAborted
```

#### `verifying`

Evaluator. Passes forward or bounces the work back via `RevisionRequested`.

```mermaid
stateDiagram-v2
    [*] --> verifying
    verifying --> reviewing: pass (review)
    verifying --> evaluating: RevisionRequested
    verifying --> aborted: RunAborted
```

#### `reviewing`

Evaluator. Next phase depends on profile.

```mermaid
stateDiagram-v2
    [*] --> reviewing
    reviewing --> quality_gating: standard pass (quality)
    reviewing --> closing: tiny pass (close)
    reviewing --> evaluating: RevisionRequested
    reviewing --> aborted: RunAborted
```

#### `quality-gating`

Evaluator (`standard` only). The ponytail maintainability gate.

```mermaid
stateDiagram-v2
    [*] --> quality_gating
    quality_gating --> closing: pass (close)
    quality_gating --> evaluating: RevisionRequested
    quality_gating --> aborted: RunAborted
```

#### `evaluating`

An evaluator requested a revision. The router re-runs `implement` (spending a
cycle), unless either abort condition trips: the feedback repeats (`isStuck`, two
identical fingerprints) or the `cycle` count passes `MAX_REVISION_CYCLES` (= 2).

```mermaid
stateDiagram-v2
    [*] --> evaluating
    evaluating --> implementing: re-run implement (cycle ≤ 2)
    evaluating --> aborted: isStuck (2 identical fingerprints)
    evaluating --> aborted: cycle > MAX_REVISION_CYCLES
```

#### `closing`

Shared by `close` and `retrospective` (both set `closing` on start). The `close`
phase either opens the PR (`PullRequestOpened` → `pr-opened`, `pr` mode) or
merges locally (`MergeCompleted` → `merged`, `merge` mode); either way — or with
neither — the run then continues into `retrospective`, whose completion sets
`completed`.

```mermaid
stateDiagram-v2
    [*] --> closing
    closing --> pr_opened: PullRequestOpened (close, pr mode)
    closing --> merged: MergeCompleted (close, merge mode)
    closing --> closing: PhaseCompleted close → retrospective starts
    closing --> completed: PhaseCompleted retrospective
    closing --> aborted: RunAborted
```

#### `pr-opened`

**Not terminal.** The closer opened the PR, but `retrospective` still records
learnings first. The `pr-opened → close` frontier mapping advances a resumed
`pr-opened` run into `retrospective`; `merged` behaves identically (also routes
on to `retrospective`). Only `completed` short-circuits to `done` — `aborted`
routes to `abort`.

```mermaid
stateDiagram-v2
    [*] --> pr_opened
    pr_opened --> completed: retrospective done
    pr_opened --> aborted: RunAborted
```

#### `merged`

**Not terminal** — the merge-mode twin of `pr-opened`. When `closeStrategy` is
`merge`, the closer merges the change into the base branch locally (no PR) and
emits `MergeCompleted`, which the reducer folds to status `merged` (carrying the
merge commit `mergeRef`). Like `pr-opened`, `retrospective` still runs: the
router's `merged` frontier maps to `close`, advancing a resumed run into
`retrospective`, whose completion sets `completed`.

```mermaid
stateDiagram-v2
    [*] --> merged
    merged --> completed: retrospective done
    merged --> aborted: RunAborted
```

#### `completed`

Terminal success: `retrospective` completed. Routed as `done`.

```mermaid
stateDiagram-v2
    [*] --> completed
    completed --> [*]: done
```

#### `aborted`

Terminal failure: `RunAborted` recorded — by `isStuck` or the revision budget
(`cycle > MAX_REVISION_CYCLES`). Routed as `abort`. (An agent _crash_ is not an
abort: it routes to `retrospective`.)

```mermaid
stateDiagram-v2
    [*] --> aborted
    aborted --> [*]: abort
```
