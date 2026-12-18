# Changelog

## [Unreleased]
- Agents write files with the file tools, never inside shell commands. A developer run lost 9 hours overnight
  because a script it wrote through the shell contained the text `gh api`, which the permission rules treat as a
  command that must ask the human; a second such command was blocked by the guard for the same reason. CLAUDE.md
  ("Tools: write with the file tools, run with the shell"), the developer and the test-designer now say so.
- The prototype is now the whole product, clickable end to end. It opens on the product's first screen instead of
  a list of screen links, uses one app shell with navigation on every screen, completes every user journey by
  clicking, reaches error and success states the way a user would, and has a finished, high-fidelity look at desktop
  and phone width. Requirement tags sit in a Review layer that is off by default. A new check,
  `tools/requirements-review/prototype-check.mjs`, proves every link and flow step exists, nothing loads from outside
  and every page carries the offline Content-Security-Policy; a failed check goes back to the prototyper without
  asking the human.
- Fewer questions, and readable ones. The factory now asks the human at two moments per requirements version: one
  sign-off card (with the defaults it decided, any question that has no safe default, and a run mandate: run to
  release, or ask before merge), and only again for something the mandate never covers (escalation, a new critical or
  high finding, a check that really failed, locked tests, guard blocks, money, deletions). Every question uses a
  decision card (`templates/factory/DECISION-CARD.template.md`): plain words, no internal IDs, what each option leads
  to, the recommendation first. Interrupted scans and CI jobs with no runner are retried once before asking. Approvals
  the orchestrator gives under a mandate are recorded as its own and reported first. CLAUDE.md, "Human decisions".
- The approval of a plugin release without the Apple silicon Mac check is repaired (terk-claude-plugin v11, human
  A1BD235A). On its first real run it was not offered. It now depends only on GitHub's job list, not on what the workflow
  calls the result, and a run that offers no approval says why. A rehearsal, factory-ci started by hand with "Rehearse the
  release approval", tries the approval on a branch and publishes nothing. It needs the environment
  `release-approval-rehearsal`, set up once (ADR-F-007, "Rehearse the approval before a merge").
- An old run can no longer replace newer plugin content (v11, FR-024): every release fails when the commit of the last
  release is not in its history. Runs on `main` from before v11 are not protected: do not re-run or approve them.
- The workbench images and the kit wait for a real test (terk-claude-plugin v10, human 1CC6D6BE): `images`,
  `lock-writeback` and `release` run only when `workbench-acceptance` really ran the panel's tests and they passed. While
  `VAIVA_PANEL_REPO` is not set they are skipped, and the notice says so.
- The maintainer may approve a plugin release in the browser when GitHub has no Apple silicon Mac for the scanner
  install check (human 8F5F067C). It needs the environment `release-without-mac-check` with a required reviewer, set up
  once (ADR-F-007, "When the macOS job gets no runner"). The signed commit and tag of such a release say that it was
  not tested, and the check stays due until it has passed. Releases with a passed check work as before.
- Cross-repository CI checks are opt-in (terk-claude-plugin v9, human 8ED022FD): `migration` runs only when the
  repository variable `HEALTH_CHECK_REPO` is set and `workbench-acceptance` only when `VAIVA_PANEL_REPO` is set. Without
  the variable the job passes and the run shows a notice that the check did not run; a value that is not
  `owner/name`, or a repository the workflow cannot read, fails the job with a plain error. The hard-coded repository
  names are gone, and no credential was added (docs/UPGRADES.md, "Cross-repository checks").
- Renovate looks up the Windows CI job's jq through the nuget datasource on the Chocolatey community feed, because it
  has no chocolatey datasource ("Unknown datasource").
- No UI review without a web interface (terk-claude-plugin v8, human C6B3DAE6 and 3653F553): when `state.json` and
  `SIGNOFF.json` say `web: false`, the prototype hash is `none` and the orchestrator's "Prototype skipped" decision
  exists, the orchestrator does not spawn `ui-reviewer`. It records a "UI review skipped" decision and writes a fixed
  stub (`Verdict: SKIPPED`, in `factory-run.md`); the approval gate checks the conditions itself and treats a stub
  that fails them as a missing review. The UX review and the other reviews always run. The status page shows the
  stub as "skipped". Plugin 1.3.0.
- Leaner gate rounds, with every safeguard kept. On rework iterations the approval gate may carry over its
  previous `npm audit` result, once, when no package manifest or lockfile changed since that iteration's commit
  (it re-checks the file list itself); tests, lint, typecheck and its own full static scan always run again.
  REWORK verdicts give the developer a deduplicated Remediation Checklist: one item per root cause, every
  reviewer finding still cited, and a coverage line for each critical, high, MUST and failing-test finding.
