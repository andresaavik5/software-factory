# ADR-F-003: One image registry and automatic digest write-back
Date: 2026-12-11 · Author (agent): developer · Status: accepted · Requirement IDs: SMB-DEP-4, SMB-SUP-1, SMB-SUP-4, NFR-021, FR-056 AC-2 · Review: ARCH-2, ARCH-3, ARCH-4 · Human decision: 4BA148DF

## Context
Factory CI pushed the workbench images to `ghcr.io`, while both lock files and Renovate referenced
`registry.riigipilv.ee/vaiva`. Nothing wrote the built digests back, so every image patch needed a human
to copy digests by hand. The digests in the locks are placeholders. Human decision 4BA148DF waives the
placeholders until the repositories move to GitLab (riigipilv), where Renovate fills them in. CI must keep
refusing a release while any placeholder remains.

## Decision
- **Authoritative registry: `registry.riigipilv.ee/vaiva`**, the Tervisekassa platform registry, inside
  the platform's trust and data boundary. It is the only registry in CI, the locks and the docs. CI logs
  in with `RIIGIPILV_REGISTRY_USER` and `RIIGIPILV_REGISTRY_PASSWORD` (CI secrets, never in the repository).
- **Pipeline** (`.github/workflows/ci.yml`):
  1. `images` (push to main): build, then trivy (HIGH and CRITICAL fail), SBOM, cosign sign and attest,
     each by digest. Each profile's digest becomes an artefact.
  2. `lock-writeback`: `tools/lock-writeback/writeback.mjs` rewrites the digests in `vaiva.lock.json` and
     `kit/vaiva-dev.lock.json`. It refuses other registries and placeholder-like digests. The job commits
     on `ci/lock-digests-<sha>`, opens a PR and enables auto-merge, so branch protection merges it when CI
     is green.
  3. `tag-patch`: the merged `chore(lock)` commit is tagged as the next patch version.
  4. `release` (tag): the placeholder refusal, then `cosign verify` of every locked workbench image against
     this repository's CI identity, then the kit is published to `kit-release` (ADR-F-002).
  - Write-back commits do not rebuild images, so there is no loop.
  - *(terk-claude-plugin v10, FR-021 AC-8 and AC-9, human 1CC6D6BE)* The images are built, and the patch release and the
    kit follow, only while the `workbench-acceptance` check is on (repository variable `VAIVA_PANEL_REPO`) and its tests
    ran and passed. The job says so through its output `tests_passed`; without it `images`, `lock-writeback` and
    `release` are skipped. See "Cross-repository checks" in `docs/UPGRADES.md`.
- **One writer per digest.** CI owns the workbench image digests. Renovate owns the base images in the
  Dockerfiles and the install-proxy image `images.proxy`. That is the distroless Node image the panel
  also uses; the proxy runs in it for every profile (ARCH-4).
- `bin/vaiva doctor` prints `warn release-current` when the origin has a newer tag. The JSON field
  `newerRelease` already reported it.
- Placeholders: the `images` job skips building while a base digest is a placeholder. `release` refuses.
  `sandbox-smoke` (real podman, both profiles, install phase) skips until the digests are real. Nothing is
  faked.

## Alternatives considered (including "do nothing" and "write it ourselves")
- Keep ghcr.io: a second registry outside the platform boundary, and two names for one image.
- Let Renovate chase the workbench tags: it would race CI's write-back, and it bumps to a tag, not to the
  digest CI signed.
- Commit directly to main from CI: bypasses branch protection and the checks on the new digests.
- Do nothing: the manual patch path fails SMB-DEP-4 ("patch reaches production in under 1 hour").

## Consequences: security & maintenance cost
- New dependencies (direct/transitive): none (stdlib script, GitHub-hosted runner tools). New pinned
  actions: `actions/upload-artifact` v4.6.2 and `actions/download-artifact` v4.3.0, both pinned by SHA.
  Maintainer health: GitHub-maintained. Patch frequency: Renovate. Exit cost: low. The same steps port to
  GitLab CI when the repositories move.
- Needs a bot identity (`FACTORY_BOT_TOKEN`, a GitHub App with contents and pull-requests write). PRs
  opened with `GITHUB_TOKEN` do not trigger CI, so auto-merge would never fire. Branch protection with
  required checks must be on for auto-merge.
- On the GitLab move: point the registry login and cosign identity at the GitLab CI OIDC issuer, and
  enable Renovate for the base and proxy digests (decision 4BA148DF).
