# Shared by preflight.sh, install-scanner.sh and scanner-path.sh (sourced, not run). Requirements v5: FR-017,
# SEC-009, A-30, A-35, ADR-F-007. Compatible with macOS bash 3.2 and the bash 5 of Git for Windows.
#
# The scanner pins come only from the plugin's tools/security-scan/scanners.json (A-30). The scanners are installed
# for the user, outside the plugin folder and the workspace (A-35), one folder per tool and version:
#   <scanner root>/<tool>/<version>/bin/<tool>   the tool alone (gitleaks, trivy; semgrep: a link or copy)
#   <scanner root>/<tool>/<version>/venv/        semgrep's private Python environment
#   <scanner root>/<tool>/<version>/.installed   written last, after the tool reported the pinned version
# A version folder without .installed is unfinished and never put on the PATH.
SF_SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SF_PINS="$SF_SCRIPTS/../tools/security-scan/scanners.json"
SF_SCANNERS="semgrep gitleaks trivy"

# Platform, detected with uname (and OS=Windows_NT): SF_OS = macos | windows | linux; SF_KEY = the hash key in
# scanners.json (darwin-arm64, darwin-x64, windows-x64, linux-x64, linux-arm64). Windows on Arm uses the x64
# binaries under emulation (untested, A-25).
# v7 (A-48, FR-017 AC-10): on macOS the key follows the hardware, not the process. `sysctl hw.optional.arm64` is 1 on
# Apple silicon, also when this shell runs under Rosetta 2 (uname -m then says x86_64); an Intel Mac has no such key
# or answers 0. SF_INTEL=1 on an Intel Mac; SF_ROSETTA=1 on Apple silicon with this shell under Rosetta 2, so Python
# is started as arm64 there (sf_native). sf_exception then reads the semgrep Intel Mac exception (FR-017 AC-9).
sf_platform() {
  local s m hw
  s="$(uname -s 2>/dev/null)"
  m="$(uname -m 2>/dev/null)"
  SF_OS=linux SF_INTEL="" SF_ROSETTA=""
  case "$s" in MINGW* | MSYS* | CYGWIN* | Windows*) SF_OS=windows ;; Darwin) SF_OS=macos ;; esac
  [[ "${OS:-}" == "Windows_NT" ]] && SF_OS=windows
  if [[ "$SF_OS" == macos ]]; then
    if command -v sysctl >/dev/null 2>&1; then hw="$(sysctl -in hw.optional.arm64 2>/dev/null)"
    else case "$m" in arm64 | aarch64) hw=1 ;; *) hw=0 ;; esac; fi
    if [[ "${hw%$'\r'}" == 1 ]]; then
      m=arm64
      [[ "$(uname -m 2>/dev/null)" != arm64 ]] && SF_ROSETTA=1
    else
      m=x86_64 SF_INTEL=1
    fi
  fi
  case "$SF_OS:$m" in
    windows:*) SF_KEY=windows-x64 ;;
    macos:arm64 | macos:aarch64) SF_KEY=darwin-arm64 ;;
    macos:*) SF_KEY=darwin-x64 ;;
    linux:arm64 | linux:aarch64) SF_KEY=linux-arm64 ;;
    *) SF_KEY=linux-x64 ;;
  esac
  sf_exception
}