- Pinned versions brought current (terk-claude-plugin v7, ADR-F-009): ten GitHub Actions (all on Node.js 24 or
  composite now), syft 1.57.2, gitsign v0.18.0, semgrep 1.189.0, Claude Code 2.1.332 (npm `stable`, which Renovate
  now follows), jq 1.8.2 for the Windows CI job and Python 3.15 for new semgrep installs. A weekly workflow fails when
  Renovate's Dependency Dashboard has not been updated for 14 days, and a last CI job searches the run's logs for
  Node.js 20 deprecation notices.
- semgrep Intel Mac exception (human FEC21954): Intel Macs, decided by the hardware, install and run semgrep 1.182.0
  with Python 3.14, the last version with an Intel Mac wheel; scan.mjs records it and the gate accepts it only on an
  Intel Mac. CI proves it on GitHub's hosted Intel macOS runner (release gate and weekly), and fails with a message
  to remove the exception when it no longer works or is no longer needed.
- Windows support ships untested (human decision E242D3B3, ADR-F-008): no release and no CI check needs a Windows
  Desktop check record any more. Until a passed Windows record is committed, the preflight warns on Windows, and
  the plugin README and the setup guide say Windows is untested, what to watch for and what to do ("Something went
  wrong on Windows"). The build fails if those notices disagree with the Desktop check records.
- CI and the project template install semgrep, gitleaks and trivy one way, `tools/ci/install-pinned-scanner.sh`
  (projects: `.github/security-scan/install-pinned-scanner.sh`), from the versions and SHA-256 hashes in
  scanners.json. `go install` builds report no version, so the static scan stayed INCOMPLETE in CI (iteration 10,
  ADR-F-007). The macOS scanner install on main now compares with the last plugin release, so a run whose macOS
  job got no hosted runner cannot let a later push release the untested change.
- The factory as the `software-factory` Claude Code plugin (marketplace `terk`), built from this repository
  by `tools/build-plugin/` and published by CI to the `plugin-release` branch on every change (ADR-F-005).
  Projects live in the folder Claude is opened in; the plugin's hooks do nothing elsewhere and always
  run inside one (iteration 4). New `/factory-preflight`. Guide: `tools/build-plugin/plugin/README.md`.
- Factory commands load the constitution as `@CLAUDE.md`, say when a project does not exist in the folder,
  and show the allowed project-name form. The scripts and page tools refuse invalid names with that form.
- Guard: namespaced plugin agent names (`software-factory:<agent>`) get the same rules (only this plugin's
  prefix is stripped), and unparsable hook input is blocked (fail closed).
- Plugin releases (requirements v3, iteration 6): a Desktop check record covers its Claude Code minor line
  (major.minor), so a patch-level Claude Code change (2.1.0 to 2.1.346) releases with no manual step; only a
  move to a new minor or major line needs a record for that line, and the failure names it (`2.2.x`).
- CI: every checkout of this repository works with its SHA-256 object format (iteration 6).
- Known gaps, accepted at merge of iteration 6 (human decision 1869463A, gate escalation BD151DEA): a padded Bash command can outlast the guard hook and fail open (SEC-F-1 = ARCH-5), and Renovate still holds Claude Code patch bumps for a weekly manual merge (SMB-DEP-4, ARCH-1). ADR-F-005 is corrected and lists both fixes as follow-ups.
- Plugin releases (requirements v2): each release gets a signed, immutable tag `software-factory-v<version>`;
  a release that changes the supported Claude Code version needs a passed Desktop check record
  (`tools/build-plugin/desktop-checks/`); rulesets for the release branch and tags in `.github/rulesets/`,
  checked with `tools/build-plugin/check-rulesets.sh`. The guide adds a pinned install and a signature check.
- Plugin hardening: hooks, the recorder and the page tools never write through a link or outside the
  workspace; the plugin guard steps aside only for a byte-identical, registered clone guard (removed in
  iteration 4); subagents may not
  change `.claude/`; the clone's permissions (ask before merge or GitHub API; no curl, wget, npm publish or
  `.env` reads) apply in plugin workspaces; the recorder walks up to the project and never starts an orphan
  chain inside a workspace; a SessionStart hook exports the workspace paths.
- Plugin hardening (iteration 3): the plugin guard and audit hook decide once per session, at SessionStart,
  whether to step aside for a clone (removed in iteration 4), and only for the exact canonical registration of byte-identical hooks;
  a subagent shell command that names a `.claude/` folder may only read (or run the recorder). The recorder
  refuses an unknown project name in a workspace instead of starting a new trail. Publishing pages from
  `/factory-run` is opted in only by the human, stored outside the folder (`publish-target.mjs`), and only to
  an artifact the user owns. `gh` with global flags (`gh -R o/r pr merge`) gets the same rules, and inline
  tokens are redacted in the audit log.
