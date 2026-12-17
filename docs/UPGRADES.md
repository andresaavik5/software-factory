# Workbench runtimes: support windows and upgrade path (SMB-MNT-6, ARCH-13)

Checked on 2026-12-11 (pins brought current on 2026-12-14, terk-claude-plugin v7) against the vendors' published schedules (endoflife.date). Review this table every
quarter, and whenever Renovate opens a `major-upgrade` PR.

| Component | Pinned in | Version | End of support | Upgrade trigger |
|---|---|---|---|---|
| Node.js | `images/workbench-typescript/Dockerfile`, `vaiva.lock.json` (`images.proxy`), factory CI `node-version` | 26 (LTS from 2026-10) | **2029-04-30** | Move to Node 28 LTS within 6 months of its LTS start (2028-10), no later than 2029-01 |
| Eclipse Temurin (OpenJDK) | `images/workbench-java-spring/Dockerfile` | 21 LTS | Adoptium support **at least until 2029-12** | Move to Temurin 25 LTS when the managed Spring apps' Spring Boot line supports it, no later than 2029-06 |
| Claude Code | `vaiva.lock.json` `claudeCode`, checked by `bin/vaiva doctor` and shown by the plugin preflight | 2.1.332 (npm `stable`) | No LTS: only the current release gets fixes | Renovate (npm datasource) PR, never auto-merged, weekly, `needs-desktop-check` for a new minor or major line. The Claude Code pin follows npm's `stable` channel (`followTag: "stable"`), not `latest`, because `stable` gets releases after they have been out longer, and following `latest` would undo that choice with the next Renovate PR (human 5E5EDCEA, FR-019 AC-10) |
| semgrep, gitleaks, trivy | `tools/security-scan/scanners.json` (the source; CI reads it), its copy in `templates/project/.github/security-scan/`, `vaiva.lock.json` `scanners` (every CI job installs from scanners.json with `tools/ci/install-pinned-scanner.sh`) | see scanners.json | Rolling: only the latest release is supported | Renovate PR, group `security-scanners`, so every copy moves together (`tests/unit/security-scan.test.mjs` fails if they differ). Projects pick up a new version when the developer re-copies the template's `security-scan/` (the factory's scan flags the old copy) |
| syft | `vaiva.lock.json` `scanners` | see lock | Rolling | Renovate (github-releases) PR. Minor and patch auto-merge |
| Distroless Node (proxy) | `vaiva.lock.json` `images.proxy` | nodejs26-debian13 | Follows Node 26 and Debian 13 | Renovate digest PR. Switch to the next major together with the Node row |
| Plugin minimum versions (Node major, jq on Windows, Git for Windows) | `tools/build-plugin/plugin/scripts/minimum-versions`, checked by `/factory-preflight` | 26, 1.7.1, 2.50.1 | Git for Windows: follows Git's security releases | Renovate PR, never auto-merged: raising a minimum makes users update. Raise Git for Windows when a release drops out of Git's security support (ADR-F-006) |
| Python for semgrep (plugin scanner install, terk-claude-plugin FR-017 AC-4, NFR-005) | `tools/build-plugin/plugin/scripts/minimum-versions` (`PYTHON_VERSION`, `MIN_PYTHON`) | Python 3.15 offered; any Python from 3.11 accepted | **2031-10** (Python 3.15 end of security support) | Renovate PR (python-version), never auto-merged. Move `PYTHON_VERSION` to the next Python line before 2031-10; raise `MIN_PYTHON` when a line leaves security support (3.11: 2027-10) |
| Python for semgrep on Intel Macs (FR-017 AC-10, NFR-005, human FEC21954) | `tools/security-scan/scanners.json` `scanners.semgrep.platform_exceptions.darwin-x64.python`, next to the exception | Python 3.14 offered; 3.11 to 3.14 accepted (semgrep 1.182.0 has wheels up to Python 3.14) | **2030-10** (Python 3.14 end of security support) | Not moved by Renovate. Ends with the Intel Mac exception (below); if the exception is still there in 2030-07, decide in a pull request |
| Static scanners for plugin users (semgrep, gitleaks, trivy) | `tools/security-scan/scanners.json` (versions and the release archive SHA-256 per platform) | 1.189.0 (Intel Macs: 1.182.0, see below), 8.30.1, 0.77.0 | Rolling | Renovate group `security-scanners`, at most monthly (NFR-001). `.github/workflows/scanner-hashes.yml` fills in the hashes on the same branch (SEC-009); the macOS, Intel macOS and Windows scanner-install jobs must pass. Users re-install with one consent in `/factory-preflight` |
| jq for the Windows CI job (only when the runner image lacks it) | `.github/workflows/ci.yml` `JQ_WINDOWS_VERSION` | 1.8.2 | Rolling | Renovate PR. Renovate cannot read Chocolatey directly, so it looks jq up through the nuget datasource on the Chocolatey community feed (`https://community.chocolatey.org/api/v2/`, a NuGet v2 feed), the same feed `choco install` uses (FR-019 AC-11). A repackaged version with a fourth number (for example 1.8.2.20260101) works as it is |

