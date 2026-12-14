# <Kind> review: iteration <n>
Reviewer: <agent> · Date: · Verdict: pass | fail · Critical: n · High: n · ESCALATE_RECOMMENDED: yes/no
## Method (what you did, including commands run and tools that were unavailable)
## Findings
Severity uses the one scale in `standards/security-maintainability-baseline.md` (section SEV): critical, high,
medium or low. Nothing else goes in the Severity cell.
| ID | Severity | Baseline ID | Evidence (file:line / output) | Impact | Fix |
|---|---|---|---|---|---|
<!-- Security review: replace the table above with this one. Every column is required for every finding;
     write "-" only where the column says it may be empty. -->
## Security review only: findings
| ID (SEC-F-n) | Severity (critical/high/medium/low) | Status (confirmed/needs_validation) | CWE | OWASP 2025 (A01–A10) | Baseline ID | Scan IDs (or -) | Evidence (file:line / output) | Attack path | Missing fact and safe check (needs_validation only, else -) | Fix |
|---|---|---|---|---|---|---|---|---|---|---|
## Security review only: static scan results
Scan directory: `.factory/iterations/<n>/scans/review/` · `scan.mjs --verify` result: VERIFIED | NOT VERIFIED (paste the output)
Result from SUMMARY.md: COMPLETE | INCOMPLETE · findings n · blocking n · config hash (12) · tree hash (12)
Coverage gaps and suppressions judged (from SUMMARY.md, one line each: acceptable, or the finding it became):
### Scan triage (every SCAN- ID from findings.json, blocking or not; `scan.mjs --check-triage` must report TRIAGED)
| Scan ID | Tool / rule | Location | Outcome (SEC-F-n / false positive / accepted by ADR) | Reason |
|---|---|---|---|---|
## Security review only: OWASP Top 10:2025 matrix
| Category | Verdict (pass/fail/n/a) | Evidence |
|---|---|---|
| A01 Broken Access Control | | |
| A02 Security Misconfiguration | | |
| A03 Software Supply Chain Failures | | |
| A04 Cryptographic Failures | | |
| A05 Injection | | |
| A06 Insecure Design | | |
| A07 Authentication Failures | | |
| A08 Software or Data Integrity Failures | | |
| A09 Security Logging and Alerting Failures | | |
| A10 Mishandling of Exceptional Conditions | | |
## Security review only: AI-generated code checklist
| Check | Result | Evidence |
|---|---|---|
| SMB-AI-1 Packages are real and intended (no slopsquatting) | | |
| SMB-AI-2 No hard-coded or sample secrets | | |
| SMB-AI-3 No security control disabled to make things work | | |
| SMB-AI-4 Every check enforced on the server | | |
| SMB-AI-5 No stubs, mock auth or debug leftovers | | |
| SMB-AI-6 Security APIs used correctly and they exist | | |
| SMB-AI-7 Copied flaws searched for everywhere | | |
| SMB-AI-8 Tests prove behaviour (none hollow) | | |
## Security review only: Cloudflare attack-class coverage (SMB-OWASP-6)
Integrity check (`shasum -a 256 -c SHA256SUMS`): OK | FAILED
| Guide / class | Applies? | Result (confirmed / needs_validation / clean) | Notes |
|---|---|---|---|
| ATTACK-CLASSES.md (all classes) | yes | | |
## Strengths worth keeping
## Summary
