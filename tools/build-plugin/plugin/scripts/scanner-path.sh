#!/usr/bin/env bash
# SessionStart hook (plugin only; requirements v5 FR-017 AC-1, AC-5, A-35; ADR-F-007). Inside a factory workspace
# it puts the bin folders of the scanners that install-scanner.sh installed for this user in front of the session's
# PATH, through $CLAUDE_ENV_FILE, so scan.mjs and the preflight find them without the user editing PATH or any
# settings. Only complete installs count (a version folder with .installed), the pinned version first.
# It installs, downloads and runs nothing: it only lists folders and reads scanners.json (SEC-005).
# Outside a factory workspace it does nothing (FR-007). Prints nothing; always exits 0.
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$here/../.claude/hooks/workspace.sh"
. "$here/scanners.sh"
cat >/dev/null
factory_is_plugin || exit 0
plugin_workspace >/dev/null 2>&1 || exit 0
[[ -n "${CLAUDE_ENV_FILE:-}" ]] || exit 0
sf_platform
p="$(sf_scanner_path)"
[[ -n "$p" ]] || exit 0
printf 'export PATH=%q:"$PATH"\n' "$p" >>"$CLAUDE_ENV_FILE" 2>/dev/null
exit 0
