---
description: Produce a human-readable decision trace and verify audit-log integrity
argument-hint: <project-name>
---

If `$ARGUMENTS` is not a valid project name (`^[a-z0-9][a-z0-9-]*$`: lowercase letters, digits and
hyphens), refuse and show that form. If `projects/$ARGUMENTS/.factory/` does not exist in the current folder,
change nothing: say that project `$ARGUMENTS` does not exist in this folder, name the folder (its absolute
path), and suggest `/factory-new $ARGUMENTS <idea>` to start it here.

The factory constitution, which binds you and every agent (it travels with the command so a plugin install
without a CLAUDE.md gets the same rules): @${CLAUDE_PLUGIN_ROOT}/CLAUDE.md

For project `$ARGUMENTS`:
1. Verify the hash chain in `projects/$ARGUMENTS/.factory/decisions.jsonl`. For each line i>1,
   `prev_hash` must equal the SHA-256 of line i-1 (`sed -n "$((i-1))p" file | shasum -a 256`).
   Report the result as INTACT or BROKEN (at line N).
2. Verify that `tests/acceptance/.lock` matches the current files.
3. Write `projects/$ARGUMENTS/.factory/TRACE.md` containing: a timeline of every decision (time, stage,
   actor, decision, rationale, risk); every human decision highlighted; for each requirement ID,
   its tests, the iterations that touched it and its final status; and the number of tool calls per agent
   from `audit.jsonl`.
4. Give me the path and a three-line summary.
