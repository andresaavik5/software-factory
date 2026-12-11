# ADR-F-004: Prototype stage, in-place requirements review and hashed sign-off
Date: 2026-12-11 · Author: orchestrator (factory change) · Status: proposed (merged only after the human approves the PR)

## Context
Humans signed off requirements by reading REQUIREMENTS.md in the terminal. Problems with the wording,
or with how a screen would actually work, showed up only in the UX and UI reviews, at least one whole
iteration later. Sign-off also had no binding to exact content: the file could change after sign-off
without anything noticing before the tests were written.

## Decision
- **New stages** between requirements and tests: `prototype` (web projects only) and
  `requirements-review` (a loop that ends in sign-off). Non-web projects skip the prototype, with an
  orchestrator decision recording why.
- **Prototyper agent** (Sonnet): static HTML and CSS only (no JavaScript, no external resources), writes
  only `.factory/prototype/`, and tags every screen with its requirement IDs (meta tag, visible note,
  `data-req`, `manifest.json`). The guard freezes the prototype once a sign-off exists.
- **Editable review page**: `tools/requirements-review/editor.mjs` writes a local `review.html` (stdlib only;
  the inline script is pinned in the page's CSP by its hash, and requirement text is rendered as plain text).
  Edits are kept in the browser until saved, then **saved as a JSON file** (File System Access API, or a
  download as a fallback). No local server: it would be a listening process with CSRF and DNS-rebinding
  surface, for a step a file save does as well. The orchestrator moves a downloaded file into
  `review-edits/`; the analyst logs each edit as a human decision, then applies it.
- **Sign-off hash**: `tools/requirements-review/signoff-hash.sh` is the one definition. It hashes
  REQUIREMENTS.md without its `Status:` line, so the status and decision ID can be written afterwards
  without changing the hash, plus a hash over the prototype files. The result goes in `SIGNOFF.json` and
  in the human sign-off decision record. The guard blocks every test-designer write unless the hash still matches.
- **The developer may not read the prototype** (guarded). The prototype isn't built to the stack or the
  baseline, and copying it would ship unreviewed markup. The approved wording reaches the build through
  the test-designer, who reads the prototype for labels and flow order, and through UX and UI review
  findings, which compare the build with the signed-off prototype.

## Consequences
- No new dependencies. The parser moved from `build.mjs` into the shared `parse.mjs`, with byte-identical output.
- The developer may need an extra rework round for layout fidelity, which the prototype reviews catch.
  Alternative, not chosen: let the developer read the prototype but not copy it, which can't be enforced.
- The developer's read block is a path heuristic: a search over the whole project can still show prototype lines.
- Existing projects are past the tests stage and are unaffected until their requirements reopen.
