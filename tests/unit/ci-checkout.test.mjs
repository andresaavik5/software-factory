// terk-claude-plugin iteration 6 (CI fix): this repository uses SHA-256 objects, and actions/checkout fails on it
// ("couldn't find remote ref <64-hex sha>"). Every checkout in ci.yml is one plain-git step that reads the object
// format from the remote, fetches into FETCH_HEAD and never persists the token. These tests run that exact step,
// taken from ci.yml, against local SHA-1 and SHA-256 repositories.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const CI = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
const tmp = (p) => realpathSync(mkdtempSync(join(tmpdir(), `${p}-`)));
const GIT_ENV = { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env: { ...process.env, ...GIT_ENV } }).trim();

/** Every checkout step in ci.yml: its name, its `env: { … }` line and its run block. */
function checkoutSteps() {
  const lines = CI.split("\n");
  const steps = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^ {6}- name: (Check out .*|Published plugin release .*)$/);
    if (!m) continue;
    let j = i + 1;
    let env = "";
    while (!/^ {8}run: \|$/.test(lines[j])) {
      if (/^ {8}env: /.test(lines[j])) env = lines[j].trim();
      j++;
    }
    const run = [];
    for (j++; j < lines.length && /^ {10}/.test(lines[j]); j++) run.push(lines[j].slice(10));
    steps.push({ name: m[1], env, run: `${run.join("\n")}\n` });
  }
  return steps;
}

/** A bare "remote" at <server>/<owner>/<name>.git with two commits on main and a tag. */
function remote(server, name, format) {
  const src = tmp("sf-src");
  git(src, "init", "-q", `--object-format=${format}`, "-b", "main");
  writeFileSync(join(src, "a.txt"), "one\n");
  git(src, "add", "a.txt");
  git(src, "commit", "-q", "-m", "one");
  git(src, "tag", "v1");
  writeFileSync(join(src, "a.txt"), "two\n");
  git(src, "commit", "-q", "-am", "two");
  git(src, "branch", "plugin-release", "HEAD~1");
  const bare = join(server, `${name}.git`);
  mkdirSync(dirname(bare), { recursive: true });
  execFileSync("git", ["clone", "-q", "--bare", "--no-local", src, bare], { env: { ...process.env, ...GIT_ENV } });
  return { bare, head: git(bare, "rev-parse", "main"), first: git(bare, "rev-parse", "main~1") };
}

/** Runs the ci.yml checkout step in a fresh workspace. */
function runStep(env) {
  const ws = tmp("sf-ws");
  const r = spawnSync("bash", ["-c", checkoutSteps()[0].run], { cwd: ws, encoding: "utf8", env: { ...process.env, ...GIT_ENV, TOKEN: "dummy-token", FULL: "", DIR: ".", ...env } });
  return { ...r, ws, dir: join(ws, env.DIR ?? ".") };
}

describe("CI checkouts work on SHA-256 repositories (iteration 6)", () => {
  test("no job uses actions/checkout, and every checkout step runs the same script", () => {
    assert.doesNotMatch(CI, /actions\/checkout@/);
    const steps = checkoutSteps();
    // v7: +1 for scanner-install-macos-intel (terk-claude-plugin FR-017 AC-14). v11: +1 for release-rehearsal (FR-023).
    assert.equal(steps.length, 17, steps.map((s) => s.name).join("\n"));
    for (const s of steps) assert.equal(s.run, steps[0].run, `${s.name} runs the shared checkout script`);
    for (const s of steps) assert.match(s.env, /^env: \{ TOKEN: "\$\{\{ github\.token \}\}", REPO: [^,]+, REF: [^,]+, DIR: [^,]+, FULL: "1?" \}$/, s.name);
  });

  test("the token is never written to .git/config, and steps that push pass the bot token for that step only", () => {
    const run = checkoutSteps()[0].run;
    assert.doesNotMatch(run, /git config|git -c|persist/);
    assert.match(run, /export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=/);
    assert.doesNotMatch(CI, /git config [^\n]*extraheader/);
    for (const job of ["lock-writeback", "tag-patch", "release"]) {
      const start = CI.indexOf(`\n  ${job}:\n`);
      const body = CI.slice(start, CI.indexOf("\n\n  ", start + 1));
      assert.match(body, /BOT_TOKEN: "\$\{\{ secrets\.FACTORY_BOT_TOKEN \}\}"/, job);
      assert.match(body, /export GIT_CONFIG_COUNT=1/, job);
    }
  });

  test("this repository's commit (SHA-256, shallow) is checked out detached, with nothing secret in .git/config", () => {
    const server = tmp("sf-server");
    const { head } = remote(server, "o/factory", "sha256");
    const r = runStep({ GITHUB_SERVER_URL: `file://${server}`, REPO: "o/factory", REF: head });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(git(r.dir, "rev-parse", "--show-object-format"), "sha256");
    assert.equal(git(r.dir, "rev-parse", "HEAD"), head);
    assert.equal(readFileSync(join(r.dir, "a.txt"), "utf8"), "two\n");
    assert.equal(git(r.dir, "rev-parse", "--is-shallow-repository"), "true");
    assert.doesNotMatch(readFileSync(join(r.dir, ".git/config"), "utf8"), /extraheader|dummy-token|AUTHORIZATION/i);
    const b64 = Buffer.from("x-access-token:dummy-token").toString("base64");
    assert.doesNotMatch(r.stdout + r.stderr, new RegExp(`dummy-token|${b64}`), "the step prints nothing that holds the token");
  });

  test("FULL fetches the whole history, branches and tags (release jobs, gitleaks)", () => {
    const server = tmp("sf-server");
    const { head, first } = remote(server, "o/factory", "sha256");
    const r = runStep({ GITHUB_SERVER_URL: `file://${server}`, REPO: "o/factory", REF: head, FULL: "1" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(git(r.dir, "rev-parse", "--is-shallow-repository"), "false");
    assert.equal(git(r.dir, "rev-parse", "HEAD~1"), first);
    assert.equal(git(r.dir, "tag", "--list"), "v1");
    assert.equal(git(r.dir, "rev-parse", "refs/remotes/origin/plugin-release"), first);
  });

  test("a branch name checks out that branch into a sub-folder (the published plugin-release)", () => {
    const server = tmp("sf-server");
    const { first } = remote(server, "o/factory", "sha256");
    const r = runStep({ GITHUB_SERVER_URL: `file://${server}`, REPO: "o/factory", REF: "plugin-release", DIR: "published-release" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(git(r.dir, "rev-parse", "HEAD"), first);
  });

  test("another repository in SHA-1 format (default branch via HEAD, or a branch) also works", () => {
    const server = tmp("sf-server");
    const { head } = remote(server, "o/panel", "sha1");
    for (const REF of ["HEAD", "main"]) {
      const r = runStep({ GITHUB_SERVER_URL: `file://${server}`, REPO: "o/panel", REF, DIR: "panel" });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.equal(git(r.dir, "rev-parse", "--show-object-format"), "sha1");
      assert.equal(git(r.dir, "rev-parse", "HEAD"), head);
    }
  });

  test("a missing repository or ref fails the step", () => {
    const server = tmp("sf-server");
    remote(server, "o/factory", "sha256");
    assert.notEqual(runStep({ GITHUB_SERVER_URL: `file://${server}`, REPO: "o/nothing", REF: "HEAD" }).status, 0);
    assert.notEqual(runStep({ GITHUB_SERVER_URL: `file://${server}`, REPO: "o/factory", REF: "no-such-branch" }).status, 0);
  });
});
