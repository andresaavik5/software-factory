#!/usr/bin/env bash
# CI only: the one way factory CI and project CI install the static scanners at exactly the versions pinned in
# scanners.json (SMB-SUP-5, SEC-009; ADR-F-007, terk-claude-plugin iteration 10).
#
#   bash install-pinned-scanner.sh <scanners.json> <bin dir> semgrep|gitleaks|trivy...
#
# - gitleaks, trivy: the upstream GitHub release archive for this platform, over HTTPS, unpacked only if its SHA-256
#   equals the hash pinned next to the version (scanners.<tool>.sha256.<platform>, filled in from the release's
#   checksums file by scanner-hashes.yml). A `go install` build reports no version, so scan.mjs could not prove that
#   the pinned version ran (SCAN INCOMPLETE); the release binary reports it.
# - semgrep: a private venv in <bin dir>/.semgrep-venv and pip install --only-binary :all: semgrep==<pin>, as in the
#   plugin's install (A-32). Its own Python dependencies are not pinned and have no 3-day release age: the accepted
#   residual risk A-32 (human 4D768B30).
# Each tool must then report the pinned version; otherwise the script fails and leaves no program for that tool in
# <bin dir>. Callers put <bin dir> on the PATH themselves (or keep it off, as the plugin build does).
# Needs curl, sha256sum or shasum, tar (for .zip: unzip or Windows' tar.exe), node, and python3 for semgrep.
# The source is tools/ci/install-pinned-scanner.sh; templates/project/.github/security-scan/ holds an unchanged copy
# for project CI (tests/unit/ci-pinned-scanner.test.mjs keeps them equal and the asset names equal to the plugin's).
set -euo pipefail
err() {
  echo "::error::$*" >&2
  exit 1
}
usage="usage: install-pinned-scanner.sh <scanners.json> <bin dir> semgrep|gitleaks|trivy..."
pins="${1:?$usage}"
bin="${2:?$usage}"
shift 2
[[ $# -gt 0 ]] || err "$usage"
[[ -f "$pins" ]] || err "no scanners.json at $pins; nothing was installed"

case "$(uname -s):$(uname -m)" in
  MINGW*:* | MSYS*:* | CYGWIN*:*) key=windows-x64 ;;
  Darwin:arm64 | Darwin:aarch64) key=darwin-arm64 ;;
  Darwin:*) key=darwin-x64 ;;
  Linux:aarch64 | Linux:arm64) key=linux-arm64 ;;
  Linux:x86_64 | Linux:amd64) key=linux-x64 ;;
  *) err "unsupported platform $(uname -s) $(uname -m); nothing was installed" ;;
esac
exe_of() { if [[ $key == windows-x64 ]]; then echo "$1.exe"; else echo "$1"; fi; }
# Node on Windows reads a Git Bash path (/d/a/...) only in its Windows form.
node_path="$pins"
command -v cygpath >/dev/null 2>&1 && node_path="$(cygpath -m "$pins")"
# field <tool> <key...>: a string from scanners.json's scanners.<tool>, empty when missing.
field() {
  node -e 'const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const v = process.argv.slice(2).reduce((o, k) => (o == null ? o : o[k]), c.scanners);
    process.stdout.write(typeof v === "string" ? v : "");' "$node_path" "$@"
}
# asset <tool> <version>: the release archive for this platform (the same names as the plugin's scripts/scanners.sh).
asset() {
  case "$1:$key" in
    gitleaks:darwin-arm64) echo "gitleaks_${2}_darwin_arm64.tar.gz" ;;
    gitleaks:darwin-x64) echo "gitleaks_${2}_darwin_x64.tar.gz" ;;
    gitleaks:windows-x64) echo "gitleaks_${2}_windows_x64.zip" ;;
    gitleaks:linux-arm64) echo "gitleaks_${2}_linux_arm64.tar.gz" ;;
    gitleaks:linux-x64) echo "gitleaks_${2}_linux_x64.tar.gz" ;;
    trivy:darwin-arm64) echo "trivy_${2}_macOS-ARM64.tar.gz" ;;
    trivy:darwin-x64) echo "trivy_${2}_macOS-64bit.tar.gz" ;;
    trivy:windows-x64) echo "trivy_${2}_windows-64bit.zip" ;;
    trivy:linux-arm64) echo "trivy_${2}_Linux-ARM64.tar.gz" ;;
    trivy:linux-x64) echo "trivy_${2}_Linux-64bit.tar.gz" ;;
  esac
}
release_url() {
  case "$1" in
    gitleaks) echo "https://github.com/gitleaks/gitleaks/releases/download/v$2/" ;;
    trivy) echo "https://github.com/aquasecurity/trivy/releases/download/v$2/" ;;
  esac
}
sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1; fi | tr -d '\\' | tr '[:upper:]' '[:lower:]'
}
# reports <tool> <program>: the version the program prints (gitleaks version; semgrep and trivy --version).
reports() {
  local a=--version
  [[ $1 == gitleaks ]] && a=version
  "$2" "$a" 2>&1 | grep -Eo '[0-9]+\.[0-9]+\.[0-9]+' | head -n1 || true
}

