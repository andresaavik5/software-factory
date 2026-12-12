#!/usr/bin/env bash
# PostToolUse / SubagentStop hook: append every tool call to the audit trail.
#   - always to logs/audit.jsonl (factory-wide)
#   - additionally to projects/<p>/.factory/audit.jsonl when the call touches a project
# Never blocks: always exits 0.
# As a plugin hook it logs only inside a factory workspace and steps aside in a clone of the repository
# that runs its own audit hook (FR-005 AC-2, FR-007, FR-012 AC-2; workspace.sh).
. "$(dirname "${BASH_SOURCE[0]}")/workspace.sh"
input="$(cat)"
if factory_is_plugin; then
  ROOT="$(plugin_workspace)" || exit 0
  workspace_runs_own_hook "$ROOT" audit-log.sh && exit 0
else
  ROOT="${CLAUDE_PROJECT_DIR:-$FACTORY_ROOT}"
fi
mkdir -p "$ROOT/logs"

record="$(jq -c --arg ts "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '{
  ts: $ts,
  event: .hook_event_name,
  session: .session_id,
  agent_type: (.agent_type // "orchestrator"),
  agent_id: (.agent_id // null),
  tool: (.tool_name // null),
  file: (.tool_input.file_path // .tool_input.path // null),
  command: (.tool_input.command // null | if . then .[0:2000] else . end),
  subagent: (.tool_input.subagent_type // null),
  prompt_excerpt: (.tool_input.prompt // null | if . then .[0:500] else . end),
  transcript: (.agent_transcript_path // .transcript_path // null)
}' <<<"$input" 2>/dev/null)" || exit 0

echo "$record" >> "$ROOT/logs/audit.jsonl"

# Route to a project log if the file path or command mentions projects/<name>/
blob="$(jq -r '[.file, .command, .prompt_excerpt] | map(select(. != null)) | join(" ")' <<<"$record")"
if [[ "$blob" =~ projects/([a-z0-9][a-z0-9-]*) ]]; then
  p="${BASH_REMATCH[1]}"
  if [[ -d "$ROOT/projects/$p" ]]; then
    mkdir -p "$ROOT/projects/$p/.factory"
    echo "$record" >> "$ROOT/projects/$p/.factory/audit.jsonl"
  fi
fi
exit 0
