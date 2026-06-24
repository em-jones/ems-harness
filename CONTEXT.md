# Context: ems-dev-harness

The reliability layer for agent-authored pull requests, built on a modern
stack.

> Humans steer. Agents execute. The harness is the product; target-repo code is
> the output. When agents struggle, fix the harness.

## Stack

| Concern                 | ems                                                   |
| ----------------------- | ----------------------------------------------------- |
| Types / validation / IO | **Effect** (`Schema`, `Effect`, `@effect/platform`)   |
| Error handling          | Effect typed errors (`Data.TaggedError`)              |
| Logging                 | Effect `Logger`                                       |
| Agent runtime (default) | **Claude Agent SDK** (`@ems/agent-claude`)            |
| Pipeline engine         | LangGraph `StateGraph`                                |
| CLI                     | **`@effect/cli`**                                     |
| Providers               | claude, pi, openrouter, copilot                       |
| Surfaces                | **pi, opencode, vscode, copilot-cli, claude** plugins |

## Terminology

| Term                      | Meaning                                                                |
| ------------------------- | ---------------------------------------------------------------------- |
| **task**                  | A `td` issue.                                                          |
| **phase**                 | scout / implement / verify / review / quality / close / retrospective. |
| **event**                 | Immutable past-tense fact.                                             |
| **state**                 | `PipelineState`, reduced from events.                                  |
| **projection**            | Derived view.                                                          |
| **runtime**               | The `AgentRuntime` contract.                                           |
| **adapter**               | A provider impl of the runtime.                                        |
| **evaluator**             | Verifier + reviewer.                                                   |
| **marker** / **evidence** | Proof a phase completed.                                               |
| **evidence strategy**     | ui-screenshot / scenario-script / test-output.                         |

## Package Map

| Package                   | Role                                                                                         |
| ------------------------- | -------------------------------------------------------------------------------------------- |
| `@ems/core`               | Effect domain model + the `Runtime` contract. Imported by all.                               |
| `@ems/orchestration`      | Event log (JSONL) + `reduceEvents` persistence + LangGraph phase router + evidence gates.    |
| `@ems/agent-claude`       | Default `AgentRuntime` adapter — Claude Agent SDK.                                           |
| `@ems/agent-openrouter`   | `AgentRuntime` adapter — thin OpenRouter (OpenAI-compatible) fetch, broad-provider fallback. |
| `@ems/agent-copilot`      | `AgentRuntime` adapter — GitHub Copilot.                                                     |
| `@ems/agent-pi`           | `AgentRuntime` adapter — pi coding agent.                                                    |
| `@ems/task-management-td` | `TaskStore` Effect service wrapping the `td` CLI.                                            |
| `@ems/utils`              | Shared Effect helpers (hashing, fingerprint, slug).                                          |
| `apps/cli`                | `ems` binary — `@effect/cli`.                                                                |
| `packages/plugin-*`       | Surfaces: pi, opencode, vscode, copilot-cli, claude.                                         |

## The Runtime Contract (`@ems/core`)

Every adapter implements one interface and provides it as an Effect `Layer` for
the `Runtime` service tag:

```ts
interface AgentRuntime {
  spawn(options: SpawnAgentOptions): Effect.Effect<SpawnAgentResult, AgentSpawnError>;
}
class Runtime extends Context.Tag("@ems/core/Runtime")<Runtime, AgentRuntime>() {}
```

`SpawnAgentOptions = { agent: Phase, prompt: string, policy: WorkspacePolicy, model?, timeoutMs }`.
`SpawnAgentResult = { provider, model, output, summary?, durationMs }`.
The pipeline asks for `Runtime`; provider routing decides which adapter Layer
satisfies it.

## Conventions

- Toolchain is **Vite+** (`vp`). Per package: `bun run check` (fmt + lint +
  typecheck) and `bun run test` must pass. Never run `bun install`/`bun add`
  in a worker — deps are pre-wired at the root.
- TS is strict, `verbatimModuleSyntax`, `isolatedModules`. Use `.ts` import
  extensions. Tests import from `vite-plus/test`.
- No thrown exceptions across boundaries — fail in the Effect error channel.
- Keep the surface small. A feature belongs only if it makes `ems <issue>`
  more likely to produce a correct PR.
