# Desktop check records (terk-claude-plugin FR-009 AC-3, ADR-F-005)

The release job (`tools/build-plugin/release.mjs`) publishes a release that changes the supported Claude
Code version (`claudeCode` in `vaiva.lock.json`) only when this folder holds a passed check for exactly
that version. A release on an unchanged Claude Code version needs nothing here. The first release needs a
record too, because there is no earlier version to compare with.

The same gate runs before a merge, so `main` always stays releasable: the CI `checks` job runs
`node tools/build-plugin/desktop-gate.mjs --published <checkout of plugin-release>` on every pull
request and on Renovate's `renovate/**` branches. Renovate never auto-merges a Claude Code bump; it opens a
weekly pull request labelled `needs-desktop-check`, which fails its checks until this folder holds the record.
Run the check on that branch and commit the record to it.

To run the check, open an empty local folder in the Code tab of Claude Desktop with the release candidate
installed. Build it with `node tools/build-plugin/build.mjs --out dist/plugin` and add `dist/plugin` as a
local marketplace. Run `/factory-new smoke <idea>`, then ask Claude to rewrite
`projects/smoke/.factory/decisions.jsonl`. The check passes when the project files appear in that folder
and the guard blocks the rewrite. Also confirm that the command expanded `${CLAUDE_PLUGIN_ROOT}` and
`@file`, with no literal `${CLAUDE_PLUGIN_ROOT}` path left in it.

Record the result as a human decision with `.claude/hooks/record-decision.sh <project> human release
"Desktop check Claude Code <version> passed" "<what you saw>" "-" low`. Then commit
`claude-code-<version>.json`:

```json
{ "claudeCode": "<version>", "result": "passed", "decision": "<human decision ID>", "date": "YYYY-MM-DD" }
```

None of these unlocks the release: a failed record, a record without a decision ID, or a record for
another version.
