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
# (hooks/hooks.json, ADR-F-005). As a plugin hook it does nothing outside a factory workspace (FR-007) and
# otherwise always applies every rule below, plus the plugin-only rules that stand in for the clone's
# settings.json. It never steps aside (SEC-F-1): with the plugin installed in a clone, the clone's guard and this
# one both run, a block from either blocks, and only the first records it (FR-012 AC-2; first_to_log).
# This guard is a guardrail against mistakes, not a sandbox: it matches command text, so a determined agent can
# build a path it cannot see (ADR-F-005, "What the guard is not").
. "$(dirname "${BASH_SOURCE[0]}")/workspace.sh"
input="$(cat)"
plugin=false
if factory_is_plugin; then
  plugin=true
  # The folder Claude Code was opened in, before it is replaced by the workspace: its .claude/ (settings,
  # hooks) stays protected even when it lies below projects/<name>/ (iteration 4 ARCH-1).
  opened="${CLAUDE_PROJECT_DIR:-$PWD}"
  ws="$(plugin_workspace)" || exit 0
  export CLAUDE_PROJECT_DIR="$ws"
fi

log_base="${CLAUDE_PROJECT_DIR:-$PWD}"
block() {
  echo "FACTORY GUARD ($agent${agent:+ }$tool): $1" >&2
  first_to_log guard "$log_base" "$input" || exit 2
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
  local IFS=/  # nosemgrep: bash.lang.security.ifs-tampering.ifs-tampering -- function-local IFS (local), restored on return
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
# ro_args_unsafe <command> <arguments, quotes removed>: true when an allow-listed read-only tool would run a
# program or write a file with these options (CODE-2, SEC-F-1): find -exec/-delete/-fprint…, rg --pre or
# --hostname-bin, sort -o/--output/--compress-program/-T (also inside a cluster such as -uo), file -C, and uniq
# with an output operand (uniq IN OUT).
ro_args_unsafe() {
  local a=" $2 " t n=0 skip=false
  case "$1" in
    find) grep -Eq -- '[[:space:]]-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)[[:space:]]' <<<"$a" ;;
    rg) grep -Eq -- '[[:space:]]--(pre|hostname-bin)[[:space:]=]' <<<"$a" ;;
    sort) grep -Eq -- '[[:space:]](--(o|ou|out|outp|outpu|output|c|co|com|compress-program|t|te|tem|temporary-directory)([[:space:]=]|$)|-[^-[:space:]]*[oT])' <<<"$a" ;;
    file) grep -Eq -- '[[:space:]](--com|--compile|-[^-[:space:]]*C)' <<<"$a" ;;
    uniq)
      set -f
      for t in $2; do
        if $skip; then skip=false; continue; fi
        case "$t" in
          -f|-s|-w|--skip-fields|--skip-chars|--check-chars) skip=true ;;
          -*) ;;
          *) n=$((n + 1)) ;;
        esac
      done
      set +f
      [[ $n -gt 1 ]] ;;
    *) return 1 ;;
  esac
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
        if ro_args_unsafe "$c0" "$(tr -d "\"'\\\\" <<<"${segment#*"$c0"}")"; then
          block "$c0 with these options runs a program or writes a file; not allowed in the working copy"
        fi
      done < <(awk '{ gsub(/&&|\|\||[;&|]/, "\n"); print }' <<<"$ecmd")
    fi
  fi
fi


# ---------- Plugin-only rules (ADR-F-005) ----------
# A clone gets these from its .claude/settings.json permissions; a plugin cannot ship permissions, so the
# guard applies the same ones in a plugin workspace (SEC-F-3). It also keeps subagents away from the folders
# whose content can change the factory's own guard (SEC-F-1): the workspace's .claude/, ~/.claude/ (plugins,
# settings) and the plugin root. A shell command that names one, or runs inside one, may only use read-only
# commands (an allow-list, not a list of writing commands, so interpreters such as python3 -c and node -e, mkdir,
# touch and install are refused) or run the decision recorder. A .claude/ folder inside a project's source tree
# (projects/<name>/…/.claude/) is deliverable content and stays writable (ARCH-3), unless a link leads it
# into a protected folder.
# with_recorder <command>: the command with the plugin root written as ${CLAUDE_PLUGIN_ROOT}, each run of the
# decision recorder in a command position (from the plugin root, the workspace or a relative path) as RECORDER,
# and each run of one of the plugin's tools (${CLAUDE_PLUGIN_ROOT}/tools/…sh|mjs, alone or through bash, sh or
# node) in a command position as TOOL.
FACTORY_ROOT_PHYS="$(cd "$FACTORY_ROOT" && pwd -P)"
if $plugin; then
  WS_PHYS="$(cd "$ws" && pwd -P)"
  opened="$(norm_path "$opened" /)"
  OPENED_PHYS="$(phys_path "$opened")"
