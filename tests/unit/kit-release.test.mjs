// ARCH-5 / FR-049 AC-1: the install command in DEVELOPER-GUIDE.md resolves to the published kit, and the
// plugin installed from it runs doctor. The release job publishes with tools/build-kit/release.mjs.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { guideMarketplace, KIT_BRANCH, releaseKit } from "../../tools/build-kit/release.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const env = { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "ci", GIT_AUTHOR_EMAIL: "ci@example.test", GIT_COMMITTER_NAME: "ci", GIT_COMMITTER_EMAIL: "ci@example.test" };
const git = (args, cwd) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();

test("the guide's marketplace is the branch the release job publishes", () => {
  const m = guideMarketplace();
  assert.ok(m, "DEVELOPER-GUIDE.md has a marketplace add command");
  assert.equal(m.ref, KIT_BRANCH);
  const ci = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
  assert.match(ci, /tools\/build-kit\/release\.mjs/, "the release job runs the kit publisher");
  assert.match(ci, new RegExp(`git push[^\\n]*${KIT_BRANCH}`), "the release job pushes the kit branch");
});

test("installing from the published branch gives a plugin whose doctor runs", () => {
  // A scratch "origin" receives the release exactly as CI produces it.
  const origin = mkdtempSync(join(tmpdir(), "kit-origin-"));
  git(["init", "-q", "-b", "main", origin]);
  for (const k of Object.keys(env)) if (k.startsWith("GIT_")) process.env[k] = env[k];
  const r = releaseKit({ repo: origin });
  assert.equal(r.branch, KIT_BRANCH);
  assert.equal(releaseKit({ repo: origin }).changed, false, "deterministic: an unchanged kit is not re-committed");
  // "claude plugin marketplace add <url>#kit-release": clone that ref, read its marketplace.
  const { ref } = guideMarketplace();
  const clone = join(mkdtempSync(join(tmpdir(), "kit-clone-")), "m");
  git(["clone", "-q", "--branch", ref, `file://${origin}`, clone]);
  const market = JSON.parse(readFileSync(join(clone, ".claude-plugin/marketplace.json"), "utf8"));
  const p = market.plugins.find((x) => x.name === "vaiva-dev");
  assert.ok(p, "vaiva-dev listed");
  // "claude plugin install vaiva-dev@vaiva": copy the plugin source into an unrelated directory.
  const installed = join(mkdtempSync(join(tmpdir(), "kit-installed-")), "vaiva-dev");
  cpSync(join(clone, p.source), installed, { recursive: true });
  assert.ok(existsSync(join(installed, ".claude-plugin/plugin.json")));
  const d = spawnSync(process.execPath, [join(installed, "bin/vaiva-dev"), "doctor"], { encoding: "utf8", cwd: tmpdir(), env: { PATH: process.env.PATH, HOME: tmpdir(), VAIVA_CONTAINER_RUNTIME: "false" } });
  const out = JSON.parse(d.stdout);
  assert.ok(Array.isArray(out.checks) && out.checks.length >= 3, "doctor ran");
  assert.equal(out.kitVersion, p.version);
});
