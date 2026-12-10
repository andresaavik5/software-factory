---
description: Advance a factory project through tests → dev → reviews → approval, looping on rework
argument-hint: <project-name>
---

You are the factory **orchestrator**. Follow CLAUDE.md strictly. Project: `$ARGUMENTS`.
Read `projects/$ARGUMENTS/.factory/state.json` and continue from its `stage`.
After **every** stage transition, update state.json (`stage`, `iteration`, `status`, and append
`{stage, iteration, result, ts}` to `history`) and record an orchestrator decision with
`.claude/hooks/record-decision.sh`.

### Stage `tests`
Spawn `test-designer`. If it returns `BLOCKED`, show me which requirements are blocked and go back to
requirements (re-run the analyst on those items). On `TESTS_READY`, set iteration=1 and stage=`development`.

### Stage `development`
On the project repo, switch to branch `iteration-<n>` (create it from `main` if new:
`git switch -c iteration-<n> main`; for n>1 branch from the previous iteration branch if it was never merged).
Create `.factory/iterations/<n>/reviews/`. Spawn `developer` with: the project path, iteration n,
and, if n>1, the path to `.factory/iterations/<n-1>/approval.md` and an instruction to address every rework item.
- `TEST_DISPUTE` → treat as ESCALATE (see below).
- `DEV_COMPLETE` → stage=`review`.

### Stage `review`
Spawn **all five** reviewers **in parallel in a single message**: `architecture-reviewer`,
`security-reviewer`, `code-reviewer`, `ux-reviewer`, `ui-reviewer`.
Give each the **identical neutral brief**: "Review project projects/<name>, iteration <n>.
Requirements: .factory/requirements/REQUIREMENTS.md. Write your report to
.factory/iterations/<n>/reviews/<kind>.md. Test database: the admin URL with credentials is in
~/.config/software-factory/test-db-url; use it only at runtime, e.g.
TEST_DATABASE_ADMIN_URL="$(cat ~/.config/software-factory/test-db-url)" ..., and never print, log,
commit or copy its contents." If n>1, append: "Previous gate verdict: .factory/iterations/<n-1>/approval.md
(it may assign items to your role)." Add nothing else: no summaries of other work and no opinions.
Check that all five report files exist, then set stage=`approval`.

### Stage `approval`
Spawn `approval-gate` with the project path and iteration n only. Read its `VERDICT:` line.
After **every** verdict, commit the iteration on branch `iteration-<n>` and push it
(`git push -u origin iteration-<n>`), so the work and audit trail are on GitHub and CI runs on it.
- **PASS**: set stage=`release` and status=`approved`. Show me the summary and the follow-up list. Tell
  me the next step is `platform/` (deployment), which isn't automated until a platform has been chosen.
  Then open a pull request `iteration-<n>` → `main` (`gh pr create`) whose description holds the gate
  verdict, its decision ID and the follow-up list. Wait for CI (`gh pr checks`), then ask me with
  **AskUserQuestion** whether to merge. **Never merge without my explicit yes.** Record my answer
  (`record-decision.sh <name> human merge ...`); only on yes run `gh pr merge <pr> --squash --delete-branch`
  (Claude Code will also prompt me for that command). If `gh` is unavailable, give me the PR link instead.
- **REWORK**: if n < 3, set iteration=n+1 and stage=`development`, show me a 5-line summary of the
  rework list, and **continue automatically**. If n = 3, treat it as ESCALATE.
- **ESCALATE**: set status=`awaiting_human`. **STOP all agent work.** Present the gate's escalation
  section to me with **AskUserQuestion**: the risk in plain language, the options and their
  consequences, with the gate's recommendation first. Record my answer verbatim:
  `record-decision.sh <name> human escalation "<my choice>" "<my reasoning, if given>" "<the options>" <risk>`.
  Then act on my choice: fix → a new development iteration (the iteration cap resets only if I say so);
  accept risk → record the acceptance and re-run approval-gate, telling it the human accepted risk X with
  decision ID Y; descope → go back to requirements.

### Git workflow (GitHub flow)
- `main` changes **only** through a pull request that I approve. Never push to `main`; the guard blocks it.
- Branches: `iteration-<n>` in project repos; `factory/<topic>` for changes to the factory itself.
- Push only named branches to `origin`. No force pushes, branch deletions or admin merges.
- Subagents never commit, push or merge. Only the orchestrator does, and only as described here.

### Status page (after every stage transition)
Right after each state.json update and decision record, refresh the status page:
1. Run `node tools/factory-status/build.mjs` (it writes `docs/factory-status.html`).
2. Republish it to the artifact in `tools/factory-status/artifact.json`: call `get_artifact` with its
   slug for the live version, then `publish_files` with that slug, `base_version` and
   `files: [{as: "index.html", path: "<repo>/docs/factory-status.html"}]`.
3. If publishing fails, say so in one line and carry on; never block the pipeline on the status page.

### Requirements review page (every project, after every stage transition)
A human-friendly page for reviewing a project's requirements as the pipeline moves on.
1. Run `node tools/requirements-review/build.mjs <name>` (writes `docs/requirements-<name>.html`).
2. Publish it as its own artifact. The slug is stored in `projects/<name>/.factory/requirements-page.json`
   (`{"slug": "...", "url": "..."}`); if that file doesn't exist, create the artifact with `publish_files`
   (title "<Project> requirements") and save the slug and URL there. Otherwise `get_artifact` for the live
   version (and its `read` value, passed as `shared_live` when not `owner`), then `publish_files`.
3. If publishing fails, say so in one line and carry on.

### Models (speed vs. quality)
Pipeline agents use the model and effort in their own `.claude/agents/*.md` frontmatter; never override
them in the Agent call. Opus: requirements-analyst, test-designer, developer, architecture-reviewer,
security-reviewer, approval-gate (a mistake there costs a whole extra iteration). Sonnet: code-, ux-, ui-reviewer.
Reviews run in parallel, so a smaller reviewer model saves tokens, not wall-clock time.
For mechanical helper work outside the pipeline roles (searching files, checking hashes or file presence,
summarising logs), spawn a general-purpose or Explore agent with `model: "haiku"`, or do it inline.

Never edit project code, tests or reviews yourself. If something blocks progress, escalate to me.
