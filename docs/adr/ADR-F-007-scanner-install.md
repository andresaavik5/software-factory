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
  *(Iteration 10: the repository is public, so hosted macOS minutes are free; the diff still keeps the job off
  the critical path when nothing changed, which matters given the runner shortage below.)*

## Amendment, iteration 10 (human decisions 70ACF026 and 4D768B30): CI installs and the macOS runner
### One CI installer for the pinned scanners
- **Problem.** PR #15 (run 49142602171) ended `SCAN INCOMPLETE` in the `checks` job: CI built gitleaks and trivy
  with `go install`, and such a build prints no version (`gitleaks ? is installed; the pinned version is 8.30.1`), so
  `scan.mjs` could not prove that the pinned version ran. The project template's CI had the same steps.
- **Decision.** Every CI job that needs a scanner runs `tools/ci/install-pinned-scanner.sh <scanners.json> <bin dir>
  <tool>...`: the factory `checks` job (all three, before the plugin build that needs gitleaks), the build's gitleaks
  in `scanner-install-macos` and `windows` (kept off the PATH, so the plugin's own install still starts clean),
  `plugin-release` (gitleaks), and, through an unchanged copy in `templates/project/.github/security-scan/`, the
  project template's scan and both image scans. gitleaks and trivy come from the upstream release archive, unpacked
  only if its SHA-256 equals the hash pinned in scanners.json for that platform (the same table and the same archive
  names as the plugin's install, SEC-009). semgrep comes from a private venv with `pip install --only-binary :all:`
  (A-32). Each tool must then report the pin. CI has no scanner version of its own any more: `GITLEAKS_VERSION` and
  its Renovate Go-module manager are gone, and `setup-go` remains only for gitsign in `plugin-release`.
- **Why not the suggested diff** (release binaries checked against the release's own checksums file): that file
  comes from the same place as the archive, so it proves only an intact download. The hash pinned in scanners.json
  was fixed after the 3-day release age and is the one users get (SEC-009), so CI now checks the same bytes.
- **Why not the plugin's `install-scanner.sh`.** It refuses Linux by design (FR-017 AC-6), writes the per-user
  folder that `ci-install-scanners.sh` must find empty, and its user messages are part of the requirements. The
  installer cannot live in the plugin's `tools/security-scan/` either: plugin scripts may not use the network
  (SEC-005). A unit test keeps the installer's archive names equal to the plugin's `sf_asset` for every platform,
  and the template copy equal to the source.
- **Residual risk.** semgrep's own Python dependencies stay unpinned and are not held back by the 3-day release age
  (SMB-DEP-8). Human decision 4D768B30: the accepted risk A-32 covers this too, in CI and in the plugin install.
  A project that edits its copy of the installer is not caught by `scan.mjs`, which checks only scan.mjs and
  scanners.json. The scan still fails unless each scanner reports the pin and finds its canary.

### When the macOS job gets no runner
- **What happened.** In run 49142602171 `scanner-install-macos` (runs-on `macos-15`, Apple silicon) was queued at
  17:47:03 and ended `cancelled` at 18:02:04 with no runner name and no steps. Its annotations, read with
  `gh run view`, say: "The job was not acquired by Runner of type hosted even after multiple attempts" and "Due to
  capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times."
- **Cause: outside the repository.** GitHub's hosted macOS arm64 pool had no free runner. Nothing in the repository
  cancels the job: `ci.yml` has no workflow `concurrency` group (only `plugin-release` has one, and it never
  cancels), `macos-15` is a valid hosted label, and `timeout-minutes: 30` counts only from the job's start. The
  repository is public, so billing or a spending limit cannot hold the job back.
- **What the repository now guarantees.**
  - A cancelled job is never a success. On a pull request its check is red. On a push to main `plugin-release`
    accepts the macOS install only as `success`, as `skipped` when `scanner-changes` reported no change, or, from
    v10, without a machine when the maintainer approved the release (FR-022, below).
  - A missed install can no longer turn green later (gate 9 ARCH-1). On a push to main, `scanner-changes` now
    compares with the commit the last plugin release was built from (`Built by tools/build-plugin/release.mjs from
    <commit>.` in the release commit), not with the commit before the push. A scanner change whose macOS install
    never ran keeps answering "true" on every later push until a release built after it goes out. No release yet,
    or a release commit that names no commit, also answers "true".
  - No job is marked `continue-on-error` and none has a fallback runner, so the install cannot pass without running.
- **What the maintainer does when it happens on `main` (FR-022, human 8F5F067C).** Open the run on GitHub. If everything
  else the release needs is fine, the run waits and shows "Review deployments". There are two choices:
  1. **Re-run the job.** Choose "Re-run failed jobs". If GitHub does not offer that while the run waits, choose "Review
     deployments", tick `release-without-mac-check` and choose "Reject" first. The re-run queues the macOS job again
     and the release after it. If it keeps failing, check githubstatus.com (Actions) for macOS incidents.
  2. **Approve the release without the check.** Choose "Review deployments", tick `release-without-mac-check` and choose
     "Approve and deploy". The approval counts only for that run and its commit. The run's page shows who approved
     and when.

  Without an answer nothing is published. On a pull request there is no approval, only the re-run.
- **What an approval means for users.** The scanner install of that version is untested on Apple silicon Macs, so users
  there may find that `/factory-preflight` cannot install a scanner. The signed release commit and tag say so. The check
  stays due on every later push to `main` until it has passed, so each release until then needs a passed check or a
  new approval.
- **One-time setup in the browser (repository administrator).** Until this is done, no approval is asked for and the run
  says what is missing. A normal release does not need it.
  1. Open the repository on GitHub and go to Settings > Environments. Choose "New environment", enter
     `release-without-mac-check` and choose "Configure environment".
  2. Tick "Required reviewers" and add the maintainer: a person, not a team. Add nobody else, because every reviewer
     listed here can approve.
  3. Leave "Prevent self-review" unticked. Otherwise the maintainer cannot approve a run that their own merge started.
  4. Untick "Allow administrators to bypass configured protection rules", if it is shown.
  5. Choose "Save protection rules".
  6. Under "Deployment branches and tags", choose "Selected branches and tags" and add the branch rule `main`. Add no
     secret.
- **How it works (v10, repaired in v11).** `mac-approval-offer` asks GitHub's API whether `scanner-install-macos` had a machine in any
  attempt of the run, and whether the environment has a required reviewer. A check that ran and failed is therefore not
  approvable after a re-run that gets no machine. `mac-approval` runs in the environment, so GitHub holds it until a
  reviewer answers. It then looks for an approval by a required reviewer in the run's review history, because a job
  can start without one. Both jobs have only `actions: read`, and any doubt publishes nothing.
  - `release.mjs --untested-apple-silicon <run>` writes the note into the commit and the tag. `scanner-changes` compares
    with the newest release commit that does not have the note.
  - If the check passes later and no packaged file changed, `release.mjs` adds a signed commit with the same files to
    `plugin-release`, with no new version and no tag (FR-011 AC-1). After it the check is no longer due.
  - *(v11, FR-022 AC-8)* On the first real run (factory-ci run 50075362650) the approval was not offered: the v10 job ran
    only when the workflow saw the Mac check as `cancelled` in a run it did not see as cancelled, and GitHub's own view
    inside the workflow evidently differed (A-63). From v11 the job runs whatever the workflow saw (`always()`, any
    result but `success`), and only GitHub's job list decides: the latest attempt `cancelled` with no runner and no step,
    and no attempt with a machine. The other paths of `plugin-release` (check passed, or not due) still publish nothing
    in a run the workflow sees as cancelled; only the approval path works there, and only after the human approves.
  - When the check is due and did not pass and no approval is offered, the job fails and its summary says why, the
    result the workflow saw, whether it saw the run as cancelled (job `run-cancelled`, which runs only then) and what
    GitHub's job list says for each attempt. It is never just skipped.
  - Every release, not only an approved one, is refused when it would put older content on top (FR-024, below).
  - Alternatives not taken: an approval flag in a commit or a repository variable (no proof of who approved, not tied to
    one run); a required reviewer on `plugin-release` itself (every release would then need an approval).
- **What the human must check on GitHub** (not visible or changeable from the repository):
  1. The branch protection or ruleset for `main`: its required status checks include `checks`, `windows`,
     `scanner-changes` and `scanner-install-macos`. GitHub counts a skipped job as passed, which matches the release
     rule. If `scanner-install-macos` is not required, a pull request whose macOS install was cancelled can still be
     merged; the release on main then waits until the install passes.
  2. Repository settings, Actions, General: GitHub-hosted runners are allowed, and no policy limits macOS labels.
  3. The account's Actions usage: no other workflows hold the macOS concurrency (5 macOS jobs at a time on the
     Free plan).
- **Not done, offered as an option.** `macos-15-intel` would test the Intel archives instead of Apple silicon, and
  GitHub is retiring its Intel images, so the job stays on `macos-15`. A self-hosted Mac is excluded (NFR-010).

### Rehearse the approval before a merge (FR-023)
A rehearsal is a factory-ci run started by hand on a branch. It goes through the same jobs and the same conditions as a
release from `main` (confirm that the Mac check got no machine, offer the approval, wait, confirm who approved, decide),
but it waits in its own environment `release-approval-rehearsal`, and its last job, `release-rehearsal`, runs the release
script without signing or pushing and only shows which version would have been released. Approving a rehearsal publishes
nothing: no job of a rehearsal uses `plugin-release` or `release-without-mac-check`, reads a secret, can sign or has a write
permission, and the real release still runs only for a push to `main`.

**One-time setup in the browser (repository administrator).**
1. Open the repository on GitHub and go to Settings > Environments. Choose "New environment", enter
   `release-approval-rehearsal` and choose "Configure environment".
2. Tick "Required reviewers" and add the maintainer: a person, not a team. Add nobody else, so the maintainer is the only
   one who can approve.
3. Leave "Prevent self-review" unticked, so self-review is allowed: the maintainer approves the rehearsal they started.
4. Untick "Allow administrators to bypass configured protection rules", if it is shown, so the bypass is off.
5. Choose "Save protection rules".
6. Leave "Deployment branches and tags" at "No restriction", because a rehearsal runs on a branch. Add no secret and no
   variable: the environment holds no secret.

Without this environment, or without a required reviewer in it, a rehearsal fails and names `release-approval-rehearsal`.

**How to start a rehearsal.** Open the repository's Actions tab, choose the workflow factory-ci on the left, then choose
"Run workflow". Pick the branch to rehearse, tick "Rehearse the release approval on this branch (publishes nothing)" and
choose "Run workflow". The Mac check then counts as due, even if the branch changes no scanner file.

**What to expect.**
- If GitHub has no Apple silicon Mac for `scanner-install-macos`, the run waits and shows "Review deployments". The text
  says that this is a rehearsal and that approving publishes nothing. Choose "Review deployments", tick
  `release-approval-rehearsal` and choose "Approve and deploy". The run then names who approved, and `release-rehearsal`
  shows the version that would have been released and that it would say it was not tested on an Apple silicon Mac.
- Every rehearsal's summary shows the result the workflow saw for the Mac check, whether it saw the run as cancelled, and
  what GitHub's job list says.
- If GitHub had a Mac for the check, the run says that the approval was not tried out and that the run is no proof. A
  rehearsal is proof only when GitHub really had no machine: cancelling the job by hand does not count (A-65). Start
  another rehearsal later.

**When a rehearsal is needed.** Any later change to the approval or release conditions or steps (the jobs `run-cancelled`,
`mac-approval-offer`, `mac-approval`, `plugin-release`, `release-rehearsal`, their `if:` and `needs:`, or
`tools/build-plugin/release.mjs`) needs a rehearsal before its merge, on the commit that will be merged. An update that
only moves a pinned version does not need one.

### An old run cannot replace newer content (FR-024)
Each release commit on `plugin-release` ends with "Built by tools/build-plugin/release.mjs from <commit>.". From v11
`release.mjs` checks for every release, also when the Mac check passed or was not due, that this commit is in the history
of the commit being released. If it is not, for example because someone pressed "Re-run" on an older run on `main`, the
release fails, changes no branch and no tag, names the commit of the last release, says that a newer version is already
released and says to use the newest run on `main`. Re-running the run of the last release itself changes nothing and
does not fail.

If the last release commit names no commit, or one that is not in the repository, the release fails and says that the
order of the releases cannot be confirmed. Nothing but the release job can write that branch, so this means that something
else wrote it. Do not release until the maintainer has looked at the newest commit on `plugin-release` and compared it with
`main`. If it is wrong, an administrator must restore the branch to the last correct release commit, which needs the
branch ruleset to be paused for that one change (ADR-F-005).

**Runs from before v11 are not protected.** This check protects runs from v11 on only, because a re-run uses the workflow
and scripts of its own commit. Runs on `main` from before the v11 merge must not be re-run or approved after v11 is
released, until GitHub no longer allows it, which is about 30 days after each run started. Examples: runs 49488126346,
49492586613 and 50075362650. On `main`, re-run or approve only the newest run.

### Known CI gaps, unchanged
From requirements v9 the cross-repository jobs `migration` and `workbench-acceptance` are opt-in (FR-021): each runs
only when its repository variable (`HEALTH_CHECK_REPO`, `VAIVA_PANEL_REPO`) is set, and otherwise the run shows a
notice that the check did not run. See "Cross-repository checks" in `docs/UPGRADES.md` for how to turn them on and
what that needs.
