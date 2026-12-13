# ADR-F-006: Native Windows support for the software-factory plugin
Date: 2026-12-13 · Author (agent): developer · Status: proposed · Requirement IDs: terk-claude-plugin FR-002 AC-1 to
AC-6, FR-009 AC-2 and AC-5, FR-010 AC-4, FR-011 AC-5, FR-014 AC-3, FR-015, FR-016, NFR-002, NFR-005 to NFR-007,
NFR-010, SEC-002, SEC-005, SEC-008, A-20 to A-29 · Decisions: requirements v4 sign-off AB62956C (human), iteration 8
setup 2361D8AF (human) and the developer decisions of iteration 8 · Amends: ADR-F-005

## Context
Requirements v4 add Windows 11 on x64 as a supported platform, natively, without WSL. Claude Code on Windows
already needs Git for Windows and runs its Bash tool through Git for Windows' bash (A-20). Three things could
make the guard fail open there: a hook started by the wrong shell (A-21), paths in Windows spellings that the
guard's patterns do not match (A-22), and CRLF line endings in the scripts (A-23). Hooks also start more slowly
(A-24), and a PreToolUse hook that runs past its timeout is a non-blocking error in Claude Code. ADR-F-005 left
the hook-timeout fail-open (iteration 6 SEC-F-1, human risk acceptance 1869463A) as a tracked follow-up (5);
v4 NFR-007 and FR-015 AC-7 now require it fixed. Two points were left to the developer: the shell and path form
for hooks on Windows (A-21) and how the commands detect a live guard (SEC-008).

## Decision
- **Hook commands start bash (A-21, FR-009 AC-2, FR-015 AC-1).** Every hook command is
  `bash "${CLAUDE_PLUGIN_ROOT}/.claude/hooks/<script>.sh"` (plugin, `hooks/hooks.json`) or
  `bash "$CLAUDE_PROJECT_DIR/.claude/hooks/<script>.sh"` (clone, `.claude/settings.json`). Starting bash
  explicitly makes the hook independent of the executable bit and of Windows file associations: under Git Bash
  `bash` is Git's bash; under cmd.exe it is found on `PATH`. The build fails, naming `hooks.json`, when a hook
  command does not start with bash. Every script accepts the three path forms Claude Code may pass
  (`C:\Users\…`, `C:/Users/…`, `/c/Users/…`): `to_posix` in `workspace.sh` turns each into `/c/Users/…`
  before use. Node tools convert `/c/…` back to `C:\…` (`fromPosixPath` in `tools/workspace.mjs`) and run
  shell scripts through `bash` (`editor.mjs`), so printed paths are in Windows form (FR-015 AC-6).
- **Explicit timeout and a guard deadline (FR-015 AC-7, NFR-007).** Every hook sets `"timeout": 15` (seconds).
  `guard.sh` reads its input, detects the workspace without starting a process (it exits 0 outside one), then
  runs all checks in a child process with a watchdog. When the checks have not decided after
  `GUARD_DEADLINE=8` seconds, or end with any status other than 0 (allow) or 2 (block), the call is blocked
  with "split the command". The deadline is shorter than the timeout, so a slow, stalled or crashed guard
  never lets a call through. The checks also start fewer processes: one jq run reads every field, and the
  path helpers set `REPLY` instead of printing, so they need no subshell. Measured on macOS: median 28 ms per
  probe inside a workspace and 5 ms outside; a 3000-segment command decides in about 0.7 s; a jq that stalls is
  blocked after 8 s.
- **One canonical path form (SEC-002, FR-015 AC-2, A-22).** Before any rule is matched, file-tool paths and
  path words in Bash commands are canonicalised: forward slashes, `/c/` for a drive letter, `.` and `..`
  resolved, and lower case on a case-insensitive file system (Windows, and the default macOS file system,
  detected on the workspace itself). On Windows also: a `:stream` suffix (`::$DATA`) and trailing dots and
  spaces are removed from each part, and 8.3 short names (`PROJEC~1`) are expanded with `cygpath -m -l`, which
  ships with Git for Windows. A path that cannot be reduced to one form (`\\?\…`, UNC `\\host\share\…`, a
  drive-relative `C:x`, a short name that cannot be expanded) is blocked for every caller. Words with `$`,
  backquotes, globs or `~` are left as they are; the existing rules resolve or refuse them.
