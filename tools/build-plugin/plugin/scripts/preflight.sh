#!/usr/bin/env bash
# Factory preflight (FR-002, NFR-005, NFR-006): lists the required tools with their versions, warns about
# missing optional tools, states the minimum Claude Code version and refuses native Windows.
# Exit 0 = ready (warnings allowed), 1 = something required is missing. Compatible with macOS bash 3.2.
# Reads nothing but the tools' --version output and this plugin's own files; writes nothing.
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
min_claude="$(cat "$here/claude-code-version" 2>/dev/null)"
min_claude="${min_claude:-unknown}"
failed=0

say() { printf '%s\n' "$*"; }
version_of() { "$@" 2>&1 | grep -Eo '[0-9]+\.[0-9]+(\.[0-9]+)?' | head -n1; }

# Platform: macOS and Linux (including WSL). Native Windows shells (Git Bash, MSYS, Cygwin) are not supported.
os="$(uname -s 2>/dev/null)"
case "$os" in
  MINGW*|MSYS*|CYGWIN*|Windows*) windows=1 ;;
  *) windows=0 ;;
esac
[[ "${OS:-}" == "Windows_NT" ]] && windows=1
if [[ "$windows" == 1 ]]; then
  say "FAIL platform: native Windows (${os:-unknown}) is not supported. Install WSL (wsl --install), then install"
  say "     Claude Code and the plugin inside WSL and run the factory there."
  exit 1
fi
say "ok   platform: ${os:-unknown}"

hint() {
  case "$1" in
    jq) say "     install: brew install jq (macOS) or sudo apt-get install jq (Debian/Ubuntu)" ;;
    git) say "     install: xcode-select --install (macOS) or sudo apt-get install git (Debian/Ubuntu)" ;;
    node) say "     install: Node.js LTS from https://nodejs.org or brew install node (macOS)" ;;
    bash) say "     install: bash is part of macOS and Linux; install it with your package manager" ;;
    *) say "     install: brew install $1 (macOS) or your Linux package manager" ;;
  esac
}

for t in bash jq git node; do
  if command -v "$t" >/dev/null 2>&1; then
    say "ok   $t $(version_of "$t" --version)"
  else
    say "FAIL $t is missing (required)."
    hint "$t"
    failed=1
  fi
done
if command -v node >/dev/null 2>&1; then
  major="$(version_of node --version)"; major="${major%%.*}"
  [[ -n "$major" && "$major" -lt 26 ]] && say "warn node $major is older than the supported Node.js 26 LTS; update when you can"
fi

for t in gh syft cosign; do
  if command -v "$t" >/dev/null 2>&1; then
    v="$(version_of "$t" --version)"
    [[ -z "$v" ]] && v="$(version_of "$t" version)"
    say "ok   $t ${v:-installed} (optional)"
  else
    say "warn $t not found (optional)."
    hint "$t"
  fi
done

# The static scan stage needs these at the pinned versions (tools/security-scan/scanners.json): without them the
# reviews do not start. Missing or different is a warning here, so the requirements and test stages can still run.
pins="$here/../tools/security-scan/scanners.json"
for t in semgrep gitleaks trivy; do
  want=""
  [[ -f "$pins" ]] && want="$(jq -r --arg t "$t" '.scanners[$t].version // ""' "$pins" 2>/dev/null)"
  if command -v "$t" >/dev/null 2>&1; then
    v="$(version_of "$t" --version)"
    [[ -z "$v" ]] && v="$(version_of "$t" version)"
    if [[ -n "$want" && "$v" != "$want" ]]; then
      say "warn $t ${v:-?} is installed; the static scans need $want (tools/security-scan/scanners.json)."
    else
      say "ok   $t ${v:-installed} (static scans)"
    fi
  else
    say "warn $t not found: the static scan stage needs ${want:-it} before any review can start."
    hint "$t"
  fi
done

say "info Claude Code: minimum supported version $min_claude. Compare with the version Claude Code shows"
say "     (claude --version in a terminal; the Claude desktop app's Code tab uses the same engine)."

if [[ "$failed" == 1 ]]; then
  say "Preflight failed: install the missing tools above, then run /factory-preflight again."
  exit 1
fi
say "Preflight passed."
