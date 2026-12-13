# Desktop check records (terk-claude-plugin FR-009 AC-3/AC-4, A-19, ADR-F-005)

A Desktop check covers a Claude Code **minor line** (major.minor, for example `2.1.x`). Versions are
compared on their major and minor numbers only; patch numbers and pre-release suffixes are ignored.

The release job (`tools/build-plugin/release.mjs`) publishes a release that moves the supported Claude Code
version (`claudeCode` in `vaiva.lock.json`) to another minor line than the last published release (for
example 2.1.x to 2.2.0 or 3.0.0) only when this folder holds a passed check for that line. A release on the
same version, or after a patch-level change within the line (for example 2.1.0 to 2.1.346), needs nothing
here. The first release needs a record for the current line, because there is no earlier release to
compare with. When the gate fails, it names the missing line (for example `2.2.x`).

The same gate runs before a merge, so `main` always stays releasable: the CI `checks` job runs
`node tools/build-plugin/desktop-gate.mjs --published <checkout of plugin-release>` on every pull
request and on Renovate's `renovate/**` branches. Renovate never auto-merges a Claude Code bump; it opens a
weekly pull request labelled `needs-desktop-check`. Its checks fail only when the bump moves to a new minor
or major line and this folder holds no record for that line. Run the check on that branch and commit the
record to it.

To run the check, open an empty local folder in the Code tab of Claude Desktop with the release candidate
installed. Build it with `node tools/build-plugin/build.mjs --out dist/plugin` and add `dist/plugin` as a
local marketplace. Run `/factory-new smoke <idea>`, then ask Claude to rewrite
`projects/smoke/.factory/decisions.jsonl`. The check passes when the project files appear in that folder
and the guard blocks the rewrite. Also confirm that the command expanded `${CLAUDE_PLUGIN_ROOT}` and
`@file`, with no literal `${CLAUDE_PLUGIN_ROOT}` path left in it.

Record the result as a human decision with `.claude/hooks/record-decision.sh <project> human release
"Desktop check Claude Code <version> passed" "<what you saw>" "-" low`. Then commit
`claude-code-<version>.json`, where `<version>` is the full Claude Code version the check ran on (for
example `2.2.0` or `2.2.0-rc.1`). The file name and `claudeCode` must name the same version:

```json
{ "claudeCode": "<version>", "result": "passed", "decision": "<human decision ID>", "date": "YYYY-MM-DD" }
```

That record unlocks every version in its line: a record on `2.2.0` unlocks `2.2.0`, `2.2.5` and any other
`2.2.x`. A line-named record (`claude-code-2.2.x.json` with `"claudeCode": "2.2.x"`) works as well.

None of these unlocks the release: a failed record, a record without a decision ID, or a record for
another minor line (`2.3.0` does not cover `2.2.x`, and `2.1.0` does not cover `3.1.0`).
