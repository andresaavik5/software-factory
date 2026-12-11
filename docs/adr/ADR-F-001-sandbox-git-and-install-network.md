# ADR-F-001: No writable `.git` in the sandbox, hardened host git, and a proxied install phase
Date: 2026-12-10 · Author (agent): developer · Status: accepted · Requirement IDs: SEC-004, SEC-005, SEC-007, A-38, FR-033 AC-3, FR-035 AC-1 · Review: SEC-F-1, SEC-F-2, SEC-F-3, ARCH-10
## Context
The sandbox mounted the whole working copy read-write at `/work`, including `.git`. Host-side
`bin/vaiva publish` then ran `git add`, `git commit -S` and `git push` in that directory, so code in a
managed app could plant hooks, `core.fsmonitor`, includes, filter drivers or `gpg.ssh.program` and run
on the engineer's machine with their GitLab, signing and cloud credentials. The install phase used
`slirp4netns`, i.e. open internet egress.
## Decision
1. **Sandbox mounts** (`lib/sandbox.mjs`): when the repository has `.git`, it is mounted again
   read-only on top of the writable `/work` bind (`-v <repo>/.git:/work/.git:ro`). Container code can
   read history but cannot change hooks or config.
2. **Host git** (`lib/util.mjs`): every git call made by the workbench prepends
   `-c core.hooksPath=/dev/null -c core.fsmonitor=false -c protocol.ext.allow=never -c core.untrackedCache=false`.
   Before any git call, `publish` (and `resume`, after a no-checkout clone) runs `assertCleanGitDir`:
   `.git` must be a plain directory; `.git/config`, read without includes, may only hold the keys of a
   plain clone (`core.*` basics, `remote.*.url|fetch`, `branch.*.remote|merge`, `user.name|email`,
   `extensions.objectformat`); `.git/hooks` may only hold `*.sample`; `config.worktree` and
   `commondir` are refused. Anything else exits non-zero with nothing run.
3. **Install network** (`lib/sandbox.mjs`, `lib/registry-proxy.mjs`): the install phase runs on the
   internal network `vaiva-install` (`<rt> network create --internal`) with `HTTP(S)_PROXY` pointing at
   a per-run proxy container that runs only the workbench's own `registry-proxy.mjs` (Node stdlib,
   read-only, no capabilities). It relays only `CONNECT` to allowlisted registry hosts on port 443 and
   only when every resolved address is public (RFC1918, CGNAT, loopback, link-local, ULA and
   multicast refused). The allowlist defaults per stack and can be set in `vaiva.lock.json`
   (`registries`).
4. **Guard** (`.claude/hooks/guard.sh`): the repository-code rule applies to the orchestrator too and
   independently of cwd (see ADR-003 in the panel repository); `.claude/settings.json` auto-allows no
   runner.
5. **Credentials**: the GitLab token is read from the git credential helper; a Claude Code session
   (`CLAUDECODE`) that carries `GITLAB_TOKEN` fails preflight.
## Alternatives considered (including "do nothing" and "write it ourselves")
- Export a tree without `.git` into a scratch directory per run: strongest isolation, but doubles
  disk I/O and breaks builds that read git metadata; the read-only overlay gives the same protection.
- Neutralise only through `-c` flags: cannot cover every filter driver or include; hence the refusal
  check in addition.
- Offline install from a lockfile pre-fetch: needs per-ecosystem cache formats (npm cacache, Maven
  repository layout) written by us; more code than the proxy. Kept as a fallback (`--network=none`).
- Off-the-shelf proxy (Squid, tinyproxy): another image to patch; the stdlib proxy is ~80 lines.
## Consequences: security & maintenance cost
- New dependencies (direct/transitive): none · Maintainer health: n/a · Patch frequency: the proxy
  runs in the already-patched workbench image · Exit cost: low.
- Engineers whose own repositories set extra local git config must remove it before publishing;
  the error message names the keys.
- Tests: `tests/unit/git-clean.test.mjs`, `tests/unit/registry-proxy.test.mjs` (a non-registry host
  and a registry resolving to a private address are both refused), plus the locked acceptance tests
  `workbench/security-*.test.mjs`.
