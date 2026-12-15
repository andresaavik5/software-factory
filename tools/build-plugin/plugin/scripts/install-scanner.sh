#!/usr/bin/env bash
# Installs one static security scanner at the version pinned in the plugin's tools/security-scan/scanners.json,
# for this user only (requirements v5: FR-017 AC-2, AC-3, AC-5, SEC-009, A-34, A-35; ADR-F-007).
#
#   bash <plugin>/scripts/install-scanner.sh semgrep|gitleaks|trivy
#
# The preflight prints this command; Claude runs it only after the user agreed and approved the permission prompt.
# No hook and no preflight run starts it (SEC-005). macOS and Windows (Git for Windows) only; Linux gets
# instructions from the preflight.
# - gitleaks, trivy: the official release archive for exactly the pinned version and this platform, from GitHub
#   over HTTPS, extracted only if its SHA-256 equals the hash pinned next to the version (SEC-009). Only the binary
#   is kept. Tools used: curl, a SHA-256 tool, tar (on Windows, Windows' own tar.exe for the .zip archives).
# - semgrep: a private virtual environment made with Python's own venv module, and
#   pip install --only-binary :all: semgrep==<pin> inside it. Nothing goes into the system Python; no pipx.
#   v7 (FR-017 AC-10, A-48): on an Intel Mac (by hardware) <pin> is the Intel Mac exception's version, with a Python
#   no newer than its line; on Apple silicon with this shell under Rosetta 2, Python and pip run as arm64.
# The new version goes next to an older one. The older one is removed only after the new one reports the pinned
# version; a failed install removes what it started and leaves the older one working.
set -u
. "$(dirname "${BASH_SOURCE[0]}")/scanners.sh"
sf_platform
sf_read_minimums

say() { printf '%s\n' "$*"; }
fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

tool="${1:-}"
case "$tool" in
  semgrep | gitleaks | trivy) ;;
  *) fail "usage: install-scanner.sh semgrep|gitleaks|trivy" ;;
