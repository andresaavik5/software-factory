#!/usr/bin/env bash
# SessionStart hook (plugin only, ADR-F-005). Inside a factory workspace it exports CLAUDE_PLUGIN_ROOT and
# CLAUDE_PROJECT_DIR (the workspace) to the session's shell through $CLAUDE_ENV_FILE, so the decision recorder
# and the page tools find the workspace after the shell changes folder (ARCH-1). It also exports
# SOFTWARE_FACTORY_HOOKS=1: the mark that Claude Code runs the plugin's hooks in this session, which guard-check.sh
# looks for before /factory-new and /factory-run write anything (SEC-008, ADR-F-006). It decides nothing about the
# guard: the plugin's guard and audit hook always run (SEC-F-1).
# Outside a factory workspace it does nothing (FR-007, SEC-007). Prints nothing; always exits 0.
. "$(dirname "${BASH_SOURCE[0]}")/workspace.sh"
cat >/dev/null
factory_is_plugin || exit 0
ws="$(plugin_workspace)" || exit 0
ws="$(cd "$ws" && pwd -P)" || exit 0
[[ -n "${CLAUDE_ENV_FILE:-}" ]] || exit 0
printf 'export CLAUDE_PLUGIN_ROOT=%q\nexport CLAUDE_PROJECT_DIR=%q\nexport SOFTWARE_FACTORY_HOOKS=1\n' "$FACTORY_ROOT" "$ws" >>"$CLAUDE_ENV_FILE" 2>/dev/null
exit 0
