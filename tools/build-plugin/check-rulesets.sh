#!/usr/bin/env bash
# Reports whether the plugin release protection (SEC-006, ADR-F-005) is in place on the hosting GitHub
# repository. Read-only: it only lists settings. Usage: tools/build-plugin/check-rulesets.sh [owner/repo]
# Needs gh (logged in as a repository admin) and jq. bash 3.2 safe. Exit 0 when all of these hold, else exit 1
# and name what is missing or different:
#   1. every ruleset in .github/rulesets/*.json exists with that name, enforcement "active", the same target,
#      refs, rule types and bypass actors (deploy keys only; never the GitHub Actions integration);
#   2. the GitHub Environment plugin-release exists and its deployment branch policy allows only main;
#   3. the release deploy key secret PLUGIN_RELEASE_DEPLOY_KEY is an environment secret of plugin-release, not a
#      repository secret;
#   4. the repository has exactly one deploy key with write access (the release key), so the ruleset bypass
#      reaches nothing else.
# One-time admin setup (ADR-F-005 "Admin setup"): create each ruleset with
#   gh api -X POST repos/<owner>/<repo>/rulesets --input .github/rulesets/<file>.json
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
repo="${1:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}"
fail=0
ok() { echo "ok: $1"; }
bad() { echo "MISSING or different on $repo: $1" >&2; fail=1; }

# 1. Rulesets.
live="$(gh api "repos/$repo/rulesets" --paginate -q '.[].id' | while read -r id; do gh api "repos/$repo/rulesets/$id"; done | jq -s .)"
shape='{target, enforcement, refs: (.conditions.ref_name.include | sort), rules: ([.rules[].type] | sort),
  bypass: ([.bypass_actors[]? | {actor_type, actor_id, bypass_mode}] | sort_by(.actor_type))}'
for f in "$ROOT"/.github/rulesets/*.json; do
  name="$(jq -r .name "$f")"
  want="$(jq -c "$shape" "$f")"
  have="$(jq -c --arg n "$name" "[.[] | select(.name == \$n) | $shape] | first // empty" <<<"$live")"
  if [[ "$have" == "$want" ]]; then
    ok "ruleset \"$name\" is active, with deploy keys as the only bypass actor"
  else
    bad "ruleset \"$name\" (want $want, have ${have:-none}). Create or update it with: gh api -X POST repos/$repo/rulesets --input ${f#"$ROOT"/}"
  fi
done

# 2. Environment and its deployment branch policy: only main.
envpol="$(gh api "repos/$repo/environments/plugin-release" -q '.deployment_branch_policy' 2>/dev/null || true)"
branches="$(gh api "repos/$repo/environments/plugin-release/deployment-branch-policies" -q '[.branch_policies[] | {name, type: (.type // "branch")}]' 2>/dev/null || true)"
if [[ "$(jq -c . <<<"${envpol:-null}" 2>/dev/null)" == '{"protected_branches":false,"custom_branch_policies":true}' \
   && "$(jq -c . <<<"${branches:-null}" 2>/dev/null)" == '[{"name":"main","type":"branch"}]' ]]; then
  ok "environment plugin-release deploys from main only"
else
  bad "environment plugin-release with a deployment branch policy that allows only the branch main (have policy ${envpol:-none}, branches ${branches:-none})"
fi

# 3. The deploy key secret lives only in the environment.
if gh api "repos/$repo/environments/plugin-release/secrets" -q '.secrets[].name' 2>/dev/null | grep -qx PLUGIN_RELEASE_DEPLOY_KEY \
   && ! gh api "repos/$repo/actions/secrets" -q '.secrets[].name' 2>/dev/null | grep -qx PLUGIN_RELEASE_DEPLOY_KEY; then
  ok "PLUGIN_RELEASE_DEPLOY_KEY is a secret of the plugin-release environment only"
else
  bad "PLUGIN_RELEASE_DEPLOY_KEY must be an environment secret of plugin-release and not a repository secret"
fi

# 4. Exactly one deploy key may write.
writers="$(gh api "repos/$repo/keys" --paginate -q '[.[] | select(.read_only == false) | .title]' 2>/dev/null | jq -s -c 'add // []' || echo '[]')"
if [[ "$(jq 'length' <<<"$writers")" == 1 ]]; then
  ok "one deploy key with write access: $(jq -r '.[0]' <<<"$writers")"
else
  bad "exactly one deploy key with write access, the release key (have $writers)"
fi
exit "$fail"
