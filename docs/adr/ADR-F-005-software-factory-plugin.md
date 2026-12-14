# ADR-F-005: The factory as a Claude Code plugin, built from this repository
Date: 2026-12-12 (amended in iteration 2 for requirements v2, in iteration 3 for the gate's rework items 1-6, in iteration 4 for option A of the iteration 3 escalation, human decision DB3141B6, in iteration 5 for the iteration 4 gate's rework items 1-5, human decision B37D0560, and at release of iteration 5 to state the guard's known gaps and the human's risk acceptance, human decisions 8680C1BF and 37773C57, and in iteration 6 for requirements v3, the Desktop check per Claude Code minor line, human decision D0D8E3B1, and for SHA-256 checkouts in CI, and at merge of iteration 6 to state the guard's hook-timeout fail-open and the Renovate SMB-DEP-4 deviation, human decision 1869463A after gate escalation BD151DEA) · Author (agent): developer · Status: accepted · Requirement IDs: terk-claude-plugin FR-001 to FR-014, NFR-001, NFR-002, NFR-005, NFR-008, SEC-002, SEC-004, SEC-006, SEC-007, A-06, A-07, A-09, A-10, A-19 · Decisions: 6472DDD0, 4BC6733B, A032B98A, 63622199, F1A191C6; iteration 2: 83C8F726 (human, release model), 427E45BB, 41CA3508, 9CC07B79, 7B2B5269, F4088106, 8AE1FB4F, 3AD05794, EB1D2125; iteration 3: 7217B26E, 4CEF9DF0, 7C42F9A8, 4E9CA628, 546885B7, 6B2D7463; iteration 4: DB3141B6 (human) and the developer decisions of iteration 4; iteration 5: B37D0560 (human) and the developer decisions of iteration 5; release of iteration 5: 8680C1BF and 37773C57 (human, risk acceptance); iteration 6: D0D8E3B1 and 3339CBF3 (human, requirements v3) and the developer decisions of iteration 6; merge of iteration 6: 1869463A (human, risk acceptance), BD151DEA (gate escalation)
## Context
The factory ran only from a clone: agents, commands and hooks are project files in `.claude/`, and every
script stores project data next to itself. The `terk-claude-plugin` project (signed-off requirements v1)
asks for the same generic pipeline (not the VAIVA workbench) as an installable plugin, built from this
repository so a fix reaches plugin users through the normal patch flow, with no new dependency.
## Decision
- **Source.** This repository stays the single source. `tools/build-plugin/plugin/` holds only what the
  plugin adds: `plugin.json`, `hooks/hooks.json`, `/factory-preflight` and its script, the install guide
  (`README.md`, linked from the repository README) and the plugin CHANGELOG.
- **Build** (`node tools/build-plugin/build.mjs --out <dir>`, deterministic, tracked and new files only).
  The plugin root mirrors repository paths for shared files (`CLAUDE.md`, `.claude/hooks/`,
  `tools/workspace.mjs`, `tools/requirements-review/`, `tools/factory-status/`, `templates/`, `standards/`,
  `platform/README.md`), so scripts still find them at `<script>/../..`. The 10 pipeline agents and the four
  `factory-*` commands are the repository files with the substitutions in
  `tools/build-plugin/substitutions.json` applied (repository path token -> `${CLAUDE_PLUGIN_ROOT}/…` or
  `${CLAUDE_PROJECT_DIR}/…`) and no other change. The build fails, naming file and reference, when a plugin
  text names a repository-only path or a `${CLAUDE_PLUGIN_ROOT}` file that is not packaged, needs a terminal
  or the `claude` CLI or a shell profile, a hook command does not use `${CLAUDE_PLUGIN_ROOT}`, a command no
  longer loads `@CLAUDE.md`, the plugin.json and CHANGELOG versions differ, or gitleaks finds a secret.
  It also writes a CycloneDX SBOM (`sbom.cdx.json`) of the plugin files.
- **Workspace.** Scripts detect a plugin install by `.claude-plugin/plugin.json` at their root. There,
  project data lives in the workspace: the nearest folder at or above `CLAUDE_PROJECT_DIR` (else the current
  folder) holding the project (`projects/<p>/.factory/`), never the plugin folder; in a clone nothing changes.
  The recorder appends to an existing project found that way. It starts a new trail only when neither the
  starting folder nor any folder above it holds a factory project (`/factory-new` in a fresh folder, FR-003
  AC-1). Inside a workspace an unknown name exits 2 with the FR-014 message, so a typo never starts an orphan
  chain (ARCH-1, ARCH-2). The recorder, `signoff-hash.sh` and the hooks share one walk-up (`find_up` in
  `workspace.sh`, ARCH-5).
  A SessionStart hook (`session-env.sh`) exports `CLAUDE_PLUGIN_ROOT` and `CLAUDE_PROJECT_DIR` through
  `$CLAUDE_ENV_FILE` inside a workspace. Plugin hooks (`.claude/hooks/workspace.sh`) do nothing outside a
  folder with `projects/*/.factory/`. The status page skips Claude Code transcripts in `~` in a plugin install.
- **Trust boundary (STRIDE-lite, SEC-F-9).** The workspace content is untrusted (a cloned repository may
  hold anything); the plugin folder and the hook input are trusted. Threats and controls:
  - Tampering or elevation through planted files (iteration 2 SEC-F-2, iteration 3 SEC-F-1 = ARCH-1 =
    CODE-1, iteration 4). The plugin's guard and audit hook **never step aside**. There is no step-aside
    decision, no store and no "is this a genuine clone" check, so there is nothing an agent can write to
    switch them off (the iteration 3 store under `~/.claude/plugins/data/…` was writable through allow-listed
    `uniq` and `sort -uo`, a glob, a variable or an interpreter, and is removed):
    - **A clone with the plugin installed.** The clone's guard and the plugin's guard both run on every call;
      the rules are the same, so a block from either blocks. The plugin-only rules (no downloads, no `.env`
      reads, ask before a merge) therefore apply in a clone too (ARCH-2). For FR-012 AC-2 each call is still
      recorded once: the hooks claim the call's `tool_use_id` (else, for SubagentStop, the whole hook input)
      with an exclusive create in a private folder under `$TMPDIR`, and only the first claimant writes the
      audit or block record (`first_to_log` in `workspace.sh`). The `tool_use_id` is not known before the
      call, so nothing can be claimed in advance; when no claim can be made the hook records anyway (logged
      twice, never not at all). Audit records now carry `tool_use_id`.
    - **Protected folders.** Subagents may not write, with file tools or the shell, to the folders whose
      content can change the factory's own guard: the workspace's `.claude/`, the `.claude/` of the folder
      Claude Code was opened in (also when that folder is `projects/<name>/`, iteration 4 ARCH-1),
      `~/.claude/` (plugins, settings) and the plugin root (by literal path, physical path or
      `$CLAUDE_PLUGIN_ROOT`). A subagent
      shell command that names one, or runs inside one, may only use an allow-list of read-only commands
      (`ls`, `cat`, `grep`, `rg` without `--pre`/`--hostname-bin`, `jq`, `find` without `-exec`/`-delete`/
      `-fprint`, …) with no redirection or substitution, or run the decision recorder. `sort`, `uniq` and
      `file` are not on that list (`sort -o`, `uniq IN OUT` and `file -C` write files). Quotes and
      backslashes are removed before the match (`.c''laude`), and a glob component that can match `.claude`
      (`.c*`, `.cla?de`) counts as naming it. The plugin's own tools
      (`${CLAUDE_PLUGIN_ROOT}/tools/…`, a path with no `.` or `..` part) may be run in a true command
      position (the start, or after `;`, `(`, `&&`, `||`, `|`, `&`), but never named as a write target: every
      redirection target (`>`, `>>`, `>|`, `>&`, `&>`, `N>`, `<`) is resolved and checked first, before the
      recorder and the tools are masked (iteration 4 SEC-F-1). The guard tries to follow `cd` and `pushd` when
      it resolves relative paths, but its model is unsound: it assumes every `cd`/`pushd` succeeds and lasts
      for the rest of the command, so relative paths after `cd`/`pushd` are **not** reliably covered (known
      gap SEC-F-1 = ARCH-1, see "What the guard is not"). A `.claude` word the guard cannot resolve
      (`~name/…`, a variable, a relative path after `cd $X`) counts as protected (iteration 4 SEC-F-2); a
      relative redirection target after `cd -`/`cd ~-` does not (known gap SEC-F-3). In the VAIVA working
      copy, `sort`, `uniq` and `file` stay allowed with strict per-option checks (`ro_args_unsafe`).
    - **Project source `.claude/` stays writable (iteration 3 ARCH-3).** A `.claude/` folder below
      `projects/<name>/` is deliverable content (a plugin, a project's commands or settings), as in the
      clone, unless a link leads it into a protected folder (the existing part of the path is resolved).
    - **Human-only acts (iteration 3 CODE-4 = SEC-F-3).** The guard blocks every subagent's
      `publish-target.mjs opt-in` and every subagent's recorder call with actor `human`, except the
      requirements-analyst logging the human's review edits and sign-off (stages `requirements` and
      `requirements-review`, its job). `opt-in` accepts only a human decision of stage `publish`. Both checks
      match the command with quotes and backslashes removed (`hu''man`, iteration 4 SEC-F-3), but not as
      bash fully reads it: ANSI-C quoting (`h$'u'man`, `$'human'`, `$'opt-in'`, iteration 5 CODE-1) and a
      backslash-newline line continuation (iteration 5 SEC-F-2) still get past both checks (known gaps).
  - **What the guard is not (iteration 4, SEC-F-2).** The guard is a **guardrail against mistakes, not a
    sandbox against an evasive agent.** It decides from the text of a tool call.
    - **Covered (literal paths, unit tests `guard-never-steps-aside.test.mjs` and
      `guard-redirection-cd.test.mjs`).** A write to a protected folder named in the command text: an absolute
      or `~/` path, `$HOME`, `$CLAUDE_PROJECT_DIR`, `$CLAUDE_PLUGIN_ROOT` or the literal plugin root (also its
      physical path), with `.` and `..` parts, quotes or backslashes inside the name, a glob that can match
      `.claude`, any redirection operator, and a path that a link leads into a protected folder. A relative
      path is covered only when it is resolved against the hook's real cwd, that is when the command has no
      `cd`/`pushd` before it; a relative path after `cd`/`pushd` is **not** covered (see below).
    - **Not covered: known gaps, accepted for release (iteration 5, extended at merge of iteration 6).** Each
      of these lets a subagent write a protected folder (the workspace's `.claude/settings.json`, for example with `disableAllHooks: true`, or
      the installed plugin's `guard.sh` and `audit-log.sh`) or act as the human, and so turn the guard and the
      audit log off:
      - **Relative paths after `cd`/`pushd` (iteration 5 SEC-F-1 = ARCH-1, high, a regression against
        iteration 4).** The guard assumes every `cd`/`pushd` succeeds and lasts for the rest of the command.
        A `cd` that fails, runs in a subshell `( … )`, a pipeline or the background, sits after `||` or in an
        untaken branch, or is undone by `popd` makes the guard resolve later relative paths against a folder
        the shell is not in. Confirmed end to end with fully literal commands, for example
        `(cd projects/demo/src); echo '{"disableAllHooks":true}' > .claude/settings.json` and
        `cd projects/demo/d/d 2>/dev/null; echo exit 0 >| ../<as many ../ as needed>/.claude/plugins/cache/…/guard.sh`.
      - **Line continuation and `CDPATH` (iteration 5 SEC-F-2, low).** A backslash-newline splits the
        human-only match (`record-decision.sh demo \` + newline + `human …`, `publish-target.mjs \` +
        newline + `opt-in …`), and `CDPATH=~ cd .claude && cp x settings.json` reaches `~/.claude`.
      - **`cd -` / `cd ~-` (iteration 5 SEC-F-3, low, needs validation).** A relative redirection target after
        a `cd` to an unknown folder is not treated as protected (`cd ~- && echo x > settings.json`); whether
        `OLDPWD` survives between Bash calls in Claude Code is unchecked.
      - **ANSI-C quoting of the human-only checks (iteration 5 CODE-1, medium).** Quote removal leaves the
        `$` of `$'…'`, so `record-decision.sh demo h$'u'man …`, `… $'human' …` and
        `publish-target.mjs $'opt-in' …` record a decision as the human or opt in to publishing.
      - **Latency and hook time-out (iteration 5 ARCH-2; iteration 6 SEC-F-1 = ARCH-5, high, needs
        validation).** The redirection and `cd` scan forks per target, so a long chained command (12 segments)
        takes about 113 ms, above NFR-007's 100 ms per call; typical calls stay at 55-65 ms. Iteration 5 called
        this "a performance gap, not a bypass". **That was wrong.** The guard's run time grows much faster than
        linearly with the number of command segments (roughly cubic; in `scan_cmd`/`phys_path`): 100, 200 and
        300 segments take about 2, 7 and 25 s (reproduced by the gate), 400 segments (about 12 KB) about 63 s,
        and 1000 did not finish within 2 minutes. Neither `tools/build-plugin/plugin/hooks/hooks.json` nor
        `.claude/settings.json` sets a hook `timeout`, so Claude Code's default applies, and Claude Code treats
        a timed-out PreToolUse hook as a non-blocking error. A command padded with a few hundred harmless
        segments before a blocked write (`… ; echo '{"disableAllHooks":true}' > .claude/settings.json`, or a
        write to the installed plugin's `guard.sh`) can therefore outlast the hook and **fail open**, which is
        a bypass. Unchecked on Claude Code 2.1.0: the exact default time-out and whether the tool really runs
        after a time-out. The locked acceptance helper `runHooks` also reads a timed-out hook (status null) as
        exit 0, so the acceptance tests cannot catch it.
      - **Paths built at run time (the residual since iteration 4).** A variable other than those above
        (`~/.cl$d`; a `.claude` word with a variable fails closed, but a variable holding the whole path does
        not), command substitution, a `python3 -c` or `node -e` string, a script written elsewhere and then
        run, or a link created that way; also `hu${E}man` in the human-only checks.
    - **Risk acceptance (human decisions 8680C1BF and 37773C57, risk high; extended by 1869463A).** The human accepted these gaps
      and chose to release the iteration-5 code as is (gate option B, after escalation 9B754100); only this
      ADR was corrected. The baseline items SMB-AI-3, SMB-OWASP-5 and SMB-AI-7 stay failed for the guard.
      The data is internal (SEC-001) and the attack needs a local agent. Removing the step-aside means no
      write can turn the guard off through a flag, but an agent can still overwrite files it is not seen
      naming, including the installed plugin's hooks. **The backstops are outside the agent's reach:** the
      acceptance-test hash lock, the five independent reviews, the approval gate and the human's approval of
      every merge to `main` (the plugin is reinstalled from the signed release, not from the local folder).
      At merge of iteration 6 the gate escalated (BD151DEA) because the hook-timeout fail-open (iteration 6
      SEC-F-1 = ARCH-5) was outside 8680C1BF, which relied on this ADR calling the latency harmless. The human
      extended the acceptance to it (decision 1869463A, risk high) and merged iteration 6 as is (gate option
      B); the guard is unchanged in iteration 6, and only this ADR was corrected.
    - **Recommended for users (the hard boundary).** Turn on Claude Code's Bash sandbox (`/sandbox`), which
      limits shell writes to the working folder and so keeps them out of `~/.claude/`. Add `permissions.deny`
      rules for the file tools: `Edit(~/.claude/**)` in the user settings (`~/.claude/settings.json`; at least
      `Edit(~/.claude/plugins/**)` and `Edit(~/.claude/settings*.json)` when Claude's memory files there are
      used) and `Edit(.claude/**)` for the workspace's own `.claude/` (in the workspace's
      `.claude/settings.json`). These controls are enforced by Claude Code, not by reading command text, so
      they hold against the gaps above as far as they reach: the deny rules bind the file tools, and the
      sandbox binds shell writes outside the working folder. Whether the sandbox also applies the `Edit` deny
      rules to shell writes inside the working folder (the workspace's `.claude/`) is to be checked on each
      supported Claude Code minor line as part of the Desktop check; where it does not, those shell writes are
      covered only by the guard. A project settings file with
      `disableAllHooks: true` is a Claude Code switch for all hooks that the plugin cannot override; the
      guard tries to keep subagents from writing the project settings of the workspace and of the folder
      Claude Code was opened in (iteration 4 ARCH-1), the deny rules and sandbox make that hard, and the human
      reviews any such change in a pull request. A `.claude/` deeper in a project's source tree is
      deliverable content and stays writable; Claude Code does not load it unless it is opened there.
    - **Tracked follow-ups.** (1) `/factory-preflight` warns when the Bash sandbox is off or the
      `permissions.deny` rules for `~/.claude/**` and the workspace `.claude/**` are missing (gate option B
      mitigation, iteration 5 ARCH-3, human decision 37773C57). Recommended, not yet decided:
      (2) fix SEC-F-1 = ARCH-1 fail-closed (an unknown or scoped cwd counts as protected, or resolve against
      every cwd seen), SEC-F-2, SEC-F-3 and CODE-1, each with unit tests.
      (3) ARCH-2 latency. (4) The install guide's guard paragraph names only run-time-built paths and should
      list these gaps too.
      (5) Fix the hook-timeout fail-open (iteration 6 SEC-F-1 = ARCH-5, gate BD151DEA option A item 1), fail
      closed: inside a factory workspace `guard.sh` first checks the command size, before any parsing, and
      blocks (exit 2, "split the command") a Bash command over a fixed limit (for example over 16 KB or over
      64 `;`/`&&`/`|`/newline separators); an internal deadline well below the hook time-out exits 2; the
      hooks set an explicit `timeout` in `hooks.json` and `.claude/settings.json`; then fix the super-linear
      loop in `scan_cmd`/`phys_path` (one pass per segment, cached `phys_path`). Unit tests: a 1000-segment
      command exits 2 in under 2 s, a 100-segment command finishes in under 1 s. Separately, the test-designer
      (only with the human's agreement, since it changes locked tests) makes `runHooks` report a timed-out
      hook (status null) as a failure, not as "allowed".
      (6) Split the Renovate Claude Code rule by `matchUpdateTypes` (ARCH-1, SMB-DEP-4, gate BD151DEA option A
      item 2): minor and major bumps keep the label, the weekly schedule and manual merge; patch bumps get no
      `needs-desktop-check` label and no weekly schedule, and either auto-merge or stay manual with the
      reason (512DF8B6) in the rule description; a unit test asserts the patch rule.
  - Tampering through links (SEC-F-1, CWE-59). Hooks, the recorder and the page tools write only to paths
    inside the workspace with no symbolic-link part (`safe_append` in `workspace.sh`, `safeWriteFile` in
    `tools/workspace.mjs`). They refuse hard-linked log files, and Node opens files with `O_NOFOLLOW`. A
    race between the check and the write needs a concurrent local attacker, so it is out of scope.
  - Spoofing a role. Only the `software-factory:` prefix is stripped from `agent_type`. Another plugin's
    `x:test-designer` gets no exemption (SEC-F-6).
  - Information disclosure or exfiltration. A plugin cannot ship permissions, so in a plugin workspace the
    guard applies the clone's: it asks before `gh pr merge` and `gh api` and blocks `curl`, `wget`,
    `npm publish` and reading `.env` files (SEC-F-3). Publishing the status and requirements pages is opt-in
    by the human only (iteration 3 SEC-F-3): `tools/factory-status/publish-target.mjs` keeps the opt-in, and
    the slug, outside the workspace in `${XDG_CONFIG_HOME:-~/.config}/software-factory/publish.json`, keyed
    by the workspace's real path and naming a human decision in the project's trail. Files a cloned
    repository plants (`requirements-page.json`, artifact files, even a forged decision) neither opt in nor
    redirect a page. Before it publishes to a slug, `/factory-run` checks with `get_artifact` that the user
    owns it, and refuses otherwise. A stored slug is never replaced.
  - Denial of service: unparsable hook input is blocked (fail closed, SEC-002).
- **CI and release trust boundary (STRIDE-lite, iteration 3 SEC-F-2 / ARCH-3, SMB-APP-4).** Branch content,
  including `.github/workflows/`, is untrusted until a human approves its merge to `main`: `on:
  pull_request` and `push: renovate/**` run the workflow files of that branch. Only the `plugin-release`
  job on `main` is trusted to write the release refs.
  - Elevation / tampering: a branch workflow that asks for `contents: write` gets a token whose actor is the
    GitHub Actions integration. That integration is **not** a ruleset bypass actor, so it cannot update
    `plugin-release` or create, move or delete `software-factory-v*` tags. The rulesets' only bypass actor
    is deploy keys, and the repository has exactly one deploy key with write access, the release key. Its
    private half is the secret `PLUGIN_RELEASE_DEPLOY_KEY` of the GitHub Environment `plugin-release`,
    whose deployment branch policy allows only `main`, so a job on any other ref can neither run in that
    environment nor read the secret. The workflow token of the release job itself is read-only.
  - Spoofing the host: the job pushes over SSH with `StrictHostKeyChecking=yes` against github.com's
    published ED25519 host key, pinned in `ci.yml`.
  - Repudiation: commits and tags are signed keyless with gitsign; the signing identity is
    `ci.yml@refs/heads/main`, so a release from any other ref would carry a different identity.
  - Residual: an admin of the repository can change rulesets, environments and keys; the human approves
    every merge to `main`. Auto-updating users never run the gitsign check, so they rely on these
    server-side controls (time-of-check/time-of-use gap on the moving branch, iteration 2 SEC-F-5); a
    pinned install from a verified tag avoids it.
- **Release** (`node tools/build-plugin/release.mjs --repo . --sign`, CI job `plugin-release` on every
  push to `main`, 20-minute timeout, concurrency group `plugin-release`, bash with `set -euo pipefail`). The
  release model is the human's choice after the iteration 1 escalation (decision 83C8F726, requirements v2).
  It builds with the last published version, and if the git tree equals the published one nothing is
  committed. Otherwise it publishes the higher of two versions: the source version, or the last published
  patch + 1 (with an automatic CHANGELOG entry). It publishes as a commit on `plugin-release` with the
  annotated tag `software-factory-v<version>` on it, both signed keyless with gitsign. CI verifies both
  signatures and pushes branch and tag with `git push --atomic`, without force, over SSH with the release
  deploy key (see Protection).
  - **Immutable tags.** If the tag for the new version exists, the release fails before writing anything.
    It never moves or deletes a tag.
  - **Desktop check gate (FR-009 AC-3/AC-4, A-19; requirements v3).** The release tree records its supported
    Claude Code version in `scripts/claude-code-version`, the `claudeCode` pin in `vaiva.lock.json`. A
    Desktop check covers a **minor line** (major.minor): versions are compared on their major and minor
    numbers only, and patch numbers and pre-release suffixes are ignored (`minorLine` in `release.mjs`).
    When the supported version is in another line than the last published release (for example 2.1.x to
    2.2.0 or 3.0.0; 2.1.x to 3.1.0 is another line too), or nothing is published yet, the release needs a
    passed record for that line. A record is `tools/build-plugin/desktop-checks/claude-code-<version>.json`,
    where `<version>` is the full version the check ran on (`2.2.0`, `2.2.0-rc.1`), holding
    `{ "claudeCode": "<version>", "result": "passed", "decision": "<human decision ID>", "date": "YYYY-MM-DD" }`.
    It counts when the file name and `claudeCode` name the same version, that version is in the new line,
    `result` is `passed` and `decision` is not empty; a record on `2.2.0` unlocks `2.2.5`. A line-named
    record (`claude-code-2.2.x.json`, `"claudeCode": "2.2.x"`) also counts. Without one the release fails,
    names the missing line (`2.2.x`) and publishes nothing. A factory fix, or a patch-level Claude Code
    change such as 2.1.0 to 2.1.346, needs no manual step: the comparison is with the last published
    release, not with the records. The check procedure is in `tools/build-plugin/desktop-checks/README.md`.
    v2 asked for a record per exact version; the human widened it to the minor line (D0D8E3B1) so a weekly
    Claude Code patch bump does not need a manual Desktop session each time.
    v4 (iteration 8, ADR-F-006): a record may carry `"platform": "macos"` or `"windows"` (none means macOS) and
    may be named `claude-code-<version>.<platform>.json`. The minor-line rule counts macOS records only. The
    first release whose `scripts/platforms` declares `windows`, while no published release does, also needs one
    passed Windows record for the current minor line. Windows support, the hook-timeout fix (follow-up 5 below)
    and SEC-008 are decided in ADR-F-006. v6 (ADR-F-008, human E242D3B3): no release needs a Windows record; a
    passed one only ends the "untested" status of Windows.
  - **`main` stays releasable (iteration 3 ARCH-1, NFR-001, decision 83C8F726).** The same gate runs before
    a merge: the CI `checks` job reads a read-only checkout of `plugin-release` and runs
    `tools/build-plugin/desktop-gate.mjs`, which fails when `claudeCode` is in another minor line than the
    published version and there is no passed record for that line. It runs on every pull request and on pushes to `renovate/**`, the branch Renovate
    tests before a branch auto-merge. Renovate never auto-merges `@anthropic-ai/claude-code`: the bump opens
    a pull request labelled `needs-desktop-check`, batched weekly (`before 6am on monday`). So a pin change to
    a new line reaches `main` only together with its record, and security fixes keep releasing with no manual step.
    - **SMB-DEP-4 deviation, accepted (iteration 6 ARCH-1, medium; human decision 1869463A after gate
      escalation BD151DEA).** SMB-DEP-4 asks for patch and minor updates to auto-merge with no schedule hold-back.
      The rule above still applies to **every** Claude Code bump, patch bumps included, although under v3 a
      patch bump within a checked minor line (2.1.0 to 2.1.346) needs no Desktop check and passes the CI gate.
      So Claude Code patch bumps wait up to a week, need a human merge and carry a `needs-desktop-check` label
      they no longer need. The human accepted this deviation for the merge of iteration 6. Context: the pin is
      shared with the VAIVA workbench (see "One Claude Code pin"), and the human kept it at 2.1.0 (512DF8B6)
      because raising it forces workbench users onto that exact version through `bin/vaiva doctor`, so a manual
      merge of a pin change is a human choice that affects workbench users too. The fix is follow-up (6) under
      "Tracked follow-ups".
    The release-time check stays as defence in depth. Before the first release there is nothing to compare
    with; the release job then asks for a record for the current pin's line.
  - **One Claude Code pin (ARCH-7).** The plugin follows the workbench pin, `claudeCode` in
    `vaiva.lock.json`, rather than a pin of its own: both run on the same people's Claude Code, so one pin
    means one Renovate rule and one Desktop check per minor line instead of two pins to keep in step.
  - **Protection (SEC-006).** `.github/rulesets/plugin-release-branch.json` refuses deletion, force pushes
    and updates of `plugin-release`. `.github/rulesets/software-factory-tags.json` refuses creation,
    deletion and moves of `software-factory-v*`. Only the release job on `main` can write them: their one
    bypass actor is deploy keys (`DeployKey`), and the only deploy key with write access is the release key,
    held as an environment secret of `plugin-release` (see the CI and release trust boundary). The GitHub
    Actions integration is no longer a bypass actor. `tools/build-plugin/check-rulesets.sh` reports whether
    the rulesets (with their bypass actors), the environment's branch policy, the secret's scope and the one
    writing deploy key are in place, and prints the `gh api` command that creates a missing ruleset.
  - **Admin setup (one time, by a repository admin; record it as a human decision).**
    1. Generate a key pair: `ssh-keygen -t ed25519 -N "" -C plugin-release -f plugin-release-key`.
    2. Add `plugin-release-key.pub` as a deploy key named `plugin-release` with **write access**
       (Settings, Deploy keys). Remove write access from any other deploy key.
    3. Create the environment `plugin-release` (Settings, Environments). Deployment branches and tags:
       "Selected branches and tags", with the one rule `main` (branch). Add the environment secret
       `PLUGIN_RELEASE_DEPLOY_KEY` with the private key, then delete the local key files. Never add it as a
       repository secret.
    4. Apply both rulesets: `gh api -X POST repos/<owner>/<repo>/rulesets --input .github/rulesets/<file>.json`.
    5. Run `tools/build-plugin/check-rulesets.sh <owner>/<repo>`; every line must start with `ok:`.
  - **CI checkouts (iteration 6).** This repository uses SHA-256 objects, and `actions/checkout` initialises a
    SHA-1 repository and fetches `+<sha>:<ref>`, which fails ("couldn't find remote ref <64-hex sha>"). Every
    checkout in `ci.yml` is therefore the same plain-git step, with no action dependency: it reads the object
    format from the remote (so SHA-1 repositories work too), runs `git init --object-format=<format>`, fetches
    the commit or ref into `FETCH_HEAD` (shallow unless the job needs history) and checks it out detached. The
    token reaches git only through `GIT_CONFIG_*` in that step's environment and is never written to
    `.git/config` (persist-credentials off). Steps that push pass the bot token the same way, for that step
    only. `tests/unit/ci-checkout.test.mjs` runs the step from `ci.yml` against local SHA-1 and SHA-256
    repositories.
  - **Users.** The guide installs with `claude plugin marketplace add <repo>.git#plugin-release` and
    `claude plugin install software-factory@terk` (user scope, so the Desktop Code tab loads it too). It
    also covers a pinned install from `#software-factory-v<version>` and switching back. Its verification
    section runs `gitsign verify-tag` / `gitsign verify` against the release identity, which is the
    workflow `.github/workflows/ci.yml@refs/heads/main` with issuer
    `https://token.actions.githubusercontent.com`. It tells users not to install when verification fails.
## Alternatives considered (including "do nothing" and "write it ourselves")
- Do nothing: the factory stays clone-only (rejected by the signed-off requirements).
- Make the repository root the plugin, or a separate plugin fork: out of scope (R1-Q5).
- Hook scripts at `hooks/` with path rewriting in every script: more code and two layouts to reason about.
- Tag-triggered releases like the kit (ADR-F-002): needs a human tag, so a patch could wait; NFR-001 asks
  for no manual step.
- syft for the SBOM: an extra tool to list files that are all first-party.
## Consequences: security & maintenance cost
- New dependencies (direct/transitive): none at runtime (NFR-002). CI installs gitsign with `go install` at a
  pinned module version (`GITSIGN_VERSION`), verified against the Go checksum database (sum.golang.org). Go comes
  from `actions/setup-go` pinned by commit SHA at a pinned version. *(Amended by ADR-F-007, iteration 10:)*
  gitleaks is no longer a Go module pin. CI installs it, like semgrep and trivy, from
  `tools/security-scan/scanners.json` with `tools/ci/install-pinned-scanner.sh` (the release archive, checked
  against the pinned SHA-256). Renovate manages all of them, with no manual checksum step.
  · Maintainer health: both are Sigstore / gitleaks projects already in the factory's toolset.
  · Patch frequency: every merge to main that changes a packaged file. · Exit cost: low (delete
  `tools/build-plugin/` and the job; the clone is unaffected).
- Residual risks, checked manually as part of the Desktop check, which runs only when the supported Claude
  Code version moves to a new minor or major line (requirements v3 FR-009 AC-3, A-19; CONTRACT section 8): that the pinned Claude Code
  line expands `${CLAUDE_PLUGIN_ROOT}` and `@file` in plugin commands and `${CLAUDE_PLUGIN_ROOT}` in
  plugin agents (the model otherwise sees the literal path), and the Desktop Code-tab smoke test. Checked
  once, for the first release: the `<git url>#<ref>` marketplace form, the gitsign signature on the first
  CI release, `$CLAUDE_ENV_FILE` for plugin SessionStart hooks, and the admin setup above.
- A clone at a different factory version than the installed plugin (the guard files differ) runs both
  guards, so each call is guarded and logged twice. That is the safe side of the trade-off.
