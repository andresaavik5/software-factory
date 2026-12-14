// SMB-SUP-5: the static scans are one definition (tools/security-scan/scanners.json) shared by the security
// review, the approval gate and CI, and a scan that did not really run can never pass for one that did.
// The scanners are replaced by small stubs on PATH, so these tests need neither network nor the real tools.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { CI_COPY_DIR, daysOf, loadConfig, releaseAgeFindings, scan, untriaged, verify } from "../../tools/security-scan/scan.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const { cfg } = loadConfig();
const V = Object.fromEntries(Object.entries(cfg.scanners).map(([k, v]) => [k, v.version]));

// One stub script serves every scanner; it decides by its own name, its arguments and the folder it scans.
// A folder holding canary.marker is the canary; STUB_MISS=<scanner> makes that scanner miss its canary.
const STUB = `#!/usr/bin/env node
const fs = require("fs"), path = require("path");
const name = path.basename(process.argv[1]), a = process.argv.slice(2), env = process.env;
const ver = env["STUB_VERSION_" + name.toUpperCase()];
const target = a.length && fs.existsSync(path.resolve(a[a.length - 1])) && fs.statSync(path.resolve(a[a.length - 1])).isDirectory() ? path.resolve(a[a.length - 1]) : process.cwd();
const canary = fs.existsSync(path.join(target, "app.js")) && fs.readFileSync(path.join(target, "app.js"), "utf8").includes("child_process");
const hit = canary ? env.STUB_MISS !== name : fs.existsSync(path.join(target, "src/bad.js"));
const files = () => fs.readdirSync(target, { recursive: true }).filter((f) => fs.statSync(path.join(target, f)).isFile());
if (a[0] === "--version" || a[0] === "version") { console.log(name === "trivy" ? "Version: " + (ver || "${V.trivy}") : (ver || ({ semgrep: "${V.semgrep}", gitleaks: "${V.gitleaks}", npm: "11.0.0" })[name])); process.exit(0); }
if (name === "semgrep") {
  console.log(JSON.stringify({ results: hit ? [{ check_id: "stub.rule", path: canary ? "app.js" : "src/bad.js", start: { line: 2 }, extra: { severity: "WARNING", message: "stub finding" } }] : [], errors: [], paths: { scanned: files() }, time: { rules: [{}, {}, {}] } }));
} else if (name === "gitleaks") {
  const rep = a[a.indexOf("--report-path") + 1];
  fs.writeFileSync(rep, JSON.stringify(a[0] === "dir" && hit && canary ? [{ RuleID: "github-pat", File: "config.js", StartLine: 1 }] : []));
} else if (name === "trivy") {
  console.log(JSON.stringify({ Results: hit && canary ? [{ Target: "package-lock.json", Vulnerabilities: [{ VulnerabilityID: "CVE-1", Severity: "HIGH", PkgName: "lodash", InstalledVersion: "4.17.15" }] }, { Target: "Dockerfile", Misconfigurations: [{ ID: "DS-1", Severity: "HIGH", Status: "FAIL" }] }, { Target: "config.js", Secrets: [{ RuleID: "github-pat", Severity: "CRITICAL", StartLine: 1 }] }] : [] }));
} else if (name === "npm") {
  console.log(JSON.stringify({ metadata: { vulnerabilities: { total: hit && canary ? 1 : 0 }, dependencies: { total: 3 } }, vulnerabilities: {} }));
}
`;

