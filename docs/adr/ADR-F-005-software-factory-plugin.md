# ADR-F-005: The factory as a Claude Code plugin, built from this repository
Date: 2026-12-12 (amended in iteration 2 for requirements v2) · Author (agent): developer · Status: accepted · Requirement IDs: terk-claude-plugin FR-001 to FR-014, NFR-001, NFR-002, NFR-005, NFR-008, SEC-002, SEC-004, SEC-006, SEC-007, A-06, A-07, A-09, A-10 · Decisions: 6472DDD0, 4BC6733B, A032B98A, 63622199, F1A191C6; iteration 2: 83C8F726 (human, release model), 427E45BB, 41CA3508, 9CC07B79, 7B2B5269, F4088106, 8AE1FB4F, 3AD05794, EB1D2125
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
  project data lives in the workspace: the nearest folder at or above `CLAUDE_PROJECT_DIR` (else the current
  folder) holding the project (`projects/<p>/.factory/`), never the plugin folder; in a clone nothing changes.
  The recorder appends to an existing project found that way. It starts a new trail only in the starting
  folder itself, and never inside another factory workspace, where it would start an orphan chain (ARCH-1).
  A SessionStart hook (`session-env.sh`) exports `CLAUDE_PLUGIN_ROOT` and `CLAUDE_PROJECT_DIR` through
  `$CLAUDE_ENV_FILE` inside a workspace. Plugin hooks (`.claude/hooks/workspace.sh`) do nothing outside a
  folder with `projects/*/.factory/`. The status page skips Claude Code transcripts in `~` in a plugin install.
- **Trust boundary (STRIDE-lite, SEC-F-9).** The workspace content is untrusted (a cloned repository may
  hold anything); the plugin folder and the hook input are trusted. Threats and controls:
  - Tampering or elevation through planted files. A planted `.claude/hooks/guard.sh` could switch off the
    plugin guard (SEC-F-2). The plugin hooks step aside only for a genuine clone: the workspace is not the
    plugin itself; the hook, `workspace.sh` and `signoff-hash.sh` are regular files byte-identical to the
    plugin's copies; the hook is executable; `.claude/settings.json` registers it with `jq` as a command for
    PreToolUse (guard) or PostToolUse (audit) on matcher `*`; and neither settings file sets
    `disableAllHooks`. Subagents may not write under `.claude/`, by file tools or mutating shell commands.
  - Tampering through links (SEC-F-1, CWE-59). Hooks, the recorder and the page tools write only to paths
    inside the workspace with no symbolic-link part (`safe_append` in `workspace.sh`, `safeWriteFile` in
    `tools/workspace.mjs`). They refuse hard-linked log files, and Node opens files with `O_NOFOLLOW`. A
    race between the check and the write needs a concurrent local attacker, so it is out of scope.
  - Spoofing a role. Only the `software-factory:` prefix is stripped from `agent_type`. Another plugin's
    `x:test-designer` gets no exemption (SEC-F-6).
  - Information disclosure or exfiltration. A plugin cannot ship permissions, so in a plugin workspace the
    guard applies the clone's: it asks before `gh pr merge` and `gh api` and blocks `curl`, `wget`,
    `npm publish` and reading `.env` files (SEC-F-3). Publishing the status and requirements pages is opt-in
    (SEC-F-4).
  - Denial of service: unparsable hook input is blocked (fail closed, SEC-002).
- **Release** (`node tools/build-plugin/release.mjs --repo . --sign`, CI job `plugin-release` on every
  push to `main`, 20-minute timeout, concurrency group `plugin-release`, bash with `set -euo pipefail`). The
  release model is the human's choice after the iteration 1 escalation (decision 83C8F726, requirements v2).
  It builds with the last published version, and if the git tree equals the published one nothing is
  committed. Otherwise it publishes the higher of two versions: the source version, or the last published
  patch + 1 (with an automatic CHANGELOG entry). It publishes as a commit on `plugin-release` with the
  annotated tag `software-factory-v<version>` on it, both signed keyless with gitsign. CI verifies both
  signatures and pushes branch and tag with `git push --atomic`, without force.
  - **Immutable tags.** If the tag for the new version exists, the release fails before writing anything.
    It never moves or deletes a tag.
  - **Desktop check gate (FR-009 AC-3/AC-4).** The release tree records its supported Claude Code version
    in `scripts/claude-code-version`, the `claudeCode` pin in `vaiva.lock.json`. When that version differs
    from the last published release (or nothing is published yet), the release needs a passed record for
    exactly that version: `tools/build-plugin/desktop-checks/claude-code-<version>.json`, holding
    `{ "claudeCode": "<version>", "result": "passed", "decision": "<human decision ID>", "date": "YYYY-MM-DD" }`.
    Otherwise it fails, names the version and publishes nothing. A factory fix on an unchanged Claude Code
    version needs no manual step. The check procedure is in `tools/build-plugin/desktop-checks/README.md`.
  - **Protection (SEC-006).** `.github/rulesets/plugin-release-branch.json` refuses deletion, force pushes
    and updates of `plugin-release`. `.github/rulesets/software-factory-tags.json` refuses creation,
    deletion and moves of `software-factory-v*`. Both bypass only the GitHub Actions integration (the
    release job). `tools/build-plugin/check-rulesets.sh` reports whether they are active on GitHub, and
    prints the `gh api` command that creates a missing one. Applying them is a one-time admin step.
  - **Users.** The guide installs with `claude plugin marketplace add <repo>.git#plugin-release` and
    `claude plugin install software-factory@terk` (user scope, so the Desktop Code tab loads it too). It
    also covers a pinned install from `#software-factory-v<version>` and switching back. Its verification
    section runs `gitsign verify-tag` / `gitsign verify` against the release identity, which is the
    workflow `.github/workflows/ci.yml@refs/heads/main` with issuer
    `https://token.actions.githubusercontent.com`. It tells users not to install when verification fails.
## Alternatives considered (including "do nothing" and "write it ourselves")
- Do nothing: the factory stays clone-only (rejected by the signed-off requirements).
- Make the repository root the plugin, or a separate plugin fork: out of scope (R1-Q5).
- Hook scripts at `hooks/` with path rewriting in every script: more code and two layouts to reason about.
- Tag-triggered releases like the kit (ADR-F-002): needs a human tag, so a patch could wait; NFR-001 asks
  for no manual step.
- syft for the SBOM: an extra tool to list files that are all first-party.
## Consequences: security & maintenance cost
- New dependencies (direct/transitive): none at runtime (NFR-002). CI installs gitleaks and gitsign with
  `go install` at pinned module versions (`GITLEAKS_VERSION`, `GITSIGN_VERSION`), verified against the Go
  checksum database (sum.golang.org). Go comes from `actions/setup-go` pinned by commit SHA at a pinned
  version. Renovate manages all three, with no manual checksum step.
  · Maintainer health: both are Sigstore / gitleaks projects already in the factory's toolset.
  · Patch frequency: every merge to main that changes a packaged file. · Exit cost: low (delete
  `tools/build-plugin/` and the job; the clone is unaffected).
- Residual risks, checked manually on each release candidate (CONTRACT section 8): that the pinned Claude
  Code version expands `${CLAUDE_PLUGIN_ROOT}` and `@file` in plugin commands and `${CLAUDE_PLUGIN_ROOT}` in
  plugin agents (the model otherwise sees the literal path), the Desktop Code-tab smoke test, the
  `<git url>#<ref>` marketplace form, and the gitsign signature on the first CI release.
- A clone at a different factory version than the installed plugin (the guard files differ) runs both
  guards, so each call is guarded and logged twice. That is the safe side of the trade-off.
