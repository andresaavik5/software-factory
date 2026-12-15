#!/usr/bin/env bash
# Factory preflight (FR-002, NFR-005, NFR-006): lists the required tools with their versions, checks the declared
# minimum versions (scripts/minimum-versions), checks the static scanners against the pinned versions (v5), warns
# about missing optional tools and states the minimum Claude Code version. Platforms (v4): macOS, Linux and Windows 11 on x64 through Git for Windows; Windows on Arm is
# warned about as untested. v6 (FR-018): on Windows it also warns while Windows support is untested.
# Exit 0 = ready (warnings allowed), 1 = something required is missing or too old. Compatible with macOS bash 3.2
# and the bash 5 of Git for Windows.
# Reads nothing but the tools' version output, the platform (uname, OS and PROCESSOR_* variables) and this
# plugin's own files; writes nothing. It never downloads or installs anything (SEC-005): it prints the pinned
# install commands, and /factory-preflight asks the user before Claude runs them (FR-002 AC-5, FR-017 AC-1).
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
min_claude="$(cat "$here/claude-code-version" 2>/dev/null)"
min_claude="${min_claude:-unknown}"
# FR-018 AC-6 (v6): "untested" or "checked", baked in by the build from the Desktop check records. Missing = untested.
windows_status="$(cat "$here/windows-status" 2>/dev/null)"
# Minimum versions, declared once in scripts/minimum-versions (NFR-005); the scanner helpers are shared with the
# install command and the SessionStart hook (scripts/scanners.sh).
MIN_NODE_MAJOR=26 MIN_JQ_WINDOWS=1.7.1 MIN_GIT_FOR_WINDOWS=2.50.1 MIN_PYTHON=3.11 PYTHON_VERSION=3
. "$here/scanners.sh"
sf_read_minimums
failed=0
warned=0

# Every line goes through say; a "warn" line is remembered for the final verdict (gate 8 UX-1).
say() {
  case "$*" in warn\ *) warned=1 ;; esac
  printf '%s\n' "$*"
}
version_of() { "$@" 2>&1 | grep -Eo '[0-9]+\.[0-9]+(\.[0-9]+)?' | head -n1; }
# ver_ge <a> <b>: version a >= version b (numeric, up to three parts).
ver_ge() {
  local a="$1." b="$2." i x y
  for i in 0 1 2; do
    x="${a%%.*}" y="${b%%.*}"
    a="${a#*.}" b="${b#*.}"
    ((${x:-0} > ${y:-0})) && return 0
    ((${x:-0} < ${y:-0})) && return 1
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
        say "warn platform: Windows on Arm ($arch) is untested; the factory should work, but its Windows checks run on x64 only."
        ;;
      *) say "ok   platform: Windows ($os, ${arch:-x64}) through Git for Windows' bash" ;;
    esac
    # FR-018 AC-1: one plain-words warning while Windows is untested; it never fails the preflight.
    if [[ "$windows_status" != checked ]]; then
      say "warn Windows support is untested: nobody has checked this version in the Claude desktop app on Windows yet, and the Windows tests of the safety guard do not run before a release. You can carry on; if something looks wrong, follow \"Something went wrong on Windows\" in the setup guide."
    fi
    ;;
  macos) say "ok   platform: macOS $(sw_vers -productVersion 2>/dev/null) (${machine:-unknown})" ;;
  *) say "ok   platform: ${os:-unknown} (${machine:-unknown})" ;;
esac

# ---------- install help: pinned commands and download pages, printed only ----------
JQ_PAGE=https://jqlang.org/download/
NODE_PAGE=https://nodejs.org/en/download
GIT_PAGE=https://gitforwindows.org
PYTHON_PAGE=https://www.python.org/downloads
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
for t in gh syft cosign; do
  if command -v "$t" >/dev/null 2>&1; then
    v="$(version_of "$t" --version)"
    [[ -z "$v" ]] && v="$(version_of "$t" version)"
    say "ok   $t ${v:-installed} (optional)"
  else
    say "warn $t not found (optional; the factory works without it and does not install it for you)."
  fi
done

# ---------- static scanners (FR-002 AC-3, FR-017; requirements v5) ----------
# The static scan stage needs semgrep, gitleaks and trivy at exactly the versions pinned in the plugin's
# tools/security-scan/scanners.json (A-30): without them no review starts. Missing or different is a warning here,
# so the requirements and test stages can still run. The scanners installed for this user (install-scanner.sh) are
# looked up first, as a new session sees them (scanner-path.sh). On macOS and Windows the preflight prints one
# pinned install command per scanner; /factory-preflight asks the user once before Claude runs them. It never runs
# them itself, and it asks Python only for its version (SEC-005).
sf_platform
scanner_root="$(sf_scanner_root)"
sp="$(sf_scanner_path)"
[[ -n "$sp" ]] && PATH="$sp:$PATH"
plugin_root="$(cd "$here/.." && pwd)"
# On Windows the command is printed with a C:/… path, which Git Bash and Windows programs both understand.
print_root="$(cygpath -m "$plugin_root" 2>/dev/null)" || print_root=""
[[ -n "$print_root" ]] || print_root="$plugin_root"
need=""
main_semgrep="$(jq -r '.scanners.semgrep.version // ""' "$SF_PINS" 2>/dev/null)"
main_semgrep="${main_semgrep%$'\r'}"
# FR-017 AC-15 (v7): the Intel Mac exception was removed and the main pin has no Intel Mac wheel. Nothing can be
# installed here, so no semgrep install is offered; the preflight still passes (FR-002 AC-3).
if [[ -n "$SF_NO_WHEEL" ]]; then
  say "warn Intel Mac: the security scanners cannot be installed on this Mac, because semgrep ${main_semgrep} is not published for Intel Macs. Reviews cannot run here; the requirements and test stages still can, and reviews can run on another computer (a Mac with Apple silicon, or a Windows PC)."
