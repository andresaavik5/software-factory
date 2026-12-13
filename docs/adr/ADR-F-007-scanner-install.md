# ADR-F-007: Installing the pinned static scanners for plugin users
Date: 2026-12-13 · Author (agent): developer · Status: proposed · Requirement IDs: terk-claude-plugin FR-002 AC-3,
FR-016 AC-2 and AC-4, FR-017 AC-1 to AC-8, NFR-001, NFR-002, NFR-005, NFR-010, SEC-005, SEC-009, A-30 to A-37 ·
Decisions: requirements v5 sign-off 471C18F9 and B3A53597, 96EBD423, 67A2CACC, 48580CDF (human); the developer
decisions of iteration 8 · Amends: ADR-F-005, ADR-F-006

## Context
The factory's stage 4a (`tools/security-scan/scan.mjs`) refuses to start the reviews unless semgrep, gitleaks and
trivy are at exactly the versions in `tools/security-scan/scanners.json`. Plugin users who only use the desktop
app have none of them, and Homebrew or winget cannot give an exact older version reliably (A-31). v5 asks the
plugin to offer the install with the user's consent, the same way v4 offers jq and Node, with no new tool and no
npm dependency (NFR-002). Left to the developer: where the scanners go and how a new session finds them (A-35),
how the hashes reach scanners.json (SEC-009), and how the stage 4a message points to the install (FR-017 AC-8).

## Decision
- **One install script, printed by the preflight (FR-017 AC-1, SEC-005).** `scripts/install-scanner.sh <tool>` in
  the plugin. The preflight prints one line per missing or other-version scanner,
  `install <tool> <pin>: bash '<plugin root>/scripts/install-scanner.sh' <tool>` (on Windows the root as `C:/…`),
  and never runs it. `/factory-preflight` tells Claude to ask once, run only the printed commands after a yes and
  the permission prompt, and run the preflight again. No hook starts it. Linux gets instructions only (AC-6).
- **Pins and hashes from one file (A-30, SEC-009).** The script and the preflight read the version and the
  per-platform SHA-256 (`scanners.<tool>.sha256.{darwin-arm64,darwin-x64,windows-x64,linux-x64}`) from the
  plugin's copy of `scanners.json`, which the build ships byte for byte. `version` stays the first key, so
  Renovate's regex manager still finds it.
- **gitleaks and trivy (AC-2, A-34).** `curl --proto '=https' --tlsv1.2 -fsSL` downloads the release archive for
  the pinned version and this platform into a private temporary folder; its SHA-256 (`shasum`, `sha256sum` or
  `openssl`) must equal the pinned hash for *this* platform, or the file is deleted, nothing is installed and the
  message names the safety check without offering a way around it. Only the binary is extracted (`tar`; the
  Windows `.zip` with `unzip` or Windows' own `tar.exe`, because Git for Windows' tar cannot read zip).
- **semgrep (AC-3, A-32).** The first Python from `MIN_PYTHON` up (`python3.<minor>`, `python3`, `python` on
  PATH, then where winget, the python.org installer or Homebrew put it) runs `-m venv <dir>/venv`; the venv's
  Python runs `-m pip install --only-binary :all: semgrep==<pin>`. The system Python only ever runs `--version`
  and `-m venv`.
- **Per-user folder, found without a PATH change (A-35, AC-5).** `%LOCALAPPDATA%\software-factory\scanners` on
  Windows, `~/.local/share/software-factory/scanners` on macOS and Linux, outside the plugin folder (replaced on
  every update) and the workspace. Layout `<tool>/<version>/bin/<tool>` (semgrep: a link, on Windows a copy of
  pip's launcher, so the venv's python and pip never reach the PATH) and `<tool>/<version>/.installed`, written
  last after the tool reported the pin. A new version is installed next to the old one; other versions are removed
  only after that, and a failed install removes only what it started. A new SessionStart hook,
  `scripts/scanner-path.sh` (plugin only, workspace only, runs nothing but `jq` and folder listings), puts the bin
  folder of each complete install (the pinned one first) in front of the session's `PATH` through
  `CLAUDE_ENV_FILE`. The preflight looks there first too, so it sees what a new session sees.
