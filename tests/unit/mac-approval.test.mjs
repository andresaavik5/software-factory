// terk-claude-plugin requirements v10, FR-022 (ADR-F-007): the parts of the approved release that the locked tests do
// not cover. 1. mac-approval-offer looks at every attempt of the run. 2. release.mjs records a later pass of the Apple
// silicon check when nothing is republished, and refuses an approval for a commit older than the last release.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { UNTESTED } from "../../tools/build-plugin/release.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const CI = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
const tmp = (p) => realpathSync(mkdtempSync(join(tmpdir(), `${p}-`)));
const ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env: ENV }).trim();

/** The run: block of the step with this id, as bash sees it. */
function runOf(id) {
  const lines = CI.split("\n");
  let i = lines.indexOf(`        id: ${id}`);
  while (lines[i] !== "        run: |") i++;
  const out = [];
  for (i++; i < lines.length && (lines[i] === "" || lines[i].startsWith("          ")); i++) out.push(lines[i].slice(10));
  return out.join("\n");
}

describe("mac-approval-offer: only a check that never got a machine can be approved (FR-022 AC-3, AC-4)", () => {
  const none = { name: "scanner-install-macos", status: "completed", conclusion: "cancelled", runner_id: 0, runner_name: "", steps: [] };
  const ran = { ...none, conclusion: "failure", runner_id: 21, runner_name: "GitHub Actions 21", steps: [{ name: "Set up job" }] };
  const reviewer = { protection_rules: [{ type: "required_reviewers", reviewers: [{ type: "User", reviewer: { login: "acme" } }] }] };

  /** Runs the step with a fake gh: `now` are this attempt's jobs, `all` those of every attempt. */
  function offer(now, all, environment = reviewer) {
    const d = tmp("sf-offer");
    for (const [f, v] of Object.entries({ now: { jobs: now }, all: { jobs: all }, environment })) writeFileSync(join(d, f), JSON.stringify(v));
    writeFileSync(join(d, "gh"), `#!/bin/bash\ncase "$*" in *filter=all*) f=all;; */jobs*) f=now;; *) f=environment;; esac\nwhile [ "$1" != -q ]; do shift; done\njq -rc "$2" "${d}/$f"\n`);
    chmodSync(join(d, "gh"), 0o755);
    writeFileSync(join(d, "out"), "");
    const r = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", runOf("confirm")], {
      encoding: "utf8",
      env: { PATH: `${d}:${process.env.PATH}`, GITHUB_REPOSITORY: "acme/factory", GITHUB_RUN_ID: "42", GITHUB_OUTPUT: join(d, "out"), GITHUB_STEP_SUMMARY: join(d, "summary"), ENVIRONMENT: "release-without-mac-check", GH_TOKEN: "dummy" },
    });
    return { status: r.status, text: r.stdout + r.stderr, offered: readFileSync(join(d, "out"), "utf8").trim() === "no_machine=true" };
  }

  test("no machine in any attempt: the approval is offered", () => {
    for (const all of [[none], [none, none], [{ ...none, conclusion: "skipped" }, none]]) {
      const r = offer([none], all);
      assert.equal(r.status, 0, r.text);
      assert.ok(r.offered);
    }
  });
  test("the check really failed and its re-run then got no machine: no approval (orchestrator decision, case 1)", () => {
    for (const first of [ran, { ...ran, conclusion: "cancelled" }, { ...ran, conclusion: "cancelled", steps: [] }]) {
      const r = offer([none], [first, none]);
      assert.equal(r.status, 1);
      assert.ok(!r.offered);
      assert.match(r.text, /::error::.*got a machine in this run/);
    }
  });
  test("an answer without the runner fields confirms nothing", () => {
    const { runner_id: _, ...unknown } = none;
    assert.ok(!offer([unknown], [unknown]).offered);
  });
  test("a team as the only reviewer is not enough: its members cannot be checked", () => {
    const r = offer([none], [none], { protection_rules: [{ type: "required_reviewers", reviewers: [{ type: "Team", reviewer: { slug: "ops" } }] }] });
    assert.ok(!r.offered);
    assert.match(r.text, /no required reviewer/);
  });
});

