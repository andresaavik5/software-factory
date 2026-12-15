# ADR-F-009: Pins brought current, Renovate watched weekly, and the semgrep Intel Mac exception
Date: 2026-12-14 · Author (agent): developer · Status: proposed · Requirement IDs: terk-claude-plugin FR-019 AC-1 to
AC-10, FR-017 AC-9 to AC-15, NFR-001, NFR-005, SEC-006, A-42 to A-48 · Decisions: requirements v7 sign-off 8067CAFD;
human 65AB4D3D, 9B9E612D, FFAD7AEA, CD99B415, 5E5EDCEA, FEC21954, 087397E1 · Amends: ADR-F-005, ADR-F-007

## Context
Renovate never ran on the repository, so every pin drifted (A-42): ten actions (eight on the deprecated Node.js 20),
syft, gitsign, semgrep, Claude Code and the Windows CI jq. semgrep publishes no macOS x86_64 wheel after 1.182.0, so
the pinned semgrep cannot be installed on an Intel Mac (A-47); the human chose a native install of 1.182.0 there.

## Decision
- **Pins.** Every pin in the FR-019 AC-1 and AC-2 tables is moved by hand once; the minimum versions stay (A-43).
  Claude Code follows npm's `stable` tag (`followTag: "stable"` in the Renovate rule).
- **Renovate must run.** A new `.github/workflows/weekly.yml` job `renovate` reads the issues API with curl and the
  job's `GITHUB_TOKEN` (`issues: read`) and fails when renovate[bot]'s open "Dependency Dashboard" issue is missing or
  older than 14 days. No action, no secret. Enabling the GitHub App is a one-time human step (docs/UPGRADES.md).
- **The exception lives in scanners.json only (A-30).** `scanners.semgrep.platform_exceptions.darwin-x64` holds the
  version, the Python line, the reason and the decision ID; `no_wheel` lists platforms whose main pin has no wheel.
  `version` stays the first key, so Renovate's patterns never reach the exception.
- **Intel Mac means the hardware (A-48).** `scripts/scanners.sh` and `scan.mjs` read `sysctl hw.optional.arm64`
  (1 on Apple silicon, also under Rosetta 2). The scanner hash key follows the hardware too. Under Rosetta, the
  install runs Python and pip with `arch -arm64`, so pip picks the arm64 wheel of the main pin.
- **Preflight and install.** On an Intel Mac the semgrep pin is the exception's, a Python above its line does not
  count and the offered Python is that line; one `info` line explains it. With the exception removed and
  `darwin-x64` in `no_wheel`, the preflight warns that the scanners cannot be installed here and offers no semgrep
  install; with neither, Intel Macs get the main pin and see nothing.
- **scan.mjs (AC-12, AC-13).** On an Intel Mac, semgrep's expected version is the exception's; the manifest records
  `exception: { platform, main_pin, version, decision }` and SUMMARY.md says so on line 5. `--verify` accepts that
  version only with the recorded exception matching scanners.json and on an Intel Mac; its VERIFIED line names it.
  A semgrep `errors` entry at level `error` about a rule, config or pattern makes the run INCOMPLETE on every
  platform (fail closed). The CLAUDE.md pipeline rules are unchanged; the approval-gate agent mentions the exception.
- **CI proves it (AC-14, AC-15).** `scanner-install-macos-intel` (ci.yml, runs-on `macos-15-intel`, same steps and
  script as the Apple silicon job) gates the plugin release, and weekly.yml runs it every week. A failure there names
  the Intel Mac exception and says to remove it in a pull request. `scanner-hashes.yml` job `intel-exception`
  (`tools/build-plugin/intel-exception-check.mjs`, Node's fetch, no token) checks PyPI's wheels for the main pin and
  the exception, and the runner-images README for the Intel label, on scanner pull requests and weekly.
- **Node.js 20 notices (FR-019 AC-3).** A last ci.yml job `node20-notices` (`if: always()`, `actions: read`,
  `checks: read`) searches the logs and annotations of the run's finished jobs and of finished scanner-hashes runs
  on the same commit.

## Consequences
- Intel Macs run an older semgrep engine; rules are still fetched live, and project CI scans with the main pin.
- The five image and signing actions moved a major version without an end-to-end run (A-44, accepted by the human,
  FFAD7AEA); a static test checks their inputs and cosign v3 options.
- No runtime dependency added (SMB-DEP-1): curl, jq, Node's fetch and sysctl/arch are already on every runner/Mac.

## Alternatives considered
- semgrep in Docker on Intel Macs, or warnings only: rejected by the human (FEC21954).
- Self-hosted Renovate as a workflow: needs an action and a token secret; out of scope (9B9E612D).
- Detecting Intel from `uname -m`: wrong under Rosetta 2 (A-48).
