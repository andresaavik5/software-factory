#!/usr/bin/env bash
# Reports whether the plugin release rulesets (SEC-006, ADR-F-005) are active on the hosting GitHub
# repository, as defined in .github/rulesets/*.json. Read-only: it only lists rulesets.
# Usage: tools/build-plugin/check-rulesets.sh [owner/repo]     Needs gh (logged in) and jq. bash 3.2 safe.
# Exit 0 when every ruleset in .github/rulesets/ exists with that name, enforcement "active", the same
# target, refs and rule types; exit 1 otherwise, naming what is missing or different.
# To create one: gh api -X POST repos/<owner>/<repo>/rulesets --input .github/rulesets/<file>.json
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
repo="${1:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}"
live="$(gh api "repos/$repo/rulesets" --paginate -q '.[].id' | while read -r id; do gh api "repos/$repo/rulesets/$id"; done | jq -s .)"
shape='{target, enforcement, refs: (.conditions.ref_name.include | sort), rules: ([.rules[].type] | sort)}'
fail=0
for f in "$ROOT"/.github/rulesets/*.json; do
  name="$(jq -r .name "$f")"
  want="$(jq -c "$shape" "$f")"
  have="$(jq -c --arg n "$name" "[.[] | select(.name == \$n) | $shape] | first // empty" <<<"$live")"
  if [[ "$have" == "$want" ]]; then
    echo "ok: ruleset \"$name\" is active on $repo"
  else
    echo "MISSING or different on $repo: ruleset \"$name\" (want $want, have ${have:-none}). Create it with: gh api -X POST repos/$repo/rulesets --input ${f#"$ROOT"/}" >&2
    fail=1
  fi
done
exit "$fail"
