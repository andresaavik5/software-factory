// terk-claude-plugin iteration 3 rework (approval.md items 2 and 3; ADR-F-005): only the release job on main can
// write the release refs (SEC-006), and a Claude Code bump without a Desktop check record cannot reach main
// (FR-009 AC-3/AC-4, NFR-001).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { desktopGateProblem, publishedClaudeCode } from "../../tools/build-plugin/release.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const tmp = (p) => realpathSync(mkdtempSync(join(tmpdir(), `${p}-`)));
const read = (f) => readFileSync(join(ROOT, f), "utf8");
const CURRENT = JSON.parse(read("vaiva.lock.json")).claudeCode;

describe("item 3 / ARCH-1: the Desktop check gate runs before a Claude Code bump reaches main", () => {
  /** A repository root with a Claude Code pin and, optionally, a Desktop check record for it. */
  function repo(cc, record) {
    const R = tmp("sf-gate");
    writeFileSync(join(R, "vaiva.lock.json"), JSON.stringify({ claudeCode: cc }));
    mkdirSync(join(R, "tools/build-plugin/desktop-checks"), { recursive: true });
    if (record) writeFileSync(join(R, `tools/build-plugin/desktop-checks/claude-code-${cc}.json`), JSON.stringify(record));
    return R;
  }
  const passed = (cc) => ({ claudeCode: cc, result: "passed", decision: "ABC", date: "2026-12-12" });

  test("a pin moved to a new minor or major line fails without a record for that line; with a passed record it passes", () => {
    assert.match(desktopGateProblem(repo("2.2.0"), "2.1.0"), /no passed Desktop check record for the 2\.2\.x line/);
    assert.match(desktopGateProblem(repo("3.1.0"), "2.1.0"), /3\.1\.x line/);
    assert.equal(desktopGateProblem(repo("2.2.0", passed("2.2.0")), "2.1.0"), null);
    assert.match(desktopGateProblem(repo("2.2.0", { ...passed("2.2.0"), result: "failed" }), "2.1.0"), /did not pass/);
  });
  test("an unchanged pin or a patch-level change in the same line needs no record (A-19, no manual step)", () => {
    assert.equal(desktopGateProblem(repo("2.1.0"), "2.1.0"), null);
    assert.equal(desktopGateProblem(repo("2.1.346"), "2.1.0"), null);
    assert.equal(desktopGateProblem(repo("2.1.0"), "2.1.5-rc.1"), null);
  });
  test("before the first release the current line needs a record", () => {
    assert.match(desktopGateProblem(repo("2.1.0"), null), /2\.1\.x line/);
  });
  test("the published version is read from the release tree's marketplace entry", () => {
    const files = { ".claude-plugin/marketplace.json": JSON.stringify({ plugins: [{ name: "software-factory", source: "./software-factory" }] }), "software-factory/scripts/claude-code-version": "2.1.0\n" };
    assert.equal(publishedClaudeCode((f) => files[f] ?? ""), "2.1.0");
    assert.equal(publishedClaudeCode(() => ""), null);
  });

  /** The CI step itself: desktop-gate.mjs against a checkout of the published release. */
  // platforms: what the published release declares (scripts/platforms, v4). By default it already supports
  // Windows, as after the first Windows release; "" models a release from before v4.
  function gate(publishedCC, platforms = "macos linux windows") {
    const D = tmp("sf-published");
    if (publishedCC) {
      mkdirSync(join(D, ".claude-plugin"));
      mkdirSync(join(D, "software-factory/scripts"), { recursive: true });
      writeFileSync(join(D, ".claude-plugin/marketplace.json"), JSON.stringify({ plugins: [{ name: "software-factory", source: "./software-factory" }] }));
      writeFileSync(join(D, "software-factory/scripts/claude-code-version"), `${publishedCC}\n`);
      if (platforms) writeFileSync(join(D, "software-factory/scripts/platforms"), `${platforms}\n`);
    }
    return spawnSync("node", [join(ROOT, "tools/build-plugin/desktop-gate.mjs"), "--published", D], { encoding: "utf8" });
  }
  test("the CI step passes on an unchanged pin and before the first release", () => {
    assert.equal(gate(CURRENT).status, 0);
    const first = gate(null);
    assert.equal(first.status, 0);
    assert.match(first.stdout, /no published release yet/);
  });
  test("the CI step fails on a pin in another minor line that has no record, and names the line", () => {
    const r = gate("0.0.1");
    const hasRecord = desktopGateProblem(ROOT, "0.0.1") === null;
    assert.equal(r.status, hasRecord ? 0 : 1, r.stdout + r.stderr);
    const line = CURRENT.split(/[.-]/).slice(0, 2).join("\\.");
    if (!hasRecord) assert.match(r.stdout, new RegExp(`no passed Desktop check record for the ${line}\\.x line`));
  });
  test("iteration 8 (v4, FR-009 AC-5): while the published release does not support Windows, the CI step needs a passed Windows record for the current line", () => {
    const r = gate(CURRENT, "");
    const hasWindowsRecord = desktopGateProblem(ROOT, CURRENT, []) === null;
    assert.equal(r.status, hasWindowsRecord ? 0 : 1, r.stdout + r.stderr);
    if (!hasWindowsRecord) assert.match(r.stdout, /Windows/);
  });
  test("the CI step passes on a patch-level change in the published line", () => {
    const [a, b] = CURRENT.split(/[.-]/);
    assert.equal(gate(`${a}.${b}.9999`).status, 0);
  });
  test("the checks job runs the gate, also on the branch Renovate tests before a branch auto-merge", () => {
    const ci = read(".github/workflows/ci.yml");
    assert.match(ci, /push: \{ branches: \[main, "renovate\/\*\*"\]/);
    assert.match(ci, /^\s+pull_request:/m);
    const checks = ci.slice(ci.indexOf("  checks:"), ci.indexOf("\n  workbench-acceptance:"));
    assert.match(checks, /node tools\/build-plugin\/desktop-gate\.mjs --published published-release/);
    assert.match(checks, /REF: plugin-release, DIR: published-release/);
  });
  test("iteration 4 item 2 (ARCH-5, CODE-3): only a missing plugin-release branch skips the comparison; any other error fails", () => {
    const ci = read(".github/workflows/ci.yml");
    const checks = ci.slice(ci.indexOf("  checks:"), ci.indexOf("\n  workbench-acceptance:"));
    assert.doesNotMatch(checks, /continue-on-error/);
    assert.match(checks, /git -c "[^"]+" ls-remote --exit-code --heads origin plugin-release/);
    assert.match(checks, /2\) echo "exists=false"/);
    assert.match(checks, /\*\) echo "::error::[^"]*"; exit 1 ;;/);
    assert.match(checks, /if: steps\.published\.outputs\.exists == 'true'\n\s+shell: bash\n\s+env: \{ TOKEN: [^\n]*REF: plugin-release/);
  });
  test("Renovate never auto-merges a Claude Code bump, labels it and batches it weekly", () => {
    const rules = JSON.parse(read("renovate.json")).packageRules;
    const i = rules.findIndex((r) => (r.matchDepNames ?? []).includes("@anthropic-ai/claude-code"));
    assert.ok(i >= 0, "a packageRule for @anthropic-ai/claude-code");
    const auto = rules.findIndex((r) => r.automerge === true);
    assert.ok(i > auto, "it comes after the generic auto-merge rule, so it wins");
    assert.equal(rules[i].automerge, false);
    assert.ok(rules[i].labels.includes("needs-desktop-check"));
    assert.match(rules[i].schedule.join(" "), /monday/);
  });
});

