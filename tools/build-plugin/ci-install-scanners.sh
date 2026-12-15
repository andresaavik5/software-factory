#!/usr/bin/env bash
# CI only (terk-claude-plugin FR-017 AC-7, NFR-010; ADR-F-007): on a clean macOS or Windows runner, do what a plugin
# user does after saying yes in /factory-preflight, and prove the result.
#   bash tools/build-plugin/ci-install-scanners.sh <built plugin root>
# 1. Run the plugin's preflight; it must print one install command for each of semgrep, gitleaks and trivy.
# 2. Make Python available if the preflight asks for it (macOS: the brew command it printed; Windows: the runner's
#    own Python from its tool cache, because winget is not part of every runner image).
# 3. Run each printed install command exactly as printed (bash <plugin>/scripts/install-scanner.sh <scanner>).
# 4. Run the preflight again: it must report each scanner at the version pinned in scanners.json.
# 5. Start a workspace session as Claude Code does (the plugin's SessionStart hook writes CLAUDE_ENV_FILE), and run
#    the plugin's scan.mjs in it: each scanner must be found at its pin and detect its planted canary.
# v7 (FR-017 AC-14, AC-15; A-47, A-48): on an Intel Mac runner (by hardware) semgrep's pin is the Intel Mac
# exception's version. A failure there names the Intel Mac exception and says how it ends.
set -euo pipefail
root="${1:?usage: ci-install-scanners.sh <plugin root>}"
pins="$root/tools/security-scan/scanners.json"
intel=""
[[ "$(uname -s)" == Darwin && "$(sysctl -in hw.optional.arm64 2>/dev/null || true)" != 1 ]] && intel=1
# pin <tool>: the version this runner must get (on an Intel Mac, semgrep's Intel Mac exception while there is one).
pin() {
  node -p 'const c = require(process.argv[1]).scanners[process.argv[2]], e = process.argv[3] && c.platform_exceptions?.["darwin-x64"]; (e && e.version) || c.version' "$pins" "$1" "$intel"
}
err() {
  echo "::error::$*"
  if [[ -n "$intel" ]]; then
    echo "::error::Intel Mac exception: on the hosted Intel macOS runner the install, ruleset load or canary of semgrep $(pin semgrep) failed. If semgrep $(pin semgrep) itself is the cause (not a passing network problem: re-run the job once), the Intel Mac exception can no longer be proven and must be removed in a pull request: delete scanners.semgrep.platform_exceptions.darwin-x64 from tools/security-scan/scanners.json and its template copy and add darwin-x64 to no_wheel (docs/UPGRADES.md, FR-017 AC-15)."
  fi
  exit 1
}
if [[ -n "$intel" ]] && node -e 'const s = require(process.argv[1]).scanners.semgrep; process.exit(!s.platform_exceptions?.["darwin-x64"] && (s.no_wheel ?? []).includes("darwin-x64") ? 0 : 1)' "$pins"; then
  echo "::notice::The Intel Mac exception has been removed and semgrep $(pin semgrep) has no Intel Mac wheel: the scanners cannot be installed on Intel Macs, so there is nothing to prove on this runner."
  bash "$root/scripts/preflight.sh" || true
  exit 0
fi

pre="$(bash "$root/scripts/preflight.sh" || true)"
printf '%s\n' "$pre"
cmds="$(grep -Eo "bash '[^']+/scripts/install-scanner\.sh' (semgrep|gitleaks|trivy)" <<<"$pre" || true)"
for t in semgrep gitleaks trivy; do
  [[ "$(grep -c " $t\$" <<<"$cmds")" == 1 ]] || err "the preflight did not print exactly one install command for $t (is it already on the runner?)"
done

if grep -q 'install Python:' <<<"$pre"; then
  case "$(uname -s)" in
    Darwin) eval "$(grep -Eo 'brew install python@[0-9.]+' <<<"$pre" | head -n1)" ;;
    *)
      py="$(ls -d /c/hostedtoolcache/windows/Python/3.1[1-9]*/x64 2>/dev/null | sort -V | tail -n1)"
      [[ -n "$py" ]] || err "no Python 3.11 or newer in the runner's tool cache"
      export PATH="$py:$PATH"
      ;;
  esac
fi

while IFS= read -r c; do
  echo "::group::$c"
  bash -c "$c"
  echo "::endgroup::"
done <<<"$cmds"

again="$(bash "$root/scripts/preflight.sh" || true)"
printf '%s\n' "$again"
for t in semgrep gitleaks trivy; do
  grep -Eq "^ok   $t $(pin "$t") " <<<"$again" || err "after the install the preflight does not report $t $(pin "$t")"
done

ws="$(mktemp -d)"
mkdir -p "$ws/projects/demo/.factory"
git -C "$ws/projects/demo" init -q
env_file="$ws/session-env.sh"
: >"$env_file"
echo '{}' | CLAUDE_PLUGIN_ROOT="$root" CLAUDE_PROJECT_DIR="$ws" CLAUDE_ENV_FILE="$env_file" bash "$root/scripts/scanner-path.sh"
(
  cd "$ws"
  # shellcheck disable=SC1090
  . "$env_file"
  node "$root/tools/security-scan/scan.mjs" projects/demo --out "$ws/scan" || true
)
for t in semgrep gitleaks trivy; do
  node -e '
    const m = require(process.argv[1]), t = process.argv[2], want = process.argv[3], s = m.scanners[t];
    if (!s || s.version !== want || s.canary !== "detected") { console.error(`::error::${t}: ${JSON.stringify(s)}`); process.exit(1); }
    console.log(`${t} ${s.version}: canary detected`);
  ' "$ws/scan/manifest.json" "$t" "$(pin "$t")"
done

# Later steps (the plugin build in the acceptance tests needs gitleaks) use the scanners installed here.
if [[ -n "${GITHUB_PATH:-}" ]]; then
  # shellcheck disable=SC2016
  sp="$(bash -c '. "$1/scripts/scanners.sh"; sf_platform; sf_scanner_path' _ "$root")"
  tr ':' '\n' <<<"$sp" | while IFS= read -r d; do
    [[ -n "$d" ]] || continue
    if command -v cygpath >/dev/null 2>&1; then cygpath -w "$d"; else printf '%s\n' "$d"; fi
  done >>"$GITHUB_PATH"
fi
