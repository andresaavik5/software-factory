# Security & Maintainability Baseline

Reviewers check against this list. Each item has an ID so findings can cite it, for
example `SMB-DEP-2`. **MUST** items that fail are blocking. **SHOULD** items that fail
need a justification recorded in an ADR.

## Finding severity and status (SEV)
Every reviewer and the approval gate use this one scale, so whether a finding blocks never depends on who
reviewed it. Judge the **worst realistic impact** and **how easy the path is**. A scanner's own severity
is input, not the verdict. When a finding sits between two levels, choose the higher one and say why.

| Severity | Meaning | Gate effect |
|---|---|---|
| **critical** | Remote compromise of data or the system without authentication or with any ordinary account; a breach of personal or health data with legal or regulatory exposure; a secret that works in production is exposed. | ESCALATE |
| **high** | An attacker with a realistic foothold (an ordinary account, a crafted request, a malicious dependency release, a hijacked CI action) can read or change data they should not, take over another account, run code or take the service down. Or a MUST control is missing, so a whole attack class is open (for example no CSRF protection on cookie-authenticated state changes). Or a dependency or image has a known exploitable HIGH or CRITICAL vulnerability (SMB-DEP-3). | REWORK |
| **medium** | Needs an unlikely precondition, only works chained with another flaw, or the impact is limited: a missing defence-in-depth layer where another control blocks the attack, a leak of non-sensitive internals, a missing rate limit on a non-sensitive path. | Tracked follow-up |
| **low** | Hardening or hygiene with no plausible path to impact. | Tracked follow-up |

**Status.** Each finding is `confirmed` (the path is shown: code trace, scanner output with the code it
points at, a failing test, or observed behaviour) or `needs_validation` (the review names the one missing
fact and the safe check that settles it). Before writing `needs_validation`, the reviewer runs that check
itself whenever its role allows (reading code, running the tests, starting the app locally).
`needs_validation` is only for checks it cannot do.

**How the gate treats `needs_validation`** (fail closed):
- critical + needs_validation counts as critical: ESCALATE.
- high + needs_validation counts as high: REWORK for the developer. It is done when the fix is in, or
  when the developer supplies evidence that settles the missing fact (a test, the code path, the config)
  and the next security review confirms it. If the same item is still unsettled at the end of the next
  iteration, the gate escalates it to the human instead of sending it round again.
- medium or low + needs_validation: tracked follow-up, like any medium or low finding.

## Dependencies (DEP)
- **SMB-DEP-1 MUST**: Every runtime dependency is justified in an ADR. The ADR covers why the stdlib or
  platform isn't enough, the maintainer health (recent releases, >1 maintainer) and the transitive
  dependency count.
- **SMB-DEP-2 MUST**: Exact versions are pinned and a lockfile is committed. CI uses `npm ci`.
- **SMB-DEP-3 MUST**: No dependency with a known exploitable HIGH or CRITICAL vulnerability is
  shipped (`npm audit --omit=dev`, Trivy/Grype).
- **SMB-DEP-4 MUST**: Renovate is configured. Patch and minor updates auto-merge when CI is green,
  and security updates are not held back by a schedule.
- **SMB-DEP-5 SHOULD**: There are fewer than 15 direct runtime dependencies. Each addition beyond
  that needs explicit approval at the gate.
- **SMB-DEP-6 MUST**: Install scripts are blocked (`npm ci --ignore-scripts`) unless an ADR allows them.
- **SMB-DEP-7 MUST**: Dependencies aren't abandoned. Anything with no release in 18 months gets
  flagged.
- **SMB-DEP-8 MUST**: A newly published version waits at least **3 days** before it is installed or
  proposed: `min-release-age=3` in `.npmrc` and `"minimumReleaseAge": "3 days"` in Renovate (top level, and
  no auto-merging rule lower). An urgent patch overrides it for one install on the command line and records
  why. Human decision 2026-12-13: 3 days, not the 7 that semgrep's release-age rules ask for. The shared scan
  turns those two rules off and checks 3 days itself (`release-age-npm`, `release-age-renovate`).

## Build & supply chain (SUP)
- **SMB-SUP-1 MUST**: Builds are reproducible from a clean checkout with a single command.
- **SMB-SUP-2 MUST**: Every build produces an SBOM (CycloneDX via syft).
- **SMB-SUP-3 MUST**: Images are signed (cosign) and carry a provenance attestation (SLSA L2+).
- **SMB-SUP-4 MUST**: CI actions and base images are pinned by digest or SHA (enforced by `pinact` or
  Renovate digest pinning).
- **SMB-SUP-5 MUST**: Secret scanning (gitleaks), SAST (semgrep) and the dependency, config and secret scan
  (trivy) run on every change, through the one shared definition in `tools/security-scan/` (pinned versions
  and one list of rulesets in `scanners.json`). The factory's review, the approval gate and CI all run that
  script, and project CI runs an unchanged copy from `.github/security-scan/`. A run counts only when the
  script reports it COMPLETE: every scanner present at the pinned version, its planted canary found, and
  coverage above zero.

## Runtime (RUN)
- **SMB-RUN-1 MUST**: The image is distroless or minimal, runs as non-root with a read-only root
  filesystem, and has no shell or package manager.
- **SMB-RUN-2 MUST**: Secrets are injected at runtime from a secret manager. They never appear in
  code, images or logs.
- **SMB-RUN-3 MUST**: Security headers are set (CSP, HSTS, X-Content-Type-Options, frame-ancestors),
  TLS is on everywhere, and cookies are Secure, HttpOnly and SameSite.
- **SMB-RUN-4 MUST**: Health, readiness and structured logs are in place, and logs contain no PII or
  secrets.
