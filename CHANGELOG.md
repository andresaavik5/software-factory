# Changelog

## [Unreleased]
- The factory as the `software-factory` Claude Code plugin (marketplace `terk`), built from this repository
  by `tools/build-plugin/` and published by CI to the `plugin-release` branch on every change (ADR-F-005).
  Projects live in the folder Claude is opened in; the plugin's hooks do nothing elsewhere and step aside in
  a clone. New `/factory-preflight`. Guide: `tools/build-plugin/plugin/README.md`.
- Factory commands load the constitution as `@CLAUDE.md`, say when a project does not exist in the folder,
  and show the allowed project-name form. The scripts and page tools refuse invalid names with that form.
- Guard: namespaced plugin agent names (`software-factory:<agent>`) get the same rules (only this plugin's
  prefix is stripped), and unparsable hook input is blocked (fail closed).
- Plugin releases (requirements v2): each release gets a signed, immutable tag `software-factory-v<version>`;
  a release that changes the supported Claude Code version needs a passed Desktop check record
  (`tools/build-plugin/desktop-checks/`); rulesets for the release branch and tags in `.github/rulesets/`,
  checked with `tools/build-plugin/check-rulesets.sh`. The guide adds a pinned install and a signature check.
- Plugin hardening: hooks, the recorder and the page tools never write through a link or outside the
  workspace; the plugin guard steps aside only for a byte-identical, registered clone guard; subagents may not
  change `.claude/`; the clone's permissions (ask before merge or GitHub API; no curl, wget, npm publish or
  `.env` reads) apply in plugin workspaces; the recorder walks up to the project and never starts an orphan
  chain inside a workspace; a SessionStart hook exports the workspace paths. Publishing pages from
  `/factory-run` is opt-in (only when the artifact file exists).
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
