# Workbench runtimes: support windows and upgrade path (SMB-MNT-6, ARCH-13)

Checked on 2026-12-11 against the vendors' published schedules (endoflife.date). Review this table every
quarter, and whenever Renovate opens a `major-upgrade` PR.

| Component | Pinned in | Version | End of support | Upgrade trigger |
|---|---|---|---|---|
| Node.js | `images/workbench-typescript/Dockerfile`, `vaiva.lock.json` (`images.proxy`), factory CI `node-version` | 26 (LTS from 2026-10) | **2029-04-30** | Move to Node 28 LTS within 6 months of its LTS start (2028-10), no later than 2029-01 |
| Eclipse Temurin (OpenJDK) | `images/workbench-java-spring/Dockerfile` | 21 LTS | Adoptium support **at least until 2029-12** | Move to Temurin 25 LTS when the managed Spring apps' Spring Boot line supports it, no later than 2029-06 |
| Claude Code | `vaiva.lock.json` `claudeCode`, checked by `bin/vaiva doctor` | 2.1.0 | No LTS: only the current release gets fixes | Renovate (npm datasource) PR. Minor and patch auto-merge after 3 days when CI is green. A major needs review |
| gitleaks, trivy, syft | `vaiva.lock.json` `scanners` | see lock | Rolling: only the latest release is supported | Renovate (github-releases) PR. Minor and patch auto-merge |
| semgrep | `vaiva.lock.json` `scanners.semgrep`, CI `pipx run semgrep==…` | 1.188.0 | Rolling | Renovate (pypi), grouped so the lock and every workflow move together |
| Distroless Node (proxy) | `vaiva.lock.json` `images.proxy` | nodejs26-debian13 | Follows Node 26 and Debian 13 | Renovate digest PR. Switch to the next major together with the Node row |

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
