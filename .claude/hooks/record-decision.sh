#!/usr/bin/env bash
# Append one decision record to projects/<project>/.factory/decisions.jsonl (append-only).
# Usage: record-decision.sh <project> <actor> <stage> "<decision>" "<rationale>" "<alternatives>" [risk]
#   actor: an agent name, "orchestrator" or "human"
#   risk:  low | medium | high | critical   (default: low)
set -euo pipefail

if [[ $# -lt 6 ]]; then
  echo "usage: $0 <project> <actor> <stage> <decision> <rationale> <alternatives> [risk]" >&2
  exit 2
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# Projects live next to the factory in a clone, and in the workspace (never the plugin folder) in a plugin install.
[[ -f "$ROOT/.claude-plugin/plugin.json" ]] && ROOT="${CLAUDE_PROJECT_DIR:-$PWD}"
project="$1" actor="$2" stage="$3" decision="$4" rationale="$5" alternatives="$6" risk="${7:-low}"

[[ "$project" =~ ^[a-z0-9][a-z0-9-]*$ ]] || { echo "invalid project name: $project (use lowercase letters, digits and hyphens: ^[a-z0-9][a-z0-9-]*\$)" >&2; exit 2; }
case "$risk" in low|medium|high|critical) ;; *) echo "invalid risk: $risk" >&2; exit 2;; esac

dir="$ROOT/projects/$project/.factory"
mkdir -p "$dir"
iteration="$(jq -r '.iteration // 0' "$dir/state.json" 2>/dev/null || echo 0)"
id="$(uuidgen 2>/dev/null || date +%s%N)"

# Hash-chain each record to the previous one so tampering is detectable.
prev_hash="genesis"
if [[ -s "$dir/decisions.jsonl" ]]; then
  prev_hash="$(tail -n1 "$dir/decisions.jsonl" | shasum -a 256 | cut -d' ' -f1)"
fi

jq -nc \
  --arg id "$id" --arg ts "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --arg project "$project" --arg actor "$actor" --arg stage "$stage" \
  --argjson iteration "${iteration:-0}" \
  --arg decision "$decision" --arg rationale "$rationale" \
  --arg alternatives "$alternatives" --arg risk "$risk" --arg prev "$prev_hash" \
  '{id:$id, ts:$ts, project:$project, iteration:$iteration, stage:$stage, actor:$actor,
    decision:$decision, rationale:$rationale, alternatives:$alternatives, risk:$risk, prev_hash:$prev}' \
  >> "$dir/decisions.jsonl"

echo "recorded decision $id"
