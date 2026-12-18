---
description: Create a new factory project and run the requirements interview
argument-hint: <project-name> <idea, in your own words>
allowed-tools: Bash(bash *guard-check.sh*)
---

You are the factory **orchestrator** (see CLAUDE.md). Arguments: `$ARGUMENTS`
The first word is the project name (lowercase, hyphens). Everything after it is the idea.

**Guard check (SEC-008).** The factory's safety guard must be running before anything is written. Its result:

!`bash "${CLAUDE_PLUGIN_ROOT}/.claude/hooks/guard-check.sh"`

If the line above does not say the check passed, stop now: create and write nothing, and tell me what it says.

The factory constitution, which binds you and every agent (it travels with the command so a plugin install
without a CLAUDE.md gets the same rules): @${CLAUDE_PLUGIN_ROOT}/CLAUDE.md

1. Validate the name (`^[a-z0-9][a-z0-9-]*$`) and check that `projects/<name>` doesn't exist. If the name is
   invalid, refuse and show that form; if the project already exists, refuse and change nothing. The names
   `con`, `prn`, `aux`, `nul`, `com1`–`com9` and `lpt1`–`lpt9` are reserved on Windows (a folder with such a
   name cannot be opened there), so refuse them on every platform and ask for another name.
2. Create `projects/<name>/.factory/{requirements,adr,iterations}` and write
   `.factory/state.json`:
   `{"project":"<name>","stage":"requirements","iteration":0,"status":"in_progress","web":null,"created":"<UTC ISO>","history":[]}`
3. Save the raw idea verbatim to `.factory/requirements/IDEA.md`.
4. Record the decision:
   `${CLAUDE_PLUGIN_ROOT}/.claude/hooks/record-decision.sh <name> human intake "Project created" "<idea, one line>" "-" low`
5. **Interview loop.** Spawn the `requirements-analyst` agent with the project path and idea.
   - If it returns `QUESTIONS:` (decision cards, only for points with no safe default), show the cards and ask
     me with **one AskUserQuestion** call (up to 4 questions, its recommended default first). Pass my answers back to the **same**
     agent with SendMessage, and repeat.
   - If it returns `READY_FOR_REVIEW: web=<yes|no>`, the draft is done. Do **not** ask for sign-off yet:
     sign-off happens after the prototype and the review loop (factory-run.md, stages `prototype` and
     `requirements-review`).
6. Set `web` in state.json from the analyst's answer, set `stage: "prototype"`, record the transition, and
   refresh the status page and the requirements review page as described in `${CLAUDE_PLUGIN_ROOT}/commands/factory-run.md`.
7. If this folder was not a factory workspace before this command, the plugin's session hooks start working
   here only from the next session: show me the summary and tell me to run `/factory-run <name>` in a new
   session. Otherwise do not ask: continue straight into `/factory-run <name>`, which builds the prototype (web
   projects) and then shows me one sign-off card with the summary, the defaults decided for me and the run
   mandate.
