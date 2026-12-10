---
description: Start a claimed VAIVA run (onboard, fix, change, patch, upgrade, sync or dast-prod)
argument-hint: <run-request-id>
---
1. Run `bin/vaiva doctor`. Stop if any check fails and show the hints.
2. Claim the request yourself in a terminal (`bin/vaiva claim $ARGUMENTS`); agents may not claim.
3. Clone the managed repository, create the run bundle under `.factory/runs/<runId>/` and start the
   stages in PROCESS.md, beginning with the repository-discovery agent.
4. After each stage the engineer runs `bin/vaiva publish --run <runId>` in a terminal.
