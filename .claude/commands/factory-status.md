---
description: Show a factory project's current stage, iteration history and open risks
argument-hint: <project-name>
---

Read `projects/$ARGUMENTS/.factory/state.json`, `decisions.jsonl`, `requirements/SIGNOFF.json`, and the
latest iteration's `approval.md` and reviews. Report briefly:
- Current stage (`requirements` → `prototype` → `requirements-review` → `tests` → `development` → `review` →
  `approval` → `release`), iteration and status, and whether the project has a web interface (`web`).
- Prototype: number of screens from `prototype/manifest.json`, or "skipped (no web interface)" with its decision ID.
- Requirements review: the number of review rounds, edits applied (human `requirements-review` decisions) and
  edit files still waiting in `review-edits/` (not in `applied/`).
- Sign-off: version, decision ID, and whether the hashes still match
  (`tools/requirements-review/signoff-hash.sh $ARGUMENTS` against `SIGNOFF.json`). A mismatch means tests are locked
  out until a new sign-off: say so first.
- An iteration table: iteration → each review's verdict and critical/high counts → gate verdict.
- Open escalations and decisions waiting on a human.
- Risks accepted by a human, with their decision IDs.
Do not change anything.
