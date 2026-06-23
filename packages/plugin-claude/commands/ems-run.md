---
description: Run the ems harness pipeline for a td task.
argument-hint: <td-id>
---

Run the ems agent harness on the given td task.

Execute this shell command, substituting the user's task id:

```sh
ems run $ARGUMENTS
```

`$ARGUMENTS` is the td-id (e.g. `td-42`). If it is empty, ask the user which
task to run before invoking the CLI. Report the harness output back verbatim.
