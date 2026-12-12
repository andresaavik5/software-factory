#!/usr/bin/env bash
# SessionStart hook (plugin only, ADR-F-005, ARCH-1): inside a factory workspace, exports CLAUDE_PLUGIN_ROOT
# and CLAUDE_PROJECT_DIR (the workspace) to the session's shell through $CLAUDE_ENV_FILE, so the decision
# recorder and the page tools find the workspace even after the shell changes folder. Outside a factory
# workspace, or without $CLAUDE_ENV_FILE, it does nothing (FR-007, SEC-007). Prints nothing; always exits 0.
. "$(dirname "${BASH_SOURCE[0]}")/workspace.sh"
cat >/dev/null
factory_is_plugin || exit 0
[[ -n "${CLAUDE_ENV_FILE:-}" ]] || exit 0
ws="$(plugin_workspace)" || exit 0
ws="$(cd "$ws" && pwd -P)" || exit 0
printf 'export CLAUDE_PLUGIN_ROOT=%q\nexport CLAUDE_PROJECT_DIR=%q\n' "$FACTORY_ROOT" "$ws" >>"$CLAUDE_ENV_FILE" 2>/dev/null
exit 0
