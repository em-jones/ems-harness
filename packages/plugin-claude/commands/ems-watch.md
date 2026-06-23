---
description: Watch the ems harness pipeline for a td task and stream updates.
argument-hint: <td-id>
---

Watch the ems harness pipeline for the given td task, streaming phase updates
as they happen.

Execute this shell command, substituting the user's task id:

```sh
ems watch $ARGUMENTS
```

`$ARGUMENTS` is the td-id (e.g. `td-42`). If it is empty, ask the user which
task to watch before invoking the CLI. Relay phase transitions and evidence as
they stream until the pipeline reaches a terminal state.
