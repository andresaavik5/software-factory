#!/usr/bin/env bash
# SessionStart hook (plugin only, ADR-F-005). Inside a factory workspace it:
#   1. decides once for this session whether the plugin's guard and audit hook step aside for a genuine clone of
#      the repository (plugin_steps_aside in workspace.sh, SEC-F-1). Claude Code reads the hook settings on
#      startup and resume, so the decision is taken again then; after clear or compact the first one is kept;
#   2. exports CLAUDE_PLUGIN_ROOT and CLAUDE_PROJECT_DIR (the workspace) to the session's shell through
#      $CLAUDE_ENV_FILE, so the decision recorder and the page tools find the workspace after the shell changes
#      folder (ARCH-1).
# Outside a factory workspace it does nothing (FR-007, SEC-007). Prints nothing; always exits 0.
. "$(dirname "${BASH_SOURCE[0]}")/workspace.sh"
input="$(cat)"
factory_is_plugin || exit 0
ws="$(plugin_workspace)" || exit 0
ws="$(cd "$ws" && pwd -P)" || exit 0
sid="$(jq -r '.session_id // ""' <<<"$input" 2>/dev/null)"
case "$(jq -r '.source // ""' <<<"$input" 2>/dev/null)" in clear|compact) mode=keep ;; *) mode=start ;; esac
plugin_steps_aside "$ws" guard.sh PreToolUse "$sid" "$mode"
plugin_steps_aside "$ws" audit-log.sh PostToolUse "$sid" "$mode"
[[ -n "${CLAUDE_ENV_FILE:-}" ]] || exit 0
printf 'export CLAUDE_PLUGIN_ROOT=%q\nexport CLAUDE_PROJECT_DIR=%q\n' "$FACTORY_ROOT" "$ws" >>"$CLAUDE_ENV_FILE" 2>/dev/null
exit 0
