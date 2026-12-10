#!/usr/bin/env bash
# PreToolUse hook: enforce role boundaries between agents. Compatible with macOS bash 3.2.
# Exit 2 = block the tool call; stderr is shown to the agent.
#
# Role identity comes from the hook input's `agent_type` (set when running inside a
# subagent). Rules that need it are skipped if the field is absent. The backstops are the
# acceptance-test hash lock, which code-reviewer and approval-gate verify independently,
# and the audit log.
input="$(cat)"
tool="$(jq -r '.tool_name // ""' <<<"$input")"
agent="$(jq -r '.agent_type // ""' <<<"$input")"
path="$(jq -r '.tool_input.file_path // .tool_input.notebook_path // ""' <<<"$input")"
cmd="$(jq -r '.tool_input.command // ""' <<<"$input")"

guard_log="${VAIVA_GUARD_LOG:-${CLAUDE_PROJECT_DIR:-.}/logs/guard-blocks.jsonl}"
block() {
  echo "FACTORY GUARD ($agent${agent:+ }$tool): $1" >&2
  mkdir -p "$(dirname "$guard_log")" 2>/dev/null
  jq -cn --arg ts "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg agent "${agent:-orchestrator}" --arg tool "$tool" --arg reason "$1" \
    '{ts: $ts, event: "guard_block", agent: $agent, tool: $tool, reason: $reason}' >>"$guard_log" 2>/dev/null
  exit 2
}

is_write=false
case "$tool" in Write|Edit|MultiEdit|NotebookEdit) is_write=true ;; esac

# Shell command with harmless redirections removed, used for mutation detection.
cmd_clean="$(sed -E 's/[0-9]*>&[0-9]+//g; s/[0-9&]*>[[:space:]]*\/dev\/null//g' <<<"$cmd")"
mutating_re='(^|[;&|[:space:]])(rm|mv|cp|tee|truncate|chmod|ln|sed -i|perl -i|git (commit|push|reset|checkout|restore|stash|clean)|npm (i|install|add|update|uninstall|audit fix))([[:space:]]|$)|>'
mutates() { grep -Eq "$mutating_re" <<<"$cmd_clean"; }

# ---------- Universal rules (apply to everyone, including the orchestrator) ----------
if $is_write; then
  case "$path" in
    */.factory/decisions.jsonl|*/.factory/audit.jsonl|*/logs/audit.jsonl)
      block "audit logs are append-only; use .claude/hooks/record-decision.sh" ;;
  esac
fi
if [[ "$tool" == "Bash" ]] && grep -Eq '(decisions|audit)\.jsonl' <<<"$cmd"; then
  if grep -Eq '(truncate|sed -i|perl -i|(^|[[:space:]])(rm|mv|cp|ln)[[:space:]])' <<<"$cmd" \
     || grep -Eq '(^|[^>])>[[:space:]]*[^[:space:]]*(decisions|audit)\.jsonl' <<<"$cmd"; then
    block "audit logs are append-only"
  fi
fi

# Pushing: never force or delete; only the orchestrator (no agent_type) may push at all.
if [[ "$tool" == "Bash" ]] && grep -Eq '(^|[;&|[:space:]])git[[:space:]]+push([[:space:]]|$)' <<<"$cmd"; then
  # Inspect only the arguments of each `git push` invocation (up to the next ; & | or newline).
  push_args="$(grep -Eo 'git[[:space:]]+push([^;&|]*)' <<<"$cmd")"
  if grep -Eq '(--force|--force-with-lease|[[:space:]]-f([[:space:]]|$)|--delete|--mirror|[[:space:]]\+[^[:space:]]+)' <<<"$push_args"; then
    block "force, delete and mirror pushes are not allowed"
  fi
  [[ -n "$agent" ]] && block "only the orchestrator may push; subagents must not"
  # GitHub flow: push only named feature branches; main changes only via a human-approved PR merge.
  while IFS= read -r inv; do
    targets="$(sed -E 's/^git[[:space:]]+push//' <<<"$inv" | tr -s '[:space:]' '\n' | grep -Ev '^(-|$)' | tail -n +2)"
    [[ -z "$targets" ]] && block "name the remote and branch explicitly, e.g. git push -u origin iteration-2"
    if grep -Eq '(^|:)(refs/heads/)?(main|master|HEAD)$' <<<"$targets"; then
      block "pushing to main is not allowed; open a pull request and let the human merge it"
    fi
  done <<<"$push_args"
fi