function stubBin(omit = []) {
  const d = mkdtempSync(join(tmpdir(), "scan-bin-"));
  for (const n of ["semgrep", "gitleaks", "trivy", "npm"]) {
    if (omit.includes(n)) continue;
    writeFileSync(join(d, n), STUB);
    chmodSync(join(d, n), 0o755);
  }
  return d;
}
function git(dir, ...args) { execFileSync("git", ["-C", dir, ...args], { stdio: "ignore" }); }
/** A factory project repository with one committed file, a lockfile and, optionally, CI's copy of the scan. */
function project({ ciCopy = true, bad = false } = {}) {
  const d = mkdtempSync(join(tmpdir(), "scan-repo-"));
  git(d, "init", "-q");
  mkdirSync(join(d, "src"));
  mkdirSync(join(d, ".factory"));
  writeFileSync(join(d, "src/ok.js"), "module.exports = 1;\n");
  if (bad) writeFileSync(join(d, "src/bad.js"), "eval(x);\n");
  writeFileSync(join(d, "package-lock.json"), "{}\n");
  writeFileSync(join(d, ".factory/state.json"), "{}\n");
  if (ciCopy) {
    mkdirSync(join(d, CI_COPY_DIR), { recursive: true });
    for (const f of ["scan.mjs", "scanners.json"]) cpSync(join(ROOT, "tools/security-scan", f), join(d, CI_COPY_DIR, f));
    mkdirSync(join(d, ".github/workflows"), { recursive: true });
    writeFileSync(join(d, ".github/workflows/ci.yml"), `jobs: { v: { steps: [ { run: "node ${CI_COPY_DIR}/scan.mjs . --out x" } ] } }\n`);
  }
  git(d, "add", "-A");
  git(d, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
  return d;
}
function withPath(bin, env, fn) {
  const saved = { ...process.env };
  // Only the stubs, node and the system tools: a real scanner installed elsewhere must not stand in for a stub.
  process.env.PATH = [bin, dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter);
  Object.assign(process.env, env);
  try { return fn(); } finally { for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); }
}
const out = () => mkdtempSync(join(tmpdir(), "scan-out-"));

test("a full run is complete, finds the planted issue in the code, and verifies", () => {
  const repo = project({ bad: true }), o = out();
  const m = withPath(stubBin(), {}, () => scan(repo, o));
  assert.equal(m.complete, true, m.problems.join("; "));
  for (const n of ["semgrep", "gitleaks", "trivy", "npm-audit"]) {
    assert.equal(m.scanners[n].status, "ran", n);
    assert.equal(m.scanners[n].canary, "detected", n);
  }
  assert.equal(m.findings.blocking, 1);
  const f = JSON.parse(readFileSync(join(o, "findings.json"), "utf8"));
  assert.equal(f[0].file, "src/bad.js");
  assert.match(f[0].id, /^SCAN-[0-9a-f]{8}$/);
  assert.equal(m.scanners.semgrep.coverage.files > 0, true);
  assert.ok(!f.some((x) => x.file.startsWith(".factory")), ".factory is never scanned");
  assert.equal(verify(o, repo).ok, true, verify(o, repo).problems.join("; "));
  assert.match(readFileSync(join(o, "SUMMARY.md"), "utf8"), /COMPLETE/);
});

test("an untracked, not ignored file is scanned too", () => {
  const repo = project(), o = out();
  writeFileSync(join(repo, "src/bad.js"), "eval(x);\n");
  const m = withPath(stubBin(), {}, () => scan(repo, o));
  assert.equal(m.findings.blocking, 1);
});

test("a missing scanner makes the run incomplete, and verify refuses it", () => {
  const repo = project(), o = out();
  const m = withPath(stubBin(["trivy"]), {}, () => scan(repo, o));
  assert.equal(m.complete, false);
  assert.equal(m.scanners.trivy.status, "missing");
  const v = verify(o, repo);
  assert.equal(v.ok, false);
  assert.ok(v.problems.some((p) => /trivy: status missing/.test(p)));
});

test("a scanner at another version than the pin does not count", () => {
  const repo = project(), o = out();
  const m = withPath(stubBin(), { STUB_VERSION_SEMGREP: "1.0.0" }, () => scan(repo, o));
  assert.equal(m.complete, false);
  assert.equal(m.scanners.semgrep.status, "wrong_version");
});

