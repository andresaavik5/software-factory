# Workbench runtimes: support windows and upgrade path (SMB-MNT-6, ARCH-13)

Checked on 2026-12-11 against the vendors' published schedules (endoflife.date). Review this table every
quarter, and whenever Renovate opens a `major-upgrade` PR.

| Component | Pinned in | Version | End of support | Upgrade trigger |
|---|---|---|---|---|
| Node.js | `images/workbench-typescript/Dockerfile`, `vaiva.lock.json` (`images.proxy`), factory CI `node-version` | 26 (LTS from 2026-10) | **2029-04-30** | Move to Node 28 LTS within 6 months of its LTS start (2028-10), no later than 2029-01 |
| Eclipse Temurin (OpenJDK) | `images/workbench-java-spring/Dockerfile` | 21 LTS | Adoptium support **at least until 2029-12** | Move to Temurin 25 LTS when the managed Spring apps' Spring Boot line supports it, no later than 2029-06 |
| Claude Code | `vaiva.lock.json` `claudeCode`, checked by `bin/vaiva doctor` | 2.1.0 | No LTS: only the current release gets fixes | Renovate (npm datasource) PR. Minor and patch auto-merge after 3 days when CI is green. A major needs review |
| semgrep, gitleaks, trivy | `tools/security-scan/scanners.json` (the source; CI reads it), its copy in `templates/project/.github/security-scan/`, `vaiva.lock.json` `scanners` (every CI job installs from scanners.json with `tools/ci/install-pinned-scanner.sh`) | see scanners.json | Rolling: only the latest release is supported | Renovate PR, group `security-scanners`, so every copy moves together (`tests/unit/security-scan.test.mjs` fails if they differ). Projects pick up a new version when the developer re-copies the template's `security-scan/` (the factory's scan flags the old copy) |
| syft | `vaiva.lock.json` `scanners` | see lock | Rolling | Renovate (github-releases) PR. Minor and patch auto-merge |
| Distroless Node (proxy) | `vaiva.lock.json` `images.proxy` | nodejs26-debian13 | Follows Node 26 and Debian 13 | Renovate digest PR. Switch to the next major together with the Node row |
| Plugin minimum versions (Node major, jq on Windows, Git for Windows) | `tools/build-plugin/plugin/scripts/minimum-versions`, checked by `/factory-preflight` | 26, 1.7.1, 2.50.1 | Git for Windows: follows Git's security releases | Renovate PR, never auto-merged: raising a minimum makes users update. Raise Git for Windows when a release drops out of Git's security support (ADR-F-006) |
| Python for semgrep (plugin scanner install, terk-claude-plugin FR-017 AC-4, NFR-005) | `tools/build-plugin/plugin/scripts/minimum-versions` (`PYTHON_VERSION`, `MIN_PYTHON`) | Python 3.14 offered; any Python from 3.11 accepted | **2030-10** (Python 3.14 end of security support) | Renovate PR (python-version), never auto-merged. Move `PYTHON_VERSION` to the next Python line before 2030-10; raise `MIN_PYTHON` when a line leaves security support (3.11: 2027-10) |
| Static scanners for plugin users (semgrep, gitleaks, trivy) | `tools/security-scan/scanners.json` (versions and the release archive SHA-256 per platform) | 1.188.0, 8.30.1, 0.77.0 | Rolling | Renovate group `security-scanners`, at most monthly (NFR-001). `.github/workflows/scanner-hashes.yml` fills in the hashes on the same branch (SEC-009); the macOS and Windows scanner-install jobs must pass. Users re-install with one consent in `/factory-preflight` |
| jq for the Windows CI job (only when the runner image lacks it) | `.github/workflows/ci.yml` `JQ_WINDOWS_VERSION` | 1.8.1 | Rolling | Renovate (chocolatey) PR |

## How an upgrade lands
1. Renovate opens the PR: base images and the proxy digest, the Claude Code version and the scanner versions.
2. Factory CI runs the unit tests, the locked workbench acceptance tests, SAST and the kit build. On main it
   rebuilds, scans and signs the workbench images, writes the digests back and tags a patch release
   (ADR-F-003).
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