## Renovate must run (terk-claude-plugin FR-019 AC-9, NFR-001)
Every pin in this file is moved by Renovate. Until 2026-12 Renovate had never run on the repository, so the pins
drifted (A-42). To enable it, a repository admin installs the Renovate GitHub App once (https://github.com/apps/renovate,
"Configure", give it access to this repository); no code and no secret are needed. Renovate then opens its
"Dependency Dashboard" issue (on by `config:best-practices`) and keeps it updated on every run.

The weekly workflow `.github/workflows/weekly.yml` (job `renovate`) checks this every Monday with the workflow's
`GITHUB_TOKEN` (`issues: read`): it passes only when an open "Dependency Dashboard" issue by `renovate[bot]` was
updated in the last 14 days. When it fails, Renovate is not running: check that the GitHub App is still installed
and has access to the repository, that the Dependency Dashboard issue is open, and the app's log on the dashboard.

## Cross-repository checks are off until you turn them on (terk-claude-plugin FR-021)
Two jobs in `.github/workflows/ci.yml` test this repository against another private repository. Each runs only when
its repository variable names that repository:

| Check (job) | What it tests | Variable that turns it on |
|---|---|---|
| `migration` | The factory commands (verify-trail, readiness, inventory) on a copy of the health-check project | `HEALTH_CHECK_REPO` |
| `workbench-acceptance` | The panel repository's locked workbench acceptance tests against this checkout | `VAIVA_PANEL_REPO` (and optionally `VAIVA_PANEL_REF`, default `main`) |

To turn a check on in the browser: open the repository on GitHub, go to Settings > Secrets and variables > Actions,
open the Variables tab, choose "New repository variable" and enter the variable name and the repository as
`owner/name`. To turn it off, delete the variable. The workflow file does not change either way.

While a variable is not set, the job passes without doing anything and the run's summary page shows a notice that
the check did not run. A value that is not `owner/name` fails the job with an error that names the variable.

The workflow's own token (`github.token`) cannot read another private repository. A check turned on today therefore
fails, with an error that names the variable and the repository, until that repository is readable by this workflow
(for example a public repository, or one moved to where CI has access). No token, deploy key or GitHub App for this is
set up (A-55).

The `migration` check is the migration test of vaiva FR-057 AC-3. While `HEALTH_CHECK_REPO` is not set, the migration
check does not run, so vaiva FR-057 AC-3 is not met on GitHub, and every run says so in its notice (A-57).

Neither check holds back the plugin release, and neither is a required check. The workbench images and the kit are built
and released only when `workbench-acceptance` really ran and passed. While `VAIVA_PANEL_REPO` is not set, the jobs
`images`, `lock-writeback` and `release` are therefore skipped (FR-021 AC-8, AC-9).

## The semgrep Intel Mac exception (terk-claude-plugin FR-017 AC-9 to AC-15, human FEC21954, 087397E1; ADR-F-009)
semgrep publishes no macOS Intel (x86_64) wheel after 1.182.0. `tools/security-scan/scanners.json` therefore holds one
exception next to the main semgrep pin: `platform_exceptions.darwin-x64` (version 1.182.0, Python 3.14, the reason and
the decision). Intel Macs, decided by the hardware (`sysctl hw.optional.arm64`), install and run that version; every
other machine uses the main pin. Renovate's patterns never match the exception: only a human-approved pull request
changes it. `no_wheel` lists the platforms for which the main pin has no wheel.

