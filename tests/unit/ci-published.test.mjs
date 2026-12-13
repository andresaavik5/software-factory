// terk-claude-plugin iteration 7 (CI run 49076451511): GitHub runs `shell: bash` as
// `bash --noprofile --norc -eo pipefail {0}`. The "Is there a published plugin release?" step read `$?` after a
// bare `git ls-remote --exit-code`, so on the first release (exit 2) -e stopped the step before the case statement.
// These tests take the step's run block from ci.yml and run it exactly as GitHub does, against a local remote.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const CI = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
const tmp = (p) => realpathSync(mkdtempSync(join(tmpdir(), `${p}-`)));
const GIT_ENV = { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env: { ...process.env, ...GIT_ENV } }).trim();

/** The run block of the step with the given name. */
function runBlock(name) {
  const lines = CI.split("\n");
  const i = lines.findIndex((l) => l === `      - name: ${name}`);
  assert.ok(i >= 0, `step "${name}" is in ci.yml`);
  let j = i + 1;
  while (!/^ {8}run: \|$/.test(lines[j])) j++;
  const run = [];
  for (j++; j < lines.length && /^ {10}/.test(lines[j]); j++) run.push(lines[j].slice(10));
  return `${run.join("\n")}\n`;
}

/** A workspace whose origin is a local bare repository, with or without a plugin-release branch. */
function workspace({ branch, origin }) {
  const src = tmp("sf-src");
  git(src, "init", "-q", "-b", "main");
  writeFileSync(join(src, "a.txt"), "one\n");
  git(src, "add", "a.txt");
  git(src, "commit", "-q", "-m", "one");
  if (branch) git(src, "branch", "plugin-release");
  const bare = join(tmp("sf-server"), "factory.git");
  execFileSync("git", ["clone", "-q", "--bare", "--no-local", src, bare], { env: { ...process.env, ...GIT_ENV } });
  const ws = tmp("sf-ws");
  git(ws, "init", "-q");
  git(ws, "remote", "add", "origin", origin ?? `file://${bare}`);
  return ws;
}

/** Runs the step as GitHub's `shell: bash` does: bash --noprofile --norc -eo pipefail <file>. */
function runPublished(ws) {
  const script = join(tmp("sf-step"), "step.sh");
  writeFileSync(script, runBlock("Is there a published plugin release?"));
  const out = join(ws, "github_output");
  writeFileSync(out, "");
  const r = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", script], { cwd: ws, encoding: "utf8", env: { ...process.env, ...GIT_ENV, GH_TOKEN: "dummy-token", GITHUB_OUTPUT: out } });
  return { ...r, output: readFileSync(out, "utf8") };
}

describe("CI step: Is there a published plugin release? (bash -eo pipefail)", () => {
  test("a plugin-release branch on origin gives exists=true and exit 0", () => {
    const r = runPublished(workspace({ branch: true }));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.output, "exists=true\n");
  });

  test("no plugin-release branch (git ls-remote exit 2) is the first release: exists=false and exit 0", () => {
    const r = runPublished(workspace({ branch: false }));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.output, "exists=false\n");
    assert.match(r.stdout, /no plugin-release branch on origin yet: first release/);
  });

  test("any other git ls-remote failure fails the step with exit 1 and writes no output", () => {
    const r = runPublished(workspace({ branch: false, origin: "file:///nonexistent/sf-missing.git" }));
    assert.equal(r.status, 1);
    assert.equal(r.output, "");
    assert.match(r.stdout, /::error::git ls-remote origin plugin-release failed \(exit (?!2\))\d+\)/);
  });

  test("the token is not printed", () => {
    const r = runPublished(workspace({ branch: false }));
    assert.doesNotMatch(r.stdout + r.stderr, /dummy-token|eC1hY2Nlc3MtdG9rZW46ZHVtbXktdG9rZW4/);
  });
});

test("no run block in ci.yml reads $? on its own after a command (stopped earlier by bash -e)", () => {
  const bare = CI.split("\n").filter((l) => /^\s*\w+=\$\?\s*$/.test(l));
  assert.deepEqual(bare, [], "capture exit codes with `cmd || rc=$?` instead");
});