describe("item 2 / SEC-F-2: only the release job on main can write plugin-release and software-factory-v* tags", () => {
  test("the rulesets' only bypass actor is deploy keys, never the GitHub Actions integration", () => {
    for (const f of ["plugin-release-branch.json", "software-factory-tags.json"]) {
      const r = JSON.parse(read(`.github/rulesets/${f}`));
      assert.deepEqual(r.bypass_actors, [{ actor_id: null, actor_type: "DeployKey", bypass_mode: "always" }], f);
    }
  });
  test("the plugin-release job runs in the plugin-release environment, with a read-only workflow token, and pushes with the deploy key", () => {
    const ci = read(".github/workflows/ci.yml");
    const job = ci.slice(ci.indexOf("  plugin-release:"), ci.indexOf("\n  sandbox-smoke:"));
    assert.match(job, /^\s+environment: plugin-release$/m);
    assert.match(job, /\n {4}if: .*github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'/);
    assert.match(job, /contents: read/);
    assert.doesNotMatch(job, /contents: write/);
    assert.match(job, /secrets\.PLUGIN_RELEASE_DEPLOY_KEY/);
    assert.match(job, /StrictHostKeyChecking=yes/);
    assert.doesNotMatch(ci, /contents: write/, "no job in the workflow asks for a writing token");
  });

  /** check-rulesets.sh against a fake gh that serves canned API answers. */
  function check(over = {}) {
    const D = tmp("sf-gh");
    const rs = (f) => JSON.parse(read(`.github/rulesets/${f}`));
    const api = {
      "repos/o/r/rulesets": [{ id: 1 }, { id: 2 }],
      "repos/o/r/rulesets/1": rs("plugin-release-branch.json"),
      "repos/o/r/rulesets/2": rs("software-factory-tags.json"),
      "repos/o/r/environments/plugin-release": { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } },
      "repos/o/r/environments/plugin-release/deployment-branch-policies": { branch_policies: [{ name: "main", type: "branch" }] },
      "repos/o/r/environments/plugin-release/secrets": { secrets: [{ name: "PLUGIN_RELEASE_DEPLOY_KEY" }] },
      "repos/o/r/actions/secrets": { secrets: [] },
      "repos/o/r/keys": [{ title: "plugin-release", read_only: false }, { title: "mirror", read_only: true }],
      ...over,
    };
    for (const [k, v] of Object.entries(api)) writeFileSync(join(D, `${k.replace(/\//g, "_")}.json`), JSON.stringify(v));
    const bin = join(D, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "gh"), `#!/usr/bin/env bash
[[ "$1" == repo ]] && { echo o/r; exit 0; }
p="$2"; shift 2; q=.
while [[ $# -gt 0 ]]; do case "$1" in -q) q="$2"; shift 2 ;; *) shift ;; esac; done
f="${D}/$(tr / _ <<<"$p").json"
[[ -f "$f" ]] || { echo "HTTP 404" >&2; exit 1; }
jq -r "$q" "$f"
`);
    chmodSync(join(bin, "gh"), 0o755);
    return spawnSync("bash", [join(ROOT, "tools/build-plugin/check-rulesets.sh"), "o/r"], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  }
  test("check-rulesets.sh passes when the rulesets, the environment, its secret and the one deploy key are in place", () => {
    const r = check();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.stdout.match(/^ok:/gm).length, 5);
  });
  test("check-rulesets.sh fails when a ruleset still lets the GitHub Actions integration bypass", () => {
    const old = { ...JSON.parse(read(".github/rulesets/software-factory-tags.json")), bypass_actors: [{ actor_id: 15368, actor_type: "Integration", bypass_mode: "always" }] };
    const r = check({ "repos/o/r/rulesets/2": old });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /software-factory-v\* tags/);
  });
  test("check-rulesets.sh fails when the environment may deploy from other branches", () => {
    assert.equal(check({ "repos/o/r/environments/plugin-release": { deployment_branch_policy: null } }).status, 1);
    assert.equal(check({ "repos/o/r/environments/plugin-release/deployment-branch-policies": { branch_policies: [{ name: "main" }, { name: "*" }] } }).status, 1);
  });
  test("check-rulesets.sh fails when the deploy key is a repository secret, or a second deploy key can write", () => {
    assert.equal(check({ "repos/o/r/actions/secrets": { secrets: [{ name: "PLUGIN_RELEASE_DEPLOY_KEY" }] } }).status, 1);
    assert.equal(check({ "repos/o/r/keys": [{ title: "plugin-release", read_only: false }, { title: "other", read_only: false }] }).status, 1);
  });
});
