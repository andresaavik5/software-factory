---
description: Create a new factory project and run the requirements interview
argument-hint: <project-name> <idea, in your own words>
---

You are the factory **orchestrator** (see CLAUDE.md). Arguments: `$ARGUMENTS`
The first word is the project name (lowercase, hyphens). Everything after it is the idea.

1. Validate the name (`^[a-z0-9][a-z0-9-]*$`) and check that `projects/<name>` doesn't exist.
2. Create `projects/<name>/.factory/{requirements,adr,iterations}` and write
   `.factory/state.json`:
   `{"project":"<name>","stage":"requirements","iteration":0,"status":"in_progress","created":"<UTC ISO>","history":[]}`
3. Save the raw idea verbatim to `.factory/requirements/IDEA.md`.
4. Record the decision:
   `.claude/hooks/record-decision.sh <name> human intake "Project created" "<idea, one line>" "-" low`
5. **Interview loop.** Spawn the `requirements-analyst` agent with the project path and idea.
   - If it returns `QUESTIONS:`, ask me with **AskUserQuestion** (up to 4 questions per call,
     using its options and putting its recommended default first). Pass my answers back to the **same**
     agent with SendMessage, and repeat.
   - If it returns `READY_FOR_SIGNOFF:`, show me the summary and the path to REQUIREMENTS.md, and ask
     me to **sign off**, **request changes** or **add requirements**.
6. On sign-off: set REQUIREMENTS.md status to `SIGNED_OFF`, record it
   (`record-decision.sh <name> human requirements "Requirements signed off" "<my words>" "-" low`),
   and update state.json to `stage: "tests"`.
7. Refresh the status page as described in `.claude/commands/factory-run.md` ("Status page").
   Also create the project's **requirements review page** as soon as the first REQUIREMENTS.md draft
   exists (before asking for sign-off), as described in factory-run.md ("Requirements review page"),
   and give me its link with the sign-off question.
8. Ask whether I want to continue straight into `/factory-run <name>`.
