#!/usr/bin/env bash
# Factory preflight (FR-002, NFR-005, NFR-006): lists the required tools with their versions, checks the declared
# minimum versions (scripts/minimum-versions), warns about missing optional tools and states the minimum Claude
# Code version. Platforms (v4): macOS, Linux and Windows 11 on x64 through Git for Windows; Windows on Arm is
# warned about as untested.
# Exit 0 = ready (warnings allowed), 1 = something required is missing or too old. Compatible with macOS bash 3.2
# and the bash 5 of Git for Windows.
# Reads nothing but the tools' version output, the platform (uname, OS and PROCESSOR_* variables) and this
# plugin's own files; writes nothing. It never downloads or installs anything (SEC-005): it prints the pinned
# install command, and /factory-preflight asks the user before Claude runs it (FR-002 AC-5).
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
min_claude="$(cat "$here/claude-code-version" 2>/dev/null)"
min_claude="${min_claude:-unknown}"
# Minimum versions, declared once (NFR-005).
MIN_NODE_MAJOR=26 MIN_JQ_WINDOWS=1.7.1 MIN_GIT_FOR_WINDOWS=2.50.1
while IFS='=' read -r k v; do
  v="${v%$'\r'}"
  case "$k" in MIN_NODE_MAJOR | MIN_JQ_WINDOWS | MIN_GIT_FOR_WINDOWS) [[ "$v" =~ ^[0-9][0-9.]*$ ]] && printf -v "$k" '%s' "$v" ;; esac
done <"$here/minimum-versions" 2>/dev/null
failed=0

say() { printf '%s\n' "$*"; }
version_of() { "$@" 2>&1 | grep -Eo '[0-9]+\.[0-9]+(\.[0-9]+)?' | head -n1; }
# ver_ge <a> <b>: version a >= version b (numeric, up to three parts).
ver_ge() {
  local IFS=. i
  local -a a b
  a=($1) b=($2)
  for i in 0 1 2; do
    ((${a[i]:-0} > ${b[i]:-0})) && return 0
    ((${a[i]:-0} < ${b[i]:-0})) && return 1
  done
  return 0
}

# ---------- platform ----------
os="$(uname -s 2>/dev/null)"
machine="$(uname -m 2>/dev/null)"
platform=linux
case "$os" in
  MINGW* | MSYS* | CYGWIN* | Windows*) platform=windows ;;
  Darwin) platform=macos ;;
esac
[[ "${OS:-}" == "Windows_NT" ]] && platform=windows
has_brew=0
[[ "$platform" == macos ]] && command -v brew >/dev/null 2>&1 && has_brew=1

case "$platform" in
  windows)
    arch="${PROCESSOR_ARCHITEW6432:-${PROCESSOR_ARCHITECTURE:-$machine}}"
    case "$arch" in
      ARM64 | arm64 | aarch64 | AARCH64)
        say "warn platform: Windows on Arm ($arch) is untested; the factory should work, but only Windows 11 on x64 is tested."
        ;;
      *) say "ok   platform: Windows ($os, ${arch:-x64}) through Git for Windows' bash" ;;
    esac
    ;;
  macos) say "ok   platform: macOS $(sw_vers -productVersion 2>/dev/null) (${machine:-unknown})" ;;
  *) say "ok   platform: ${os:-unknown} (${machine:-unknown})" ;;
esac

