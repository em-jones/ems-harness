# Prompt

Orchestrate `worker` agents to optimize speed of delivery - parallelize this work where possible.

Make sure to use `td` for task management in order to optimize worker performance.

Implement the concepts in this repository.

- use `effect` as framework for common activities, like
  - type validation/type safety
  - error handling
  - logging
  - IO
- use `flue` as the agent harness
- surface harness through:
  - `pi` plugin
  - `opencode` plugin
  - `vscode` extension
  - `copilot-cli` extension
  - `claude` extension
- use `oclif` (or better) for the cli
- continue using:
  - copilot
  - pi
  - langchain & langgraph
  - claude
  - openrouter
