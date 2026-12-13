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
. "$(dirname "${BASH_SOURCE[0]}")/workspace.sh"
ROOT="$FACTORY_ROOT"
project="$1" actor="$2" stage="$3" decision="$4" rationale="$5" alternatives="$6" risk="${7:-low}"

[[ "$project" =~ ^[a-z0-9][a-z0-9-]*$ ]] || { echo "invalid project name: $project (use lowercase letters, digits and hyphens: ^[a-z0-9][a-z0-9-]*\$)" >&2; exit 2; }
case "$risk" in low|medium|high|critical) ;; *) echo "invalid risk: $risk" >&2; exit 2;; esac

if factory_is_plugin; then
  # Plugin install (ARCH-1): the workspace is the nearest folder at or above CLAUDE_PROJECT_DIR (else the
  # current folder) that already holds projects/<project>/.factory/state.json, so running from a project
  # subfolder appends to the existing chain. With no such project, a new trail starts in the starting folder
  # only when neither it nor any folder above it holds a factory project (/factory-new in a fresh folder,
  # FR-003 AC-1). In a factory workspace an unknown name is refused (FR-014), so a typo never starts an orphan
  # chain (ARCH-2); /factory-new writes state.json before it records. It never writes through a link (SEC-F-1).
  start="${CLAUDE_PROJECT_DIR:-$PWD}"
  if ! ROOT="$(find_up "$start" "projects/$project/.factory/state.json")"; then
    if inside="$(find_up "$start" 'projects/*/.factory')"; then
      echo "project $project does not exist in $inside (no projects/$project/.factory/state.json there); create it with /factory-new $project <idea> in that folder, or check the project name" >&2
      exit 2
    fi
    ROOT="$start"
  fi
  dir="$ROOT/projects/$project/.factory"
else
  # Clone: projects live next to the factory, as before.
  dir="$ROOT/projects/$project/.factory"
  mkdir -p "$dir"
fi
iteration="$(jq -r '.iteration // 0' "$dir/state.json" 2>/dev/null || echo 0)"
id="$(uuidgen 2>/dev/null || date +%s%N)"

# Hash-chain each record to the previous one so tampering is detectable.
prev_hash="genesis"
if [[ -s "$dir/decisions.jsonl" ]]; then
  prev_hash="$(tail -n1 "$dir/decisions.jsonl" | shasum -a 256 | cut -d' ' -f1)"
fi

line="$(jq -nc \
  --arg id "$id" --arg ts "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --arg project "$project" --arg actor "$actor" --arg stage "$stage" \
  --argjson iteration "${iteration:-0}" \
  --arg decision "$decision" --arg rationale "$rationale" \
  --arg alternatives "$alternatives" --arg risk "$risk" --arg prev "$prev_hash" \
  '{id:$id, ts:$ts, project:$project, iteration:$iteration, stage:$stage, actor:$actor,
    decision:$decision, rationale:$rationale, alternatives:$alternatives, risk:$risk, prev_hash:$prev}')"
if factory_is_plugin; then
  safe_append "$ROOT" "$dir/decisions.jsonl" "$line" || {
    echo "not recorded: $dir/decisions.jsonl is a link or lies outside the workspace; restore it as a regular file" >&2
    exit 1
  }
else
  echo "$line" >> "$dir/decisions.jsonl"
fi

echo "recorded decision $id"