mkdir -p "$bin"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

install_release() { # <tool> <pin>
  local t="$1" pin="$2" exe want a have
  exe="$(exe_of "$t")"
  want="$(field "$t" sha256 "$key" | tr '[:upper:]' '[:lower:]')"
  [[ $want =~ ^[0-9a-f]{64}$ ]] || err "$pins has no SHA-256 for $t $pin on $key; nothing was installed"
  a="$(asset "$t" "$pin")"
  curl --proto '=https' --tlsv1.2 -fsSL --retry 3 -o "$work/$a" "$(release_url "$t" "$pin")$a" || err "download of $a failed; nothing was installed"
  have="$(sha256_of "$work/$a")"
  [[ $have == "$want" ]] || err "SHA-256 of $a is $have, but scanners.json pins $want; nothing was installed"
  mkdir -p "$work/$t"
  case "$a" in
    *.zip)
      if command -v unzip >/dev/null 2>&1; then unzip -q -o "$work/$a" "$exe" -d "$work/$t"
      else "$(cygpath -u "${SYSTEMROOT:-C:\\Windows}")/System32/tar.exe" -xf "$work/$a" -C "$work/$t" "$exe"; fi
      ;;
    *) tar -xzf "$work/$a" -C "$work/$t" "$exe" ;;
  esac
  [[ -f "$work/$t/$exe" ]] || err "$a has no $exe; nothing was installed"
  chmod 755 "$work/$t/$exe"
  [[ "$(reports "$t" "$work/$t/$exe")" == "$pin" ]] || err "the $t in $a does not report version $pin; nothing was installed"
  cp "$work/$t/$exe" "$bin/$exe"
  chmod 755 "$bin/$exe"
}

install_semgrep() { # <pin>
  local pin="$1" py venv vpy src
  py="$(command -v python3 || command -v python || true)"
  [[ -n $py ]] || err "semgrep needs python3, and there is none; nothing was installed"
  venv="$bin/.semgrep-venv"
  rm -rf "$venv" "$bin/semgrep" "$bin/semgrep.exe"
  "$py" -m venv "$venv" || { rm -rf "$venv"; err "python3 -m venv failed; semgrep was not installed"; }
  vpy="$venv/bin/python"
  [[ -x $vpy ]] || vpy="$venv/Scripts/python.exe"
  "$vpy" -m pip install --disable-pip-version-check --no-input --only-binary :all: "semgrep==$pin" \
    || { rm -rf "$venv"; err "pip could not install semgrep $pin; nothing was installed"; }
  src="$venv/bin/semgrep"
  [[ -f $src ]] || src="$venv/Scripts/semgrep.exe"
  [[ "$(reports semgrep "$src")" == "$pin" ]] || { rm -rf "$venv"; err "semgrep does not report version $pin; nothing was installed"; }
  # Only semgrep goes into <bin dir>, so the venv's python and pip never reach the PATH.
  if [[ $key == windows-x64 ]]; then cp "$src" "$bin/semgrep.exe"; else ln -s ".semgrep-venv/bin/semgrep" "$bin/semgrep"; fi
}

for t in "$@"; do
  pin="$(field "$t" version)"
  [[ $pin =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || err "$pins pins no version for '$t'; nothing was installed"
  case "$t" in
    semgrep) install_semgrep "$pin" ;;
    gitleaks | trivy) install_release "$t" "$pin" ;;
    *) err "install-pinned-scanner.sh installs semgrep, gitleaks and trivy, not '$t'" ;;
  esac
  echo "$t $pin installed in $bin ($key)"
done