- **Line endings (FR-010 AC-4, FR-015 AC-3 to AC-5, A-23).** The release branch carries `.gitattributes` with
  `* -text`, so a clone made with `core.autocrlf=true` (Git for Windows' default) keeps the committed bytes.
  The build fails, naming the file, on a CR in a packaged text file. Every jq call in the hooks runs through
  `jqb`, which adds `--binary` on Windows. `signoff-hash.sh` removes a CR before each line end before hashing,
  so a CRLF copy of REQUIREMENTS.md has the hash of its LF content. The recorder hashes the previous record
  without its CR and appends after the existing bytes.
- **A Windows-safe tree (FR-010 AC-4, A-27).** The build fails, naming the file, on a symbolic link, two paths
  that differ only in letter case, a reserved name (`con`, `prn`, `aux`, `nul`, `com1`-`com9`, `lpt1`-`lpt9`, with
  or without an extension), `< > : " | ? *`, a name ending in a dot or space, or a path over 100 characters
  relative to the plugin root. The recorder and `/factory-new` refuse reserved project names on every platform.
- **Decision IDs without uuidgen (FR-015 AC-4).** The recorder uses `uuidgen` when present, otherwise 16 bytes
  from `/dev/urandom` (`od`), formatted as a version-4 UUID in upper case.
- **SEC-008: the commands check that the guard is running.** `/factory-new` and `/factory-run` begin with
  `` !`bash ".claude/hooks/guard-check.sh"` `` (in the plugin `${CLAUDE_PLUGIN_ROOT}/.claude/hooks/…`), whose
  output becomes part of the command text. `guard-check.sh` makes two checks. (1) It runs the real `guard.sh`
  on a throw-away workspace in `TMPDIR`, removed afterwards: a developer Write to a decision log must be
  blocked with "FACTORY GUARD", and a developer Write to source code must be allowed. A missing or CRLF-damaged
  guard, or a bash or jq that does not work, fails one of them. Nothing is written in the user's folders, so
  this works in a fresh folder, where the hooks may write nothing (FR-007, SEC-007). (2) In a plugin workspace
  it also needs `SOFTWARE_FACTORY_HOOKS=1`, which the SessionStart hook writes to `CLAUDE_ENV_FILE`. Without it,
  Claude Code did not run the plugin's hooks in this session. On failure it prints that the guard is not
  running, to stop and write nothing, to start a new session, to run `/factory-preflight`, and on Windows to
  check Git for Windows. The commands' frontmatter allows only this script
  (`allowed-tools: Bash(bash *guard-check.sh*)`). Because SessionStart does nothing in a folder that is not a
  workspace yet, `/factory-new` tells the user to continue with `/factory-run` in a new session.
- **Platforms and the first Windows release (FR-009 AC-3, AC-5).** The plugin declares its platforms in
  `tools/build-plugin/plugin/scripts/platforms` (`macos linux windows`), shipped in the release tree. A
  Desktop check record (ADR-F-005, `tools/build-plugin/desktop-checks/`) gets an optional `"platform"` field,
  `"macos"` or `"windows"`; a record without one is a macOS record. File names `claude-code-<version>.json` and
  `claude-code-<version>.<platform>.json` are accepted. The minor-line rule counts only macOS records. While no
  published release declares `windows`, a release whose source declares it also needs one passed Windows record
  (with a decision ID) for the current minor line; once one such release is published, no later release needs a
  Windows record. `release.mjs` and the pre-merge `desktop-gate.mjs` apply the same rule.
- **Preflight on Windows (FR-002, NFR-005, NFR-006).** The platform comes from `uname -s` (MINGW, MSYS, CYGWIN)
  or `OS=Windows_NT`; the architecture from `PROCESSOR_ARCHITEW6432`, `PROCESSOR_ARCHITECTURE` or `uname -m`.
  Windows on Arm gets a "untested" warning and is not refused. The minimum versions are declared once, in
  `scripts/minimum-versions` (Node major 26, jq 1.7.1 on Windows, Git for Windows 2.50.1), and Renovate proposes
  updates with automerge off. The script prints pinned install commands (`winget install --exact --id …`,
  `brew install …`, the Node.js `.pkg` with `pkgutil --check-signature`, Linux package manager commands) and the
  download page, and never runs an installer. `/factory-preflight` asks the user, and Claude runs only the
  printed command after a yes and the permission prompt (FR-002 AC-5, AC-6).
- **Windows CI (NFR-010).** The `windows` job in `ci.yml` runs on `windows-latest` with `shell: bash`. It turns
  off `core.autocrlf` before any checkout, checks out this repository and the project's locked tests with the
  same plain-git step as the other jobs, verifies the test lock, installs gitleaks as a pinned Go module, uses
  the image's jq (or a pinned jq from Chocolatey when it is missing or older than the minimum), and runs the
  build, guard, Windows, preflight, workspace and commands acceptance tests. `plugin-release` needs it.

## Alternatives considered (including "do nothing" and "write it ourselves")
- Do nothing (WSL only, v3): withdrawn by the signed-off v4 requirements.
- PowerShell copies of the hooks: two implementations of every rule to keep equal; rejected by NFR-002.
- A Node.js guard: one more runtime in the hook path, slower start-up, and a rewrite of a tested guard.
- Hook commands without `bash` (the script's shebang): depends on the executable bit and, on Windows, on
  file associations, which could open the script instead of running it (fail open, A-21).
- A size cap instead of a deadline: a cap alone does not bound a slow machine or a stalled jq. The deadline
  bounds both; no separate cap is needed for AC-7.
- SEC-008 by audit-log freshness: it cannot tell this session from an earlier one, and writes nothing in a
  fresh folder. Detecting the guard by running it, plus the SessionStart marker, needs no state.

## Consequences: security & maintenance cost
- New dependencies (direct/transitive): none (NFR-002). `cygpath`, `od`, `sha256sum` and bash come with Git for
  Windows; the CI job uses the same pinned actions and Go-module gitleaks as the other jobs, and Chocolatey only
  when the runner image lacks jq. · Maintainer health: Git for Windows and jq are mature, widely used projects.
  · Patch frequency: as before; the minimum versions move by Renovate pull requests a maintainer approves.
  · Exit cost: low (drop `windows` from `scripts/platforms` and the CI job).
- The guard is still a guardrail that reads command text, not a sandbox (ADR-F-005, "What the guard is not").
  The deadline closes the timeout fail-open; the run-time-built-path gaps accepted in 8680C1BF remain.
- **Not verified here (no Windows machine in this iteration; checked by the Windows CI job and the one Windows
  Desktop check, FR-009 AC-5):**
  - A-21 on the pinned Claude Code: which shell runs hook commands on Windows, and whether `bash` on that
    shell's `PATH` is Git's bash. If hooks were run by cmd.exe with only `Git\cmd` on `PATH`, `bash` could
    resolve to the WSL launcher (`System32\bash.exe`) or not be found. The acceptance tests cover cmd.exe
    with `Git\bin` first on `PATH`. If the Desktop check finds otherwise, the hook command must name Git's
    bash explicitly (for example through `CLAUDE_CODE_GIT_BASH_PATH`).
  - That Claude Code sources `CLAUDE_ENV_FILE` before `` !`…` `` expansions in plugin commands (the SEC-008
    marker relies on it), and that the `allowed-tools: Bash(bash *guard-check.sh*)` pattern lets the expansion
    run without a prompt on Claude Code 2.1. If it does not, the expansion fails and the command stops, which
    is the safe side.
  - The Developer ID name of the Node.js macOS installer; the command text asks for the Node.js publisher's
    "Developer ID Installer" certificate rather than a hard-coded team ID.
  - Timings on the Windows runner (NFR-007 budgets: < 1 s inside, < 200 ms outside a workspace).
  - The runner image's Git for Windows (at least 2.50.1) and jq (at least 1.7.1) versions.
  - The CI job reads the locked tests from `vars.TERK_PLUGIN_TESTS_REPO` (default
    `andresaavik5/terk-claude-plugin`, ref `vars.TERK_PLUGIN_TESTS_REF`, default `main`) with the workflow
    token, so that repository must be readable by it (public, or the variables pointed at a readable copy).
