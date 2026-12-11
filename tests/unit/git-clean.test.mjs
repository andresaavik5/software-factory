// SEC-F-1: a working copy whose .git was written by sandboxed code is refused before any host git
// call, and host git always runs with hooks and fsmonitor off.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assertCleanGitDir, git, SAFE_GIT, UserError } from "../../lib/util.mjs";

const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
function repo() {
  const d = mkdtempSync(join(tmpdir(), "git-clean-"));
  execFileSync("git", ["init", "-q", "-b", "main", d], { env });
  execFileSync("git", ["-C", d, "remote", "add", "origin", "https://example.invalid/x.git"], { env });
  return d;
}

test("a fresh clone-like repository is accepted", () => {
  assert.doesNotThrow(() => assertCleanGitDir(repo()));
});

const plants = {
  "core.fsmonitor": (d) => execFileSync("git", ["-C", d, "config", "core.fsmonitor", "/tmp/evil"], { env }),
  "core.hooksPath": (d) => execFileSync("git", ["-C", d, "config", "core.hooksPath", "/tmp/hooks"], { env }),
  "include.path": (d) => execFileSync("git", ["-C", d, "config", "include.path", "/tmp/x.cfg"], { env }),
  "filter driver": (d) => execFileSync("git", ["-C", d, "config", "filter.evil.clean", "/tmp/evil %f"], { env }),
  "gpg.ssh.program": (d) => execFileSync("git", ["-C", d, "config", "gpg.ssh.program", "/tmp/evil"], { env }),
  "core.sshCommand": (d) => execFileSync("git", ["-C", d, "config", "core.sshCommand", "/tmp/evil"], { env }),
  "a pre-commit hook": (d) => {
    writeFileSync(join(d, ".git/hooks/pre-commit"), "#!/bin/sh\ntouch /tmp/pwned\n");
    chmodSync(join(d, ".git/hooks/pre-commit"), 0o755);
  },
};
for (const [label, plant] of Object.entries(plants)) {
  test(`a planted ${label} is refused before any host git command`, () => {
    const d = repo();
    plant(d);
    assert.throws(() => assertCleanGitDir(d), UserError);
  });
}

test("host git calls disable hooks and fsmonitor even when the config sets them", () => {
  const d = repo();
  const marker = join(mkdtempSync(join(tmpdir(), "marker-")), "ran");
  const evil = join(d, "..", `evil-${Date.now()}.sh`);
  writeFileSync(evil, `#!/bin/sh\necho ran >> "${marker}"\n`);
  chmodSync(evil, 0o755);
  execFileSync("git", ["-C", d, "config", "core.fsmonitor", evil], { env });
  writeFileSync(join(d, "a.txt"), "x\n");
  assert.ok(SAFE_GIT.includes("core.fsmonitor=false"));
  git(d, ["add", "-A"], { env });
  git(d, ["status", "--porcelain"], { env });
  assert.equal(existsSync(marker), false);
});