CI proves the exception: `scanner-install-macos-intel` (ci.yml, on scanner changes; the plugin release needs it, and
weekly.yml runs it every week) installs the scanners on GitHub's hosted Intel macOS runner, runs the preflight and
`scan.mjs`'s canaries. `scanner-hashes.yml` (job `intel-exception`, on scanner pull requests and weekly) reads PyPI and
GitHub's runner list. Remove the exception in a pull request when CI says so:
- the Intel job fails on 1.182.0 itself (install, ruleset load or canary), or GitHub offers no hosted Intel runner:
  delete `platform_exceptions.darwin-x64` (keep `darwin-x64` in `no_wheel`); the preflight then tells Intel Mac users
  that the scanners cannot be installed there and that reviews can run on another computer;
- the main pin has a macOS x86_64 wheel again: delete the exception and remove `darwin-x64` from `no_wheel`; Intel
  Macs then get the main pin.
Change both copies of scanners.json (they must stay equal) and the plugin README sentence about Intel Macs.

## How an upgrade lands
1. Renovate opens the PR: base images and the proxy digest, the Claude Code version and the scanner versions.
2. Factory CI runs the unit tests, SAST and the kit build. Only while the `workbench-acceptance` check is on
   (`VAIVA_PANEL_REPO`, see "Cross-repository checks" above), it also runs the locked workbench acceptance tests and,
   once they pass on main, rebuilds, scans and signs the workbench images, writes the digests back and tags a patch
   release (ADR-F-003). While the check is off, none of this happens.
3. Engineers see `warn release-current` in `bin/vaiva doctor` and check out the new tag. The CI
   `sandbox-smoke` job has already run both profiles under real podman.

For a major runtime (Node 28, Temurin 25), also update the profile in `rules/rules.json`, the readiness
checks and `standards/*-stack.md`, add a changelog entry, and let the migration job prove that existing
projects still pass.

## Publishing opt-in moved to your user settings (terk-claude-plugin iteration 3-4, one-time migration)
`/factory-run` no longer reads `tools/factory-status/artifact.json` or `projects/<p>/.factory/requirements-page.json`
to decide whether to publish: the opt-in and the artifact slug now live in
`${XDG_CONFIG_HOME:-~/.config}/software-factory/publish.json`, keyed by the folder's real path and tied to a
human decision (`tools/factory-status/publish-target.mjs`). Without this migration the existing status page and
requirements pages stop updating, and a fresh opt-in would create new artifacts with new links. To keep the
existing artifacts and their links, the maintainer does this once, in the folder that holds the projects (this
repository's root for a clone), through the orchestrator (subagents may not opt in):
1. Ask Claude to keep publishing the status page to the existing artifact. It confirms with you and records your
   answer: `.claude/hooks/record-decision.sh <any project> human publish "Keep publishing the status page to
   artifact <slug>" "<your words>" "-"`. Note the decision ID it prints.
2. `node tools/factory-status/publish-target.mjs opt-in status <decision ID>`.
3. Claude runs `get_artifact` on the slug from `tools/factory-status/artifact.json` and continues only if it
   reports you as the owner.
4. `node tools/factory-status/publish-target.mjs save status <slug> <url>` with the `slug` and `url` from
   `tools/factory-status/artifact.json`.
5. For each project with a `projects/<p>/.factory/requirements-page.json`: record a decision as in step 1 for
   project `<p>` (stage `publish`), then `publish-target.mjs opt-in requirements <p> <decision ID>`, the owner
   check, and `publish-target.mjs save requirements <p> <slug> <url>` with the values from that file.
6. Check with `publish-target.mjs check status` (and `check requirements <p>`): each prints `"publish":true` and
   the old slug. Then delete `tools/factory-status/artifact.json` in a pull request; nothing reads it any more.