# sf_exception: the semgrep Intel Mac exception of scanners.json (FR-017 AC-9, AC-15), for this machine only.
#   SF_SEMGREP_EXC  the exception's semgrep version on an Intel Mac (empty elsewhere, or when there is none)
#   SF_PY_MAX       the exception's Python line (the newest Python that counts on an Intel Mac; NFR-005)
#   SF_NO_WHEEL     1 on an Intel Mac when there is no exception and the main pin has no Intel Mac wheel (no_wheel)
sf_exception() {
  SF_SEMGREP_EXC="" SF_PY_MAX="" SF_NO_WHEEL=""
  [[ -n "${SF_INTEL:-}" && -f "$SF_PINS" ]] || return 0
  local r
  r="$(jq -r '.scanners.semgrep as $s | ($s.platform_exceptions["darwin-x64"] // {}) as $e
    | [($e.version // ""), ($e.python // ""), (if (($s.no_wheel // []) | any(. == "darwin-x64")) then "1" else "" end)] | join("|")' "$SF_PINS" 2>/dev/null)"
  r="${r%$'\r'}"
  IFS="|" read -r SF_SEMGREP_EXC SF_PY_MAX SF_NO_WHEEL <<<"$r"
  [[ "$SF_SEMGREP_EXC" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || SF_SEMGREP_EXC=""
  [[ "$SF_PY_MAX" =~ ^3\.[0-9]+$ ]] || SF_PY_MAX=""
  if [[ -n "$SF_SEMGREP_EXC" ]]; then SF_NO_WHEEL=""
  else SF_PY_MAX=""; [[ "$SF_NO_WHEEL" == 1 ]] || SF_NO_WHEEL=""; fi
  return 0
}

# sf_native <command…>: runs a command as the hardware's own architecture: as arm64 on Apple silicon when this
# shell runs under Rosetta 2 (so pip picks arm64 wheels, A-48), unchanged everywhere else.
sf_native() {
  if [[ -n "${SF_ROSETTA:-}" ]]; then arch -arm64 "$@"; else "$@"; fi
}

# sf_posix <path>: a Windows path (C:\x or C:/x) in the form Git Bash uses (/c/x); other paths unchanged.
sf_posix() {
  local p="${1//\\//}"
  case "$p" in [A-Za-z]:/*) p="/$(printf '%s' "${p:0:1}" | tr '[:upper:]' '[:lower:]')${p:2}" ;; esac
  printf '%s\n' "$p"
}

# The per-user scanner folder (A-35): %LOCALAPPDATA%\software-factory\scanners on Windows,
# ~/.local/share/software-factory/scanners on macOS and Linux.
sf_scanner_root() {
  if [[ "$SF_OS" == windows && -n "${LOCALAPPDATA:-}" ]]; then
    printf '%s/software-factory/scanners\n' "$(sf_posix "$LOCALAPPDATA")"
  else
    printf '%s/.local/share/software-factory/scanners\n' "${HOME%/}"
  fi
}

# sf_pin <tool>: the pinned version from scanners.json (empty when it cannot be read). On an Intel Mac, semgrep's
# pinned version is the Intel Mac exception's (FR-017 note, AC-9) while there is one.
sf_pin() {
  [[ -f "$SF_PINS" ]] || return 0
  if [[ "$1" == semgrep && -n "${SF_SEMGREP_EXC:-}" ]]; then
    printf '%s\n' "$SF_SEMGREP_EXC"
    return 0
  fi
  local v
  v="$(jq -r --arg t "$1" '.scanners[$t].version // ""' "$SF_PINS" 2>/dev/null)"
  printf '%s\n' "${v%$'\r'}"
}
# sf_hash <tool> <key>: the expected SHA-256 of that platform's release archive (SEC-009), lower case.
sf_hash() {
  [[ -f "$SF_PINS" ]] || return 0
  local h
  h="$(jq -r --arg t "$1" --arg k "$2" '.scanners[$t].sha256[$k] // ""' "$SF_PINS" 2>/dev/null)"
  printf '%s\n' "${h%$'\r'}" | tr '[:upper:]' '[:lower:]'
}

# sf_asset <tool> <version> <key>: the release archive name for that platform.
sf_asset() {
  local t="$1" v="$2" k="$3"
  case "$t:$k" in
    gitleaks:darwin-arm64) echo "gitleaks_${v}_darwin_arm64.tar.gz" ;;
    gitleaks:darwin-x64) echo "gitleaks_${v}_darwin_x64.tar.gz" ;;
    gitleaks:windows-x64) echo "gitleaks_${v}_windows_x64.zip" ;;
    gitleaks:linux-arm64) echo "gitleaks_${v}_linux_arm64.tar.gz" ;;
    gitleaks:*) echo "gitleaks_${v}_linux_x64.tar.gz" ;;
    trivy:darwin-arm64) echo "trivy_${v}_macOS-ARM64.tar.gz" ;;
    trivy:darwin-x64) echo "trivy_${v}_macOS-64bit.tar.gz" ;;
    trivy:windows-x64) echo "trivy_${v}_windows-64bit.zip" ;;
    trivy:linux-arm64) echo "trivy_${v}_Linux-ARM64.tar.gz" ;;
    trivy:*) echo "trivy_${v}_Linux-64bit.tar.gz" ;;
  esac
}
# sf_release_url <tool> <version>: the GitHub release folder of that version (HTTPS only).
sf_release_url() {
  case "$1" in
    gitleaks) echo "https://github.com/gitleaks/gitleaks/releases/download/v$2/" ;;
    trivy) echo "https://github.com/aquasecurity/trivy/releases/download/v$2/" ;;
  esac
}

# sf_installed_bin <tool>: the bin folder of the installed version to use, the pinned one when it is complete,
# otherwise another complete one (an older version after a plugin update). Empty when none.
sf_installed_bin() {
  local root d pin best=""
  root="$(sf_scanner_root)"
  pin="${2-$(sf_pin "$1")}"
  if [[ -n "$pin" && -f "$root/$1/$pin/.installed" ]]; then
    printf '%s\n' "$root/$1/$pin/bin"
    return 0
  fi
  for d in "$root/$1"/*/; do
    [[ -f "$d.installed" ]] && best="${d%/}/bin"
  done
  [[ -n "$best" ]] && printf '%s\n' "$best"
  return 0
}

# sf_scanner_path: the bin folders of the installed scanners, joined with ":" (for the front of PATH).
sf_scanner_path() {
  local t b out=""
  for t in $SF_SCANNERS; do
    b="$(sf_installed_bin "$t")"
    [[ -n "$b" ]] && out="${out:+$out:}$b"
  done
  printf '%s\n' "$out"
}

# sf_read_minimums: MIN_NODE_MAJOR, MIN_JQ_WINDOWS, MIN_GIT_FOR_WINDOWS, PYTHON_VERSION and MIN_PYTHON from the one
# declaration in scripts/minimum-versions (NFR-005). Values that are not plain version numbers are ignored.
sf_read_minimums() {
  local k v
  while IFS='=' read -r k v; do
    v="${v%$'\r'}"
    case "$k" in
      MIN_NODE_MAJOR | MIN_JQ_WINDOWS | MIN_GIT_FOR_WINDOWS | PYTHON_VERSION | MIN_PYTHON)
        [[ "$v" =~ ^[0-9][0-9.]*$ ]] && printf -v "$k" '%s' "$v" ;;
    esac
  done <"$SF_SCRIPTS/minimum-versions" 2>/dev/null
}

# sf_python_ok <version>: a Python 3 from MIN_PYTHON up (older lines are out of security support; macOS's
# /usr/bin/python3 3.9 does not count). On an Intel Mac also no newer than the exception's line (SF_PY_MAX): the
# semgrep there has wheels only up to that Python (A-47, NFR-005).
sf_python_ok() {
  local want="${MIN_PYTHON:-3.11}" v="$1"
  [[ "$v" =~ ^3\.([0-9]+) ]] || return 1
  local have_minor="${BASH_REMATCH[1]}"
  [[ "$want" =~ ^3\.([0-9]+) ]] || return 1
  ((have_minor >= BASH_REMATCH[1])) || return 1
  [[ -n "${SF_PY_MAX:-}" ]] || return 0
  [[ "$SF_PY_MAX" =~ ^3\.([0-9]+) ]] || return 0
  ((have_minor <= BASH_REMATCH[1]))
}
# sf_python_line: the Python line to offer for a new semgrep install: the exception's on an Intel Mac, else the
# declared PYTHON_VERSION (scripts/minimum-versions).
sf_python_line() { printf '%s\n' "${SF_PY_MAX:-${PYTHON_VERSION:-3}}"; }
# sf_python_version <command>: the x.y.z that `<command> --version` prints (Python only ever gets --version here).
sf_python_version() {
  "$1" --version 2>&1 | grep -Eo '[0-9]+\.[0-9]+(\.[0-9]+)?' | head -n1
}
# sf_find_python: the first python3.<PYTHON_VERSION minor>, python3 or python on PATH that counts (PATH only).
sf_find_python() {
  local c
  for c in "python$(sf_python_line)" python3 python; do
    command -v "$c" >/dev/null 2>&1 || continue
    if sf_python_ok "$(sf_python_version "$c")"; then
      command -v "$c"
      return 0
    fi
  done
  return 1
}