- **SMB-RUN-5 MUST**: Network egress is deny-by-default, with only the destinations the app needs
  allowed.
- **SMB-RUN-6 SHOULD**: The app is stateless and its state lives in managed Postgres, so
  instances can be replaced at any time and patching becomes a rolling restart.

## Application security (APP)
- **SMB-APP-1 MUST**: All input is validated at the boundary with a schema, and output is encoded by
  context.
- **SMB-APP-2 MUST**: Authentication and authorisation are centralised, deny by default, and
  checked on the server for every request.
- **SMB-APP-3 MUST**: Queries are parameterised. No string-built SQL, shell or eval.
- **SMB-APP-4 MUST**: A threat model (STRIDE-lite) exists in `.factory/adr/` for anything that
  handles personal, health or financial data.
- **SMB-APP-5 MUST**: Rate limiting is applied to auth and expensive endpoints.
- **SMB-APP-6 MUST**: Personal and health data follows GDPR: minimisation, a retention period,
  an audit log of access, and EU residency.

## OWASP Top 10:2025 coverage (OWASP)
- **SMB-OWASP-1 MUST**: Every security review contains an OWASP Top 10:2025 matrix (A01 to A10),
  with a verdict of pass, fail or n/a and the evidence for each category. A missing matrix or an
  unexplained n/a counts as a failed review.
- **SMB-OWASP-2 MUST**: Cryptography (A04) uses only platform primitives (`node:crypto`, Web Crypto)
  with current algorithms and a CSPRNG for every token, ID and nonce. TLS certificate verification
  is never disabled, and keys come from the secret manager.
- **SMB-OWASP-3 MUST**: Authentication (A07) has brute-force or rate protection, full token
  validation (signature, issuer, audience, expiry, nonce where applicable), session expiry and
  server-side logout, and session IDs that are regenerated at login.
- **SMB-OWASP-4 MUST**: Security events (A09) are logged in structured form without PII or secrets:
  login success and failure, authorisation denials, admin changes and validation rejections. Each
  has a documented alert or review path in `RUNBOOK.md`.
- **SMB-OWASP-5 MUST**: Exceptional conditions (A10) fail closed. Errors in auth, authorisation,
  validation or upstream calls deny the action. Unhandled rejections and exceptions are caught at
  the top level, and error responses never reveal stack traces, SQL or internal paths.

- **SMB-OWASP-6 MUST**: The security review also covers the attack classes in the vendored
  Cloudflare security-audit guides (`standards/vendor/cloudflare-security-audit/`, integrity verified
  against `SHA256SUMS`): always `ATTACK-CLASSES.md`, plus every companion guide that matches the
  architecture. Findings state `confirmed` or `needs_validation`.

## AI-generated code (AI)
Code in this factory is written by an AI developer, so it gets checks for the typical failure modes
of AI-generated ("vibe-coded") software.
- **SMB-AI-1 MUST**: Every dependency exists on the official registry, has real usage history, and
  is the package that was intended. Hallucinated or lookalike names (slopsquatting) are blocking.
- **SMB-AI-2 MUST**: No hard-coded secrets, sample credentials, placeholder keys or default
  passwords exist anywhere, tests and fixtures included, unless they are clearly fake and unusable
  outside tests.
- **SMB-AI-3 MUST**: No security control is disabled to make something work. This covers TLS
  verification off, `cors: *`, CSP `unsafe-inline`/`unsafe-eval`, a disabled CSRF check, skipped
  signature verification, `--no-verify` and catch-all `try {} catch {}` around security code.
- **SMB-AI-4 MUST**: Every security decision is enforced on the server. Checks that happen only in
  the client, or are hidden only in the UI, don't count.
- **SMB-AI-5 MUST**: No stubs or debug leftovers ship: TODO/FIXME in security paths, functions that
  always return true, mock auth, debug or test routes, verbose error modes or seeded admin users.
- **SMB-AI-6 MUST**: Security-relevant library and API calls are used correctly, as documented, with
  real parameters. Examples: JWT verify rather than decode, parameterised queries, constant-time
  comparison for secrets. Calls to functions or options that don't exist are blocking.
- **SMB-AI-7 SHOULD**: Insecure patterns aren't copied across files. When one instance of a flaw is
  found, every similar code path is checked and listed.
- **SMB-AI-8 MUST**: Tests prove behaviour. Tests that assert nothing, test only mocks, or have been
  skipped or weakened don't count towards coverage of a requirement.

## Maintainability (MNT)
- **SMB-MNT-1 MUST**: TypeScript runs in strict mode, with no `any` unless justified, and lint
  and format are enforced in CI.
- **SMB-MNT-2 MUST**: Acceptance tests cover every requirement, and unit tests cover the domain
  logic.
- **SMB-MNT-3 MUST**: A runbook (`RUNBOOK.md`) covers deploy, rollback, rotating secrets, and
  how to apply an urgent patch.
- **SMB-MNT-4 SHOULD**: There is one deployable unit. Splitting it needs an ADR with numbers behind it.
- **SMB-MNT-5 SHOULD**: Functions stay under roughly 50 lines and modules have clear boundaries.
  No clever code.
- **SMB-MNT-6 MUST**: The upgrade path is documented. The project uses LTS runtimes (Node LTS) and
  has a plan for each runtime's end-of-life date.

## UX/UI (UX)
- **SMB-UX-1 MUST**: The UI meets WCAG 2.2 AA (contrast, keyboard access, focus, labels, alt text).
- **SMB-UX-2 MUST**: Errors are understandable and actionable, and they never leak internals.
- **SMB-UX-3 SHOULD**: Layout works from 360px wide, and pages load in under 2s on 4G.
- **SMB-UX-4 SHOULD**: Text is ready for translation, with i18n-ready strings (et/en by default).
