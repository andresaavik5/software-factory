# ADR-F-005: The factory as a Claude Code plugin, built from this repository
Date: 2026-12-12 (amended in iteration 2 for requirements v2, and in iteration 3 for the gate's rework items 1-6) · Author (agent): developer · Status: accepted · Requirement IDs: terk-claude-plugin FR-001 to FR-014, NFR-001, NFR-002, NFR-005, NFR-008, SEC-002, SEC-004, SEC-006, SEC-007, A-06, A-07, A-09, A-10 · Decisions: 6472DDD0, 4BC6733B, A032B98A, 63622199, F1A191C6; iteration 2: 83C8F726 (human, release model), 427E45BB, 41CA3508, 9CC07B79, 7B2B5269, F4088106, 8AE1FB4F, 3AD05794, EB1D2125; iteration 3: 7217B26E, 4CEF9DF0, 7C42F9A8, 4E9CA628 and the publish opt-in decision of the same day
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
  The recorder appends to an existing project found that way. It starts a new trail only when neither the
  starting folder nor any folder above it holds a factory project (`/factory-new` in a fresh folder, FR-003
  AC-1). Inside a workspace an unknown name exits 2 with the FR-014 message, so a typo never starts an orphan
  chain (ARCH-1, ARCH-2). The recorder, `signoff-hash.sh` and the hooks share one walk-up (`find_up` in
  `workspace.sh`, ARCH-5).
  A SessionStart hook (`session-env.sh`) exports `CLAUDE_PLUGIN_ROOT` and `CLAUDE_PROJECT_DIR` through
  `$CLAUDE_ENV_FILE` inside a workspace. Plugin hooks (`.claude/hooks/workspace.sh`) do nothing outside a
  folder with `projects/*/.factory/`. The status page skips Claude Code transcripts in `~` in a plugin install.
- **Trust boundary (STRIDE-lite, SEC-F-9).** The workspace content is untrusted (a cloned repository may
  hold anything); the plugin folder and the hook input are trusted. Threats and controls:
  - Tampering or elevation through planted files (iteration 2 SEC-F-2, iteration 3 SEC-F-1). Nothing an agent
    writes during a session switches the plugin guard or audit hook off:
    - **Decided once per session.** Whether the plugin hooks step aside for a clone that runs its own hooks
      is decided at SessionStart on `startup` or `resume`, the moments Claude Code reads the hook settings,
      and stored outside the workspace in the plugin's data folder (`$CLAUDE_PLUGIN_DATA`, else
      `~/.claude/plugins/data/software-factory/step-aside/`, keyed by session ID and workspace). After
      `clear` or `compact` the first decision is kept. A tool call uses the stored decision; when no
      SessionStart ran, the first call decides and stores it. Files planted later change nothing in that
      session, because Claude Code's hook snapshot does not change either.
    - **Genuine clone only.** The workspace is not the plugin itself; the hook, `workspace.sh` and
      `signoff-hash.sh` are regular files byte-identical to the plugin's copies; the hook is executable;
      `.claude/settings.json` registers it for PreToolUse (guard) or PostToolUse (audit) on matcher `*` with
      a command that **equals** the repository's `"$CLAUDE_PROJECT_DIR"/.claude/hooks/<hook>` (a no-op such
      as `true # .claude/hooks/guard.sh`, or a wrapped command, does not count); and neither settings file
      sets `disableAllHooks`. In a later session such a registration really runs the clone's own guard.
    - **No agent edits to `.claude/`.** Subagents may not write under any `.claude/` folder with file tools.
      A subagent shell command that names a `.claude/` folder, or runs inside one, may only use an
      allow-list of read-only commands (`ls`, `cat`, `grep`, `jq`, `find` without `-exec`/`-delete`, …)
      with no redirection or substitution, or run the decision recorder. Interpreters (`python3 -c`,
      `node -e`), `mkdir`, `touch` and `install` are refused. This covers the workspace, the plugin's own
      files and the step-aside records.
    - Residual: a text check cannot stop an agent that writes a script elsewhere and runs it. Such a script
      still cannot switch the hooks off for the current session (decided at its start); in a later session
      only the exact canonical registration of byte-identical hooks counts, and then the clone's own guard
      runs. A project settings file with `disableAllHooks: true` is a Claude Code switch for all hooks; the
      plugin does not step aside for it, but cannot override Claude Code.
  - Tampering through links (SEC-F-1, CWE-59). Hooks, the recorder and the page tools write only to paths
    inside the workspace with no symbolic-link part (`safe_append` in `workspace.sh`, `safeWriteFile` in
    `tools/workspace.mjs`). They refuse hard-linked log files, and Node opens files with `O_NOFOLLOW`. A
    race between the check and the write needs a concurrent local attacker, so it is out of scope.
  - Spoofing a role. Only the `software-factory:` prefix is stripped from `agent_type`. Another plugin's
    `x:test-designer` gets no exemption (SEC-F-6).
  - Information disclosure or exfiltration. A plugin cannot ship permissions, so in a plugin workspace the
    guard applies the clone's: it asks before `gh pr merge` and `gh api` and blocks `curl`, `wget`,
    `npm publish` and reading `.env` files (SEC-F-3). Publishing the status and requirements pages is opt-in
    by the human only (iteration 3 SEC-F-3): `tools/factory-status/publish-target.mjs` keeps the opt-in, and
    the slug, outside the workspace in `${XDG_CONFIG_HOME:-~/.config}/software-factory/publish.json`, keyed
    by the workspace's real path and naming a human decision in the project's trail. Files a cloned
    repository plants (`requirements-page.json`, artifact files, even a forged decision) neither opt in nor
    redirect a page. Before it publishes to a slug, `/factory-run` checks with `get_artifact` that the user
    owns it, and refuses otherwise. A stored slug is never replaced.
  - Denial of service: unparsable hook input is blocked (fail closed, SEC-002).