# ---------- install help: pinned commands and download pages, printed only ----------
JQ_PAGE=https://jqlang.org/download/
NODE_PAGE=https://nodejs.org/en/download
GIT_PAGE=https://gitforwindows.org
hint() {
  case "$platform:$1" in
    windows:jq) say "     install: winget install --exact --id jqlang.jq   (download page: $JQ_PAGE)" ;;
    windows:node) say "     install: winget install --exact --id OpenJS.NodeJS.LTS   (download page: $NODE_PAGE)" ;;
    windows:git | windows:bash) say "     install: winget install --exact --id Git.Git   (download page: $GIT_PAGE)" ;;
    macos:jq)
      if [[ "$has_brew" == 1 ]]; then say "     install: brew install jq   (download page: $JQ_PAGE)"
      else say "     install: jq is part of macOS 15 and later; on an older macOS, get it from the download page: $JQ_PAGE"; fi
      ;;
    macos:node)
      if [[ "$has_brew" == 1 ]]; then say "     install: brew install node@26   (download page: $NODE_PAGE)"
      else
        say "     install: the Node.js ${MIN_NODE_MAJOR} LTS macOS installer (.pkg) from $NODE_PAGE. Check it first with"
        say "     pkgutil --check-signature <file>.pkg: it must be signed with the Developer ID of the Node.js publisher;"
        say "     delete the file if it is not, otherwise open it in the macOS Installer."
      fi
      ;;
    macos:git) say "     install: xcode-select --install (Apple's command line tools include git)" ;;
    macos:*) [[ "$has_brew" == 1 ]] && say "     install: brew install $1" || say "     install: see the tool's download page" ;;
    *:jq) say "     install: sudo apt-get install jq (Debian/Ubuntu) or sudo dnf install jq (Fedora)   (download page: $JQ_PAGE)" ;;
    *:node) say "     install: Node.js ${MIN_NODE_MAJOR} LTS from your package manager or $NODE_PAGE" ;;
    *:git) say "     install: sudo apt-get install git (Debian/Ubuntu) or sudo dnf install git (Fedora)" ;;
    *:bash) say "     install: bash is part of Linux; install it with your package manager" ;;
    *) say "     install: $1 with your package manager" ;;
  esac
}
upgrade_hint() {
  case "$platform:$1" in
    windows:jq) say "     update: winget upgrade --exact --id jqlang.jq   (download page: $JQ_PAGE)" ;;
    windows:node) say "     update: winget upgrade --exact --id OpenJS.NodeJS.LTS   (download page: $NODE_PAGE)" ;;
    windows:git) say "     update: git update-git-for-windows, or winget upgrade --exact --id Git.Git   (download page: $GIT_PAGE)" ;;
    *) hint "$1" ;;
  esac
}

# ---------- required tools ----------
for t in bash jq git node; do
  if command -v "$t" >/dev/null 2>&1; then
    say "ok   $t $(version_of "$t" --version)"
  else
    say "FAIL $t is missing (required)."
    hint "$t"
    failed=1
  fi
done
if [[ "$platform" == windows ]] && command -v git >/dev/null 2>&1; then
  gv="$(version_of git --version)"
  if [[ -n "$gv" ]] && ! ver_ge "$gv" "$MIN_GIT_FOR_WINDOWS"; then
    say "FAIL Git for Windows $gv is older than the minimum $MIN_GIT_FOR_WINDOWS (required)."
    upgrade_hint git
    failed=1
  else
    say "ok   Git for Windows ${gv:-unknown} (minimum $MIN_GIT_FOR_WINDOWS)"
  fi
fi
if [[ "$platform" == windows ]] && command -v jq >/dev/null 2>&1; then
  jv="$(version_of jq --version)"
  if [[ -n "$jv" ]] && ! ver_ge "$jv" "$MIN_JQ_WINDOWS"; then
    say "FAIL jq $jv is older than the minimum $MIN_JQ_WINDOWS on Windows (required; older jq writes CR line endings)."
    upgrade_hint jq
    failed=1
  fi
fi
if command -v node >/dev/null 2>&1; then
  nv="$(version_of node --version)"
  if [[ -n "$nv" && "${nv%%.*}" -lt "$MIN_NODE_MAJOR" ]]; then
    say "FAIL node $nv is older than the supported Node.js $MIN_NODE_MAJOR LTS (minimum $MIN_NODE_MAJOR.0.0, required)."
    upgrade_hint node
    failed=1
  fi
fi

# ---------- optional tools ----------
for t in gh semgrep gitleaks trivy syft cosign; do
  if command -v "$t" >/dev/null 2>&1; then
    v="$(version_of "$t" --version)"
    [[ -z "$v" ]] && v="$(version_of "$t" version)"
    say "ok   $t ${v:-installed} (optional)"
  else
    say "warn $t not found (optional; the reviewers use it when present)."
    hint "$t"
  fi
done

say "info Claude Code: minimum supported version $min_claude. Compare with the version Claude Code shows"
say "     (claude --version in a terminal; the Claude desktop app's Code tab uses the same engine)."

if [[ "$failed" == 1 ]]; then
  say "Preflight failed: install or update the tools marked FAIL above, then run /factory-preflight again."
  exit 1
fi
say "Preflight passed."
