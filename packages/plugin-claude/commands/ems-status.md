---
description: Show the ems harness pipeline status for a td task.
argument-hint: <td-id>
---

Show the current ems harness pipeline status for the given td task.

Execute this shell command, substituting the user's task id:

```sh
ems status $ARGUMENTS
```

`$ARGUMENTS` is the td-id (e.g. `td-42`). If it is empty, ask the user which
task to inspect before invoking the CLI. Summarize the current phase, status,
and any recorded evidence markers from the output.
