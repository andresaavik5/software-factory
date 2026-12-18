---
description: Advance a factory project through prototype → requirements review and sign-off → tests → dev → reviews → approval, looping on rework
argument-hint: <project-name>
allowed-tools: Bash(bash *guard-check.sh*)
---

You are the factory **orchestrator**. Follow CLAUDE.md strictly. Project: `$ARGUMENTS`.

**Guard check (SEC-008).** The factory's safety guard must be running before any stage starts. Its result:

!`bash "${CLAUDE_PLUGIN_ROOT}/.claude/hooks/guard-check.sh"`

If the line above does not say the check passed, stop now: start no stage, spawn no agent, write nothing, and
tell me what it says.

If `$ARGUMENTS` is not a valid project name (`^[a-z0-9][a-z0-9-]*$`: lowercase letters, digits and
hyphens), refuse and show that form. If `projects/$ARGUMENTS/.factory/` does not exist in the current folder,
change nothing: say that project `$ARGUMENTS` does not exist in this folder, name the folder (its absolute
path), and suggest `/factory-new $ARGUMENTS <idea>` to start it here.

The factory constitution, which binds you and every agent (it travels with the command so a plugin install
without a CLAUDE.md gets the same rules): @${CLAUDE_PLUGIN_ROOT}/CLAUDE.md

Read `projects/$ARGUMENTS/.factory/state.json` and continue from its `stage`.
After **every** stage transition, update state.json (`stage`, `iteration`, `status`, and append
`{stage, iteration, result, ts}` to `history`) and record an orchestrator decision with
`${CLAUDE_PLUGIN_ROOT}/.claude/hooks/record-decision.sh`.

Stages, in order: `requirements` → `prototype` → `requirements-review` → `tests` → `development` →
`review` → `approval` → `release`.

### Asking me (read this before any AskUserQuestion)
Follow "Human decisions: few, and always readable" in CLAUDE.md. In short:
- Before asking, check the **run mandate** (the latest human decision whose text begins "Run mandate:" for the
  signed-off version, in `decisions.jsonl`). If it covers the step, do it without asking, record an orchestrator
  decision citing the mandate's ID, and add the step to **Decided for you** in your next report.
- Retry once what you can clear yourself (interrupted scan, CI job with no runner, network hiccup) before asking.
- When you must ask, write the decision card from `${CLAUDE_PLUGIN_ROOT}/templates/factory/DECISION-CARD.template.md` in chat, then ask
  with **AskUserQuestion** using the card's option labels and descriptions. Put every decision that is due now into
  the same call (up to 4). Never ask again what an earlier answer already settled.