for (const n of ["semgrep", "gitleaks", "trivy", "npm"]) {
  test(`${n} missing its planted canary makes the run incomplete`, () => {
    const repo = project(), o = out();
    const m = withPath(stubBin(), { STUB_MISS: n }, () => scan(repo, o));
    assert.equal(m.complete, false);
    assert.equal(m.scanners[n === "npm" ? "npm-audit" : n].canary, "missed");
  });
}

test("verify catches changed outputs and code changed since the scan", () => {
  const repo = project(), o = out();
  withPath(stubBin(), {}, () => scan(repo, o));
  writeFileSync(join(repo, "src/ok.js"), "module.exports = 2;\n");
  assert.ok(verify(o, repo).problems.some((p) => /code changed since the scan/.test(p)));
  writeFileSync(join(o, "raw/semgrep.json"), "{}");
  assert.ok(verify(o).problems.some((p) => /semgrep: raw output was changed/.test(p)));
  writeFileSync(join(o, "findings.json"), '[{"id":"SCAN-00000000"}]\n');
  assert.ok(verify(o).problems.some((p) => /findings\.json/.test(p)));
  rmSync(join(o, "manifest.json"));
  assert.match(verify(o).problems[0], /the scan did not run/);
});

test("a project whose CI does not run the same scan gets blocking findings", () => {
  const bin = stubBin();
  const repo = project({ ciCopy: false }), o = out();
  withPath(bin, {}, () => scan(repo, o));
  const rules = JSON.parse(readFileSync(join(o, "findings.json"), "utf8")).filter((f) => f.tool === "factory").map((f) => f.rule).sort();
  assert.deepEqual(rules, ["ci-scan-copy-missing", "ci-scan-copy-missing", "ci-scan-not-called"]);

  const drift = project(), o2 = out();
  writeFileSync(join(drift, CI_COPY_DIR, "scanners.json"), '{"scanners":{}}\n');
  withPath(bin, {}, () => scan(drift, o2));
  const f2 = JSON.parse(readFileSync(join(o2, "findings.json"), "utf8")).filter((f) => f.tool === "factory");
  assert.deepEqual(f2.map((f) => f.rule), ["ci-scan-copy-drift"]);
  assert.equal(f2[0].blocking, true);
});

test("check-triage lists every finding ID the report does not mention", () => {
  const repo = project({ bad: true }), o = out();
  withPath(stubBin(), {}, () => scan(repo, o));
  const [id] = JSON.parse(readFileSync(join(o, "findings.json"), "utf8")).map((f) => f.id);
  const rep = join(o, "report.md");
  writeFileSync(rep, "# security review\n");
  assert.deepEqual(untriaged(o, rep), [id]);
  writeFileSync(rep, `| ${id} | false positive | reason |\n`);
  assert.deepEqual(untriaged(o, rep), []);
});