describe("release.mjs --untested-apple-silicon (FR-022 AC-6)", () => {
  // The checks job runs the unit tests before it installs the scanners, so the fixture builds get a stub gitleaks. These
  // tests are about the release commits; the real secret scan (SEC-004) is the job's own plugin build step.
  const stub = tmp("sf-stub");
  writeFileSync(join(stub, "gitleaks"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  /** A repository with a copy of this one's files (tracked and new), so its release.mjs builds from it. */
  function copy() {
    const R = tmp("sf-untested");
    for (const f of execFileSync("git", ["-C", ROOT, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" }).split("\0").filter(Boolean)) {
      mkdirSync(dirname(join(R, f)), { recursive: true });
      cpSync(join(ROOT, f), join(R, f));
    }
    git(R, "init", "-q", "-b", "main");
    git(R, "add", "-A");
    git(R, "commit", "-q", "-m", "base");
    return R;
  }
  const change = (R, f) => {
    appendFileSync(join(R, f), "\nFixture change.\n");
    git(R, "commit", "-qam", f);
  };
  const run = (R, ...args) => spawnSync(process.execPath, [join(R, "tools/build-plugin/release.mjs"), "--repo", R, ...args], { encoding: "utf8", env: { ...ENV, PATH: `${stub}:${process.env.PATH}` } });
  const release = (R, ...args) => {
    const r = run(R, ...args);
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const PACKAGED = ".claude/agents/code-reviewer.md";
  /** The commit scanner-changes compares with: its own command, taken from ci.yml. */
  const base = (R) => {
    git(R, "update-ref", "refs/remotes/origin/plugin-release", "refs/heads/plugin-release");
    const line = CI.split("\n").find((l) => l.includes("--invert-grep")).trim();
    return execFileSync("bash", ["-c", `${line}\nprintf %s "$base"`], { cwd: R, encoding: "utf8", env: ENV });
  };

  test("the check passes later on a push that publishes nothing: a commit with the same tree, no version and no tag, ends the due state (case 2)", () => {
    const R = copy();
    const tested = git(R, "rev-parse", "HEAD");
    release(R);
    change(R, PACKAGED);
    const approved = release(R, "--untested-apple-silicon", "42");
    assert.equal(base(R), tested, "an approved release is passed over");

    change(R, "docs/UPGRADES.md");
    const again = release(R, "--untested-apple-silicon", "43");
    assert.deepEqual([again.changed, again.recorded, again.commit], [false, undefined, approved.commit], "another approval records no pass");

    const tags = git(R, "tag");
    const pass = release(R);
    assert.deepEqual([pass.changed, pass.recorded, pass.tag, pass.version], [false, true, null, approved.version]);
    assert.equal(git(R, "rev-parse", `${pass.commit}^{tree}`), git(R, "rev-parse", `${approved.commit}^{tree}`));
    assert.equal(git(R, "rev-parse", `${pass.commit}^`), approved.commit);
    assert.equal(git(R, "tag"), tags);
    assert.ok(!git(R, "log", "-1", "--format=%B", pass.commit).includes(UNTESTED));
    assert.equal(base(R), git(R, "rev-parse", "HEAD"));

    const idle = release(R);
    assert.deepEqual([idle.changed, idle.recorded, idle.commit], [false, undefined, pass.commit], "recorded once");
  });

  test("an approval for a commit older than the last release publishes nothing", () => {
    const R = copy();
    release(R);
    change(R, PACKAGED);
    const old = git(R, "rev-parse", "HEAD");
    change(R, PACKAGED);
    const newest = release(R);
    git(R, "checkout", "-q", "--detach", old);
    const r = run(R, "--untested-apple-silicon", "42");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /nothing published.*approve the newest run on main/);
    assert.equal(git(R, "rev-parse", "plugin-release"), newest.commit);
  });

  test("the flag needs a run ID, and ci.yml greps for the text that release.mjs writes", () => {
    for (const args of [["--untested-apple-silicon"], ["--untested-apple-silicon", "--sign"]]) {
      const r = run(ROOT, "--branch", "no-such-branch", ...args);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /needs the ID of the factory-ci run/);
    }
    assert.ok(CI.includes(`--grep='${UNTESTED}'`));
  });
});