esac
[[ "$tool" == semgrep && -n "$SF_NO_WHEEL" ]] && fail "semgrep cannot be installed on this Intel Mac: the pinned version is not published for Intel Macs. Reviews cannot run here; the requirements and test stages still can, and reviews can run on another computer. Nothing was installed."
[[ "$SF_OS" == linux ]] && fail "On Linux the factory does not install scanners for you: run /factory-preflight and follow the steps it prints. Nothing was installed."
pin="$(sf_pin "$tool")"
[[ "$pin" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "The plugin's tools/security-scan/scanners.json has no pinned $tool version. Nothing was installed. Update the plugin and run /factory-preflight again."
root="$(sf_scanner_root)"
dest="$root/$tool/$pin"
exe="$tool"
[[ "$SF_OS" == windows ]] && exe="$tool.exe"

partial=""
work=""
cleanup() {
  [[ -n "$work" ]] && rm -rf "$work"
  [[ -n "$partial" ]] && rm -rf "$partial"
  rmdir "$root/$tool" "$root" 2>/dev/null
  return 0
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP

# reports <program>: the version the scanner prints (gitleaks version, semgrep/trivy --version).
reports() {
  local a=--version
  [[ "$tool" == gitleaks ]] && a=version
  "$1" "$a" 2>&1 | grep -Eo '[0-9]+\.[0-9]+\.[0-9]+' | head -n1
}
# remove_others: every other version of this tool, once the pinned one works (FR-017 AC-5).
remove_others() {
  local d
  for d in "$root/$tool"/*/; do
    [[ -d "$d" && "${d%/}" != "$dest" ]] && rm -rf "${d%/}"
  done
  return 0
}
done_ok() {
  remove_others
  say "$tool $pin is installed for you in $dest. New sessions find it without any PATH change."
  exit 0
}

if [[ -f "$dest/.installed" && "$(reports "$dest/bin/$exe")" == "$pin" ]]; then
  say "$tool $pin was already installed."
  done_ok
fi
work="$(mktemp -d "${TMPDIR:-/tmp}/sf-scanner.XXXXXX")" || fail "Could not create a temporary folder. Nothing was installed."

# sha256_of <file>: the lower-case SHA-256 (shasum on macOS, sha256sum in Git for Windows, else openssl).
sha256_of() {
  local h=""
  if command -v shasum >/dev/null 2>&1; then h="$(shasum -a 256 "$1" | cut -d' ' -f1)"
  elif command -v sha256sum >/dev/null 2>&1; then h="$(sha256sum "$1" | cut -d' ' -f1)"
  elif command -v openssl >/dev/null 2>&1; then h="$(openssl dgst -sha256 "$1" | sed 's/^.*= *//')"
  fi
  printf '%s\n' "${h#\\}" | tr '[:upper:]' '[:lower:]'
}

install_release() {
  local asset url want have x
  asset="$(sf_asset "$tool" "$pin" "$SF_KEY")"
  url="$(sf_release_url "$tool" "$pin")$asset"
  want="$(sf_hash "$tool" "$SF_KEY")"
  [[ "$want" =~ ^[0-9a-f]{64}$ ]] || fail "The plugin has no expected SHA-256 for $tool $pin on $SF_KEY, so it cannot check the download. Nothing was installed. Update the plugin and run /factory-preflight again."
  say "Downloading $tool $pin ($SF_KEY) from $url"
  curl --proto '=https' --tlsv1.2 -fsSL --retry 3 -o "$work/$asset" "$url" \
    || fail "The download of $tool $pin failed. Nothing was installed. Check the internet connection and run /factory-preflight again."
  have="$(sha256_of "$work/$asset")"
  if [[ "$have" != "$want" ]]; then
    rm -f "$work/$asset"
    fail "The safety check failed: the SHA-256 of the downloaded $tool $pin archive ($have) does not match the hash the factory expects ($want). The file was deleted and nothing was installed. Try again later; if it keeps failing, report it to the factory maintainer."
  fi
  x="$work/x"
  mkdir -p "$x"
  case "$asset" in
    *.zip)
      # Git for Windows' tar cannot read .zip; unzip, or Windows' own tar.exe (bsdtar), can.
      if command -v unzip >/dev/null 2>&1; then unzip -q -o "$work/$asset" "$exe" -d "$x"
      else "$(sf_posix "${SYSTEMROOT:-${SystemRoot:-C:\\Windows}}")/System32/tar.exe" -xf "$work/$asset" -C "$x" "$exe"; fi
      ;;
    *) tar -xzf "$work/$asset" -C "$x" "$exe" ;;
  esac
  rm -f "$work/$asset"
  [[ -f "$x/$exe" ]] || fail "The $tool $pin archive has no $exe. Nothing was installed."
  chmod 755 "$x/$exe"
  [[ "$(reports "$x/$exe")" == "$pin" ]] || fail "The downloaded $tool does not report version $pin. Nothing was installed."
  partial="$dest"
  rm -rf "$dest"
  mkdir -p "$dest/bin" && cp "$x/$exe" "$dest/bin/$exe" && chmod 755 "$dest/bin/$exe" \
    || fail "Could not write $dest. Nothing was installed."
}

# find_python: Python on PATH first; then where the official installers put it, for a Python installed in this
# session (winget --scope user, the python.org macOS installer, Homebrew) that the session's PATH does not show yet.
find_python() {
  local c
  sf_find_python && return 0
  for c in "$(sf_posix "${LOCALAPPDATA:-/nonexistent}")"/Programs/Python/Python3*/python.exe \
    /Library/Frameworks/Python.framework/Versions/3.*/bin/python3 /opt/homebrew/bin/python3.* /usr/local/bin/python3.*; do
    [[ -x "$c" ]] && sf_python_ok "$(sf_python_version "$c")" && { printf '%s\n' "$c"; return 0; }
  done
  return 1
}

install_semgrep() {
  local py vpy src
  py="$(find_python)" || fail "semgrep needs Python ${MIN_PYTHON:-3}${SF_PY_MAX:+ to $SF_PY_MAX} or newer${SF_PY_MAX:+ (not newer on this Mac)}, and none was found. Run /factory-preflight: it offers to install Python $(sf_python_line) first. Nothing was installed."
  partial="$dest"
  rm -rf "$dest"
  mkdir -p "$dest" || fail "Could not create $dest. Nothing was installed."
  say "Making a private Python environment for semgrep in $dest/venv"
  sf_native "$py" -m venv "$dest/venv" || fail "Python could not create the environment for semgrep. Nothing was installed."
  vpy="$dest/venv/bin/python"
  [[ -x "$vpy" ]] || vpy="$dest/venv/Scripts/python.exe"
  say "Installing semgrep $pin (binary packages only) from PyPI"
  sf_native "$vpy" -m pip install --disable-pip-version-check --no-input --only-binary :all: "semgrep==$pin" \
    || fail "pip could not install semgrep $pin. Nothing was installed; a version installed before still works. Try again later with /factory-preflight."
  src="$dest/venv/bin/semgrep"
  [[ -f "$src" ]] || src="$dest/venv/Scripts/semgrep.exe"
  [[ -f "$src" ]] || fail "The semgrep $pin install has no semgrep program. Nothing was installed."
  mkdir -p "$dest/bin" || fail "Could not write $dest. Nothing was installed."
  # The bin folder holds semgrep alone, so the venv's python and pip never reach the PATH. On Windows a copy of
  # pip's semgrep.exe launcher (it names the venv's python by its full path); elsewhere a relative link.
  if [[ "$SF_OS" == windows ]]; then cp "$src" "$dest/bin/$exe"
  else ln -s "../venv/bin/semgrep" "$dest/bin/semgrep"; fi || fail "Could not write $dest. Nothing was installed."
}

case "$tool" in
  semgrep) install_semgrep ;;
  *) install_release ;;
esac
got="$(reports "$dest/bin/$exe")"
[[ "$got" == "$pin" ]] || fail "$tool reports version ${got:-none}, not the pinned $pin. Nothing was installed."
: >"$dest/.installed" || fail "Could not write $dest. Nothing was installed."
partial=""
done_ok