# Merging a PR into main requires the human: blocked for subagents, never with admin bypass,
# and for the orchestrator it is an 'ask' permission (Claude Code prompts the human every time).
if [[ "$tool" == "Bash" ]] && grep -Eq '(^|[;&|[:space:]])gh[[:space:]]+(pr[[:space:]]+merge|api)([[:space:]]|$)' <<<"$cmd"; then
  [[ -n "$agent" ]] && block "only the human (via the orchestrator) may merge pull requests or call the GitHub API"
  grep -Eq -- '--admin' <<<"$cmd" && block "admin merges bypass branch protection and are not allowed"
fi

# ---------- Repository code never runs on the host (CONTRACT sections 22 and 24, FR-033 AC-3, SEC-004, SEC-F-2) ----------
# Applies to everyone, including the orchestrator (no agent_type), and independently of cwd: a command
# is "in the working copy" when it runs inside VAIVA_WORKDIR or names a path inside it.
if [[ "$tool" == "Bash" && -n "${VAIVA_WORKDIR:-}" ]]; then
  wd="${VAIVA_WORKDIR%/}"
  run_cwd="$(jq -r '.cwd // ""' <<<"$input")"
  in_work=false
  case "$run_cwd/" in "$wd/"*) in_work=true ;; esac
  case "$cmd" in *"$wd"*) in_work=true ;; esac
  # The sandbox entry point, alone (no chaining), is the only way to run repository code.
  sandbox_only=false
  if grep -Eq '^[[:space:]]*[^[:space:];&|]*bin/vaiva[[:space:]]+sandbox([[:space:]]|$)' <<<"$cmd" && ! grep -Eq '[;&|`]|\$\(' <<<"$cmd"; then
    sandbox_only=true
  fi
  if $in_work && ! $sandbox_only; then
    # A command position: start, after ; & | ( ` $( or a quote (sh -c '...'), optionally behind env / /usr/bin/env and VAR=value.
    cpos='(^|[;&|(`"'"'"']|\$\()[[:space:]]*((/usr/bin/)?env([[:space:]]+-[^[:space:]]+)*([[:space:]]+[A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*)*[[:space:]]+)?'
    runners='(npm|npx|node|yarn|pnpm|corepack|mvn|\./mvnw|mvnw|java|gradle|\./gradlew|gradlew|make|python|python3|perl|ruby|php|deno|bun|go|tsx|ts-node)'
    if grep -Eq "${cpos}${runners}([[:space:];&|)'\"]|$)" <<<"$cmd" \
       || grep -Eq "${cpos}(ba|z|da)?sh[[:space:]]+[^-[:space:]]" <<<"$cmd" \
       || grep -Eq "${cpos}\./[^[:space:]]" <<<"$cmd"; then
      block "repository code runs only through bin/vaiva sandbox"
    fi
    # Host git in the working copy: only read-only subcommands, or with hooks and fsmonitor switched off.
    if grep -Eq "${cpos}git([[:space:]]|$)" <<<"$cmd" \
       && ! grep -Eq "${cpos}git[[:space:]]+(-C[[:space:]]+[^[:space:]]+[[:space:]]+)?(log|show|ls-files|ls-tree|rev-parse|cat-file|blame|rev-list|show-ref|for-each-ref)([[:space:]]|$)" <<<"$cmd" \
       && ! { grep -q 'core.hooksPath=/dev/null' <<<"$cmd" && grep -q 'core.fsmonitor=false' <<<"$cmd"; }; then
      block "git in the working copy must run with -c core.hooksPath=/dev/null -c core.fsmonitor=false (or be read-only)"
    fi
  fi
fi

[[ -z "$agent" ]] && exit 0   # orchestrator, or identity not available

# ---------- VAIVA workbench rules for every subagent (CONTRACT section 22, FR-033 AC-3, SEC-005) ----------
# Decisions depend only on the tool call itself, never on text in repository content.
read_path="$(jq -r '.tool_input.file_path // .tool_input.path // .tool_input.notebook_path // ""' <<<"$input")"
seg='(^|[;&|(`]|\$\()[[:space:]]*'
if [[ "$tool" == "Bash" ]]; then
  grep -Eq '(^|[;&|[:space:]])git([[:space:]]+-[Cc][[:space:]]+[^[:space:]]+)*[[:space:]]+push([[:space:]]|$)' <<<"$cmd" && block "agents may not push"
  grep -Eq '(^|[;&|[:space:]])(glab[[:space:]]+mr[[:space:]]+merge|gh[[:space:]]+pr[[:space:]]+merge)([[:space:]]|$)' <<<"$cmd" && block "agents may not merge pull or merge requests"
  grep -Eq 'bin/vaiva[[:space:]]+(publish|claim|handover|release|login)([[:space:]]|$)' <<<"$cmd" && block "publish, claim, handover, release and login are for the engineer only"
