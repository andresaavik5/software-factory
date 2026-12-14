// terk-claude-plugin v5 (FR-017, A-35, NFR-005; ADR-F-007): the shared scanner helpers of the plugin
// (tools/build-plugin/plugin/scripts/scanners.sh). The installs themselves are covered by the locked acceptance
// tests (scanners.test.mjs) and the CI jobs on macOS and Windows.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const LIB = join(dirname(fileURLToPath(import.meta.url)), "../../tools/build-plugin/plugin/scripts/scanners.sh");
const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), "sf-scanners-")));
/** Runs a snippet with scanners.sh sourced; uname is faked through PATH. */
function sh(snippet, { s = "Darwin", m = "arm64", env = {} } = {}) {
  const bin = tmp();
  writeFileSync(join(bin, "uname"), `#!/bin/sh\ncase "$1" in -s) echo ${s} ;; -m) echo ${m} ;; esac\n`, { mode: 0o755 });
  const r = spawnSync("bash", ["-c", `. "$LIB"; ${snippet}`], { encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin`, HOME: env.HOME ?? tmp(), LIB, ...env } });
  return r.stdout.trim();
}

test("platform keys come from uname: Apple silicon, Intel Mac, Windows (Git Bash), Linux", () => {
  assert.equal(sh("sf_platform; echo $SF_OS $SF_KEY"), "macos darwin-arm64");
  assert.equal(sh("sf_platform; echo $SF_OS $SF_KEY", { m: "x86_64" }), "macos darwin-x64");
  assert.equal(sh("sf_platform; echo $SF_OS $SF_KEY", { s: "MINGW64_NT-10.0-26100", m: "x86_64" }), "windows windows-x64");
  assert.equal(sh("sf_platform; echo $SF_OS $SF_KEY", { s: "Linux", m: "x86_64" }), "linux linux-x64");
});

test("the per-user folder: LOCALAPPDATA on Windows (as a Git Bash path), ~/.local/share elsewhere", () => {
  const home = tmp();
  assert.equal(sh("sf_platform; sf_scanner_root", { env: { HOME: home } }), `${home}/.local/share/software-factory/scanners`);
  assert.equal(sh("sf_platform; sf_scanner_root", { s: "MINGW64_NT-10.0", m: "x86_64", env: { LOCALAPPDATA: "C:\\Users\\Ann\\AppData\\Local" } }), "/c/Users/Ann/AppData/Local/software-factory/scanners");
});

test("Python counts from MIN_PYTHON up: 3.13 and 3.14 do, 3.9 and Python 2 do not", () => {
  const ok = (v) => sh(`MIN_PYTHON=3.11; sf_python_ok ${v} && echo yes || echo no`);
  assert.equal(ok("3.14.2"), "yes");
  assert.equal(ok("3.13.5"), "yes");
  assert.equal(ok("3.11.0"), "yes");
  assert.equal(ok("3.9.6"), "no");
  assert.equal(ok("2.7.18"), "no");
  assert.equal(ok(""), "no");
});

test("only a complete install is put on the PATH, the pinned version first, else another complete one", () => {
  const home = tmp();
  const root = join(home, ".local/share/software-factory/scanners");
  const mk = (tool, v, done) => {
    mkdirSync(join(root, tool, v, "bin"), { recursive: true });
    if (done) writeFileSync(join(root, tool, v, ".installed"), "");
  };
  mk("gitleaks", "8.29.0", true);
  mk("gitleaks", "8.30.1", false); // unfinished: never on the PATH
  mk("trivy", "0.77.0", true);
  const env = { HOME: home };
  assert.equal(sh("sf_platform; sf_installed_bin gitleaks 8.30.1", { env }), join(root, "gitleaks/8.29.0/bin"));
  assert.equal(sh("sf_platform; sf_installed_bin trivy 0.77.0", { env }), join(root, "trivy/0.77.0/bin"));
  assert.equal(sh("sf_platform; sf_installed_bin semgrep 1.0.0", { env }), "");
  writeFileSync(join(root, "gitleaks/8.30.1/.installed"), "");
  assert.equal(sh("sf_platform; sf_installed_bin gitleaks 8.30.1", { env }), join(root, "gitleaks/8.30.1/bin"));
});

test("the minimum versions are read from the one declaration, ignoring anything that is not a version", () => {
  assert.match(sh("sf_read_minimums; echo $PYTHON_VERSION $MIN_PYTHON $MIN_NODE_MAJOR"), /^3\.\d+ 3\.\d+ \d+$/);
});
