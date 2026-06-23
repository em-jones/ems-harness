# ems-dev-harness

The reliability layer for agent-authored pull requests. It turns a clearly
scoped `td` task into a reviewed PR with evidence, and makes the next run
better when this one fails.

> Humans steer. Agents execute. The harness is the product; target-repo code is
> the output. When agents struggle, fix the harness.

The stack is modern: **Effect** for types/errors/IO, **flue** as the default
agent harness, **LangGraph** for the pipeline graph, and **`@effect/cli`** for
the CLI. See [CONTEXT.md](./CONTEXT.md) for the full design and vocabulary.

## Core Loop

```bash
ems run --task td-1234 --repo-path ../target-repo
```

The pipeline runs deterministic phases — the LLM does the work inside each
phase, TypeScript decides which phase runs next:

```text
scout → implement → verify → review → close → retrospective
```

Every run is event-sourced: an append-only JSONL log under
`<target-repo>/.ems/<task-slug>/` is the source of truth, and `reduceEvents`
reconstructs `PipelineState`, so runs resume after a crash. Evidence gates
(`tested`, `manual-tested`, `reviewed`) must pass before the closer opens a PR.

## Architecture

| Layer                   | Package                                                             |
| ----------------------- | ------------------------------------------------------------------- |
| Domain model + contract | `@ems/core` — Effect `Schema`, typed errors, `Runtime` tag          |
| Pipeline                | `@ems/orchestration` — event log, router, evidence gates, LangGraph |
| Default runtime         | `@ems/agent-flue` — flue `defineAgent` role profiles                |
| Provider adapters       | `@ems/agent-{claude,langchain,pi,copilot}` (+ openrouter)           |
| Task store              | `@ems/task-management-td` — `td` CLI as an Effect service           |
| CLI                     | `apps/cli` — the `ems` binary (`@effect/cli`)                       |
| Surfaces                | `@ems/plugin-{pi,opencode,vscode,copilot-cli,claude}`               |

Every provider adapter implements one interface — `AgentRuntime.spawn` — and
provides it as an Effect `Layer` for the `Runtime` service tag. The pipeline
asks for `Runtime`; `--runtime flue|claude|pi|langchain` picks the adapter.

## CLI

```bash
ems run --task <td-id> [--repo-path <path>] [--runtime <r>] [--model <m>]
ems status <td-id>             # projected pipeline state
ems watch <task-slug>          # tail the event log
ems mark-tested <td-id>
ems mark-reviewed <td-id> --critical 0
ems init                       # write ~/.config/ems/config.json
```

## Surfaces

The harness is exposed through five editor/agent integrations, each
delegating to the `ems` CLI: a **pi** tool set, an **opencode** plugin, a
**VS Code** extension (command palette), a **copilot-cli** MCP bridge, and a
**Claude Code** plugin (`/ems-run`, `/ems-status`, `/ems-watch` slash commands).

## Development

This is a Vite+ (`vp`) + Bun workspace.

```bash
vp install        # after pulling
vp check          # fmt + lint + typecheck (whole repo)
vp run -r test    # all package tests
vp run -r build   # build all packages
```

Per package: `bun run check` and `bun run test`.