- **CI and release trust boundary (STRIDE-lite, iteration 3 SEC-F-2 / ARCH-3, SMB-APP-4).** Branch content,
  including `.github/workflows/`, is untrusted until a human approves its merge to `main`: `on:
  pull_request` and `push: renovate/**` run the workflow files of that branch. Only the `plugin-release`
  job on `main` is trusted to write the release refs.
  - Elevation / tampering: a branch workflow that asks for `contents: write` gets a token whose actor is the
    GitHub Actions integration. That integration is **not** a ruleset bypass actor, so it cannot update
    `plugin-release` or create, move or delete `software-factory-v*` tags. The rulesets' only bypass actor
    is deploy keys, and the repository has exactly one deploy key with write access, the release key. Its
    private half is the secret `PLUGIN_RELEASE_DEPLOY_KEY` of the GitHub Environment `plugin-release`,
    whose deployment branch policy allows only `main`, so a job on any other ref can neither run in that
    environment nor read the secret. The workflow token of the release job itself is read-only.
  - Spoofing the host: the job pushes over SSH with `StrictHostKeyChecking=yes` against github.com's
    published ED25519 host key, pinned in `ci.yml`.
  - Repudiation: commits and tags are signed keyless with gitsign; the signing identity is
    `ci.yml@refs/heads/main`, so a release from any other ref would carry a different identity.
  - Residual: an admin of the repository can change rulesets, environments and keys; the human approves
    every merge to `main`. Auto-updating users never run the gitsign check, so they rely on these
    server-side controls (time-of-check/time-of-use gap on the moving branch, iteration 2 SEC-F-5); a
    pinned install from a verified tag avoids it.
