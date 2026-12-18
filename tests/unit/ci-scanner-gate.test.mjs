// terk-claude-plugin iteration 9 (gate 8 ARCH-2, SEC-F-3; human decision 6EA3B1B1, option B; ADR-F-006):
// 1. scanner-install-macos runs only when a pull request or push changes the scanner pins, the install commands or
//    the preflight (FR-017 AC-7). tools/build-plugin/scanner-files-changed.sh decides; any doubt means "run".
// 2. The windows job runs the locked acceptance tests only once their repository is configured with a commit ID,
//    so a tests repository that is not published yet cannot stop CI or the plugin release.
// 3. plugin-release accepts a skipped scanner-install-macos only when scanner-changes said nothing changed.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const CI = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
const SCRIPT = join(ROOT, "tools/build-plugin/scanner-files-changed.sh");
const tmp = (p) => realpathSync(mkdtempSync(join(tmpdir(), `${p}-`)));
const GIT_ENV = { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env: { ...process.env, ...GIT_ENV } }).trim();

/** A repository with one commit; commit(files) adds a commit and returns its ID. */
function repo() {
  const dir = tmp("sf-scan-gate");
  git(dir, "init", "-q", "-b", "main");
  const commit = (files) => {
    for (const [f, body] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), body);
    }
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "c");
    return git(dir, "rev-parse", "HEAD");
  };
  const base = commit({ "README.md": "one\n" });
  return { dir, base, commit };
}
const changed = (dir, ...args) => {
  const r = spawnSync("bash", [SCRIPT, ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, ...GIT_ENV } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

describe("scanner-files-changed.sh (FR-017 AC-7: the macOS scanner install runs when the scanner files change)", () => {
  for (const f of [
    "tools/security-scan/scanners.json",
    "templates/project/.github/security-scan/scanners.json",
    "tools/build-plugin/plugin/scripts/install-scanner.sh",
    "tools/build-plugin/plugin/scripts/preflight.sh",
    "tools/build-plugin/plugin/scripts/minimum-versions",
    "tools/build-plugin/plugin/commands/factory-preflight.md",
    "tools/build-plugin/ci-install-scanners.sh",
    "tools/ci/install-pinned-scanner.sh",
    ".github/workflows/ci.yml",
  ]) {
    test(`a change to ${f} means run`, () => {
      const r = repo();
      const head = r.commit({ [f]: "changed\n" });
      assert.equal(changed(r.dir, r.base, head), "true");
    });
  }

  test("a change elsewhere (docs, guard, agents) means skip", () => {
    const r = repo();
    const head = r.commit({ "docs/UPGRADES.md": "x\n", "lib/x.mjs": "y\n", "standards/a.md": "z\n" });
    assert.equal(changed(r.dir, r.base, head), "false");
  });

  test("no base, an all-zero base (a new branch) or an unknown base means run", () => {
    const r = repo();
    const head = r.commit({ "docs/a.md": "x\n" });
    assert.equal(changed(r.dir, "", head), "true");
    assert.equal(changed(r.dir, "0".repeat(40), head), "true");
    assert.equal(changed(r.dir, "0".repeat(64), head), "true");
    assert.equal(changed(r.dir, "1234567890abcdef1234567890abcdef12345678", head), "true");
    assert.equal(changed(r.dir, "--output=/tmp/x", head), "true", "an option-like base is not passed to git");
  });

  test("a scanner change anywhere between base and head counts, even if a later commit touches other files", () => {
    const r = repo();
    r.commit({ "tools/security-scan/scanners.json": "{}\n" });
    const head = r.commit({ "docs/a.md": "x\n" });
    assert.equal(changed(r.dir, r.base, head), "true");
  });
});

/** The run block, the if: line and the env text of the step with the given name. */
function step(name) {
  const lines = CI.split("\n");
  const i = lines.findIndex((l) => l === `      - name: ${name}`);
  assert.ok(i >= 0, `step "${name}" is in ci.yml`);
  let j = i + 1;
  let cond = "";
  const env = [];
  while (!/^ {8}run: \|$/.test(lines[j])) {
    if (/^ {8}if: /.test(lines[j])) cond = lines[j].trim();
    else env.push(lines[j].trim());
    j++;
  }
  const run = [];
  for (j++; j < lines.length && /^ {10}/.test(lines[j]); j++) run.push(lines[j].slice(10));
  return { cond, env: env.join("\n"), run: `${run.join("\n")}\n` };
}
/** The text of a job in ci.yml. */
function job(id) {
  const heads = [...CI.matchAll(/^ {2}([\w-]+):\s*$/gm)];
  const i = heads.findIndex((m) => m[1] === id);
  assert.ok(i >= 0, `job ${id} is in ci.yml`);
  return CI.slice(heads[i].index, heads[i + 1]?.index ?? CI.length);
}

const CONFIGURED = "Are the locked Windows tests configured? (decision 6EA3B1B1, ADR-F-006)";
const FETCH = "Fetch the locked acceptance tests (read-only deploy key, commit pinned; ADR-F-006)";

/** Runs a step's run block as GitHub's shell: bash does; returns its exit code, its text and its outputs. */
function runStep(name, env, cwd) {
  const dir = tmp("sf-step");
  const out = join(dir, "out");
  writeFileSync(out, "");
  writeFileSync(join(dir, "step.sh"), step(name).run);
  const r = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", join(dir, "step.sh")], { cwd: cwd ?? dir, encoding: "utf8", env: { PATH: process.env.PATH, GITHUB_OUTPUT: out, ...env } });
  return { status: r.status, text: r.stdout + r.stderr, out: readFileSync(out, "utf8") };
}
const configured = (env) => runStep(CONFIGURED, { TESTS_REPO: "", TESTS_REF: "", HAS_KEY: "false", FORK_PR: "false", ...env });

describe("the windows job's locked tests are a gate only once configured (option B 6EA3B1B1, private repository AFC715B4)", () => {
  test("nothing configured: the tests are skipped with a warning and the job goes on", () => {
    const r = configured({});
    assert.equal(r.status, 0, r.text);
    assert.match(r.out, /^enabled=false$/m);
    assert.match(r.text, /::warning::/);
  });

  test("a repository, a full commit ID (SHA-1 or SHA-256) and the deploy key: the tests run", () => {
    for (const ref of ["a".repeat(40), "0123456789abcdef".repeat(4)]) {
      const r = configured({ TESTS_REPO: "owner/software-factory-plugin-acceptance-tests", TESTS_REF: ref, HAS_KEY: "true" });
      assert.equal(r.status, 0, r.text);
      assert.match(r.out, /^enabled=true$/m);
    }
  });

  test("a pull request from a fork (no secrets): skipped with a warning, not failed", () => {
    const r = configured({ TESTS_REPO: "owner/tests", TESTS_REF: "a".repeat(40), FORK_PR: "true" });
    assert.equal(r.status, 0, r.text);
    assert.match(r.out, /^enabled=false$/m);
    assert.match(r.text, /::warning::.*fork/);
  });

  test("a half or unsafe configuration fails the job: a branch name, a short ID, a missing part, an odd repository name", () => {
    const ok = { TESTS_REPO: "owner/tests", TESTS_REF: "a".repeat(40), HAS_KEY: "true" };
    for (const env of [
      { ...ok, TESTS_REF: "main" },
      { ...ok, TESTS_REF: "" },
      { ...ok, TESTS_REF: "abc1234" },
      { ...ok, TESTS_REPO: "" },
      { ...ok, HAS_KEY: "false" },
      { TESTS_REPO: "", TESTS_REF: "", HAS_KEY: "true" },
      { ...ok, TESTS_REPO: "owner/tests;rm" },
      { ...ok, TESTS_REPO: "../x/y" },
      { ...ok, TESTS_REPO: "-o/x" },
    ]) {
      const r = configured(env);
      assert.notEqual(r.status, 0, `${JSON.stringify(env)}:\n${r.text}`);
      assert.doesNotMatch(r.out, /enabled=true/);
    }
  });

  test("values reach the scripts only through env; no default repository or branch; the deploy key goes only to the fetch step; the test steps run only when enabled", () => {
    const w = job("windows");
    assert.doesNotMatch(w, /andresaavik5\/terk-claude-plugin|TERK_PLUGIN_TESTS|\|\| 'main'/);
    for (const name of [CONFIGURED, FETCH]) assert.doesNotMatch(step(name).run, /\$\{\{/, name);
    assert.doesNotMatch(step(CONFIGURED).env, /secrets\.PLUGIN_ACCEPTANCE_TESTS_DEPLOY_KEY \}\}/, "the configured step sees only whether the key is set");
    assert.equal(w.match(/secrets\.PLUGIN_ACCEPTANCE_TESTS_DEPLOY_KEY \}\}/g).length, 1, "only the fetch step gets the key");
    assert.match(step(FETCH).env, /REPO: "\$\{\{ vars\.PLUGIN_ACCEPTANCE_TESTS_REPO \}\}"/);
    assert.match(step(FETCH).env, /REF: "\$\{\{ vars\.PLUGIN_ACCEPTANCE_TESTS_REF \}\}"/);
    for (const name of [FETCH, "The acceptance tests are the locked ones", "Static security scans of the locked tests (shared scan.mjs)", "Plugin acceptance tests on Windows (build, hooks and guard, FR-015, preflight, decision trail)"]) {
      assert.equal(step(name).cond, "if: steps.tests.outputs.enabled == 'true'", name);
    }
    const order = [FETCH, "The acceptance tests are the locked ones", "Static security scans of the locked tests (shared scan.mjs)", "Plugin acceptance tests on Windows (build, hooks and guard, FR-015, preflight, decision trail)"].map((n) => w.indexOf(`- name: ${n}`));
    assert.deepEqual([...order].sort((a, b) => a - b), order, "fetch, lock check, scan, then the tests");
    assert.ok(w.indexOf("- name: Static security scans of the locked tests") > w.indexOf("ci-install-scanners.sh"), "the scan runs after the scanners are installed");
    assert.match(step("Static security scans of the locked tests (shared scan.mjs)").run, /scan\.mjs plugin-tests[\s\S]*exit "\$rc"/);
  });

  test("the fetch step checks out exactly the pinned commit, pins GitHub's host key, and leaves no key file or key text behind", () => {
    const src = tmp("sf-tests-src");
    git(src, "init", "-q", "-b", "main");
    writeFileSync(join(src, "a.txt"), "one\n");
    git(src, "add", "a.txt");
    git(src, "commit", "-q", "-m", "one");
    const server = tmp("sf-tests-server");
    execFileSync("git", ["clone", "-q", "--bare", "--no-local", src, join(server, "owner/tests.git")], { env: { ...process.env, ...GIT_ENV } });
    const ref = git(src, "rev-parse", "HEAD");
    const cfg = join(tmp("sf-gitcfg"), "config");
    writeFileSync(cfg, `[url "file://${server}/"]\n\tinsteadOf = git@github.com:\n[protocol "file"]\n\tallow = always\n`);
    const ws = tmp("sf-ws");
    const temp = tmp("sf-runner-temp");
    const KEY = "dummy-deploy-key line 1\ndummy-deploy-key line 2"; // a fixture, not key material
    const env = { ...GIT_ENV, GIT_CONFIG_GLOBAL: cfg, RUNNER_TEMP: temp, REPO: "owner/tests", DIR: "plugin-tests", DEPLOY_KEY: KEY };
    const r = runStep(FETCH, { ...env, REF: ref }, ws);
    assert.equal(r.status, 0, r.text);
    assert.equal(git(join(ws, "plugin-tests"), "rev-parse", "HEAD"), ref);
    assert.doesNotMatch(r.text, /dummy-deploy-key/);
    assert.deepEqual(readdirSync(temp), [], "the key folder is removed");
    assert.doesNotMatch(readFileSync(join(ws, "plugin-tests/.git/config"), "utf8"), /dummy-deploy-key|sshCommand/);
    assert.match(step(FETCH).run, /StrictHostKeyChecking=yes/);
    assert.match(step(FETCH).run, /github\.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl/);
    const bad = runStep(FETCH, { ...env, REF: "b".repeat(40) }, tmp("sf-ws"));
    assert.notEqual(bad.status, 0, "a commit that is not there fails the step");
    assert.deepEqual(readdirSync(temp), [], "and still removes the key folder");
  });
});


