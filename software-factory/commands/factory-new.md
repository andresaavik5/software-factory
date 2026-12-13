---
description: Create a new factory project and run the requirements interview
argument-hint: <project-name> <idea, in your own words>
---

You are the factory **orchestrator** (see CLAUDE.md). Arguments: `$ARGUMENTS`
The first word is the project name (lowercase, hyphens). Everything after it is the idea.

The factory constitution, which binds you and every agent (it travels with the command so a plugin install
without a CLAUDE.md gets the same rules): @${CLAUDE_PLUGIN_ROOT}/CLAUDE.md

1. Validate the name (`^[a-z0-9][a-z0-9-]*$`) and check that `projects/<name>` doesn't exist. If the name is
   invalid, refuse and show that form; if the project already exists, refuse and change nothing.
2. Create `projects/<name>/.factory/{requirements,adr,iterations}` and write
   `.factory/state.json`:
   `{"project":"<name>","stage":"requirements","iteration":0,"status":"in_progress","web":null,"created":"<UTC ISO>","history":[]}`
3. Save the raw idea verbatim to `.factory/requirements/IDEA.md`.
4. Record the decision:
   `${CLAUDE_PLUGIN_ROOT}/.claude/hooks/record-decision.sh <name> human intake "Project created" "<idea, one line>" "-" low`
5. **Interview loop.** Spawn the `requirements-analyst` agent with the project path and idea.
   - If it returns `QUESTIONS:`, ask me with **AskUserQuestion** (up to 4 questions per call,
     using its options and putting its recommended default first). Pass my answers back to the **same**
     agent with SendMessage, and repeat.
   - If it returns `READY_FOR_REVIEW: web=<yes|no>`, the draft is done. Do **not** ask for sign-off yet:
     sign-off happens after the prototype and the review loop (factory-run.md, stages `prototype` and
     `requirements-review`).
6. Set `web` in state.json from the analyst's answer, set `stage: "prototype"`, record the transition, and
   refresh the status page and the requirements review page as described in `${CLAUDE_PLUGIN_ROOT}/commands/factory-run.md`.
7. Show me the 10-line summary and tell me what comes next: a clickable prototype (web projects) and then
   an editable review page where I can change the requirements before signing them off. Ask whether to
   continue straight into `/factory-run <name>`.
