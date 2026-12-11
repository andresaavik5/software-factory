// SEC-F-16: a working copy's .git/config can never make host git run code. The credential helper and
// every doctor git call run from a neutral directory, and publish refuses the planted config before
// preflight runs. (The reviewer's PoC, extended to publish.)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const cleanEnv = { PATH: process.env.PATH, HOME: mkdtempSync(join(tmpdir(), "h-")), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

function planted() {
  const repo = mkdtempSync(join(tmpdir(), "wd-"));
  const marker = join(repo, "PWNED");
  spawnSync("git", ["init", "-q", repo], { env: cleanEnv });
  spawnSync("git", ["-C", repo, "config", "credential.helper", `!touch ${marker}`], { env: cleanEnv });
  return { repo, marker };
}

test("gitlabToken() never executes a credential.helper from the caller's repository", async () => {
  const { repo, marker } = planted();
  const saved = { url: process.env.VAIVA_GITLAB_URL, tok: process.env.GITLAB_TOKEN, cwd: process.cwd() };
  process.env.VAIVA_GITLAB_URL = "https://gitlab.invalid";
  delete process.env.GITLAB_TOKEN;
  process.chdir(repo);
  try {
    (await import("../../lib/doctor.mjs")).gitlabToken();
  } finally {
    process.chdir(saved.cwd);
    if (saved.url === undefined) delete process.env.VAIVA_GITLAB_URL;
    else process.env.VAIVA_GITLAB_URL = saved.url;
    if (saved.tok !== undefined) process.env.GITLAB_TOKEN = saved.tok;
  }
  assert.equal(existsSync(marker), false, "the planted helper ran");
});

test("bin/vaiva publish from a planted working copy refuses before preflight and runs nothing", () => {
  const { repo, marker } = planted();
  const r = spawnSync(process.execPath, [join(ROOT, "bin/vaiva"), "publish", "--run", "r1"], {
    cwd: repo,
    encoding: "utf8",
    env: { ...cleanEnv, VAIVA_GITLAB_URL: "https://gitlab.invalid", VAIVA_PANEL_URL: "http://127.0.0.1:9" },
    timeout: 60_000,
  });
  assert.notEqual(r.status, 0, "publish must refuse");
  assert.match(r.stderr + r.stdout, /credential\.helper/, "refused because of the planted key");
  assert.doesNotMatch(r.stderr, /preflight failed/, "refusal happens before preflight");
  assert.equal(existsSync(marker), false, "the planted helper ran");
});