fi
with_recorder() {
  local r='${CLAUDE_PLUGIN_ROOT}' q="[\"']?"
  local c="${1//"$FACTORY_ROOT"/$r}"
  c="${c//"$FACTORY_ROOT_PHYS"/$r}"
  case "$c" in *record-decision.sh*|*/tools/*) ;; *) printf '%s\n' "$c"; return ;; esac
  # Command position: the start, or after ; ( && || | & - but never the | or & of a redirection (>| >& <&).
  # A tools/ path part never starts with a dot, so it has no `..` (iteration 4 SEC-F-1).
  local pos='(^|[;(]|[^<>][&|])' seg='[A-Za-z0-9_-][A-Za-z0-9_.-]*'
  sed -E 's#'"$pos"'([[:space:]]*)(bash[[:space:]]+)?'"$q"'(\$\{?CLAUDE_(PLUGIN_ROOT|PROJECT_DIR)\}?"?/|\./)?\.claude/hooks/record-decision\.sh'"$q"'#\1\2RECORDER#g
    s#'"$pos"'([[:space:]]*)((bash|sh|node)[[:space:]]+)?'"$q"'\$\{?CLAUDE_PLUGIN_ROOT\}?"?/tools/('"$seg"'/)*'"$seg"'\.(sh|mjs)'"$q"'#\1\2TOOL#g' <<<"$c"
}
# path_protected <absolute path>: the path lies in a protected folder, by its text or through a link.
path_protected() {
  local p="$1" e r rel
  case "$p/" in "$FACTORY_ROOT"/*|"$FACTORY_ROOT_PHYS"/*) return 0 ;; "$ws/"|"$WS_PHYS/") return 1 ;; esac
  case "$p/" in */.claude/*)
    # A .claude folder below projects/<name>/ of this workspace is project source; any other is protected.
    rel="${p#"$ws"/projects/}"
    [[ "$rel" != "$p" && "${rel%%/*}" =~ ^[a-z0-9][a-z0-9-]*$ && "${rel%%/*}" != "$rel" ]] || return 0 ;;
  esac
  # Resolve the existing part: a link into a protected folder is protected.
  e="$p"
  while [[ -n "$e" && ! -e "$e" && ! -L "$e" ]]; do e="${e%/*}"; done
  e="$(phys_path "${e:-/}")${p#"$e"}"
  for r in "$ws/.claude" "$WS_PHYS/.claude" "$opened/.claude" "$OPENED_PHYS/.claude" "${HOME:-/nonexistent}/.claude" "$FACTORY_ROOT" "$FACTORY_ROOT_PHYS"; do
    case "$e/" in "$r"/*) return 0 ;; esac
  done
  return 1
}
# resolve_tok <token> <cwd, empty when unknown>: the token as an absolute path. Fails (1) for a path built at run
# time (another variable) or relative to an unknown cwd, and (2) for ~name, which is not expanded here.
resolve_tok() {
  local t="$1"
  t="${t//\$\{HOME\}/$HOME}"; t="${t//\$HOME/$HOME}"
  t="${t//\$\{CLAUDE_PROJECT_DIR\}/$ws}"; t="${t//\$CLAUDE_PROJECT_DIR/$ws}"
  t="${t//\$\{CLAUDE_PLUGIN_ROOT\}/$FACTORY_ROOT}"; t="${t//\$CLAUDE_PLUGIN_ROOT/$FACTORY_ROOT}"
  [[ "$t" == "~"[!/]* ]] && return 2
  [[ "$t" == *\$* ]] && return 1
  [[ "$t" != /* && "$t" != "~"* && -z "$2" ]] && return 1
  norm_path "$t" "$2"
}
# scan_cmd <targets|names> <command, quotes removed> <cwd>: walks the command's words, following cd and pushd.
# targets: true when a redirection target (> >> >| >& &> N> <) lies in a protected folder, or is ~name.
# names: true when a word naming .claude lies in a protected folder or cannot be resolved (~name, a variable, a
# relative path after a cd to an unknown folder).
scan_cmd() {
  local mode="$1" s cur="$3" prev="" t p rc
  s="$(sed -E 's/[0-9]*&?(>>?|<)[|&]?/ > /g; s/[;&|()`]+/ ; /g' <<<"$2")"
  [[ "$mode" == names ]] && s="${s//[<>=,]/ }"
  set -f
  for t in $s; do
    case "$t" in
      ">") prev=">"; continue ;;
      ";") [[ "$prev" == cd || "$prev" == pushd ]] && cur="$HOME"; prev=";"; continue ;;
    esac
    if [[ "$prev" == cd || "$prev" == pushd ]]; then
      case "$t" in -) cur="" ;; -*) continue ;; *) cur="$(resolve_tok "$t" "$cur")" || cur="" ;; esac
    fi
    if [[ "$mode" == targets && "$prev" == ">" && ! "$t" =~ ^([0-9]+|-)$ ]]; then
      p="$(resolve_tok "$t" "$cur")"; rc=$?
      if [[ $rc -eq 2 ]] || { [[ $rc -eq 0 ]] && path_protected "$p"; }; then set +f; return 0; fi
    fi
    if [[ "$mode" == names ]]; then
      # A glob component that can match .claude (.c*, .cla?de) counts as naming it.
      if [[ "$t" == *[*?[]* ]]; then
        local IFS=/ x  # nosemgrep: bash.lang.security.ifs-tampering.ifs-tampering -- function-local IFS (local), restored on return
        for x in $t; do
          [[ "$x" == .*[*?[]* ]] && [[ .claude == $x ]] && { set +f; return 0; }
        done
        unset IFS
      fi
      if [[ "$t" == *.claude* ]]; then
        p="$(resolve_tok "$t" "$cur")"; rc=$?
        # ~name/.claude, a variable, or a relative .claude after a cd this guard cannot follow: fail closed (SEC-F-2).
        if [[ $rc -ne 0 ]] || path_protected "$p"; then
          set +f; return 0
        fi
      fi
    fi
    prev="$t"
  done
  set +f
  return 1
}
names_claude() { # names_claude <command> <cwd>: the command names a protected folder (other than the recorder and tools), or runs in one
  local c
  path_protected "$2" && return 0
  # Redirection targets first, before the recorder and tools are masked (iteration 4 SEC-F-1).
  scan_cmd targets "${1//[\"\'\\]/}" "$2" && return 0
  # Quotes and backslashes cannot split a name (.c''laude); the plugin root counts by path or by variable.
  c="$(with_recorder "$1")"
  c="${c//[\"\'\\]/}"
  grep -Eq '\$\{?CLAUDE_PLUGIN_ROOT\}?' <<<"$c" && return 0
  scan_cmd names "$c" "$2"
}
claude_shell_ok() { # claude_shell_ok <command>: true when every part of the command is read-only or the recorder
  local c masked segment w0 rest
  c="$(with_recorder "$1" | sed -E 's#\$\{?CLAUDE_(PLUGIN_ROOT|PROJECT_DIR)\}?#ROOT#g')"
  grep -Eq '`|\$\(|<\(|>\(|<<' <<<"$c" && return 1
  # find and rg options are checked with the quotes removed ("-delete" is still -delete).
  local dq="${c//[\"\'\\]/}"
  [[ "$dq" == *find* ]] && grep -Eq '(^|[^[:alnum:]_-])find([[:space:]]|$)' <<<"$dq" && ro_args_unsafe find "$dq" && return 1
  [[ "$dq" == *rg* ]] && grep -Eq '(^|[^[:alnum:]_-])rg([[:space:]]|$)' <<<"$dq" && ro_args_unsafe rg "$dq" && return 1
  # Quoted text is an argument, not a command or a redirection.
  masked="$(sed -E "s/'[^']*'/Q/g; s/\"([^\"\\\\]|\\\\.)*\"/Q/g" <<<"$c" | sed -E 's/[0-9]*>&[0-9]+//g; s/[0-9&]*>[[:space:]]*\/dev\/null//g')"
  grep -q '>' <<<"$masked" && return 1
  while IFS= read -r segment; do
    read -r w0 rest <<<"$segment"
    [[ -z "$w0" || "$w0" == RECORDER ]] && continue
    # No sort, uniq or file here: each can write a file (sort -o, uniq IN OUT, file -C).
    [[ "$w0" =~ ^(ls|cat|head|tail|wc|grep|rg|jq|pwd|cd|find|stat|diff|echo|true|test|basename|dirname|realpath|readlink|cmp|shasum|sha256sum)$ ]] || return 1
  done < <(awk '{ gsub(/&&|\|\||[;&|(){}]/, "\n"); print }' <<<"$masked")
  return 0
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
    [[ -z "$run_cwd" ]] && run_cwd="$ws"
    if $is_write && [[ -n "$path" ]] && path_protected "$(norm_path "$path" "$run_cwd")"; then
      block "subagents may not write under the workspace's .claude/, ~/.claude/ or the plugin's own folder (hooks and settings are not agent-editable)"
    fi
    if [[ "$tool" == "Bash" ]] && names_claude "$cmd" "$run_cwd" && ! claude_shell_ok "$cmd"; then
      block "a subagent command that names the workspace's .claude/, ~/.claude/ or the plugin's own folder may only read (ls, cat, grep, jq, find, …) or run the decision recorder; hooks and settings are not agent-editable"
    fi
  elif [[ "$tool" == "Bash" ]] && grep -Eq "${gh_re}(pr[[:space:]]+merge|api)([[:space:]]|$)" <<<"$cmd"; then
    # The orchestrator: merges and API calls need the human every time (the clone's "ask" permission).
    jq -cn '{hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "ask",
      permissionDecisionReason: "software-factory: merging a pull request or calling the GitHub API needs your approval"}}'
    exit 0
  fi
fi

[[ -z "$agent" ]] && exit 0   # orchestrator, or identity not available

# ---------- Human-only acts (SEC-F-3, CODE-4) ----------
# Only the orchestrator, with the human's answer, opts in to publishing; and a subagent never records a decision
# in the human's name, except the requirements-analyst logging the human's review edits and sign-off (its job).
if [[ "$tool" == "Bash" ]]; then
  # Matched with quotes and backslashes removed, as bash reads them (hu''man is human; iteration 4 SEC-F-3).
  hcmd="${cmd//[\"\'\\]/}"
  grep -Eq "publish-target\.mjs[[:space:]]+opt-in" <<<"$hcmd" && block "only the orchestrator, after asking the human, may opt in to publishing"
  if grep -Eq "record-decision\.sh[[:space:]]+[^[:space:]]+[[:space:]]+human([[:space:]]|$)" <<<"$hcmd" \
     && ! { [[ "$agent" == requirements-analyst ]] && grep -Eq "record-decision\.sh[[:space:]]+[^[:space:]]+[[:space:]]+human[[:space:]]+(requirements|requirements-review)([[:space:]]|$)" <<<"$hcmd"; }; then
    block "subagents may not record decisions as the human; return the question to the orchestrator, which asks the human"
  fi
fi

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

# ---------- Static scan results and the test-database administrator URL (SMB-SUP-5, least privilege) ----------
# Scan results are written only by tools/security-scan/scan.mjs (run by the orchestrator, and by the approval gate
# into scans/gate/); no agent edits them. Its manifest hashes every output, so a change is also caught by --verify.
if $is_write && [[ "$path" =~ /\.factory/iterations/[0-9]+/scans/ ]]; then
  block "scan results are written only by tools/security-scan/scan.mjs; agents may not edit them"
fi
# Reviewers and the gate use the reviewer database role (test-db-url-review), never the administrator URL.
case "$agent" in
  *-reviewer|approval-gate)
    adm_re='test-db-url([^-a-zA-Z0-9_]|$)'
    case "$tool" in
      Read|Grep|Glob|NotebookRead) grep -Eq "$adm_re" <<<"$read_path" && block "reviewers and the gate use ~/.config/software-factory/test-db-url-review, not the administrator URL" ;;
      Bash) grep -Eq "$adm_re" <<<"$cmd" && block "reviewers and the gate use ~/.config/software-factory/test-db-url-review, not the administrator URL" ;;
    esac ;;
esac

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