describe("plugin-release and the conditional macOS scanner install (gate 8 ARCH-2)", () => {
  test("scanner-install-macos needs scanner-changes and runs only when it says the scanner files changed", () => {
    for (const id of ["scanner-install-macos", "scanner-install-macos-intel"]) {
      const m = job(id);
      assert.match(m, /needs: \[scanner-changes\]/, id);
      assert.match(m, /if: needs\.scanner-changes\.outputs\.changed == 'true'/, id);
    }
    const m = job("scanner-install-macos");
    assert.match(m, /needs: \[scanner-changes\]/);
    assert.match(m, /if: needs\.scanner-changes\.outputs\.changed == 'true'/);
    assert.match(job("scanner-changes"), /scanner-files-changed\.sh/);
  });

  test("plugin-release needs every gate job, runs only on a push to main, and accepts a skipped macOS install only when nothing changed", () => {
    const p = job("plugin-release");
    assert.match(p, /needs: \[checks, windows, scanner-changes, scanner-install-macos, scanner-install-macos-intel, mac-approval\]/);
    const cond = p.match(/\n {4}if: (.*)\n/)[1];
    for (const need of [
      "always()",
      "github.event_name == 'push'",
      "github.ref == 'refs/heads/main'",
      "needs.checks.result == 'success'",
      "needs.windows.result == 'success'",
      "needs.scanner-changes.result == 'success'",
      // v11 (FR-022 AC-8): the approval path asks nothing of the Mac check's result; the other two publish nothing in a run the
      // workflow sees as cancelled.
      "((!cancelled() && needs.scanner-install-macos.result == 'success') || (!cancelled() && needs.scanner-install-macos.result == 'skipped' && needs.scanner-changes.outputs.changed == 'false') || (needs.mac-approval.result == 'success' && needs.mac-approval.outputs.approved == 'true'))",
      // v7 (terk-claude-plugin FR-017 AC-14): the Intel Mac install gates the release the same way.
      "(needs.scanner-install-macos-intel.result == 'success' || (needs.scanner-install-macos-intel.result == 'skipped' && needs.scanner-changes.outputs.changed == 'false'))",
    ]) {
      assert.ok(cond.includes(need), `the release condition has ${need}:\n${cond}`);
    }
  });

  test("v11 (FR-023 AC-1): release-rehearsal needs the same jobs and has the same rule as plugin-release; only the trigger differs", () => {
    const p = job("plugin-release");
    const r = job("release-rehearsal");
    assert.equal(r.match(/\n {4}needs: (.*)\n/)[1], p.match(/\n {4}needs: (.*)\n/)[1]);
    const rule = (j, trigger) => {
      const cond = j.match(/\n {4}if: \$\{\{ (.*) \}\}\n/)[1];
      assert.ok(cond.startsWith(`always() && ${trigger} && `), cond);
      return cond.slice(`always() && ${trigger} && `.length);
    };
    assert.equal(rule(r, "inputs.rehearsal"), rule(p, "github.event_name == 'push' && github.ref == 'refs/heads/main'"));
    assert.doesNotMatch(r.replace(/^\s*#.*$/gm, ""), /environment:|id-token|secrets\.|--sign|git push/);
    assert.match(r, /permissions: \{ contents: read \}/);
  });
});

// Iteration 10 (gate 9 ARCH-1, human 70ACF026): PR #15's scanner-install-macos got no hosted runner and was cancelled.
// On main that skips the release; the next push must not then skip the install because it compares with the push
// before it. A push to main compares with the commit the last plugin release was built from.
describe("scanner-changes on a push to main compares with the last plugin release (iteration 10)", () => {
  const DIFF = "Scanner files changed?";
  /** A main history plus, optionally, a plugin-release commit that names the commit it was built from. */
  function mainRepo() {
    const r = repo();
    mkdirSync(join(r.dir, "tools/build-plugin"), { recursive: true });
    writeFileSync(join(r.dir, "tools/build-plugin/scanner-files-changed.sh"), readFileSync(SCRIPT));
    writeFileSync(join(r.dir, ".git/info/exclude"), "tools/build-plugin/scanner-files-changed.sh\n");
    const release = (from) => {
      const tree = git(r.dir, "mktree", "--missing");
      const c = execFileSync("git", ["-C", r.dir, "commit-tree", tree, "-m", `software-factory plugin 1.0.1\n\nBuilt by tools/build-plugin/release.mjs from ${from}.`], { encoding: "utf8", env: { ...process.env, ...GIT_ENV }, input: "" }).trim();
      git(r.dir, "update-ref", "refs/remotes/origin/plugin-release", c);
    };
    return { ...r, release };
  }
  const onMain = (dir) => runStep(DIFF, { EVENT: "push", GITHUB_REF: "refs/heads/main", ...GIT_ENV }, dir);

  test("a scanner change whose macOS install never ran still counts on the next, unrelated push", () => {
    const r = mainRepo();
    r.release(r.base);
    r.commit({ "tools/security-scan/scanners.json": "{}\n" }); // push A: macOS cancelled, no release
    r.commit({ "docs/a.md": "x\n" }); // push B
    const s = onMain(r.dir);
    assert.equal(s.status, 0, s.text);
    assert.match(s.out, /^changed=true$/m);
  });

  test("after a release built from the latest commit, an unrelated push skips the install", () => {
    const r = mainRepo();
    const a = r.commit({ "tools/security-scan/scanners.json": "{}\n" });
    r.release(a);
    r.commit({ "docs/a.md": "x\n" });
    const s = onMain(r.dir);
    assert.equal(s.status, 0, s.text);
    assert.match(s.out, /^changed=false$/m);
  });

  test("no plugin release yet, or a release that does not name its commit: the install runs", () => {
    const r = mainRepo();
    r.commit({ "docs/a.md": "x\n" });
    let s = onMain(r.dir);
    assert.equal(s.status, 0, s.text);
    assert.match(s.out, /^changed=true$/m);
    r.release("unknown");
    s = onMain(r.dir);
    assert.match(s.out, /^changed=true$/m);
  });

  test("the step no longer reads the commit before the push", () => {
    assert.doesNotMatch(step(DIFF).env + step(DIFF).run, /BEFORE|event\.before/);
  });
});
