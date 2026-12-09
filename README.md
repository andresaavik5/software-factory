# Software Factory

An agent pipeline for Claude Code that turns an idea into a tested, reviewed, independently
approved and traceable application. It is optimised for **low long-term patch and hardening cost**.

## Prerequisites
- Claude Code, run from this directory (`cd ~/software-factory && claude`).
- `jq` (present) and **Node.js LTS** (`brew install node@24` or similar). Without Node, generated projects can't run.
- Recommended scanners for the security reviewer: `brew install semgrep gitleaks trivy syft cosign`.
- Git: run `xcode-select --install`, then `git init` here and in each project.

## Use
```
/factory-new citizen-feedback A small app where citizens submit feedback about a service and staff triage it
/factory-run citizen-feedback
/factory-status citizen-feedback
/factory-trace citizen-feedback
```

## Pipeline
| # | Agent | Produces | Can write |
|---|---|---|---|
| 1 | requirements-analyst | REQUIREMENTS.md, interview log (with human sign-off) | `.factory/requirements`, `.factory/adr` |
| 2 | test-designer | Failing acceptance tests + TRACEABILITY.md + hash lock | project except `src/` |
| 3 | developer | Implementation, unit tests, Dockerfile, RUNBOOK, ADRs | project except `tests/acceptance` |
| 4 | architecture / security / code / ux / ui reviewers (in parallel, independent) | One report each | their own report only |
| 5 | approval-gate | PASS / REWORK / ESCALATE | `approval.md` only |
| 6 | platform | Signed release ([platform/README.md](platform/README.md)) | (pending) |

On REWORK, the loop goes back to stage 3 and **all** reviews run again, up to 3 iterations. ESCALATE (or a 4th
iteration) stops the pipeline and asks you in the terminal. Your answer is recorded as a human decision.

## Traceability
- `projects/<p>/.factory/decisions.jsonl`: every AI and human decision, with rationale, alternatives, risk and
  iteration. Each record is hash-chained to the one before it.
- `projects/<p>/.factory/audit.jsonl` and `logs/audit.jsonl`: every tool call, by agent (written by hooks).
- Per-iteration dev report, five reviews and the approval verdict. `/factory-trace` produces a readable TRACE.md.

## Enforcement (not just instructions)
`.claude/hooks/guard.sh` blocks out-of-role writes: the developer can't touch acceptance tests,
reviewers and the gate can't change code, and nobody can rewrite the logs. The acceptance tests are
hash-locked and re-verified by the code reviewer, the approval gate and CI.

## Standards
- [standards/security-maintainability-baseline.md](standards/security-maintainability-baseline.md): rules with IDs that reviewers cite.
- [standards/typescript-stack.md](standards/typescript-stack.md): the default, deliberately small stack.

## Known limits
- Role guards depend on Claude Code providing `agent_type` to hooks. If it's missing, the hash lock and the
  independent re-verification still catch test tampering, but role write-blocking is weaker. Check with
  `jq 'select(.agent_type!="orchestrator")' logs/audit.jsonl` after your first run.
- Shell-command guarding uses heuristics. It is a safety net, not a sandbox.
- Agents are LLMs. The gate re-runs the checks itself instead of trusting reports, and critical issues always go to a human.