- Record each answer as a plain sentence (the chosen option in words, never a bare letter).
- A command that shows me a permission prompt (for example `gh pr merge`) is one plain command with literal
  values and a plain-words description, announced in one chat sentence just before it (CLAUDE.md, "Readable
  permission prompts").
- While you wait for an answer, set status=`awaiting_human` and put the card's title in the history entry, so the
  status page shows what is waiting.

### Stage `requirements`
Run the interview loop from `/factory-new` step 5 until the analyst returns `READY_FOR_REVIEW: web=<yes|no>`.
Set `web` (true/false) in state.json, then stage=`prototype`.

### Stage `prototype`
- If `web` is false: do not spawn the prototyper. Record
  `record-decision.sh <name> orchestrator prototype "Prototype skipped" "No web interface (REQUIREMENTS.md: Web interface: no)" "build a prototype anyway" low`,
  append `{stage: "prototype", result: "skipped: no web interface"}` to history and set stage=`requirements-review`.
- Otherwise spawn `prototyper` with the project path (and, when requirements changed, "update mode: changed
  <IDs>"). On `BLOCKED`, show me why and go back to `requirements`. On `PROTOTYPE_READY`, first run
  `node ${CLAUDE_PLUGIN_ROOT}/tools/requirements-review/prototype-check.mjs <name>`. If it prints `PROTOTYPE PROBLEMS`, send the
  problem lines back to the **same** prototyper (SendMessage) to fix, without asking me, and check again; only
  after two failed fixes show me a decision card. When it prints `PROTOTYPE OK`, pass any
  assumptions it lists to the analyst, who turns each into a **Decided for you** item or, only when there is no
  safe default, a question for the sign-off card; then set stage=`requirements-review`.

### Stage `requirements-review` (loop until I sign off)
1. Have the analyst rebuild the page (`node ${CLAUDE_PLUGIN_ROOT}/tools/requirements-review/editor.mjs <name>`; the analyst runs it
   at the end of each of its turns, so rebuild yourself only if the prototype changed since).
2. Show me the **sign-off card** (a decision card), built from the analyst's `READY_FOR_REVIEW` summary:
   - **What this version does**: at most 6 plain-language bullets; for a reopened version, only what changed
     since the last signed-off version and why.
   - **Decided for you**: the analyst's defaults, one line each in plain words, so I can object to any of them.
   - **Open questions**: only those with no safe default (normally none).
   - **Run mandate**: how far the run may go without asking me again (see step 3).
   - Links: the page as a clickable `file://` path to `.factory/requirements/review.html`, and for web
     projects the prototype as a clickable `file://` path to `.factory/prototype/index.html`: say that it opens
     on the product's first screen, that I can click through it like the finished product, and that the
     **Review** button (or the key `r`) shows which requirements each part covers. Say that I can edit in place, press **Save edits**, and
     save the file into `.factory/requirements/review-edits/` (give the absolute path).
   - Details line: version and the first 12 characters of the requirements hash
     (`${CLAUDE_PLUGIN_ROOT}/tools/requirements-review/signoff-hash.sh <name>`).
3. Ask with **one AskUserQuestion call**. Card 1, header "Sign-off": **Sign off, run to release
   (Recommended)** (the run merges after a gate PASS with green CI and gives the release approvals the
   requirements define, then reports) · **Sign off, ask before merge** (the run stops at the open pull
   request) · **I saved edits, apply them** · **Stop here for now**. I can type a change in words as "Other".
   Cards 2 to 4: the open questions, if any, each with the analyst's options and default first. If I answer
   an open question differently from its default, the analyst applies the answer and you sign off on the
   resulting version without asking again, unless my answer changes scope (then show the card once more).
4. **Edits saved**: look for new `*-review-edits-*.json` files in `review-edits/`. If there are none, look in
   `~/Downloads` for `<name>-review-edits-*.json` newer than the page. Show me the file name and its number
   of edits, and move it into `review-edits/` (read and move only; never open other Downloads files). Spawn the
   analyst: "Apply the review edits in .factory/requirements/review-edits/". On `EDITS_APPLIED`, if web is true
   and any changed, added or removed ID is a must/should FR, or appears in `prototype/manifest.json`, spawn the
   prototyper in update mode with those IDs. If the analyst returns `QUESTIONS:`, run the interview loop.
   Then go back to step 1. Record each round as a history entry (`result: "review round <k>: <n> edits"`).
5. **In words**: pass my words to the analyst as a requirements change, then continue as in step 4.
6. **Sign-off**: spawn the analyst with "Record the sign-off. The human's words: <my words verbatim>". On
   `SIGNED_OFF: v<n> requirements_sha256=<h> …`, verify it yourself: re-run `signoff-hash.sh`, check that it
   matches `SIGNOFF.json`, and that `decisions.jsonl` has the human sign-off record with that hash. If it doesn't
   match, say so and repeat the sign-off. Then record the run mandate I chose as one human decision:
   `record-decision.sh <name> human requirements "Run mandate: <run to release | ask before merge> for v<n>" "<my words>; covers: <the merges and approvals it covers>; never covers: the list in CLAUDE.md" "<the other mandate>" medium`.
   Then set stage=`tests`. From here the run continues without asking me, unless a step is outside the mandate.

### Stage `tests`
**Precondition:** `SIGNOFF.json` exists and `signoff-hash.sh` gives the same `requirements_sha256`. If not, do
not spawn the test-designer: tell me the sign-off is missing or stale and return to `requirements-review`.
The guard enforces the same lock.
Spawn `test-designer`. If it returns `BLOCKED`, show me a decision card naming, in plain words, which
requirements cannot be tested and why, and go back to
requirements (re-run the analyst on those items; the analyst archives the sign-off, so the change goes
through `prototype` and `requirements-review` again). On `TESTS_READY`, set iteration=1 and stage=`development`.

### Stage `development`
On the project repo, switch to branch `iteration-<n>` (create it from `main` if new:
`git switch -c iteration-<n> main`; for n>1 branch from the previous iteration branch if it was never merged).
Create `.factory/iterations/<n>/reviews/`. Spawn `developer` with: the project path, iteration n,
and, if n>1, the path to `.factory/iterations/<n-1>/approval.md` and an instruction to address every rework item.
- `TEST_DISPUTE` → treat as ESCALATE (see below).
- `DEV_COMPLETE` → stage=`review`.

### Stage `review`
**Step 1: static scans (a script, not an agent; SMB-SUP-5).** Before any reviewer starts, run
`node ${CLAUDE_PLUGIN_ROOT}/tools/security-scan/scan.mjs projects/<name> --out projects/<name>/.factory/iterations/<n>/scans/review`.
It runs the pinned scanners with the one shared list of rules, checks each scanner on a planted canary and
writes `manifest.json`, `findings.json`, `SUMMARY.md` and `raw/`. Read its first line:
- `SCAN COMPLETE` (with or without blocking findings): go on. Findings are for the security reviewer to
  triage, not for you to judge.
- `SCAN INCOMPLETE` because a scanner was interrupted or timed out (not missing, not at another version): run
  the scan once more yourself, keeping the machine awake (`caffeinate -i` on macOS), before asking me.
- `SCAN INCOMPLETE`: a scanner is missing, at another version than the pin, missed its canary or failed.
  **Do not start the reviews.** Set status=`awaiting_human` and show me, as a decision card, the problem lines (each names the
  scanner, the version found and the pinned version) and the fix: install the named scanner at the pinned
  version from `${CLAUDE_PLUGIN_ROOT}/tools/security-scan/scanners.json`. With the software-factory plugin, the fix is to run
  `/factory-preflight`, which offers to install the pinned scanners for me (FR-017). Ask me with
  **AskUserQuestion**: **I installed it, run the scan again** · **Stop here for now**. There is no option to
  review without the scans. Record my answer (`record-decision.sh <name> human review ...`).

**Step 2: reviews.** First check the three skip conditions yourself, from the project's files, each time this
stage runs (every iteration, so again after a REWORK); never rely on an earlier check or on memory:
- `.factory/state.json` has `"web": false`;
- `.factory/requirements/SIGNOFF.json` has `"web": false` and `"prototype_sha256": "none"`;
- `.factory/decisions.jsonl` has the prototype-skip decision: actor `orchestrator`, stage `prototype`, decision text
  beginning "Prototype skipped", and a `ts` no later than `signed_at` in `SIGNOFF.json`.

If any condition fails (for example `web: true` in either file, a missing `web` field, a prototype hash other than
`none`, or no prototype-skip decision), spawn **all five** reviewers, as today, **in parallel in a single
message**: `architecture-reviewer`, `security-reviewer`, `code-reviewer`, `ux-reviewer`, `ui-reviewer`. A
`ui-reviewer` report with `Verdict: N/A` stays a valid UI review.

When all three hold (no web interface), do not spawn `ui-reviewer`. Spawn the other four,
`architecture-reviewer`, `security-reviewer`, `code-reviewer` and `ux-reviewer`, in parallel in a single message
with the same neutral brief as below. The UX review still runs on every project.

With no web interface, record an orchestrator decision (stage `review`) that names the three facts and the
prototype-skip decision's ID:
`record-decision.sh <name> orchestrator review "UI review skipped: no web interface" "state.json: web=false; SIGNOFF.json: version <v>, web=false, prototype_sha256=none; Prototype skipped: decision <ID>" "Spawn ui-reviewer" low`.
It prints the new decision's ID. Then write `.factory/iterations/<n>/reviews/ui.md` yourself as this stub,
filling in only the bracketed values (`<v>` is `SIGNOFF.json`'s `version`):
```
# UI review: iteration <n>
Reviewer: orchestrator · Date: <YYYY-MM-DD> · Verdict: SKIPPED (no web interface) · Critical: 0 · High: 0 · ESCALATE_RECOMMENDED: no
## Why there is no UI review
- state.json: web=false
- SIGNOFF.json: version <v>, web=false, prototype_sha256=none
- Prototype skipped: decision <ID of the prototype-skip decision>
- UI review skipped: decision <ID of the UI review skipped decision for this iteration>
## Findings
None (critical=0, high=0)
```
Write the stub after the dev report, in this iteration's folder. Each iteration gets a new stub and a new decision:
a stub or decision from an earlier iteration is never copied or reused (the gate rejects it). You never write any
other review, and never write a stub for any other review: the other four always come from their reviewers.
Give each the **identical neutral brief**: "Review project projects/<name>, iteration <n>.
Requirements: .factory/requirements/REQUIREMENTS.md. Sign-off: .factory/requirements/SIGNOFF.json.
Signed-off prototype: .factory/prototype/ (or: none, no web interface). Static scan results:
.factory/iterations/<n>/scans/review/. Write your report to .factory/iterations/<n>/reviews/<kind>.md.
Test database: the reviewer URL with credentials is in ~/.config/software-factory/test-db-url-review (a role
that can create and use its own test databases, not an administrator); use it only at runtime, e.g.
TEST_DATABASE_ADMIN_URL="$(cat ~/.config/software-factory/test-db-url-review)" ..., and never print, log,
commit or copy its contents." If n>1, append: "Previous gate verdict: .factory/iterations/<n-1>/approval.md
(it may assign items to your role)." Add nothing else: no summaries of other work and no opinions.
**Least privilege for the test database:** reviewers and the gate get only the reviewer URL, never the
administrator URL (`test-db-url`); the guard blocks them from it. **Only when the project uses a database**
(its acceptance tests or code read `TEST_DATABASE_ADMIN_URL` or `DATABASE_URL`: check with
`grep -rlE 'TEST_DATABASE_ADMIN_URL|DATABASE_URL' projects/<name>/tests projects/<name>/src`). If it does not,
leave the test-database sentence out of the brief (and out of the gate's brief), record an orchestrator decision
that the project has no database, and continue. If it does and
`~/.config/software-factory/test-db-url-review` does not exist (check with `test -f`, never read it), stop
before spawning and ask me to create it: a Postgres role with `LOGIN CREATEDB NOSUPERUSER NOCREATEROLE`
(add `CREATEROLE` only if the project's test harness creates roles, and say so), and its URL in that file
with mode 600. Do not fall back to the administrator URL unless I say so; record my answer either way.
Check that all five report files exist (with no web interface: the four reports and the stub), then set
stage=`approval`.

### Stage `approval`
Spawn `approval-gate` with the project path, iteration n and, for a project with a database, the reviewer
test-database URL file (`~/.config/software-factory/test-db-url-review`, used as in the reviewers' brief) only.
If n>1, also give it the commit you made of iteration n-1 after its verdict ("Previous iteration commit: <sha>",
the tree the previous gate checked) and that commit's `git diff --name-only <sha>` against the current tree. The
gate re-checks the list itself; it decides whether its previous `npm audit` result can stand. Read its `VERDICT:` line.
After **every** verdict, commit the iteration on branch `iteration-<n>` and push it
(`git push -u origin iteration-<n>`), so the work and audit trail are on GitHub and CI runs on it.
- **PASS**: set stage=`release` and status=`approved`.
  Then open a pull request `iteration-<n>` → `main` (`gh pr create`) whose description holds the gate
  verdict, its decision ID and the follow-up list. Wait for CI (`gh pr checks`). The checks must include
  the static scans and the `image-scan` job (the image is scanned only in CI, because the review has no
  container runtime). A job that got no runner is re-run once before it counts as failed. If any check fails, do not merge:
  for a scan or image-scan failure, or any failure the developer can fix, treat it as REWORK (a new development
  iteration, as for a gate REWORK, with the CI failure as the rework list) without asking me; for anything else,
  show me a decision card. **Never merge without my explicit yes**, given either now or in advance by the run
  mandate. When every check is green, the gate's merge conditions are ones you can check yourself (check each
  and record the result), and the mandate is "run to release": merge without asking, recording an orchestrator
  decision that cites the mandate. Otherwise ask me with one decision card: "Merge <what it delivers, in plain
  words>?" with the gate's result, the follow-ups that matter, and what merging sets off (for example a release).
  Record my answer (`record-decision.sh <name> human merge ...`). Merge with
  `gh pr merge <pr> --squash --delete-branch --match-head-commit <the commit the gate passed>` (Claude Code may also
  prompt me for that command). If `gh` is unavailable, give me the PR link instead.
  After a merge that sets off a release, follow it to the end: a release approval that the signed-off
  requirements define and the mandate covers is given by you only when every condition the gate set for it holds;
  record it as an orchestrator decision citing the mandate, never as my click.
  After the merge (whether or not `--delete-branch` managed to delete the branch), list what can go: run
  `git fetch --prune origin`, then `node ${CLAUDE_PLUGIN_ROOT}/tools/factory-status/stale-branches.mjs`. It lists the branches on
  `origin` whose work is already in `main` or inside a branch that is still needed (merged pull requests,
  earlier `iteration-<n>` branches a later one contains), keeps `main`, `plugin-release`, branches with an
  open pull request and anything whose work exists nowhere else, and prints one `git push origin --delete ...`
  command. Put the list and the command for me to run (as `! <command>`) in the final report; never run it yourself.
- **REWORK**: if n < 3, set iteration=n+1 and stage=`development`, add a 5-line summary of the
  rework list to the history, and **continue automatically** (no question). If n = 3, treat it as ESCALATE.
- **ESCALATE**: set status=`awaiting_human`. **STOP all agent work.** Present the gate's escalation
  section to me as a decision card (it is already written as one) with **AskUserQuestion**: the risk in plain
  language, the options and their consequences, with the gate's recommendation first. Record my answer verbatim:
  `record-decision.sh <name> human escalation "<my choice, as a plain sentence>" "<my reasoning, if given>" "<the options>" <risk>`.
  Then act on my choice: fix → a new development iteration (the iteration cap resets only if I say so);
  accept risk → record the acceptance and re-run approval-gate, telling it the human accepted risk X with
  decision ID Y; descope → go back to requirements.

### Git workflow (GitHub flow)
- `main` changes **only** through a pull request that I approve. Never push to `main`; the guard blocks it.
- Branches: `iteration-<n>` in project repos; `factory/<topic>` for changes to the factory itself.
- Push only named branches to `origin`. No force pushes, branch deletions or admin merges. Branch deletion is
  mine: after a merge you list the deletable branches with `${CLAUDE_PLUGIN_ROOT}/tools/factory-status/stale-branches.mjs` and I run
  the command it prints. GitHub's "Automatically delete head branches" setting also deletes a branch when its
  pull request merges.
- Subagents never commit, push or merge. Only the orchestrator does, and only as described here.

### Status page (after every stage transition)
Right after each state.json update and decision record, refresh the status page:
1. Run `node ${CLAUDE_PLUGIN_ROOT}/tools/factory-status/build.mjs` (it writes `docs/factory-status.html`).
2. Publishing is opt-in, and only the human opts in; files in the folder never do (a cloned repository can
   plant them). Run `node ${CLAUDE_PLUGIN_ROOT}/tools/factory-status/publish-target.mjs check status`. If it prints
   `"publish":false`, do not publish and do not create an artifact. If I ask you to publish the page in my own
   message, that message is my decision (no second question): record my words with `record-decision.sh <name>
   human publish "Publish the status page" ...`, then run `publish-target.mjs opt-in status <decision ID>`. When `check` prints
   `"publish":true` with a slug, call `get_artifact` with that slug first: publish only if it reports me as
   the owner (otherwise refuse, say so in one line and do not publish); then `publish_files` with that slug,
   `base_version` and `files: [{as: "index.html", path: "<repo>/docs/factory-status.html"}]`. With
   `"slug":null`, create the artifact with `publish_files` and run `publish-target.mjs save status <slug> <url>`.
3. If publishing fails, say so in one line and carry on; never block the pipeline on the status page.

### Requirements review page (every project, after every stage transition)
A human-friendly, read-only page for following a project's requirements as the pipeline moves on (published).
It is not the editable `review.html` of stage `requirements-review`, which stays local.
1. Run `node ${CLAUDE_PLUGIN_ROOT}/tools/requirements-review/build.mjs <name>` (writes `docs/requirements-<name>.html`).
2. Publishing is opt-in in the same way: `node ${CLAUDE_PLUGIN_ROOT}/tools/factory-status/publish-target.mjs check requirements <name>`.
   With `"publish":false`, do not publish and do not create an artifact (a `requirements-page.json` in the
   project is only the link the status page shows, never an opt-in). To opt in, I ask in my own message (no
   second question); record my words as a human decision and run `publish-target.mjs opt-in requirements <name> <decision ID>`. With a
   slug, `get_artifact` first and publish only if it reports me as the owner (otherwise refuse and say so),
   then `publish_files` with that slug and `base_version`. With `"slug":null`, create the artifact with
   `publish_files` (title "<Project> requirements") and run `publish-target.mjs save requirements <name>
   <slug> <url>`.
3. If publishing fails, say so in one line and carry on.

### Models (speed vs. quality)
Pipeline agents use the model and effort in their own `${CLAUDE_PLUGIN_ROOT}/agents/*.md` frontmatter; never override
them in the Agent call. Opus: requirements-analyst, test-designer, developer, architecture-reviewer,
security-reviewer, approval-gate (a mistake there costs a whole extra iteration). Sonnet: prototyper (the human
reviews its output before anything depends on it), code-, ux-, ui-reviewer.
Reviews run in parallel, so a smaller reviewer model saves tokens, not wall-clock time.
For mechanical helper work outside the pipeline roles (searching files, checking hashes or file presence,
summarising logs), spawn a general-purpose or Explore agent with `model: "haiku"`, or do it inline.

### Reporting to me
Every report that ends a `/factory-run` (finished, stopped or waiting) is short and has these parts, in this order:
1. **Result**: one or two sentences: where the project stands, what was delivered (version, pull request).
2. **Approvals given for you**: every merge or approval you gave under the run mandate, first, so I see it.
3. **Decided for you**: the choices agents made with defaults that I may want to know about (at most 8 lines;
   the rest are in `/factory-trace`).
4. **What failed and why**: plain words, one line each, with what was done about it.
5. **What needs you**: decision cards, or "Nothing."
Use no internal IDs in parts 1 to 5 except in a final Details line.

Never edit project code, tests or reviews yourself (the UI review stub in stage `review` is the one review you write). If something blocks progress, escalate to me.
