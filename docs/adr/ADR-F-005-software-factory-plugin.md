# ADR-F-005: The factory as a Claude Code plugin, built from this repository
Date: 2026-12-12 · Author (agent): developer · Status: accepted · Requirement IDs: terk-claude-plugin FR-001 to FR-014, NFR-001, NFR-002, NFR-005, NFR-008, SEC-002, SEC-004, SEC-006, A-06, A-07, A-09, A-10 · Decisions: 6472DDD0, 4BC6733B, A032B98A, 63622199, F1A191C6
## Context
The factory ran only from a clone: agents, commands and hooks are project files in `.claude/`, and every
script stores project data next to itself. The `terk-claude-plugin` project (signed-off requirements v1)
asks for the same generic pipeline (not the VAIVA workbench) as an installable plugin, built from this
repository so a fix reaches plugin users through the normal patch flow, with no new dependency.
## Decision
- **Source.** This repository stays the single source. `tools/build-plugin/plugin/` holds only what the
  plugin adds: `plugin.json`, `hooks/hooks.json`, `/factory-preflight` and its script, the install guide
  (`README.md`, linked from the repository README) and the plugin CHANGELOG.
- **Build** (`node tools/build-plugin/build.mjs --out <dir>`, deterministic, tracked and new files only).
  The plugin root mirrors repository paths for shared files (`CLAUDE.md`, `.claude/hooks/`,
  `tools/workspace.mjs`, `tools/requirements-review/`, `tools/factory-status/`, `templates/`, `standards/`,
  `platform/README.md`), so scripts still find them at `<script>/../..`. The 10 pipeline agents and the four
  `factory-*` commands are the repository files with the substitutions in
  `tools/build-plugin/substitutions.json` applied (repository path token -> `${CLAUDE_PLUGIN_ROOT}/…` or
  `${CLAUDE_PROJECT_DIR}/…`) and no other change. The build fails, naming file and reference, when a plugin
  text names a repository-only path or a `${CLAUDE_PLUGIN_ROOT}` file that is not packaged, needs a terminal
  or the `claude` CLI or a shell profile, a hook command does not use `${CLAUDE_PLUGIN_ROOT}`, a command no
  longer loads `@CLAUDE.md`, the plugin.json and CHANGELOG versions differ, or gitleaks finds a secret.
  It also writes a CycloneDX SBOM (`sbom.cdx.json`) of the plugin files.
- **Workspace.** Scripts detect a plugin install by `.claude-plugin/plugin.json` at their root. There,
  project data lives in `CLAUDE_PROJECT_DIR` (else the current folder), never in the plugin folder; in a
  clone nothing changes. Plugin hooks (`.claude/hooks/workspace.sh`) do nothing outside a folder with
  `projects/*/.factory/`, and step aside in a clone that registers its own guard and audit hook, so each
  call is guarded and logged once. The status page skips Claude Code transcripts in `~` in a plugin install.
- **Release** (`node tools/build-plugin/release.mjs --repo . --sign`, CI job `plugin-release` on every
  push to `main`, 20-minute timeout). It builds with the last published version; if the git tree equals the
  published one nothing is committed. Otherwise it publishes the higher of the source version and the last
  published patch + 1 (with an automatic CHANGELOG entry) as a commit on `plugin-release`, signed keyless
  with gitsign, and CI pushes it. The guide installs with
  `claude plugin marketplace add <repo>.git#plugin-release` and `claude plugin install software-factory@terk`
  (user scope, so the Desktop Code tab loads it too).
## Alternatives considered (including "do nothing" and "write it ourselves")
- Do nothing: the factory stays clone-only (rejected by the signed-off requirements).
- Make the repository root the plugin, or a separate plugin fork: out of scope (R1-Q5).
- Hook scripts at `hooks/` with path rewriting in every script: more code and two layouts to reason about.
- Tag-triggered releases like the kit (ADR-F-002): needs a human tag, so a patch could wait; NFR-001 asks
  for no manual step.
- syft for the SBOM: an extra tool to list files that are all first-party.
## Consequences: security & maintenance cost
- New dependencies (direct/transitive): none at runtime (NFR-002). CI installs gitleaks from the Ubuntu
  archive and gitsign with `go install` (version pinned, Go checksum database verified, Renovate-managed).
  · Maintainer health: both are Sigstore / gitleaks projects already in the factory's toolset.
  · Patch frequency: every merge to main that changes a packaged file. · Exit cost: low (delete
  `tools/build-plugin/` and the job; the clone is unaffected).
- Residual risks, checked manually on each release candidate (CONTRACT section 8): that the pinned Claude
  Code version expands `${CLAUDE_PLUGIN_ROOT}` and `@file` in plugin commands and `${CLAUDE_PLUGIN_ROOT}` in
  plugin agents (the model otherwise sees the literal path), the Desktop Code-tab smoke test, the
  `<git url>#<ref>` marketplace form, and the gitsign signature on the first CI release.
- A workspace that contains `.claude/hooks/guard.sh` registered in `.claude/settings.json` makes the plugin
  guard step aside. That is the clone case; an agent that could write those files could equally edit the
  clone's own guard, so this adds no new bypass compared with the repository today.
