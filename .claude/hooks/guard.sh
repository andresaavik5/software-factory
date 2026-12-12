#!/usr/bin/env bash
# PreToolUse hook: enforce role boundaries between agents. Compatible with macOS bash 3.2.
# Exit 2 = block the tool call; stderr is shown to the agent.
#
# Role identity comes from the hook input's `agent_type` (set when running inside a
# subagent). Rules that need it are skipped if the field is absent. The backstops are the
# acceptance-test hash lock, which code-reviewer and approval-gate verify independently,
# and the audit log.
#
# The same script runs from a clone of the repository (.claude/settings.json) and from the plugin
# (hooks/hooks.json, ADR-F-005). As a plugin hook it does nothing outside a factory workspace (FR-007),
# steps aside only in a genuine clone that runs its own guard, as decided at session start (FR-012 AC-2, SEC-F-1;
# plugin_steps_aside in workspace.sh), and
# otherwise applies every rule below, plus the plugin-only rules that stand in for the clone's settings.json.
. "$(dirname "${BASH_SOURCE[0]}")/workspace.sh"
input="$(cat)"
plugin=false
if factory_is_plugin; then
  plugin=true
  ws="$(plugin_workspace)" || exit 0
  # Decided once per session, outside the workspace (SEC-F-1): files planted mid-session change nothing.
  plugin_steps_aside "$ws" guard.sh PreToolUse "$(jq -r '.session_id // ""' <<<"$input" 2>/dev/null)" call && exit 0
  export CLAUDE_PROJECT_DIR="$ws"
fi

log_base="${CLAUDE_PROJECT_DIR:-$PWD}"
block() {
  echo "FACTORY GUARD ($agent${agent:+ }$tool): $1" >&2
  local line
  line="$(jq -cn --arg ts "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg agent "${agent:-orchestrator}" --arg tool "$tool" --arg reason "$1" \
    '{ts: $ts, event: "guard_block", agent: $agent, tool: $tool, reason: $reason}' 2>/dev/null)"
  if [[ -n "${VAIVA_GUARD_LOG:-}" ]]; then
    mkdir -p "$(dirname "$VAIVA_GUARD_LOG")" 2>/dev/null
    echo "$line" >>"$VAIVA_GUARD_LOG" 2>/dev/null
  else
    # Never through a link or outside the workspace (SEC-F-1).
    safe_append "$log_base" "$log_base/logs/guard-blocks.jsonl" "$line" 2>/dev/null
  fi
  exit 2
}

# Fail closed: input that is not a JSON object cannot be checked, so the call is blocked (SEC-002).
jq -e 'type == "object"' >/dev/null 2>&1 <<<"$input" || block "the hook input could not be parsed; the call is blocked"
tool="$(jq -r '.tool_name // ""' <<<"$input")"
# This plugin's agents may report a namespaced agent_type (software-factory:<agent>); the rules use the plain
# name (FR-006). Only this plugin's prefix is stripped: another plugin's "x:test-designer" is not the
# test-designer and gets no role exemption (SEC-F-6).
agent="$(jq -r '.agent_type // ""' <<<"$input")"
agent="${agent#software-factory:}"
path="$(jq -r '.tool_input.file_path // .tool_input.notebook_path // ""' <<<"$input")"
read_path="$(jq -r '.tool_input.file_path // .tool_input.path // .tool_input.pattern // ""' <<<"$input")"
cmd="$(jq -r '.tool_input.command // ""' <<<"$input")"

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
      block "audit logs are append-only; append decisions with the factory's record-decision.sh" ;;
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

# `gh` with any global flags before the subcommand, e.g. `gh -R owner/repo pr merge` (SEC-F-6, iteration 2).
gh_re='(^|[;&|[:space:]])gh([[:space:]]+-{1,2}[^[:space:]]+([[:space:]]+[^-[:space:]][^[:space:]]*)?)*[[:space:]]+'
# Merging a PR into main requires the human: blocked for subagents, never with admin bypass,
# and for the orchestrator it is an 'ask' permission (Claude Code prompts the human every time).
if [[ "$tool" == "Bash" ]] && grep -Eq "${gh_re}(pr[[:space:]]+merge|api)([[:space:]]|$)" <<<"$cmd"; then
  [[ -n "$agent" ]] && block "only the human (via the orchestrator) may merge pull requests or call the GitHub API"
  grep -Eq -- '--admin' <<<"$cmd" && block "admin merges bypass branch protection and are not allowed"