fi
host_allowed() {
  local h="$1" a
  IFS=',' read -r -a allowed <<<"${VAIVA_TARGET_HOSTS:-}"
  for a in "${allowed[@]}"; do [[ -n "$a" && "$h" == "$a" ]] && return 0; done
  return 1
}
url_host() { sed -E 's#^[a-zA-Z]+://##; s#^[^@/]*@##; s#[/:?#].*$##' <<<"$1"; }
if [[ "$tool" == "WebFetch" ]]; then
  url="$(jq -r '.tool_input.url // ""' <<<"$input")"
  host_allowed "$(url_host "$url")" || block "network access is limited to the target app's hosts"
fi
[[ "$tool" == "WebSearch" ]] && block "web search is not available to agents"
if [[ "$tool" == "Bash" ]] && grep -Eq "${seg}(curl|wget)([[:space:]]|$)" <<<"$cmd"; then
  urls="$(grep -Eo "[a-zA-Z]+://[^[:space:]\"']+" <<<"$cmd")"
  [[ -z "$urls" ]] && block "curl/wget need an explicit URL on an allowed host"
  while IFS= read -r u; do host_allowed "$(url_host "$u")" || block "network access is limited to the target app's hosts"; done <<<"$urls"
fi
cred_re="(\.ssh/|\.aws/|\.kube/|\.docker/config\.json|\.config/gcloud/|\.config/vaiva/|\.git-credentials|\.netrc|(^|[/[:space:]])\.env([[:space:]\"']|$))"
case "$tool" in
  Read|Grep|Glob|NotebookRead) grep -Eq "$cred_re" <<<"$read_path" && block "agents may not read credential files" ;;
  Bash) grep -Eq "$cred_re" <<<"$cmd" && block "agents may not read credential files" ;;
esac
if [[ "$agent" != "test-designer" ]]; then
  if $is_write && [[ "$path" == */tests/acceptance/* ]]; then block "only the test-designer may write acceptance tests"; fi
  if [[ "$tool" == "Bash" ]] && grep -q 'tests/acceptance' <<<"$cmd" && mutates; then block "only the test-designer may modify acceptance tests"; fi
fi

# ---------- Role rules ----------
if $is_write && [[ "$path" == */tests/acceptance/.lock ]] && [[ "$agent" != "test-designer" ]]; then
  block "only test-designer may write the acceptance-test lock"
fi

case "$agent" in
  developer)
    if $is_write && [[ "$path" == */tests/acceptance/* ]]; then
      block "developer may not modify acceptance tests. Report TEST_DISPUTE instead."
    fi
    if $is_write && [[ "$path" =~ /\.factory/iterations/[0-9]+/(reviews/|approval\.md) ]]; then
      block "developer may not write reviews or approvals"
    fi
    if [[ "$tool" == "Bash" ]] && grep -q 'tests/acceptance' <<<"$cmd" && mutates; then
      block "developer may not modify acceptance tests via shell"
    fi
    ;;
  *-reviewer)
    kind="${agent%-reviewer}"
    own="\.factory/iterations/[0-9]+/reviews/${kind}(\.md|-screens/)"
    if $is_write && ! [[ "$path" =~ $own ]]; then
      block "$agent may only write .factory/iterations/<n>/reviews/${kind}.md"
    fi
    if [[ "$tool" == "Bash" ]] && mutates && ! grep -Eq "$own|record-decision\.sh" <<<"$cmd"; then
      block "$agent is read-only on the project (no mutating shell commands)"
    fi
    ;;
  approval-gate)
    if $is_write && ! [[ "$path" =~ /\.factory/iterations/[0-9]+/approval\.md$ ]]; then
      block "approval-gate may only write .factory/iterations/<n>/approval.md"
    fi
    if [[ "$tool" == "Bash" ]] && mutates && ! grep -q 'record-decision\.sh' <<<"$cmd"; then
      block "approval-gate is read-only"
    fi
    ;;
  requirements-analyst)
    if $is_write && [[ "$path" != */.factory/requirements/* && "$path" != */.factory/adr/* ]]; then
      block "requirements-analyst may only write under .factory/requirements or .factory/adr"
    fi
    ;;
  test-designer)
    if $is_write && [[ "$path" == */projects/*/src/* ]]; then
      block "test-designer may not write implementation code"
    fi
    ;;
esac
exit 0
