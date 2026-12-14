# ADR-F-008: Windows ships untested; one status from the Desktop check records
Date: 2026-12-14 · Author (agent): developer · Status: proposed · Requirement IDs: terk-claude-plugin FR-009 AC-5,
FR-016 AC-4 and AC-5, FR-018 AC-1 to AC-7, NFR-001, NFR-006, NFR-010, A-19, A-38 to A-41 · Decisions: requirements
v6 sign-off F1BAD586; human E242D3B3, ECB13E50, 1DC888DE, 1B502AB3, 53E8DCFC · Amends: ADR-F-005, ADR-F-006

## Context
v4 (ADR-F-006) made the first release that declares Windows wait for one passed Windows Desktop check record. Nobody
can run that check now (human E242D3B3), so PR #17 failed at the CI Desktop check gate. v6 drops that gate and asks
that Windows users be told, where they will see it, that their version is untested, until a passed Windows record
is committed (FR-018). The status must have one source (A-39), and the README and the guide must not drift from it.

## Decision
- **No Windows gate (FR-009 AC-5).** `release.mjs` and `desktop-gate.mjs` apply only the macOS minor-line rule.
  The code that read the published release's `scripts/platforms` and asked for a Windows record is removed, and
  so is `scripts/platforms` (nothing else read it). A Windows record still never counts for the minor line.
- **Status from the records (FR-018 AC-6).** `windowsStatus()` in `build.mjs` returns `checked` when
  `tools/build-plugin/desktop-checks/` holds any record with `platform: "windows"`, `result: "passed"` and a
  non-empty `decision`, for any Claude Code version, and `untested` otherwise. A later minor line does not bring the
  status back (human 1DC888DE). The build writes it to `scripts/windows-status` in the plugin.
- **Documentation must match (FR-018 AC-6).** Each part of the notice in the plugin README
  (`tools/build-plugin/plugin/README.md`) and in `docs/plugin-setup-guide.html` is enclosed in
  `<!-- windows-untested -->` … `<!-- /windows-untested -->`. The build fails and names the file when the status is
  `untested` and a file has no marked block, when it is `checked` and a file still has one, or when the markers do
  not pair up. Ending the status is therefore one pull request: commit the record, delete the marked blocks, and
  say "Windows 11 on x64 is supported" in the guide.
- **Where the notice appears (A-40).** The preflight prints one `warn` line on Windows (x64 and Arm) while the
  baked status is not `checked` (a missing file counts as untested), which ends the run with "Preflight passed with
  warnings" and exit 0. `/factory-preflight` tells Claude to explain it in plain words, say the user can carry on,
  and say what to watch for and what to do, with no stop, refusal or confirmation. The README has a marked
  "Windows: untested for now" section and a marked clause in its platform line; the guide has labelled
  `<aside role="note">` notices in the "Which computers work" card and at the start of the Windows path, and the
  troubleshooting entry "Something went wrong on Windows" (`#windows-problems`). A small page script opens that
  `<details>` entry when the page is opened at its anchor. The CHANGELOG 1.1.0 entry records the untested status as
  history and is not marked. The factory's own agents and commands are unchanged (FR-004 AC-1, AC-7).
- **One reporting route (FR-018 AC-5).** An issue in `andresaavik5/software-factory` on GitHub, the repository of
  the install line. No e-mail address or other channel.

## Alternatives considered (including "do nothing" and "write it ourselves")
- Do nothing: the release stays blocked on a check nobody can run (rejected by the human, E242D3B3).
- A hand-set `windowsUntested` flag in a JSON file: a second source that can disagree with the records (A-39).
- Generate the notice text into the README and guide at build time: the guide is read from the repository, not the
  build, so it would need a generator step and still a committed output. The marker check is about 25 lines.
- Keep `scripts/platforms` for possible later use: nothing reads it; fewer files to maintain.

## Consequences: security & maintenance cost
- New dependencies (direct/transitive): none · Maintainer health: n/a · Patch frequency: n/a · Exit cost: delete
  the marked blocks and commit a passed Windows record; the build then drops the warning by itself.
- Risk accepted by the human (E242D3B3, medium): Windows users run a version whose guard nobody has proven on
  Windows; FR-018 makes that visible to them. The locked Windows acceptance tests stay an opt-in gate (6EA3B1B1).
