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
        AGENTS["agent-* adapters<br/>flue (default) · claude · pi<br/>langchain · copilot<br/>each exports a Layer&lt;Runtime&gt;"]
        ORCH["@ems/orchestration<br/>JSONL event log · reduceEvents persist<br/>LangGraph StateGraph · router · evidence gates"]
        UTILS["@ems/utils<br/>hashing · fingerprint · slug"]
        TD["@ems/task-management-td<br/>TaskStore service · wraps the <code>td</code> CLI"]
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

    CORE --> EFFECT
```

Strict DAG, no cycles. `@ems/core` is the hub: every package imports its types.
`apps/cli` is the only node that depends on everything.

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
   ┌─────────────────────┐   maps name → Layer (lazy import, flue fallback)
   │ runtime-selector.ts │
   └─────────┬───────────┘
             │ provides Layer<Runtime>
             ▼
   ┌─────────────────────┐   spawn(opts) resolves the Runtime tag
   │ orchestration graph │ ─────────────┐
   └─────────────────────┘              │
                                        ▼
        ┌──────────┬──────────┬──────────┬───────────┬──────────┐
        │ Flue     │ Claude   │ Pi       │ Langchain │ Copilot   │
        │ Runtime  │ Runtime  │ Runtime  │ Runtime   │ Runtime   │
        │ Layer    │ Layer    │ Layer    │ Layer     │ Layer     │
        └──────────┴──────────┴──────────┴───────────┴──────────┘
       (default)   claude-sdk    pi      langchain+    github
                                         openrouter    copilot
```

Provider routing is the one edge resolved at runtime, not compile time — chosen
Layer satisfies the tag, pipeline stays provider-blind.

## Package roles

| Package                   | Role                                                                            | Depends on            |
| ------------------------- | ------------------------------------------------------------------------------- | --------------------- |
| `@ems/core`               | Domain model + `Runtime` contract. The hub; imported by all.                    | `effect`              |
| `@ems/utils`              | Shared helpers — hashing, fingerprint, slug. Standalone.                        | `effect`              |
| `@ems/orchestration`      | JSONL event log + `reduceEvents` + LangGraph `StateGraph` phase router + gates. | core, langgraph       |
| `@ems/agent-flue`         | Default `AgentRuntime` via the flue harness.                                    | core, `@flue/runtime` |
| `@ems/agent-claude`       | `AgentRuntime` adapter — Claude Agent SDK.                                      | core, claude-sdk      |
| `@ems/agent-pi`           | `AgentRuntime` adapter — pi coding agent.                                       | core, pi              |
| `@ems/agent-langchain`    | `AgentRuntime` adapter — LangChain + OpenRouter.                                | core, langchain       |
| `@ems/agent-copilot`      | `AgentRuntime` adapter — GitHub Copilot.                                        | core, copilot         |
| `@ems/task-management-td` | `TaskStore` Effect service wrapping the `td` task CLI.                          | core, platform        |
| `@ems/plugin-*`           | Surfaces: pi, opencode, vscode, copilot-cli, claude. Alt entry points.          | core (+ host sdk)     |
| `apps/cli`                | The `ems` binary (`@effect/cli`). Wires agents + engine + tasks together.       | everything            |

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

## Layering rules

- **core + utils** at the bottom — only `effect`, no project deps.
- **orchestration / agents / td / plugins** all fan out from core, never from
  each other. An adapter knows the contract, not its siblings.
- **cli** at the top, binding everything. Adapters are imported lazily so the
  command tree builds without loading every runtime (flue pulls `node:sqlite`).
- No thrown exceptions across boundaries — failures travel the Effect error
  channel.

## Appendix: flue vs LangChain / LangGraph

Two of our adapters wrap competing TypeScript agent stacks: `@ems/agent-flue`
(the default executor) and `@ems/agent-langchain` (the broad-provider fallback).
LangGraph also appears inside `@ems/orchestration` as the phase router. This
appendix records why flue is the default node executor and where the LangChain
ecosystem still earns its place.

| Dimension            | flue (`@flue/runtime`)                                                                 | LangChain / LangGraph                                                 |
| -------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Category             | Sandbox agent framework — "the harness is the framework"                               | LangChain: model-IO + chains. LangGraph: stateful graph orchestration |
| Core bet             | Ships loop, tools, filesystem, sandbox, orchestration built-in                         | Treats those layers as plumbing the user assembles                    |
| Stack                | framework (flue) → harness (pi `@earendil-works/pi-agent-core`) → runtime (Cloudflare) | one library you wire to a model + your own tools/exec                 |
| Agent definition     | declarative `defineAgent({ model, instructions, tools, skills, sandbox })`             | imperative chain/graph construction                                   |
| Sandbox              | first-class — `local()` / `just-bash` virtual FS, read-only by contract                | none — bolt on your own exec + FS tooling                             |
| Execution model      | autonomous coding loop (pi) — edit, run, verify, iterate                               | LangChain: single-shot `.invoke`. LangGraph: graph you author         |
| Durability           | every session → durable stream, auto-resume after interruption                         | LangGraph checkpointers + durable execution; LangChain none           |
| Graph orchestration  | not its job — left to the host                                                         | LangGraph's headline feature                                          |
| Maturity / ecosystem | beta (`1.0`), churning APIs, small community                                           | mature, broad provider integrations, LangSmith observability          |
| Role in this repo    | **default** per-node executor                                                          | LangChain = fallback adapter; LangGraph = orchestration router only   |

**Why flue is the default.** A dev harness must edit files, run tests, and
iterate inside a sandbox. flue ships that loop; the LangChain adapter here is a
single-shot `chat.invoke(prompt)` with no tools and no filesystem. flue fills
exactly the per-node gap with the least plumbing.

**Why not lean on LangGraph for everything.** Its main edge — graph/state
orchestration — is already owned by `@ems/orchestration` (the `StateGraph` phase
router + event log + gates). Delegating orchestration to the agent framework
would duplicate what the harness owns. flue is used only as the executor at each
node; LangGraph stays in the orchestration tier.

**What the LangChain ecosystem still buys us.** Provider breadth (OpenRouter →
any model), maturity, and observability. That is why `@ems/agent-langchain`
remains the fallback runtime rather than being dropped — the trade accepted for
flue is beta maturity in exchange for less plumbing.
