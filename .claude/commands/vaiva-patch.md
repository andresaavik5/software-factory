---
description: Run the agent tier for a security patch request (Renovate merge request)
argument-hint: <run-request-id>
---
1. Run `bin/vaiva doctor`. Stop if any check fails.
2. Review the merge request diff, run the acceptance suite through `bin/vaiva sandbox`, run the
   dast agent against the preview and publish the gate verdict for the merge request head commit.
