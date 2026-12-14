#!/usr/bin/env bash
# Append one decision record to projects/<project>/.factory/decisions.jsonl (append-only).
# Usage: record-decision.sh <project> <actor> <stage> "<decision>" "<rationale>" "<alternatives>" [risk]
#   actor: an agent name, "orchestrator" or "human"
#   risk:  low | medium | high | critical   (default: low)
# Windows (v4, FR-015 AC-4, AC-5): the ID is a UUID even without uuidgen (Git for Windows has none); jq runs with
# --binary, so no CR reaches the log; a log whose earlier records end in CRLF is appended to unchanged, and the
# chain hash of such a record is taken without its CR.
set -euo pipefail

if [[ $# -lt 6 ]]; then
  echo "usage: $0 <project> <actor> <stage> <decision> <rationale> <alternatives> [risk]" >&2
  exit 2
fi
. "$(dirname "${BASH_SOURCE[0]}")/workspace.sh"
ROOT="$FACTORY_ROOT"
project="$1" actor="$2" stage="$3" decision="$4" rationale="$5" alternatives="$6" risk="${7:-low}"

[[ "$project" =~ ^[a-z0-9][a-z0-9-]*$ ]] || { echo "invalid project name: $project (use lowercase letters, digits and hyphens: ^[a-z0-9][a-z0-9-]*\$)" >&2; exit 2; }
if reserved_name "$project"; then
  echo "invalid project name: $project is a reserved device name on Windows (con, prn, aux, nul, com1-com9, lpt1-lpt9); choose another name" >&2
  exit 2
fi
case "$risk" in low|medium|high|critical) ;; *) echo "invalid risk: $risk" >&2; exit 2;; esac

if factory_is_plugin; then
  # Plugin install (ARCH-1): the workspace is the nearest folder at or above CLAUDE_PROJECT_DIR (else the
  # current folder) that already holds projects/<project>/.factory/state.json, so running from a project
  # subfolder appends to the existing chain. With no such project, a new trail starts in the starting folder
  # only when neither it nor any folder above it holds a factory project (/factory-new in a fresh folder,
  # FR-003 AC-1). In a factory workspace an unknown name is refused (FR-014), so a typo never starts an orphan
  # chain (ARCH-2); /factory-new writes state.json before it records. It never writes through a link (SEC-F-1).
  to_posix "${CLAUDE_PROJECT_DIR:-$PWD}"
  start="$REPLY"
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
iteration="$(jqb -r '.iteration // 0' "$dir/state.json" 2>/dev/null || echo 0)"
[[ "$iteration" =~ ^[0-9]+$ ]] || iteration=0

# new_id: a random (version 4) UUID, upper case. uuidgen when it exists, else 16 bytes from /dev/urandom.
new_id() {
  local u h
  u="$(uuidgen 2>/dev/null || true)"
  if [[ ! "$u" =~ ^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$ ]]; then
    h="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n\r')"
    [[ "$h" =~ ^[0-9a-f]{32}$ ]] || { echo "not recorded: no random source for a decision ID (/dev/urandom)" >&2; exit 1; }
    # Version 4, variant 10xx.
    h="${h:0:12}4${h:13:3}$(printf '%x' $(( (0x${h:16:1} & 3) | 8 )))${h:17:15}"
    u="${h:0:8}-${h:8:4}-${h:12:4}-${h:16:4}-${h:20:12}"
  fi
  printf '%s' "$u" | tr '[:lower:]' '[:upper:]'
}
id="$(new_id)"

# Hash-chain each record to the previous one so tampering is detectable: SHA-256 of the previous line (without a
# CR at its end) plus \n.
prev_hash="genesis"
if [[ -s "$dir/decisions.jsonl" ]]; then
  prev_hash="$(tail -n1 "$dir/decisions.jsonl" | sed $'s/\r$//' | sha256_stdin)"
fi

line="$(jqb -nc \
  --arg id "$id" --arg ts "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --arg project "$project" --arg actor "$actor" --arg stage "$stage" \
  --argjson iteration "${iteration:-0}" \
  --arg decision "$decision" --arg rationale "$rationale" \
  --arg alternatives "$alternatives" --arg risk "$risk" --arg prev "$prev_hash" \
  '{id:$id, ts:$ts, project:$project, iteration:$iteration, stage:$stage, actor:$actor,
    decision:$decision, rationale:$rationale, alternatives:$alternatives, risk:$risk, prev_hash:$prev}')"
line="${line%$'\r'}"
if factory_is_plugin; then
  safe_append "$ROOT" "$dir/decisions.jsonl" "$line" || {
    echo "not recorded: $dir/decisions.jsonl is a link or lies outside the workspace; restore it as a regular file" >&2
    exit 1
  }
else
  echo "$line" >> "$dir/decisions.jsonl"
fi

echo "recorded decision $id"
