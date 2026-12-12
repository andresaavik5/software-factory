#!/usr/bin/env bash
# Prints the hashes a requirements sign-off is recorded against. One definition, used by the
# requirements-analyst, the guard (test-designer lock), the approval gate and the review page.
#   requirements_sha256: SHA-256 of REQUIREMENTS.md without its `Status:` line, so writing the
#                        status and sign-off decision ID onto that line doesn't change the hash.
#   prototype_sha256:    SHA-256 of the sorted per-file SHA-256 list of .factory/prototype/, or "none".
# Usage: signoff-hash.sh <project> | --dir <project dir>     Compatible with macOS bash 3.2.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# Projects live next to the factory in a clone, and in the workspace (never the plugin folder) in a plugin install.
[[ -f "$ROOT/.claude-plugin/plugin.json" ]] && ROOT="${CLAUDE_PROJECT_DIR:-$PWD}"
if [[ "${1:-}" == "--dir" ]]; then
  dir="${2:?usage: $0 <project> | --dir <project dir>}"
else
  [[ "${1:-}" =~ ^[a-z0-9][a-z0-9-]*$ ]] || { echo "usage: $0 <project> | --dir <project dir>; the project name uses lowercase letters, digits and hyphens (^[a-z0-9][a-z0-9-]*\$)" >&2; exit 2; }
  dir="$ROOT/projects/$1"
fi
req="$dir/.factory/requirements/REQUIREMENTS.md"
[[ -f "$req" ]] || { echo "no REQUIREMENTS.md in $dir" >&2; exit 1; }
rh="$({ grep -v '^Status:' "$req" || true; } | shasum -a 256 | cut -d' ' -f1)"
ph=none
if [[ -d "$dir/.factory/prototype" ]] && [[ -n "$(find "$dir/.factory/prototype" -type f | head -n1)" ]]; then
  ph="$(cd "$dir/.factory/prototype" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 shasum -a 256 | shasum -a 256 | cut -d' ' -f1)"
fi
echo "requirements_sha256=$rh"
echo "prototype_sha256=$ph"
