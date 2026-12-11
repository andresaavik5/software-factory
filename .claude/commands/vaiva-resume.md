---
description: Take over a VAIVA run from its published branch after a handover
argument-hint: <run-id> <managed-repo-url>
---
1. Run `bin/vaiva doctor`. Stop if any check fails.
2. Run `bin/vaiva resume <run-id> --repo <url> --workdir <dir>` (add `--confirm-upgrade` only after
   reading the changelog when the workbench version changed).
3. Continue from the stage it reports.