- **Release** (`node tools/build-plugin/release.mjs --repo . --sign`, CI job `plugin-release` on every
  push to `main`, 20-minute timeout, concurrency group `plugin-release`, bash with `set -euo pipefail`). The
  release model is the human's choice after the iteration 1 escalation (decision 83C8F726, requirements v2).
  It builds with the last published version, and if the git tree equals the published one nothing is
  committed. Otherwise it publishes the higher of two versions: the source version, or the last published
  patch + 1 (with an automatic CHANGELOG entry). It publishes as a commit on `plugin-release` with the
  annotated tag `software-factory-v<version>` on it, both signed keyless with gitsign. CI verifies both
  signatures and pushes branch and tag with `git push --atomic`, without force, over SSH with the release
  deploy key (see Protection).
  - **Immutable tags.** If the tag for the new version exists, the release fails before writing anything.
    It never moves or deletes a tag.
  - **Desktop check gate (FR-009 AC-3/AC-4).** The release tree records its supported Claude Code version
    in `scripts/claude-code-version`, the `claudeCode` pin in `vaiva.lock.json`. When that version differs
    from the last published release (or nothing is published yet), the release needs a passed record for
    exactly that version: `tools/build-plugin/desktop-checks/claude-code-<version>.json`, holding
    `{ "claudeCode": "<version>", "result": "passed", "decision": "<human decision ID>", "date": "YYYY-MM-DD" }`.
    Otherwise it fails, names the version and publishes nothing. A factory fix on an unchanged Claude Code
    version needs no manual step. The check procedure is in `tools/build-plugin/desktop-checks/README.md`.
  - **`main` stays releasable (iteration 3 ARCH-1, NFR-001, decision 83C8F726).** The same gate runs before
    a merge: the CI `checks` job reads a read-only checkout of `plugin-release` and runs
    `tools/build-plugin/desktop-gate.mjs`, which fails when `claudeCode` differs from the published version and there
    is no passed record. It runs on every pull request and on pushes to `renovate/**`, the branch Renovate
    tests before a branch auto-merge. Renovate never auto-merges `@anthropic-ai/claude-code`: the bump opens
    a pull request labelled `needs-desktop-check`, batched weekly (`before 6am on monday`). So a pin change
    reaches `main` only together with its record, and security fixes keep releasing with no manual step.
    The release-time check stays as defence in depth. Before the first release there is nothing to compare
    with; the release job then asks for the record of the current pin.
  - **One Claude Code pin (ARCH-7).** The plugin follows the workbench pin, `claudeCode` in
    `vaiva.lock.json`, rather than a pin of its own: both run on the same people's Claude Code, so one pin
    means one Renovate rule and one Desktop check per version instead of two pins to keep in step.
  - **Protection (SEC-006).** `.github/rulesets/plugin-release-branch.json` refuses deletion, force pushes
    and updates of `plugin-release`. `.github/rulesets/software-factory-tags.json` refuses creation,
    deletion and moves of `software-factory-v*`. Only the release job on `main` can write them: their one
    bypass actor is deploy keys (`DeployKey`), and the only deploy key with write access is the release key,
    held as an environment secret of `plugin-release` (see the CI and release trust boundary). The GitHub
    Actions integration is no longer a bypass actor. `tools/build-plugin/check-rulesets.sh` reports whether
    the rulesets (with their bypass actors), the environment's branch policy, the secret's scope and the one
    writing deploy key are in place, and prints the `gh api` command that creates a missing ruleset.
  - **Admin setup (one time, by a repository admin; record it as a human decision).**
    1. Generate a key pair: `ssh-keygen -t ed25519 -N "" -C plugin-release -f plugin-release-key`.
    2. Add `plugin-release-key.pub` as a deploy key named `plugin-release` with **write access**
       (Settings, Deploy keys). Remove write access from any other deploy key.
    3. Create the environment `plugin-release` (Settings, Environments). Deployment branches and tags:
       "Selected branches and tags", with the one rule `main` (branch). Add the environment secret
       `PLUGIN_RELEASE_DEPLOY_KEY` with the private key, then delete the local key files. Never add it as a
       repository secret.
    4. Apply both rulesets: `gh api -X POST repos/<owner>/<repo>/rulesets --input .github/rulesets/<file>.json`.
    5. Run `tools/build-plugin/check-rulesets.sh <owner>/<repo>`; every line must start with `ok:`.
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
- Residual risks, checked manually as part of the Desktop check, which runs only when the supported Claude
  Code version changes (requirements v2 FR-009 AC-3; CONTRACT section 8): that the pinned Claude Code
  version expands `${CLAUDE_PLUGIN_ROOT}` and `@file` in plugin commands and `${CLAUDE_PLUGIN_ROOT}` in
  plugin agents (the model otherwise sees the literal path), and the Desktop Code-tab smoke test. Checked
  once, for the first release: the `<git url>#<ref>` marketplace form, the gitsign signature on the first
  CI release, `$CLAUDE_ENV_FILE` for plugin SessionStart hooks, and the admin setup above.
- A clone at a different factory version than the installed plugin (the guard files differ) runs both
  guards, so each call is guarded and logged twice. That is the safe side of the trade-off.
