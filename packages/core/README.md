# Develoment Harness Core Types

Types defined (non-exhaustive):

- Agent - implemented by `agent-` packages to be consumed by `orchestrator` package
- Orchestrator - implemented by `orchestrator` package to be consumed by `harness-`, `cli`, and `plugin` apps
- Task - implemented by `task-management` package

## Development

- Install dependencies:

```bash
vp install
```

- Run the unit tests:

```bash
vp test
```

- Build the library:

```bash
vp pack
```