- Plugin release protection (iteration 3): the release job runs in the `plugin-release` environment (main
  only) and publishes with a deploy key held only there; deploy keys are the rulesets' only bypass actor, so
  no other workflow can write the release branch or tags (`check-rulesets.sh` verifies the setup). Pull
  requests and Renovate branches fail when the Claude Code pin changes without a Desktop check record, and
  Renovate no longer auto-merges Claude Code (weekly, labelled `needs-desktop-check`), so `main` stays
  releasable.
- Plugin hardening (iteration 4, human decision DB3141B6): the plugin guard and audit hook never step aside,
  so nothing an agent writes can switch them off; in a clone with the plugin installed both guards run and
  each call is recorded once (claimed by `tool_use_id`). Subagents may not write the workspace's `.claude/`,
  `~/.claude/` or the plugin's own files; a `.claude/` folder inside a project's source tree stays writable.
  `sort`, `uniq` and `file` left the `.claude` read-only list and get per-option checks in the VAIVA working
  copy; `rg --hostname-bin` is refused. Subagents may not opt in to publishing or record a decision as the
  human (except the requirements-analyst's review edits and sign-off), and an opt-in needs a human decision
  of stage `publish`. The CI Desktop gate fails on any `plugin-release` lookup error except a missing branch.
  The guide states that the guard is a guardrail, not a sandbox. Existing published pages: see
  `docs/UPGRADES.md`, "Publishing opt-in moved to your user settings".
- Plugin hardening (iteration 5, human decision B37D0560): a redirection target (`>|`, `>&`, `&>`, …) is
  always checked as a write target, and the plugin's tools run only in a true command position with no `..`
  in their path; the guard follows `cd`/`pushd`, does not trust `~name`, protects the `.claude/` of the folder
  Claude Code was opened in, and matches the human-only checks with quotes removed (`hu''man`).
  Known gaps, accepted for this release (human decisions 8680C1BF and 37773C57): the `cd`/`pushd` following assumes every `cd` succeeds and persists, so relative paths after `cd`/`pushd` are not reliably covered (SEC-F-1, ARCH-1); line continuation, `CDPATH`, `cd -` and ANSI-C `$'…'` quoting get past the guard or the human-only checks (SEC-F-2, SEC-F-3, CODE-1); long chained commands exceed 100 ms (ARCH-2); paths built at run time stay uncovered. Use Claude Code's sandbox and `permissions.deny` (ADR-F-005).
- Factory pipeline: a `prototyper` agent (static HTML/CSS prototype for web projects, screens tagged with
  requirement IDs) and a requirements review loop. The human edits a local `review.html` in place, every
  saved edit is logged as a human decision, and sign-off is recorded against a hash of the requirements and
  the prototype (`SIGNOFF.json`). New stages `prototype` and `requirements-review`; the guard blocks the
  test-designer until a matching sign-off exists, keeps the developer out of `.factory/prototype/` and freezes
  the prototype after sign-off. The UX and UI reviews compare the build with the signed-off prototype (ADR-F-004).
- Guard: registered for every tool. In a VAIVA run the working copy is an allowlist, and agents may not
  write the working copy's `.git` or `.claude` (SEC-F-2).
- `publish` checks the working copy's `.git` before preflight. The credential helper and doctor git calls
  never read repository or system config (SEC-F-16).
- Install proxy: a fixed `images.proxy` image for every profile (ARCH-4). It enforces that the TLS SNI
  matches the CONNECT host and refuses ECH. IPv4-mapped IPv6 is classified in every notation (SEC-F-3, CODE-4).
- CI:
  - one registry, `registry.riigipilv.ee/vaiva`, with digest write-back, auto-merge, patch tags and the
    kit published to `kit-release` (ADR-F-003, ADR-F-002);
  - semgrep 1.188.0 with local bash rules instead of the missing `p/bash` (SEC-F-19).
- `doctor` warns when a newer release tag exists. Runtime EOL and upgrade plan: `docs/UPGRADES.md`.
- Check rules changed: no

## [1.4.0]
- VAIVA engineer workbench: `bin/vaiva` (doctor, checks, sandbox, records, pages, publish, resume,
  verify-trail, doc-check), VAIVA agents and `/vaiva-*` commands, guard rules for agents.
- Developer kit 1.2.0 (`bin/vaiva-dev`) built from the same `rules/`.
- Check rules changed: yes
