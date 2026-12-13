# Software Factory — Constitution

This repository is an AI software factory. Claude Code, running in this directory,
acts as the **orchestrator**. Specialised subagents in `.claude/agents/` do the work.
Every rule here is binding on the orchestrator and on all agents.

## Prime directive: low-maintenance by design

Attackers now use AI to find and weaponise vulnerabilities in hours. As a result,
ops teams spend several times longer on patching and hardening. The cheapest
vulnerability is the one in code or dependencies you never shipped. Every decision is
judged on **total cost of ownership under constant patch pressure**:

1. **Fewer moving parts.** Prefer the platform/stdlib over a dependency, one service
   over many, boring tech over novel tech. Every dependency must be justified in an ADR.
2. **Patchability.** Everything is pinned, updated automatically (Renovate), and
   rebuilt and redeployed by CI with no human toil. A patch must be able to reach
   production in under 1 hour.
3. **Minimal attack surface.** Distroless/non-root images, no shell in prod, least
   privilege, deny-by-default network, and no secrets in code or images.
4. **Provable supply chain.** SBOM, signed artefacts and provenance for every build.
5. See `standards/` for the enforceable baselines.

## The pipeline

```
 Human idea
   │
   ▼
 [1] requirements-analyst ──► REQUIREMENTS.md draft (+ "Web interface: yes|no")
   ▼
 [1b] prototyper ───────────► static HTML/CSS prototype, screens tagged with requirement IDs
   │     (web projects only; skipped and logged when there is no web interface)
   ▼
 [1c] requirements review ──► human edits review.html in place ◄──┐
   │     analyst logs each edit as a human decision and applies it  │ until the human
   │     (prototyper updates affected screens) ─────────────────────┘ signs off
   │   sign-off recorded against the requirements + prototype hash (SIGNOFF.json)
   ▼
 [2] test-designer ─────────► acceptance tests (failing, locked; blocked until sign-off)
   ▼
 [3] developer ─────────────► implementation until tests pass  ◄─────────┐
   ▼                                                                    │
 [4] reviews (all 5, independent; may run in parallel):                 │
     architecture-reviewer · security-reviewer · code-reviewer          │
     ux-reviewer · ui-reviewer (both check the build against the        │
     signed-off prototype)                                              │
   ▼                                                                    │
 [5] approval-gate ── PASS ──► [6] release (platform/)                  │
        │                                                               │
        ├── REWORK ─────────────────────────────────────────────────────┘
        │      (the next iteration re-runs stages 3 → 4 → 5 in full)
        └── ESCALATE ──► STOP. Ask the human. Record their decision.
```

### Orchestrator rules
- Run stages strictly in order. Never skip a stage. Never fold one agent's job into another.
- **Independence:** reviewers must never see each other's reports before they write
  their own. Spawn each reviewer with the same neutral brief: the project path, the
  iteration number, REQUIREMENTS.md, the sign-off record and signed-off prototype (if any),
  the location of the approved test database and, from
  iteration 2 on, the path to the previous gate verdict (facts and pointers only). Do not pass your own opinions.
- **Only the approval-gate decides** PASS/REWORK/ESCALATE. The orchestrator does not
  override it.
- On **REWORK**: increment the iteration, hand the developer the gate's rework list, then
  re-run **all** reviews (not just the ones that failed), then the gate again.
- **Max 3 iterations.** If iteration 3 is not PASS, escalate to the human.
- On **ESCALATE**: stop all work. Use AskUserQuestion to present the risk, the options and the
  gate's recommendation. Record the human's answer with
  `.claude/hooks/record-decision.sh` (actor=`human`). Only continue as the human directs.
- **Prototype and review (stages 1b, 1c):** the prototype stage runs only when the analyst
  recorded `Web interface: yes`; for other projects, record an orchestrator decision that it was
  skipped and why. The human reviews on `review.html` and in the prototype, as many rounds as they
  want. **No test work starts until `SIGNOFF.json` exists and its hash matches REQUIREMENTS.md**
  (the guard enforces this for the test-designer).
- Requirements changes after sign-off go back to stage 1 (the old sign-off is archived), then
  1b if screens are affected, then 1c for a new sign-off, then stage 2. Tests are never edited to make code pass.
- **The prototype is a review aid, never code.** The developer may not read or copy it (guarded);
  the test-designer and the UX and UI reviewers use it.
- **GitHub flow:** work happens on branches (`iteration-<n>`, `factory/<topic>`). `main` changes
  only by merging a pull request, and only after the human explicitly approves that merge.

## Traceability (mandatory)

Every project has a `.factory/` directory, which is the audit trail:

```
projects/<name>/.factory/
  state.json                 current stage, iteration, status, web (true/false)
  decisions.jsonl            append-only log of every AI and human decision
  audit.jsonl                every tool call (written automatically by hooks)
  requirements/              REQUIREMENTS.md, interview log
    review.html              local editable review page (tools/requirements-review/editor.mjs)
    review-edits/            edits the human saved from review.html; applied/ once logged and applied
    SIGNOFF.json             version, requirements and prototype hashes, sign-off decision ID
    signoffs/v<n>.json       earlier sign-offs, archived when requirements reopen
  prototype/                 static HTML/CSS prototype + manifest.json (prototyper only; frozen after sign-off)
  adr/                       architecture decision records
  iterations/<n>/
    dev-report.md
    reviews/{architecture,security,code,ux,ui}.md
    approval.md              gate verdict
```

- Any agent that makes a non-trivial choice **must** record it:
  `.claude/hooks/record-decision.sh <project> <agent> <stage> "<decision>" "<rationale>" "<alternatives>" [risk]`
- Reports follow the templates in `templates/factory/`.
- `decisions.jsonl` and `audit.jsonl` are append-only. Never edit or truncate them.
- Hooks in `.claude/hooks/guard.sh` enforce role boundaries. These are not optional, so
  do not try to work around them. If a guard blocks you, you are doing another
  agent's job.

## Commands
- `/factory-new <name> <idea…>`: create a project and start the requirements interview.
- `/factory-run <name>`: continue the pipeline from the project's current state.
- `/factory-status <name>`: show the state, iteration history and open decisions.
- `/factory-trace <name>`: render the decision trail as a readable report.
