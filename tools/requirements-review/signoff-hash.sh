#!/usr/bin/env bash
# Prints the hashes a requirements sign-off is recorded against. One definition, used by the
# requirements-analyst, the guard (test-designer lock), the approval gate and the review page.
#   requirements_sha256: SHA-256 of REQUIREMENTS.md without its `Status:` line, so writing the
#                        status and sign-off decision ID onto that line doesn't change the hash. A CR before
#                        each line end is removed first, so a CRLF copy (a Windows checkout or editor) has
#                        the hash of its LF content and LF files keep theirs (FR-015 AC-5).
#   prototype_sha256:    SHA-256 of the sorted per-file SHA-256 list of .factory/prototype/, or "none".
# Usage: signoff-hash.sh <project> | --dir <project dir>     Compatible with macOS bash 3.2.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if [[ "${1:-}" == "--dir" ]]; then
  dir="${2:?usage: $0 <project> | --dir <project dir>}"
else
  [[ "${1:-}" =~ ^[a-z0-9][a-z0-9-]*$ ]] || { echo "usage: $0 <project> | --dir <project dir>; the project name uses lowercase letters, digits and hyphens (^[a-z0-9][a-z0-9-]*\$)" >&2; exit 2; }
  if [[ -f "$ROOT/.claude-plugin/plugin.json" ]]; then
    # Plugin install (ARCH-1): the project is in the workspace, the nearest folder at or above
    # CLAUDE_PROJECT_DIR (else the current folder) that holds projects/<project>/.factory; never the plugin.
    # The same walk-up as the hooks and the decision recorder (find_up in workspace.sh, ARCH-5).
    . "$ROOT/.claude/hooks/workspace.sh"
    start="${CLAUDE_PROJECT_DIR:-$PWD}"
    ROOT="$(find_up "$start" "projects/$1/.factory")" || { echo "project $1 does not exist in $start (no projects/$1/.factory there or above); create it with /factory-new $1 <idea>, or open the folder that holds it" >&2; exit 2; }
  fi
  dir="$ROOT/projects/$1"
fi
req="$dir/.factory/requirements/REQUIREMENTS.md"
[[ -f "$req" ]] || { echo "no REQUIREMENTS.md in $dir" >&2; exit 1; }
sha256() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }
rh="$({ sed $'s/\r$//' "$req" | grep -v '^Status:' || true; } | sha256 | cut -c1-64)"
ph=none
if [[ -d "$dir/.factory/prototype" ]] && [[ -n "$(find "$dir/.factory/prototype" -type f | head -n1)" ]]; then
  ph="$(cd "$dir/.factory/prototype" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 shasum -a 256 | sha256 | cut -c1-64)"
fi
echo "requirements_sha256=$rh"
echo "prototype_sha256=$ph"
