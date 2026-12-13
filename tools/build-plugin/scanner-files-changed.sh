#!/usr/bin/env bash
# CI only (terk-claude-plugin FR-017 AC-7, gate 8 ARCH-2): prints "true" when the commits from <base> to <head>
# change the scanner pins, the scanner install commands or the preflight, "false" otherwise. The scanner-changes
# job in ci.yml runs it; scanner-install-macos runs only on "true".
#   bash tools/build-plugin/scanner-files-changed.sh <base commit or empty> <head>
# Any doubt prints "true" (no base, an all-zero base for a new branch, a base this clone does not have, a failed
# diff), so a scanner change can never skip the install by accident.
set -uo pipefail
base="${1:-}"
head="${2:-HEAD}"
run() { echo true; exit 0; }

[[ "$base" =~ ^[0-9a-f]{40}([0-9a-f]{24})?$ ]] || run
[[ "$base" =~ ^0+$ ]] && run
git cat-file -e "${base}^{commit}" 2>/dev/null || run
files="$(git diff --name-only "$base" "$head" --)" || run

while IFS= read -r f; do
  case "$f" in
    tools/security-scan/* | templates/project/.github/security-scan/* | \
      tools/build-plugin/plugin/scripts/* | tools/build-plugin/plugin/commands/factory-preflight.md | \
      tools/build-plugin/plugin/hooks/* | tools/build-plugin/ci-install-scanners.sh | \
      tools/build-plugin/scanner-files-changed.sh | tools/build-plugin/build.mjs | tools/ci/* | .github/workflows/ci.yml)
      run
      ;;
  esac
done <<<"$files"
echo false
