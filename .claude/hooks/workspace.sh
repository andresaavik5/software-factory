# Sourced by guard.sh, audit-log.sh, record-decision.sh and session-env.sh. Compatible with macOS bash 3.2.
#
# FACTORY_ROOT holds the shared factory files: this repository in a clone, or the plugin root in a plugin
# install (the folder with .claude-plugin/plugin.json, ADR-F-005). In a plugin install the hooks act only
# inside a factory workspace (a folder with projects/*/.factory/) and otherwise do nothing (FR-007).
FACTORY_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

factory_is_plugin() { [[ -f "$FACTORY_ROOT/.claude-plugin/plugin.json" ]]; }

# find_up <dir> <relative path or glob>: prints the nearest folder at or above <dir> that holds a match.
find_up() {
  local d="$1" x
  while [[ -n "$d" ]]; do
    for x in "$d"/$2; do [[ -e "$x" ]] && { echo "$d"; return 0; }; done
    [[ "$d" == "/" || "$d" == "." ]] && return 1
    d="$(dirname "$d")"
  done
  return 1
}

# Prints the factory workspace of a plugin hook: the nearest folder at or above CLAUDE_PROJECT_DIR (or the
# current folder when Claude Code did not set it) with projects/*/.factory. Fails when there is none.
plugin_workspace() {
  find_up "${CLAUDE_PROJECT_DIR:-$PWD}" 'projects/*/.factory'
}

# True when the workspace is a clone of the factory repository that runs its own copy of <hook> for <event>,
# so the plugin's copy steps aside and every call is guarded and logged once (FR-012 AC-2). Only a genuine
# clone counts (SEC-F-2, ADR-F-005): the workspace is not the plugin itself, the hook and every file it relies
# on are regular files byte-identical to the plugin's copy, and .claude/settings.json registers the hook as a
# command for <event> on every tool, with hooks not disabled. Anything else and the plugin hook runs.
workspace_runs_own_hook() {
  local ws="$1" hook="$2" event="$3" f s
  [[ "$(cd "$ws" 2>/dev/null && pwd -P)" == "$(cd "$FACTORY_ROOT" && pwd -P)" ]] && return 1
  for f in ".claude/hooks/$hook" .claude/hooks/workspace.sh tools/requirements-review/signoff-hash.sh; do
    [[ -f "$ws/$f" && ! -L "$ws/$f" ]] && cmp -s "$ws/$f" "$FACTORY_ROOT/$f" || return 1
  done
  [[ -x "$ws/.claude/hooks/$hook" ]] || return 1
  for s in settings.json settings.local.json; do
    [[ -f "$ws/.claude/$s" ]] && jq -e '.disableAllHooks == true' "$ws/.claude/$s" >/dev/null 2>&1 && return 1
  done
  jq -e --arg h ".claude/hooks/$hook" --arg ev "$event" \
    'any(.hooks[$ev][]? | select((.matcher // "*") == "*") | .hooks[]?; .type == "command" and ((.command // "") | contains($h)))' \
    "$ws/.claude/settings.json" >/dev/null 2>&1
}

# path_is_safe <base> <path>: true when <path> lies under <base>, has no `..` part, and no existing part of it
# below <base> is a symbolic link (SEC-F-1, CWE-59). Hooks and the recorder write only to safe paths.
path_is_safe() {
  local base="$1" rel cur x
  case "$2" in "$base"/*) rel="${2#"$base"/}" ;; *) return 1 ;; esac
  cur="$base"
  local IFS=/
  set -f
  for x in $rel; do
    [[ "$x" == ".." ]] && { set +f; return 1; }
    cur="$cur/$x"
    [[ -L "$cur" ]] && { set +f; return 1; }
  done
  set +f
  return 0
}

# safe_append <base> <file> <line>: appends one line to <file>, creating its folder, only when the path is
# safe and the file, if it exists, is a regular file with no other hard link. Fails (writes nothing) otherwise.
safe_append() {
  path_is_safe "$1" "$2" || return 1
  if [[ -e "$2" ]]; then
    [[ -f "$2" ]] || return 1
    [[ -z "$(find "$2" -prune -links +1 2>/dev/null)" ]] || return 1
  fi
  mkdir -p "$(dirname "$2")" 2>/dev/null && printf '%s\n' "$3" >>"$2"
}
