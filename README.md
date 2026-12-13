# Software Factory

An agent pipeline for Claude Code that turns an idea into a tested, reviewed, independently
approved and traceable application. It is optimised for **low long-term patch and hardening cost**.

## Prerequisites
- Claude Code, run from this directory (`cd ~/software-factory && claude`).
- `jq` (present) and **Node.js LTS** (`brew install node@24` or similar). Without Node, generated projects can't run.
- Scanners for the static scan stage (required: a review does not start without them): semgrep, gitleaks and
  trivy **at the versions pinned in `tools/security-scan/scanners.json`** (the scan refuses other versions), for
  example `pipx install semgrep==<version>` and the gitleaks and trivy release binaries. Also `syft` and `cosign`.
- Git: run `xcode-select --install`, then `git init` here and in each project.

## Use it without cloning: the `software-factory` plugin
The same pipeline (agents, commands, role guards and decision trail, without the VAIVA workbench) installs
as a Claude Code plugin that works in any folder, including the Code tab of the Claude desktop app. See the
[plugin install and use guide](tools/build-plugin/plugin/README.md). CI builds it from this repository
(`tools/build-plugin/`, ADR-F-005) and publishes every change to the `plugin-release` branch, with a signed
tag `software-factory-v<version>` per release. A release that moves the supported Claude Code version to a new
minor or major line (for example 2.1.x to 2.2.0) waits for a recorded Desktop check (`tools/build-plugin/desktop-checks/`). Maintainers check the branch and tag
protection with `tools/build-plugin/check-rulesets.sh`.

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
| 1 | requirements-analyst | REQUIREMENTS.md draft (with `Web interface: yes/no`), interview log | `.factory/requirements`, `.factory/adr` |
| 1b | prototyper (web projects only; otherwise skipped and logged) | Static HTML/CSS prototype, each screen tagged with requirement IDs | `.factory/prototype` only, until sign-off |
| 1c | requirements review (human + requirements-analyst) | `review.html` edited in place; every saved edit logged as a human decision; sign-off against the requirements and prototype hash (`SIGNOFF.json`) | `.factory/requirements` |
| 2 | test-designer (blocked until a matching sign-off exists) | Failing acceptance tests + TRACEABILITY.md + hash lock | project except `src/` |
| 3 | developer | Implementation, unit tests, Dockerfile, RUNBOOK, ADRs | project except `tests/acceptance` and `.factory/prototype` (no reading either) |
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
`.claude/hooks/guard.sh` blocks out-of-role writes: the developer can't touch acceptance tests or read the prototype,
the prototyper writes only its own folder (and nothing after sign-off), the test-designer can't write until the
requirements sign-off hash matches,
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
- The developer's prototype block matches paths that name `.factory/prototype`. A search over the whole
  project root (for example `Grep` with no path) can still return prototype lines. The prototype is static
  HTML with no logic, so this is a style leak, not a security one.
- Agents are LLMs. The gate re-runs the checks itself instead of trusting reports, and critical issues always go to a human.