// ---------- One definition everywhere ----------
test("the project template carries an unchanged copy of the scan and its CI runs it", () => {
  for (const f of ["scan.mjs", "scanners.json"])
    assert.equal(readFileSync(join(ROOT, "templates/project", CI_COPY_DIR, f), "utf8"), readFileSync(join(ROOT, "tools/security-scan", f), "utf8"), f);
  const ci = readFileSync(join(ROOT, "templates/project/.github/workflows/ci.yml"), "utf8");
  assert.match(ci, /node \.github\/security-scan\/scan\.mjs \./);
  assert.match(ci, /image-scan:[\s\S]*pull_request[\s\S]*trivy" image/, "the image is scanned on pull requests, before the merge");
});

test("no workflow runs a scanner with rules or versions of its own", () => {
  for (const f of [".github/workflows/ci.yml", "templates/project/.github/workflows/ci.yml"]) {
    const ci = readFileSync(join(ROOT, f), "utf8");
    assert.doesNotMatch(ci, /semgrep(==[0-9.]+)?\s+scan|--config\s+(auto|p\/)/, `${f}: semgrep runs only through scan.mjs`);
    assert.doesNotMatch(ci, /gitleaks\/gitleaks-action|trivy-action[\s\S]{0,80}scan-type:\s*fs/, `${f}: gitleaks and the trivy fs scan run only through scan.mjs`);
  }
  const factory = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
  assert.match(factory, /node tools\/security-scan\/scan\.mjs \./);
});

test("every other copy of the scanner pins equals scanners.json", () => {
  const lock = JSON.parse(readFileSync(join(ROOT, "vaiva.lock.json"), "utf8")).scanners;
  for (const n of ["semgrep", "gitleaks", "trivy"]) assert.equal(lock[n], V[n], `vaiva.lock.json scanners.${n}`);
  // Iteration 10: CI has no scanner pins of its own; every job installs from scanners.json (ci-pinned-scanner.test.mjs).
  for (const f of [".github/workflows/ci.yml", "templates/project/.github/workflows/ci.yml"]) {
    const ci = readFileSync(join(ROOT, f), "utf8");
    assert.doesNotMatch(ci, /GITLEAKS_VERSION|TRIVY_VERSION|SEMGREP_VERSION/, `${f}: no scanner pin outside scanners.json`);
  }
  assert.ok(!cfg.scanners.semgrep.rulesets.includes("auto"), "--config auto needs metrics, which are off");
});

// ---------- SMB-DEP-8: 3-day release age (human decision 2026-12-13), not semgrep's 7 ----------
test("semgrep's 7-day release-age rules are off and the scan passes them to semgrep as excluded", () => {
  const ids = cfg.scanners.semgrep.excluded_rules.map((r) => r.id);
  assert.deepEqual(ids.sort(), ["package_managers.npm.npm-missing-minimum-release-age.npm-missing-minimum-release-age", "package_managers.renovate.renovate-missing-minimum-release-age.renovate-missing-minimum-release-age"]);
  assert.equal(cfg.min_release_age_days, 3);
  const repo = project(), o = out();
  const m = withPath(stubBin(), {}, () => scan(repo, o));
  for (const id of ids) assert.ok(m.scanners.semgrep.command.join(" ").includes(`--exclude-rule ${id}`), id);
  assert.match(readFileSync(join(o, "SUMMARY.md"), "utf8"), /semgrep rule off by factory policy/);
});

test("the release-age check enforces at least 3 days in .npmrc and Renovate", () => {
  assert.equal(daysOf("3 days"), 3);
  assert.equal(daysOf("72 hours"), 3);
  assert.equal(daysOf("1 week"), 7);
  assert.equal(daysOf(null), null);
  const d = mkdtempSync(join(tmpdir(), "age-"));
  const rules = () => releaseAgeFindings(d, cfg).map((f) => f.rule).sort();
  assert.deepEqual(rules(), [], "no package.json and no Renovate config: nothing to check");
  writeFileSync(join(d, "package.json"), "{}");
  writeFileSync(join(d, "renovate.json"), JSON.stringify({ minimumReleaseAge: "1 day" }));
  assert.deepEqual(rules(), ["release-age-npm", "release-age-renovate"]);
  writeFileSync(join(d, ".npmrc"), "save-exact=true\nmin-release-age=3\n");
  writeFileSync(join(d, "renovate.json"), JSON.stringify({ minimumReleaseAge: "3 days", packageRules: [{ automerge: true, minimumReleaseAge: null }] }));
  assert.deepEqual(rules(), ["release-age-renovate"], "an auto-merging rule may not lower it");
  writeFileSync(join(d, "renovate.json"), JSON.stringify({ minimumReleaseAge: "3 days", packageRules: [{ automerge: true, minimumReleaseAge: "3 days" }, { automerge: false, minimumReleaseAge: null }] }));
  assert.deepEqual(rules(), []);
  for (const f of releaseAgeFindings(d, cfg)) assert.equal(f.severity, "HIGH");
});

test("the project template meets the 3-day policy", () => {
  assert.deepEqual(releaseAgeFindings(join(ROOT, "templates/project"), cfg), []);
});
