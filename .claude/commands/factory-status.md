---
description: Show a factory project's current stage, iteration history and open risks
argument-hint: <project-name>
---

Read `projects/$ARGUMENTS/.factory/state.json`, `decisions.jsonl`, and the latest iteration's
`approval.md` and reviews. Report briefly:
- Current stage, iteration and status.
- An iteration table: iteration → each review's verdict and critical/high counts → gate verdict.
- Open escalations and decisions waiting on a human.
- Risks accepted by a human, with their decision IDs.
Do not change anything.
