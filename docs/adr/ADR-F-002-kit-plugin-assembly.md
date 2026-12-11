# ADR-F-002: Developer-kit plugin assembled from kit/manifest.json (A-45)
Date: 2026-12-10 · Author (agent): developer · Status: accepted · Requirement IDs: A-45, FR-049 AC-1/AC-3, FR-055 AC-3, NFR-023 · Review: ARCH-5
## Context
The marketplace pointed at `kit/plugin`, which held only a manifest and one command that relied on an
unset `VAIVA_KIT_DIR`; the installed plugin could not run any check. NFR-023 requires one copy of each
rule, shared by the workbench and the kit, so `rules/` must not be duplicated under `kit/`.
## Decision
- `kit/plugin/` is the plugin *source*: `.claude-plugin/plugin.json` and the commands
  `vaiva-dev-doctor|check|capture|package`, which call `node "${CLAUDE_PLUGIN_ROOT}/bin/vaiva-dev" …`.
- `tools/build-kit/build.mjs` deterministically assembles the release plugin from the
  `kit/manifest.json` subset: `<out>/vaiva-dev/` holds the plugin source at its root plus `bin/`,
  `lib/`, `rules/`, `standards/` and the kit lock; `<out>/.claude-plugin/marketplace.json` lists it.
  The build fails if a command refers to a file that is not in the kit or still uses `VAIVA_KIT_DIR`.
- Factory CI builds the kit on every change; the release job publishes the assembled directory as the
  kit marketplace for the tag. The repository's own `.claude-plugin/marketplace.json` keeps pointing at
  the source (used by the locked tests and by factory developers).
- `tests/unit/kit-build.test.mjs` installs the assembled plugin into a scratch directory and runs
  `doctor` from there.
## Alternatives considered (including "do nothing" and "write it ourselves")
- Commit a generated copy under `kit/plugin`: duplicates `rules/` (violates NFR-023) and drifts.
- Symlinks from `kit/plugin` to `lib/` and `rules/`: plugin installation does not reliably preserve
  symlinks across platforms.
- Install the whole factory repository as the plugin: ships agents, hooks and workbench code to
  developers who should only get the kit subset.
## Consequences: security & maintenance cost
- New dependencies (direct/transitive): none · Maintainer health: n/a · Patch frequency: every kit
  release rebuilds from the manifest · Exit cost: low.
- Publication (iteration 3, ARCH-5): the release job runs `tools/build-kit/release.mjs`, which commits
  the assembled tree to the `kit-release` branch (git plumbing, deterministic: an unchanged kit is not
  re-committed), and pushes it. `DEVELOPER-GUIDE.md` installs from `<repo url>#kit-release`.
  `tests/unit/kit-release.test.mjs` resolves the guide's command to that branch, clones it, installs the
  plugin into a scratch directory and runs `doctor`. Needs validation on the first real release: that
  the pinned Claude Code version accepts the `<git url>#<ref>` form of `plugin marketplace add`.