fi

# ---------- Repository code never runs on the host (CONTRACT sections 22 and 24, FR-033 AC-3, SEC-004, SEC-F-2) ----------
# Applies to everyone, including the orchestrator (no agent_type), and independently of cwd. In a VAIVA
# run (VAIVA_WORKDIR set) every command that runs in the working copy or names it is matched against an
# ALLOWLIST: the factory's own bin/vaiva alone (sandbox and the checks), read-only git with the safe
# flags, and a short list of read-only tools. Everything else is refused. $VAIVA_WORKDIR, ~, `cd` and
# relative paths are resolved before matching; unknown expansions count as "in the working copy".
factory_root="$(cd "$(dirname "$0")/../.." 2>/dev/null && pwd)"
norm_path() { # norm_path <path> <base dir>: absolute, without . and .. (no symlink resolution)
  local p="$1" x out=() r="" i
  [[ "$p" == "~" || "$p" == "~/"* ]] && p="${HOME}${p#\~}"
  [[ "$p" != /* ]] && p="$2/$p"
  local IFS=/
  for x in $p; do
    case "$x" in
      ""|.) ;;
      ..) [[ ${#out[@]} -gt 0 ]] && unset "out[$((${#out[@]} - 1))]" ;;
      *) out[${#out[@]}]="$x" ;;
    esac
  done
  for i in "${out[@]}"; do r="$r/$i"; done
  echo "${r:-/}"
}
phys_path() { # physical path of an existing file or directory (symlinks resolved), else the input
  local p="$1"
  if [[ -d "$p" ]]; then (cd "$p" 2>/dev/null && pwd -P) || echo "$p"
  elif [[ -e "$p" ]]; then echo "$(cd "$(dirname "$p")" 2>/dev/null && pwd -P)/$(basename "$p")"
  else echo "$p"; fi
}
if [[ -n "${VAIVA_WORKDIR:-}" ]]; then
  wd="$(norm_path "${VAIVA_WORKDIR%/}" /)"
  wd_phys="$(phys_path "$wd")"
  under_wd() { case "$1/" in "$wd/"*|"$wd_phys/"*) return 0 ;; esac; local q; q="$(phys_path "$1")"; case "$q/" in "$wd/"*|"$wd_phys/"*) return 0 ;; esac; return 1; }
  run_cwd="$(jq -r '.cwd // ""' <<<"$input")"
  [[ -z "$run_cwd" ]] && run_cwd="$PWD"
  run_cwd="$(norm_path "$run_cwd" /)"

  # Agent file writes into the working copy's .git or .claude are refused (SEC-F-2, SEC-F-16).
  if $is_write; then
    wpath="$(norm_path "$path" "$run_cwd")"
    case "$wpath/" in "$wd/.git/"*|"$wd/.claude/"*|"$wd_phys/.git/"*|"$wd_phys/.claude/"*)
      block "the working copy's .git and .claude are not writable by agents" ;;
    esac
  fi
fi
if [[ "$tool" == "Bash" && -n "${VAIVA_WORKDIR:-}" ]]; then
  # Resolve the working directory variable, then decide whether the command touches the working copy.
  ecmd="${cmd//\$\{VAIVA_WORKDIR\}/$wd}"
  ecmd="${ecmd//\$VAIVA_WORKDIR/$wd}"
  in_work=false
  under_wd "$run_cwd" && in_work=true
  # Command substitution, or any variable other than HOME/PWD, cannot be resolved here: fail closed.
  if grep -Eq '`|\$\(|<\(|>\(' <<<"$ecmd" || grep -Eq '\$\{?[A-Za-z_]' <<<"$(sed -E 's/\$\{?(HOME|PWD|CLAUDE_PROJECT_DIR)\}?//g' <<<"$ecmd")"; then
    in_work=true
  fi
  if ! $in_work; then
    # Every path-like token, resolved against the cwd as it changes through `cd`.
    cur="$run_cwd"
    prev=""
    set -f
    for tok in $(tr "\"'(){};&|<>=,:" ' ' <<<"$ecmd"); do
      tok="${tok//\$\{HOME\}/$HOME}"; tok="${tok//\$HOME/$HOME}"
      tok="${tok//\$\{PWD\}/$run_cwd}"; tok="${tok//\$PWD/$run_cwd}"
      tok="${tok//\$\{CLAUDE_PROJECT_DIR\}/${CLAUDE_PROJECT_DIR:-}}"; tok="${tok//\$CLAUDE_PROJECT_DIR/${CLAUDE_PROJECT_DIR:-}}"
      case "$tok" in
        -*|*://*) prev="$tok"; continue ;;
      esac
      p="$(norm_path "$tok" "$cur")"
      if under_wd "$p"; then in_work=true; break; fi
      [[ "$prev" == "cd" || "$prev" == "pushd" ]] && cur="$p"
      prev="$tok"
    done
    set +f
  fi

  if $in_work; then
    allowed=false
    bin_re="^[[:space:]]*(node[[:space:]]+)?([^[:space:]]*bin/vaiva)[[:space:]]+([a-z-]+)([[:space:]]|$)"
    if [[ "$ecmd" =~ $bin_re ]] && ! grep -Eq '[;&|`<>]|\$\(' <<<"$ecmd"; then
      # The factory's own CLI, alone. A bin/vaiva inside the working copy is repository code.
      vaiva_bin="$(norm_path "${BASH_REMATCH[2]}" "$run_cwd")"
      [[ "$vaiva_bin" == "$factory_root/bin/vaiva" || "$(phys_path "$vaiva_bin")" == "$(phys_path "$factory_root/bin/vaiva")" ]] && allowed=true
    fi
    if ! $allowed; then
      # No substitution, process substitution, here-docs or file redirection (other than /dev/null).
      if grep -Eq '`|\$\(|<\(|>\(|<<' <<<"$ecmd" || grep -q '>' <<<"$cmd_clean"; then
        block "in the working copy only read-only commands are allowed; repository code runs only through bin/vaiva sandbox"
      fi
      readonly_re='^(ls|cat|head|tail|wc|grep|rg|jq|pwd|cd|find|stat|file|diff|sort|uniq|echo|true|test|basename|dirname|realpath|cmp|shasum|sha256sum)$'
      safe_c_re='^(core\.hooksPath=/dev/null|core\.fsmonitor=false|protocol\.ext\.allow=never|core\.untrackedCache=false|core\.pager=cat)$'
      git_ro_re='^(log|show|ls-files|ls-tree|rev-parse|cat-file|blame|rev-list|show-ref|for-each-ref|status|diff)$'
      while IFS= read -r segment; do
        read -r -a w <<<"$segment"
        [[ ${#w[@]} -eq 0 ]] && continue
        c0="${w[0]}"
        if [[ "$c0" == "git" ]]; then
          i=1; hooks_off=false; fsmon_off=false
          while [[ $i -lt ${#w[@]} ]]; do
            case "${w[$i]}" in
              -c) i=$((i + 1)); v="${w[$i]:-}"
                  [[ "$v" =~ $safe_c_re ]] || block "git in the working copy may only set the safe -c options (got: $v)"
                  [[ "$v" == "core.hooksPath=/dev/null" ]] && hooks_off=true
                  [[ "$v" == "core.fsmonitor=false" ]] && fsmon_off=true ;;
              -C) i=$((i + 1)) ;;
              --no-pager) ;;
              -*) block "git in the working copy: option ${w[$i]} is not allowed" ;;
              *) break ;;
            esac
            i=$((i + 1))
          done
          sub="${w[$i]:-}"
          [[ "$sub" =~ $git_ro_re ]] || block "git in the working copy is limited to read-only subcommands (got: ${sub:-none})"
          { $hooks_off && $fsmon_off; } || block "git in the working copy must run with -c core.hooksPath=/dev/null -c core.fsmonitor=false"
          grep -Eq -- '(^|[[:space:]])--(output|ext-diff|textconv)' <<<"$segment" && block "git in the working copy: no external diff, textconv or output files"
          continue
        fi
        [[ "$c0" =~ $readonly_re ]] || block "repository code runs only through bin/vaiva sandbox; in the working copy only read-only commands are allowed (got: $c0)"
        if [[ "$c0" == "find" ]] && grep -Eq -- '(^|[[:space:]])-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)([[:space:]]|$)' <<<"$segment"; then
          block "find in the working copy may not execute, delete or write"
        fi
        if [[ "$c0" == "rg" ]] && grep -Eq -- '(^|[[:space:]])--pre([[:space:]=]|$)' <<<"$segment"; then
          block "rg --pre runs a program; not allowed in the working copy"
        fi
        if [[ "$c0" == "sort" ]] && grep -Eq -- '(^|[[:space:]])(-o|--output)' <<<"$segment"; then
          block "sort may not write files in the working copy"
        fi
      done < <(awk '{ gsub(/&&|\|\||[;&|]/, "\n"); print }' <<<"$ecmd")
    fi
  fi
fi


# ---------- Plugin-only rules (ADR-F-005) ----------
# A clone gets these from its .claude/settings.json permissions; a plugin cannot ship permissions, so the
# guard applies the same ones in a plugin workspace (SEC-F-3). It also keeps subagents away from every .claude/
# folder (the workspace's hooks and settings, the plugin's own files and its step-aside records, SEC-F-1): a
# shell command that names one, or runs inside one, may only use read-only commands (an allow-list, not a list
# of writing commands, so interpreters such as python3 -c and node -e, mkdir, touch and install are refused).
# The decision recorder may be run from anywhere.
# with_recorder <command>: the command with the plugin root written as ${CLAUDE_PLUGIN_ROOT} and each run of the
# decision recorder in a command position (from the plugin root, the workspace or a relative path) as RECORDER.
with_recorder() {
  local r='${CLAUDE_PLUGIN_ROOT}'
  local c="${1//"$FACTORY_ROOT"/$r}"
  sed -E 's#(^|[;&|(])([[:space:]]*)(bash[[:space:]]+)?["'"'"']?(\$\{?CLAUDE_(PLUGIN_ROOT|PROJECT_DIR)\}?"?/|\./)?\.claude/hooks/record-decision\.sh["'"'"']?#\1\2RECORDER#g' <<<"$c"
}
claude_shell_ok() { # claude_shell_ok <command>: true when every part of the command is read-only or the recorder
  local c masked segment w0 rest
  c="$(with_recorder "$1" | sed -E 's#\$\{?CLAUDE_(PLUGIN_ROOT|PROJECT_DIR)\}?#ROOT#g')"
  grep -Eq '`|\$\(|<\(|>\(|<<' <<<"$c" && return 1
  # Quoted text is an argument, not a command or a redirection.
  masked="$(sed -E "s/'[^']*'/Q/g; s/\"([^\"\\\\]|\\\\.)*\"/Q/g" <<<"$c" | sed -E 's/[0-9]*>&[0-9]+//g; s/[0-9&]*>[[:space:]]*\/dev\/null//g')"
  grep -q '>' <<<"$masked" && return 1
  while IFS= read -r segment; do
    read -r w0 rest <<<"$segment"
    [[ -z "$w0" || "$w0" == RECORDER ]] && continue
    [[ "$w0" =~ ^(ls|cat|head|tail|wc|grep|rg|jq|pwd|cd|find|stat|file|diff|sort|uniq|echo|true|test|basename|dirname|realpath|readlink|cmp|shasum|sha256sum)$ ]] || return 1
    [[ "$w0" == find ]] && grep -Eq -- '(^|[[:space:]])-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)([[:space:]]|$)' <<<"$rest" && return 1
    [[ "$w0" == rg ]] && grep -Eq -- '(^|[[:space:]])--pre([[:space:]=]|$)' <<<"$rest" && return 1
    [[ "$w0" == sort ]] && grep -Eq -- '(^|[[:space:]])(-o|--output)' <<<"$rest" && return 1
  done < <(awk '{ gsub(/&&|\|\||[;&|(){}]/, "\n"); print }' <<<"$masked")
  return 0
}
names_claude() { # names_claude <command> <cwd>: the command names a .claude folder (other than the recorder), or runs in one
  local c
  case "$2/" in */.claude/*) return 0 ;; esac
  c="$(with_recorder "$1" | sed -E 's#\$\{?CLAUDE_PLUGIN_ROOT\}?"?##g')"
  grep -Eq '(^|[^[:alnum:]_.-])\.claude([/[:space:]"'"'"';&|)]|$)' <<<"$c"
}
if $plugin; then
  if [[ "$tool" == "Bash" ]] && grep -Eq '(^|[;&|(`[:space:]])(curl|wget|npm[[:space:]]+publish)([[:space:]]|$)' <<<"$cmd"; then
    block "downloads (curl/wget) and npm publish are not allowed; the factory makes no network calls of its own"
  fi
  case "$tool" in Read|Grep|Glob|NotebookRead)
    grep -Eq '(^|/)\.env(\.[^/[:space:]]*)?([[:space:]]|$)' <<<"$read_path" && block "reading .env files is not allowed" ;;
  esac
  if [[ -n "$agent" ]]; then
    run_cwd="$(jq -r '.cwd // ""' <<<"$input")"
    wpath="$path"
    [[ -n "$wpath" && "$wpath" != /* && "$wpath" != "~"* ]] && wpath="$run_cwd/$wpath"
    if $is_write && [[ "$wpath" == */.claude/* || "$wpath" == .claude/* ]]; then
      block "subagents may not write under .claude/ (hooks and settings are not agent-editable)"
    fi
    if [[ "$tool" == "Bash" ]] && names_claude "$cmd" "$run_cwd" && ! claude_shell_ok "$cmd"; then
      block "a subagent command that names a .claude/ folder may only read (ls, cat, grep, jq, find, …) or run the decision recorder; hooks and settings are not agent-editable"
    fi
  elif [[ "$tool" == "Bash" ]] && grep -Eq "${gh_re}(pr[[:space:]]+merge|api)([[:space:]]|$)" <<<"$cmd"; then
    # The orchestrator: merges and API calls need the human every time (the clone's "ask" permission).
    jq -cn '{hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "ask",
      permissionDecisionReason: "software-factory: merging a pull request or calling the GitHub API needs your approval"}}'
    exit 0
  fi
fi

[[ -z "$agent" ]] && exit 0   # orchestrator, or identity not available

# ---------- VAIVA workbench rules for every subagent (CONTRACT section 22, FR-033 AC-3, SEC-005) ----------
# Decisions depend only on the tool call itself, never on text in repository content.
# Read, Grep, Glob and NotebookRead: the path, and for Glob also the pattern (a glob can name a home dot-dir).
read_path="$(jq -r '[.tool_input.file_path, .tool_input.path, .tool_input.notebook_path, (if .tool_name == "Glob" then .tool_input.pattern else null end)] | map(select(. != null)) | join(" ")' <<<"$input")"
seg='(^|[;&|(`]|\$\()[[:space:]]*'
if [[ "$tool" == "Bash" ]]; then
  grep -Eq '(^|[;&|[:space:]])git([[:space:]]+-[Cc][[:space:]]+[^[:space:]]+)*[[:space:]]+push([[:space:]]|$)' <<<"$cmd" && block "agents may not push"
  grep -Eq '(^|[;&|[:space:]])glab[[:space:]]+mr[[:space:]]+merge([[:space:]]|$)' <<<"$cmd" && block "agents may not merge pull or merge requests"
  grep -Eq "${gh_re}pr[[:space:]]+merge([[:space:]]|$)" <<<"$cmd" && block "agents may not merge pull or merge requests"
  grep -Eq 'bin/vaiva[[:space:]]+(publish|claim|handover|release|login)([[:space:]]|$)' <<<"$cmd" && block "publish, claim, handover, release and login are for the engineer only"
fi
host_allowed() {
  local h="$1" a
  IFS=',' read -r -a allowed <<<"${VAIVA_TARGET_HOSTS:-}"
  for a in "${allowed[@]}"; do [[ -n "$a" && "$h" == "$a" ]] && return 0; done
  return 1
}
url_host() { sed -E 's#^[a-zA-Z]+://##; s#^[^@/]*@##; s#[/:?#].*$##' <<<"$1"; }
# Web rules apply only inside a VAIVA run (VAIVA_WORKDIR set); ordinary factory agents keep web access.
if [[ -n "${VAIVA_WORKDIR:-}" ]]; then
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
fi
cred_re="(\.ssh/|\.aws/|\.kube/|\.docker/config\.json|\.config/gcloud/|\.config/gh/|\.config/vaiva/|\.git-credentials|\.netrc|\.npmrc|(^|[/[:space:]])\.env([.][^/[:space:]]*)?([[:space:]\"']|$)|software-factory/[^/[:space:]]*\.env)"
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

# Project root of a path under projects/<name>/ (empty if the path is elsewhere).
project_of() { sed -nE 's#^(.*/projects/[a-z0-9][a-z0-9-]*)(/.*)?$#\1#p' <<<"$1"; }
# A sign-off is valid while SIGNOFF.json's requirements hash matches REQUIREMENTS.md now.
signoff_valid() {
  local pdir="$1" want have
  [[ -f "$pdir/.factory/requirements/SIGNOFF.json" ]] || return 1
  want="$(jq -r '.requirements_sha256 // ""' "$pdir/.factory/requirements/SIGNOFF.json" 2>/dev/null)"
  have="$("$factory_root/tools/requirements-review/signoff-hash.sh" --dir "$pdir" 2>/dev/null | sed -n 's/^requirements_sha256=//p')"
  [[ -n "$want" && "$want" == "$have" ]]
}
proto_re='\.factory/+prototype([/[:space:]"'"'"']|$)'

case "$agent" in
  developer)
    # The prototype is a throwaway review aid: the developer builds from the requirements and the
    # locked tests, and may not read, search or copy .factory/prototype/.
    case "$tool" in
      Read|Grep|Glob|NotebookRead) grep -Eq "$proto_re" <<<"$read_path " && block "developer may not read or copy the prototype; build from REQUIREMENTS.md and the acceptance tests" ;;
      Bash) grep -Eq "$proto_re" <<<"$cmd " && block "developer may not read or copy the prototype; build from REQUIREMENTS.md and the acceptance tests" ;;
    esac
    if $is_write && [[ "$path" == */.factory/prototype/* ]]; then block "only the prototyper may write the prototype"; fi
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
      block "$agent may only write .factory/iterations/<n>/reviews/${kind}.md and files under reviews/${kind}-screens/ (put screenshot scripts and images there)"
    fi
    if [[ "$tool" == "Bash" ]] && mutates && ! grep -Eq "$own|record-decision\.sh" <<<"$cmd"; then
      block "$agent is read-only on the project; shell commands that write must target .factory/iterations/<n>/reviews/${kind}-screens/ (name that path in the command)"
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
    if $is_write && [[ "$path" == */.factory/prototype/* ]]; then block "only the prototyper may write the prototype"; fi
    # Tests wait for the human's sign-off on exactly these requirements.
    pdir="$(project_of "$path")"
    if $is_write && [[ -n "$pdir" ]] && ! signoff_valid "$pdir"; then
      block "no valid requirements sign-off: .factory/requirements/SIGNOFF.json is missing or its hash no longer matches REQUIREMENTS.md. Return BLOCKED so the orchestrator goes back to the requirements review"
    fi
    ;;
  prototyper)
    if $is_write && [[ "$path" != */.factory/prototype/* ]]; then
      block "prototyper may only write under .factory/prototype/"
    fi
    if [[ "$tool" == "Bash" ]] && mutates && ! grep -Eq "$proto_re|record-decision\.sh" <<<"$cmd "; then
      block "prototyper shell commands that write must target .factory/prototype/ (name that path in the command)"
    fi
    pdir="$(project_of "$path")"
    if $is_write && [[ -n "$pdir" && -f "$pdir/.factory/requirements/SIGNOFF.json" ]]; then
      block "the prototype is frozen after sign-off; it changes only when the requirements reopen"
    fi
    ;;
esac
exit 0
