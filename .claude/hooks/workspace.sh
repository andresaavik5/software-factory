# Sourced by guard.sh, guard-check.sh, audit-log.sh, record-decision.sh and session-env.sh. Compatible with
# macOS bash 3.2 and the bash 5 of Git for Windows (NFR-005).
#
# FACTORY_ROOT holds the shared factory files: this repository in a clone, or the plugin root in a plugin
# install (the folder with .claude-plugin/plugin.json, ADR-F-005). In a plugin install the hooks act only
# inside a factory workspace (a folder with projects/*/.factory/) and otherwise do nothing (FR-007).
#
# Windows (requirements v4, ADR-F-006): the scripts run under Git for Windows' bash. Paths may arrive as
# C:\Users\…, C:/Users/… or /c/Users/…; to_posix turns each into /c/Users/…. jq is a native Windows program
# there and writes CRLF unless it runs with --binary, so every jq call goes through jqb. Helpers on hot paths
# set REPLY instead of printing, so they need no subshell (starting a process is slow on Windows, A-24).

case "${OSTYPE:-}" in
  msys* | cygwin*) SF_WIN=1 ;;
  *) SF_WIN= ;;
esac
if [[ -n "$SF_WIN" ]]; then jqb() { jq -b "$@"; }; else jqb() { jq "$@"; }; fi

# lower <text>: REPLY = the text in lower case.
if ((BASH_VERSINFO[0] >= 4)); then
  lower() { REPLY="${1,,}"; }
else
  lower() { REPLY="$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')"; }
fi

# to_posix <path>: REPLY = the path as bash uses it. On Windows backslashes become slashes and a drive letter
# (C:\… or C:/…) becomes /c/…; elsewhere the path is unchanged.
to_posix() {
  REPLY="$1"
  [[ -n "$SF_WIN" ]] || return 0
  REPLY="${REPLY//\\//}"
  local re='^([A-Za-z]):(/.*)?$' rest
  if [[ "$REPLY" =~ $re ]]; then
    rest="${BASH_REMATCH[2]}"
    lower "${BASH_REMATCH[1]}"
    REPLY="/$REPLY$rest"
  fi
}

# The factory root, from this file's own path, without a subshell.
_sf_here="${BASH_SOURCE[0]}"
to_posix "$_sf_here"
_sf_here="$REPLY"
case "$_sf_here" in */*) _sf_here="${_sf_here%/*}" ;; *) _sf_here=. ;; esac
_sf_old="$PWD"
if CDPATH= cd "$_sf_here/../.." 2>/dev/null; then
  FACTORY_ROOT="$PWD"
  CDPATH= cd "$_sf_old" 2>/dev/null
else
  FACTORY_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
fi
unset _sf_here _sf_old

factory_is_plugin() { [[ -f "$FACTORY_ROOT/.claude-plugin/plugin.json" ]]; }

# find_up_r <dir> <relative path or glob>: REPLY = the nearest folder at or above <dir> that holds a match.
find_up_r() {
  local d x
  to_posix "$1"
  d="$REPLY"
  while [[ -n "$d" ]]; do
    for x in "$d"/$2; do [[ -e "$x" ]] && { REPLY="$d"; return 0; }; done
    [[ "$d" == "/" || "$d" == "." ]] && return 1
    case "$d" in
      */*) d="${d%/*}"; [[ -z "$d" ]] && d=/ ;;
      *) return 1 ;;
    esac
  done
  return 1
}
# find_up <dir> <relative path or glob>: prints the nearest folder at or above <dir> that holds a match.
find_up() { find_up_r "$1" "$2" && printf '%s\n' "$REPLY"; }

# Prints the factory workspace of a plugin hook: the nearest folder at or above CLAUDE_PROJECT_DIR (or the
# current folder when Claude Code did not set it) with projects/*/.factory. Fails when there is none.
plugin_workspace() {
  find_up "${CLAUDE_PROJECT_DIR:-$PWD}" 'projects/*/.factory'
}

# sha256_stdin: the SHA-256 (hex) of standard input. sha256sum is much faster than the perl shasum on Windows.
sha256_stdin() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum | cut -c1-64; else shasum -a 256 | cut -c1-64; fi
}

# first_to_log <kind> <workspace> <hook input>: true for the first hook that records this call. The plugin's guard
# and audit hook never step aside (SEC-F-1, ADR-F-005): with the plugin installed in a clone of the repository,
# the clone's hooks and the plugin's hooks both run on every call and both enforce, but only the first one to
# claim the call records it (FR-012 AC-2). The key is <kind>, the workspace and the call's tool_use_id (not known
# before the call, so nothing can claim it in advance), else the whole hook input (SubagentStop has no
# tool_use_id). A claim is an exclusive create in a private folder under TMPDIR, outside the workspace, and holds
# for one minute. When no claim can be made the hook records anyway: a call may be logged twice, never not at all.
first_to_log() {
  local d="${TMPDIR:-/tmp}" key wsp
  d="${d%/}/software-factory-$(id -u)-claims"
  wsp="$(cd "$2" 2>/dev/null && pwd -P)" || wsp="$2"
  key="$({ printf '%s\n%s\n' "$1" "$wsp"; jqb -cS 'if .tool_use_id then .tool_use_id else . end' <<<"$3" 2>/dev/null || printf '%s' "$3"; } | sha256_stdin)"
  mkdir -m 700 "$d" 2>/dev/null
  [[ -d "$d" && ! -L "$d" && -O "$d" && ${#key} -eq 64 ]] || return 0
  ((RANDOM % 64 == 0)) && find "$d" -type f -mmin +1440 -delete 2>/dev/null
  (set -C; : >"$d/$key") 2>/dev/null && return 0
  [[ -f "$d/$key" && ! -L "$d/$key" ]] || return 0
  # Both hooks of one call run within seconds. An older claim is an earlier, identical call (same input, no
  # tool_use_id): this one is new, so it is recorded.
  [[ -n "$(find "$d/$key" -mmin -1 2>/dev/null)" ]] && return 1
  touch "$d/$key" 2>/dev/null
  return 0
}

# path_is_safe <base> <path>: true when <path> lies under <base>, has no `..` part, and no existing part of it
# below <base> is a symbolic link (SEC-F-1, CWE-59). Hooks and the recorder write only to safe paths.
path_is_safe() {
  local base="$1" rel cur x
  case "$2" in "$base"/*) rel="${2#"$base"/}" ;; *) return 1 ;; esac
  cur="$base"
  local IFS=/  # nosemgrep: bash.lang.security.ifs-tampering.ifs-tampering -- function-local IFS (local), restored on return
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

# reserved_name <name>: a Windows reserved device name (FR-014 AC-3). Refused as a project name on every
# platform, so a project made on macOS or Linux can always be opened on Windows.
reserved_name() {
  case "$1" in con | prn | aux | nul | com[1-9] | lpt[1-9]) return 0 ;; esac
  return 1
}