- **Python declared once (NFR-005).** `PYTHON_VERSION=3.14` (offered) and `MIN_PYTHON=3.11` (accepted) in
  `scripts/minimum-versions`, kept current by the existing Renovate manager for that file (python-version
  datasource, minor line), never auto-merged. The Python install commands are the pinned ones of AC-4.
- **Hashes filled in by CI (SEC-009, human 67A2CACC).** `tools/build-plugin/scanner-hashes.mjs --write` (not in
  the plugin) reads each release's `<tool>_<v>_checksums.txt` and writes the table into scanners.json and its
  template copy. `.github/workflows/scanner-hashes.yml` runs it on a branch or pull request that changes
  scanners.json, commits the result with the workflow token, and starts factory-ci on that branch with
  `gh workflow run` (a push made with the workflow token starts no workflow). `renovate.json` ignores the bot's
  commits (`gitIgnoredAuthors`), so Renovate still treats the branch as its own.
- **Monthly pin moves (NFR-001, A-37, human 48580CDF).** The `security-scanners` group extends `schedule:monthly`.
- **CI on macOS and Windows (FR-017 AC-7, NFR-010).** `tools/build-plugin/ci-install-scanners.sh` runs the
  preflight, the printed install commands, the preflight again and the plugin's `scan.mjs` in a new workspace
  session, and requires each canary to be detected. It runs in a new `scanner-install-macos` job (macos-15) and in
  the `windows` job, before anything puts a scanner on the PATH. The plugin release needs both jobs.
- **Stage 4a message (FR-017 AC-8).** `scan.mjs` already names the scanner, the version found and the pin. The
  INCOMPLETE paragraph of `/factory-run` now adds that with the plugin the fix is `/factory-preflight`. `scan.mjs`
  stays unchanged, because projects copy it verbatim (SMB-SUP-5).

## Alternatives considered
- Homebrew, winget, pipx, uv, Go or Docker for the scanners: rejected by A-31 and NFR-002.
- Symlinks into one shared `bin` folder: they need a privilege on Windows. Per-version bin folders on the PATH
  work the same everywhere.
- Editing the user's shell profile or Windows user PATH: rejected; A-35 asks for no PATH or settings change.
- Typing the hashes in the pin pull request: rejected by SEC-009 (nobody types them in).
- A deploy key or GitHub App to push the hashes so CI starts by itself: one more credential to rotate; the
  workflow token plus `gh workflow run` needs none.

## Consequences
- No new runtime or npm dependency; curl, a SHA-256 tool, tar and Python's venv are already on both platforms.
- Every scanner pin move asks each plugin user once to re-install (at most monthly). Old versions are removed.
- The expected hashes for gitleaks 8.30.1 and trivy 0.77.0 are in scanners.json and its template copy (commit
  1547eb8, filled from the releases' checksums files under human decision D00D2BD7). Later pin moves get theirs
  from `scanner-hashes.yml`. Since iteration 9 (gate 8 ARCH-3) that workflow runs once per branch at a time
  (`concurrency`), and a run that finds the same hashes already on the branch stops without pushing, so the
  Renovate push and its pull request no longer race.
- **Open (needs a run on real machines or network):** that semgrep 1.188.0 runs natively on the `windows-latest`
  runner and finds its canary (A-33; if not, stop and ask the human), the exact Windows release asset names,
  `unzip` or `tar.exe` on the runner, the runner's Python (the CI script falls back to its tool cache), and that
  the workflow token may start factory-ci with `gh workflow run`.
- macOS runner minutes are billed at a higher rate. Since iteration 9 (gate 8 ARCH-2) `scanner-install-macos`
  runs only when the new `scanner-changes` job finds a change to the scanner pins, the install commands, the
  preflight, the plugin's scripts or hooks, the build or `ci.yml` (`tools/build-plugin/scanner-files-changed.sh`,
  which answers "run" whenever it cannot tell). `plugin-release` accepts the job as skipped only when
  `scanner-changes` succeeded and reported no change. The `windows` job still runs the install every time.
