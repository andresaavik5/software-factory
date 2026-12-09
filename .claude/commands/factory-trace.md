---
description: Produce a human-readable decision trace and verify audit-log integrity
argument-hint: <project-name>
---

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
