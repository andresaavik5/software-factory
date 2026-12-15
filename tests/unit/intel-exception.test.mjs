// terk-claude-plugin FR-017 AC-9, AC-12, AC-13, AC-15 (v7): the semgrep Intel Mac exception. The CI check
// (tools/build-plugin/intel-exception-check.mjs) is tested offline on PyPI-shaped data; scan.mjs's exception logic
// on its exported helpers; scanners.sh's hardware detection with a fake sysctl.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { hasIntelWheel, intelState, runnerProblems, wheelProblems } from "../../tools/build-plugin/intel-exception-check.mjs";
import { exceptionFor } from "../../tools/security-scan/scan.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const release = (...files) => ({ urls: files.map((filename) => ({ filename })) });
const cfg = (semgrep) => ({ scanners: { semgrep: { version: "1.189.0", ...semgrep } } });
const EXC = { platform_exceptions: { "darwin-x64": { version: "1.182.0", python: "3.14", decision: "FEC21954" } }, no_wheel: ["darwin-x64"] };

test("an Intel Mac wheel is a macosx x86_64 or universal2 wheel; arm64 wheels and sdists are not", () => {
  assert.equal(hasIntelWheel(release("semgrep-1.189.0-cp310.cp311.cp312.cp313.cp314-none-macosx_11_0_arm64.whl", "semgrep-1.189.0.tar.gz")), false);
  assert.equal(hasIntelWheel(release("semgrep-1.182.0-cp310.cp311.cp312.cp313.cp314-none-macosx_10_14_x86_64.whl")), true);
  assert.equal(hasIntelWheel(release("x-1.0-py3-none-macosx_11_0_universal2.whl")), true);
  assert.equal(hasIntelWheel(null), false);
});

test("scanners.json as shipped: the exception holds, no problem while the main pin has no Intel wheel and the exception has one", () => {
  const st = intelState(JSON.parse(readFileSync(join(ROOT, "tools/security-scan/scanners.json"), "utf8")));
  assert.deepEqual(st, { main: "1.189.0", exception: "1.182.0", noWheel: true });
  assert.deepEqual(wheelProblems(st, false, true), []);
});

test("the wheel condition: a main-pin Intel wheel asks to remove the exception in a pull request", () => {
  const p = wheelProblems(intelState(cfg(EXC)), true, true);
  assert.equal(p.length, 1);
  assert.match(p[0], /Intel Mac exception must be removed in a pull request/);
  assert.match(p[0], /x86_64 wheel/);
  assert.equal(wheelProblems(intelState(cfg({ no_wheel: ["darwin-x64"] })), true, null).length, 1, "a stale no_wheel entry is reported too");
});

test("no exception and no no_wheel entry while the main pin has no Intel wheel is reported; the removed state is consistent", () => {
  assert.equal(wheelProblems(intelState(cfg({})), false, null).length, 1);
  assert.deepEqual(wheelProblems(intelState(cfg({ no_wheel: ["darwin-x64"] })), false, null), []);
  assert.deepEqual(wheelProblems(intelState(cfg({})), true, null), [], "the wheel state: Intel Macs get the main pin");
});

test("an exception version without an Intel wheel is reported", () => {
  assert.equal(wheelProblems(intelState(cfg(EXC)), false, false).length, 1);
});

test("the runner condition: a missing Intel runner label asks to move the jobs, or to remove the exception when none is left", () => {
  const st = intelState(cfg(EXC));
  assert.deepEqual(runnerProblems(st, "macos-15-intel", "| macOS 15 Intel | `macos-15-intel` |"), []);
  assert.match(runnerProblems(st, "macos-15-intel", "`macos-26-intel`")[0], /move the Intel jobs.*macos-26-intel/);
  assert.match(runnerProblems(st, "macos-15-intel", "macos-26 only")[0], /no hosted Intel macOS runner.*Intel Mac exception must be removed in a pull request/);
  assert.deepEqual(runnerProblems(intelState(cfg({})), undefined, ""), [], "no exception, nothing to prove");
});

test("scan.mjs applies the exception only on an Intel Mac, and records platform, main pin, version and decision", () => {
  const sc = cfg(EXC).scanners.semgrep;
  assert.equal(exceptionFor(sc, false), null);
  assert.deepEqual(exceptionFor(sc, true), { platform: "darwin-x64", main_pin: "1.189.0", version: "1.182.0", decision: "FEC21954" });
  assert.equal(exceptionFor({ version: "1.189.0" }, true), null);
});

// scanners.sh decides Intel from the hardware (sysctl hw.optional.arm64), not from uname -m.
function platformWith(arm64, unameM) {
  const d = mkdtempSync(join(tmpdir(), "sf-hw-"));
  const bin = join(d, "bin");
  mkdirSync(bin);
  const w = (n, body) => { writeFileSync(join(bin, n), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, n), 0o755); };
  w("uname", `case "$1" in -s) echo Darwin ;; -m) echo ${unameM} ;; esac`);
  w("sysctl", arm64 === null ? "exit 0" : `echo ${arm64}`);
  const lib = join(ROOT, "tools/build-plugin/plugin/scripts/scanners.sh");
  const r = spawnSync("bash", ["-c", `. '${lib}'; SF_PINS='${join(ROOT, "tools/security-scan/scanners.json")}'; sf_read_minimums; sf_platform; echo "$SF_KEY|$SF_INTEL|$SF_ROSETTA|$(sf_pin semgrep)|$(sf_python_line)"`], { env: { PATH: `${bin}:${process.env.PATH}`, HOME: d }, encoding: "utf8" });
  return r.stdout.trim();
}

test("scanners.sh: Apple silicon, Rosetta 2 and Intel Macs are told apart by the hardware", { skip: process.platform === "win32" }, () => {
  assert.match(platformWith("1", "arm64"), /^darwin-arm64\|\|\|1\.189\.0\|/);
  assert.match(platformWith("1", "x86_64"), /^darwin-arm64\|\|1\|1\.189\.0\|/, "Rosetta 2 is Apple silicon");
  assert.equal(platformWith(null, "x86_64"), "darwin-x64|1||1.182.0|3.14", "no hw.optional.arm64: an Intel Mac");
  assert.equal(platformWith("0", "x86_64"), "darwin-x64|1||1.182.0|3.14");
});