fi
for t in $SF_SCANNERS; do
  want="$(sf_pin "$t")"
  va=--version
  [[ "$t" == gitleaks ]] && va=version
  if command -v "$t" >/dev/null 2>&1; then
    v="$(version_of "$t" "$va")"
    if [[ -n "$want" && "$v" == "$want" ]]; then
      if [[ "$t" == semgrep && -n "$SF_SEMGREP_EXC" ]]; then say "ok   $t $v (static scans, pinned version for this Mac)"
      else say "ok   $t $v (static scans, pinned version)"; fi
      continue
    fi
    say "warn $t ${v:-?} is installed, but the static scans need $t ${want:-at the pinned version}: no review can start until $t ${want} is installed."
  else
    say "warn $t not found: the static scans need $t ${want:-at the pinned version}; no review can start until it is installed."
  fi
  [[ "$t" == semgrep && -n "$SF_NO_WHEEL" ]] && continue
  need="$need $t"
done
# FR-017 AC-11 (v7): one information line on an Intel Mac (by hardware, A-48) while the exception is in
# scanners.json; it asks nothing of the user. Nowhere else is anything about the exception shown.
if [[ -n "$SF_SEMGREP_EXC" ]]; then
  say "info Intel Mac: newer semgrep versions are not published for Intel Macs, so this Mac uses semgrep $SF_SEMGREP_EXC instead of $main_semgrep. Reviews still run here, and the project's CI scans with the newer version."
fi
py_line="$(sf_python_line)"
if [[ -n "$need" ]]; then
  case "$SF_OS" in
    macos | windows)
      say "     install: /factory-preflight can install the pinned versions for you, for this user only, into"
      say "     $scanner_root (one folder per tool and version; no administrator rights, no PATH or settings change)."
      if [[ " $need " == *" semgrep "* ]] && ! sf_find_python >/dev/null 2>&1; then
        say "     semgrep needs Python ${MIN_PYTHON}${SF_PY_MAX:+ to $SF_PY_MAX} or newer${SF_PY_MAX:+ (not newer on this Mac)}, and none was found on PATH. Install Python ${py_line} first:"
        if [[ "$SF_OS" == windows ]]; then
          say "     install Python: winget install --exact --id Python.Python.${py_line} --scope user   (download page: $PYTHON_PAGE/windows/)"
        elif [[ "$has_brew" == 1 ]]; then
          say "     install Python: brew install python@${py_line}   (download page: $PYTHON_PAGE/macos/)"
        else
          say "     install Python: the Python ${py_line} macOS installer (.pkg) from $PYTHON_PAGE/macos/. Check it first with"
          say "     pkgutil --check-signature <file>.pkg: it must be signed with the Developer ID Installer certificate of the"
          say "     Python Software Foundation; delete the file if it is not, otherwise open it in the macOS Installer."
        fi
      fi
      for t in $need; do
        say "     install $t $(sf_pin "$t"): bash '$print_root/scripts/install-scanner.sh' $t"
      done
      ;;
    *)
      say "     install (Linux, do it yourself): put each scanner at the pinned version on your PATH, for example in"
      say "     $scanner_root. Check every download against the SHA-256 below before you unpack it."
      for t in $need; do
        want="$(sf_pin "$t")"
        case "$t" in
          semgrep)
            say "     semgrep $want: python3 -m venv $scanner_root/semgrep/$want/venv"
            say "       then: $scanner_root/semgrep/$want/venv/bin/pip install --only-binary :all: semgrep==$want"
            say "       and put $scanner_root/semgrep/$want/venv/bin/semgrep on your PATH (Python ${MIN_PYTHON} or newer)."
            ;;
          *)
            h="$(sf_hash "$t" "$SF_KEY")"
            say "     $t $want: $(sf_release_url "$t" "$want")$(sf_asset "$t" "$want" "$SF_KEY")"
            say "       expected SHA-256: ${h:-not in scanners.json for $SF_KEY: compare with the checksums file of the release}"
            ;;
        esac
      done
      ;;
  esac
fi

say "info Claude Code: minimum supported version $min_claude. Compare with the version Claude Code shows"
say "     (claude --version in a terminal; the Claude desktop app's Code tab uses the same engine)."

if [[ "$failed" == 1 ]]; then
  say "Preflight failed: install or update the tools marked FAIL above, then run /factory-preflight again."
  exit 1
fi
if [[ "$warned" == 1 ]]; then
  say "Preflight passed with warnings: see the lines marked warn above."
else
  say "Preflight passed."
fi
