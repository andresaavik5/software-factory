# Sourced by guard.sh and audit-log.sh. Compatible with macOS bash 3.2. Reads no file outside the folders
# it is given and writes nothing.
#
# FACTORY_ROOT holds the shared factory files: this repository in a clone, or the plugin root in a plugin
# install (the folder with .claude-plugin/plugin.json, ADR-F-005). In a plugin install the hooks act only
# inside a factory workspace (a folder with projects/*/.factory/) and otherwise do nothing (FR-007).
FACTORY_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

factory_is_plugin() { [[ -f "$FACTORY_ROOT/.claude-plugin/plugin.json" ]]; }

has_factory_projects() {
  local x
  for x in "$1"/projects/*/.factory; do [[ -d "$x" ]] && return 0; done
  return 1
}

# Prints the factory workspace of a plugin hook: CLAUDE_PROJECT_DIR, or (when Claude Code did not set it)
# the nearest folder at or above the current one with projects/*/.factory. Fails when there is none.
plugin_workspace() {
  local d="${CLAUDE_PROJECT_DIR:-}"
  if [[ -n "$d" ]]; then
    has_factory_projects "$d" && { echo "$d"; return 0; }
    return 1
  fi
  d="$PWD"
  while [[ -n "$d" ]]; do
    has_factory_projects "$d" && { echo "$d"; return 0; }
    [[ "$d" == "/" ]] && return 1
    d="$(dirname "$d")"
  done
  return 1
}

# True when the workspace is a clone of the factory repository that registers its own copy of <hook>, so
# the plugin's copy steps aside and every call is guarded and logged once (FR-012 AC-2).
workspace_runs_own_hook() {
  [[ -f "$1/.claude/hooks/$2" ]] && grep -q "$2" "$1/.claude/settings.json" 2>/dev/null
}
