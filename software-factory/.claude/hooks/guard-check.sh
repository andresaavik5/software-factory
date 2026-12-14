#!/usr/bin/env bash
# SEC-008 (requirements v4, ADR-F-006): tells /factory-new and /factory-run whether the factory's guard is running,
# before they write anything. Run by the commands as  !`bash ".../.claude/hooks/guard-check.sh"` ; its output
# becomes part of the command text the orchestrator reads. Always exits 0 and prints one short paragraph.
#
# Two checks:
# 1. The guard itself answers. guard.sh (next to this file) runs on a throw-away workspace under TMPDIR, removed
#    afterwards, with two calls: a developer Write to a decision log must be blocked (exit 2, "FACTORY GUARD"),
#    and a developer Write to source code must be allowed (exit 0). A missing, unreadable or CRLF-damaged guard,
#    or a bash or jq that does not work, fails one of them. Nothing is written in the user's folders, so this
#    also works in a fresh folder, where the hooks may write nothing (FR-007, SEC-007).
# 2. In a plugin workspace, Claude Code ran the plugin's hooks this session: the SessionStart hook writes
#    SOFTWARE_FACTORY_HOOKS=1 into the session's environment (session-env.sh). Without it, the plugin's hooks
#    are not running in this session, even if the script works.
_d="${BASH_SOURCE[0]}"
case "$_d" in */*) _d="${_d%/*}" ;; *) _d=. ;; esac
. "$_d/workspace.sh" 2>/dev/null || FACTORY_ROOT=""

broken() {
  cat <<EOF
FACTORY GUARD CHECK: FAILED. The factory's safety guard is not running in this session ($1).
Without it the role rules and the append-only audit trail are not enforced.
Stop: do not create, write or start anything for this command. Tell the user, in plain words:
1. Close this session and start a new session in the same folder (in Claude Desktop: the + menu, New session).
2. In the new session, run /factory-preflight and fix what it reports. On Windows, check that Git for Windows is
   installed (https://gitforwindows.org) and that Claude Code uses its bash.
3. Then run this command again. If the guard is still not running, reinstall the software-factory plugin.
EOF
  exit 0
}

[[ -n "$FACTORY_ROOT" ]] || broken "the hook helper workspace.sh is missing or cannot be read"
g="$_d/guard.sh"
[[ -f "$g" && -r "$g" ]] || broken "the guard script guard.sh is missing"

probe="$(mktemp -d "${TMPDIR:-/tmp}/sf-guard-check.XXXXXX" 2>/dev/null)" || broken "no temporary folder for the check"
trap 'rm -rf "$probe"' EXIT
mkdir -p "$probe/projects/probe/.factory" "$probe/projects/probe/src" || broken "no temporary folder for the check"
: >"$probe/projects/probe/.factory/decisions.jsonl"

# run_guard <tool_use_id> <file>: runs the guard on a developer Write; sets rc and err.
run_guard() {
  local ev
  ev="{\"session_id\":\"guard-check\",\"hook_event_name\":\"PreToolUse\",\"tool_use_id\":\"guard-check-$1-$$-$RANDOM\",\"agent_type\":\"developer\",\"cwd\":\"$probe\",\"tool_name\":\"Write\",\"tool_input\":{\"file_path\":\"$2\",\"content\":\"x\"}}"
  err="$(cd "$probe" && printf '%s' "$ev" | CLAUDE_PROJECT_DIR="$probe" VAIVA_WORKDIR= VAIVA_GUARD_LOG= bash "$g" 2>&1 >/dev/null)"
  rc=$?
}
run_guard block "$probe/projects/probe/.factory/decisions.jsonl"
[[ $rc -eq 2 && "$err" == *"FACTORY GUARD"* ]] || broken "a test call that the guard must block was not blocked (exit $rc)"
run_guard allow "$probe/projects/probe/src/app.ts"
[[ $rc -eq 0 ]] || broken "a test call that the guard must allow was refused (exit $rc); the guard script is damaged"

if factory_is_plugin; then
  # Only in a factory workspace does the SessionStart hook mark the session.
  if find_up_r "${CLAUDE_PROJECT_DIR:-$PWD}" 'projects/*/.factory' && [[ "${SOFTWARE_FACTORY_HOOKS:-}" != 1 ]]; then
    broken "the plugin's session hook did not run in this session, so its other hooks are not running either"
  fi
fi
echo "Factory guard check: passed. The guard is active in this session; continue."
exit 0
