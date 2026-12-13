---
description: Show a factory project's current stage, iteration history and open risks
argument-hint: <project-name>
---

If `$ARGUMENTS` is not a valid project name (`^[a-z0-9][a-z0-9-]*$`: lowercase letters, digits and
hyphens), refuse and show that form. If `projects/$ARGUMENTS/.factory/` does not exist in the current folder,
change nothing: say that project `$ARGUMENTS` does not exist in this folder, name the folder (its absolute
path), and suggest `/factory-new $ARGUMENTS <idea>` to start it here.

The factory constitution, which binds you and every agent (it travels with the command so a plugin install
without a CLAUDE.md gets the same rules): @${CLAUDE_PLUGIN_ROOT}/CLAUDE.md

Read `projects/$ARGUMENTS/.factory/state.json`, `decisions.jsonl`, `requirements/SIGNOFF.json`, and the
latest iteration's `approval.md` and reviews. Report briefly:
- Current stage (`requirements` → `prototype` → `requirements-review` → `tests` → `development` → `review` →
  `approval` → `release`), iteration and status, and whether the project has a web interface (`web`).
- Prototype: number of screens from `prototype/manifest.json`, or "skipped (no web interface)" with its decision ID.
- Requirements review: the number of review rounds, edits applied (human `requirements-review` decisions) and
  edit files still waiting in `review-edits/` (not in `applied/`).
- Sign-off: version, decision ID, and whether the hashes still match
  (`${CLAUDE_PLUGIN_ROOT}/tools/requirements-review/signoff-hash.sh $ARGUMENTS` against `SIGNOFF.json`). A mismatch means tests are locked
  out until a new sign-off: say so first.
- An iteration table: iteration → each review's verdict and critical/high counts → gate verdict.
- Open escalations and decisions waiting on a human.
- Risks accepted by a human, with their decision IDs.
Do not change anything.
