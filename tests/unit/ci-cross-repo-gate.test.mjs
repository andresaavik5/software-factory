// terk-claude-plugin requirements v9, FR-021: the cross-repository jobs `migration` and `workbench-acceptance` start
// with one "Is this check turned on?" step. These tests run that exact step, taken from ci.yml, under bash with a fake
// git, and check that both jobs share one script.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const CI = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
const tmp = (p) => realpathSync(mkdtempSync(join(tmpdir(), `${p}-`)));

/** Every gate step in ci.yml: its env line and its run block. */
function gateSteps() {
  const lines = CI.split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^ {6}- name: Is this check turned on\?/.test(lines[i])) continue;
    let j = i + 1;
    let env = "";
    while (!/^ {8}run: \|$/.test(lines[j])) {
      if (/^ {8}env: /.test(lines[j])) env = lines[j].trim();
      j++;
    }
    const run = [];
    for (j++; j < lines.length && /^ {10}/.test(lines[j]); j++) run.push(lines[j].slice(10));
    out.push({ env, run: `${run.join("\n")}\n` });
  }
  return out;
}

/** Runs the gate with a fake git whose ls-remote succeeds only for `readable`. */
function gate(env, readable = "") {
  const bin = tmp("gate-bin");
  writeFileSync(join(bin, "git"), `#!/bin/bash\nfor a in "$@"; do case "$a" in *"/${readable}.git") [ -n "${readable}" ] && exit 0;; esac; done\necho "remote: Repository not found." >&2; exit 128\n`);
  chmodSync(join(bin, "git"), 0o755);
  const out = join(tmp("gate-out"), "out");
  writeFileSync(out, "");
  const r = spawnSync("bash", ["--noprofile", "--norc", "-e", "-o", "pipefail", "-c", gateSteps()[0].run], {
    encoding: "utf8",
    env: { PATH: `${bin}:${process.env.PATH}`, GITHUB_SERVER_URL: "https://github.com", GITHUB_OUTPUT: out, TOKEN: "dummy", CHECK: "migration", WHAT: "the health-check repository", VAR: "HEALTH_CHECK_REPO", REF: "", ...env },
  });
  return { ...r, output: readFileSync(out, "utf8") };
}

describe("FR-021 cross-repository gate step", () => {
  test("both cross-repository jobs run the same gate script, and the switch variable reaches it only through env", () => {
    const steps = gateSteps();
    assert.equal(steps.length, 2);
    assert.equal(steps[1].run, steps[0].run);
    for (const s of steps) assert.doesNotMatch(s.run, /\$\{\{/);
    assert.match(steps[0].env + steps[1].env, /REPO: "\$\{\{ vars\.VAIVA_PANEL_REPO \}\}"/);
    assert.match(steps[0].env + steps[1].env, /REPO: "\$\{\{ vars\.HEALTH_CHECK_REPO \}\}"/);
  });

  test("an empty variable writes one notice and on=false, and passes", () => {
    const r = gate({ REPO: "" });
    assert.equal(r.status, 0);
    assert.equal(r.stdout.split("\n").filter((l) => l.startsWith("::notice::")).length, 1);
    assert.equal(r.output.trim(), "on=false");
  });

  test("a readable owner/name gives on=true", () => {
    const r = gate({ REPO: "octo/hc" }, "octo/hc");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.output.trim(), "on=true");
  });

  for (const v of ["octo", "octo/hc/x", "https://github.com/octo/hc", "octo/hc\nevil", " octo/hc", "octo/h c"]) {
    test(`${JSON.stringify(v)} is not owner/name: the step fails, names the variable and does not echo the value`, () => {
      const r = gate({ REPO: v }, "octo/hc");
      assert.notEqual(r.status, 0);
      assert.match(r.stdout, /::error::The repository variable HEALTH_CHECK_REPO must have the form owner\/name/);
      assert.equal(r.output, "");
    });
  }

  test("a ref that starts with a dash or holds whitespace is refused (never passed to git as an option)", () => {
    for (const ref of ["--upload-pack=x", "main x"]) {
      const r = gate({ REPO: "octo/hc", REF: ref }, "octo/hc");
      assert.notEqual(r.status, 0);
      assert.match(r.stdout, /VAIVA_PANEL_REF/);
    }
  });

  test("an unreadable repository fails with a plain error that names the variable and the repository and says how to turn the check off", () => {
    const r = gate({ REPO: "octo/private" });
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /::error::The repository variable HEALTH_CHECK_REPO names octo\/private, but this workflow has no read access to it/);
    assert.match(r.stdout, /remove the variable HEALTH_CHECK_REPO to turn this check off/);
  });
});
