# VAIVA process

VAIVA turns an imported app into a production-ready, reviewed release. Agents run locally in Claude
Code on the engineer's workstation; the control panel only records, ingests and deploys.

## Stages of a run
1. **Claim** in the panel (`bin/vaiva claim <request>`), then `/vaiva-start <request>` in Claude Code.
2. **Discovery**: the `repository-discovery` agent runs `bin/vaiva check analyze` and
   `bin/vaiva check inventory`.
3. **Requirements**: the `requirements-analyst` drafts REQUIREMENTS.md and the overview
   (`bin/vaiva check validate-overview`). The engineer renders pages with `bin/vaiva render`, relays the
   owner's sign-off with `bin/vaiva record-owner-decision` and own answers with `bin/vaiva record-answer`;
   `/vaiva-continue <run>` continues.
4. **Existing artefacts**: the `existing-artefact-adoption` agent (`bin/vaiva check baseline`,
   `bin/vaiva check hollow-check`, `bin/vaiva check non-hollow`).
5. **Tests**: the `test-designer` writes and locks acceptance tests (`bin/vaiva check verify-lock`).
6. **Development**: the `developer`; repository code runs only through `bin/vaiva sandbox`.
7. **Production readiness**: the `production-readiness` agent until `bin/vaiva check readiness` passes.
8. **Reviews**: `architecture-reviewer`, `security-reviewer`, `code-reviewer`, `ux-reviewer`,
   `ui-reviewer`, and the `dast` agent; then the `approval-gate` (ratings: `bin/vaiva check rating`).
9. **Publish** after every stage: the engineer runs `bin/vaiva publish --run <run>` (signed commit to
   `vaiva/runs/<run>`). Agents may never publish, push or merge.

Patch requests use `/vaiva-patch <request>`; a handed-over run continues with `/vaiva-resume`.

## Git hosts: GitHub and GitLab
The factory works with both `gh` (GitHub pull requests) and `glab` (GitLab merge requests). The panel
opens the pull request or merge request on the owner's source repository; merging is a human
decision (`gh pr merge` / `glab mr merge` are blocked for agents by `.claude/hooks/guard.sh`).

## Factory pipeline commands
`/factory-new`, `/factory-run`, `/factory-status` and `/factory-trace` run the generic factory
pipeline (see CLAUDE.md). Before tests, a web project gets a static prototype from the `prototyper` agent
and the human reviews and edits the requirements in place on a local page
(`node tools/requirements-review/editor.mjs <project>`) until they sign off; tests are locked out until a
sign-off whose hash matches REQUIREMENTS.md exists. VAIVA runs don't use the prototyper: the app already exists.

## Other workbench commands
- `bin/vaiva version` and `bin/vaiva doctor` (preflight), `bin/vaiva handover` and `bin/vaiva release`
  (see HANDOVER.md), `bin/vaiva resume`, `bin/vaiva login`.
- `bin/vaiva verify-trail --dir <project>/.factory` checks a hash-chained decision trail.
- `bin/vaiva doc-check` keeps these guides in step with the commands, agents and subcommands.
- `bin/vaiva check profile`, `bin/vaiva check verify-package` and `bin/vaiva check agreement` handle
  developer-kit packages (see DEVELOPER-GUIDE.md).
