// ADR-F-005: the plugin build's checks and the release version rules, as pure functions. The full build,
// release and install are covered by the terk-claude-plugin acceptance tests.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { applySubstitutions, barePaths, changelogFor, changelogVersion, interactiveUses, pluginRefs } from "../../tools/build-plugin/build.mjs";
import { baseVersion, bumpPatch, cmpSemver } from "../../tools/build-plugin/release.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const SUBS = JSON.parse(readFileSync(join(ROOT, "tools/build-plugin/substitutions.json"), "utf8"));

describe("documented substitutions", () => {
  test("repository paths become plugin or workspace paths, each token once", () => {
    const text = "Run `.claude/hooks/record-decision.sh x`, read `CLAUDE.md` and `standards/` and `templates/factory/ADR.template.md`.";
    assert.equal(
      applySubstitutions(text, SUBS),
      "Run `${CLAUDE_PLUGIN_ROOT}/.claude/hooks/record-decision.sh x`, read `${CLAUDE_PLUGIN_ROOT}/CLAUDE.md` and `${CLAUDE_PLUGIN_ROOT}/standards/` and `${CLAUDE_PLUGIN_ROOT}/templates/factory/ADR.template.md`.",
    );
    assert.equal(applySubstitutions("`tools/factory-status/artifact.json`", SUBS), "`${CLAUDE_PROJECT_DIR}/docs/factory-status-artifact.json`");
    assert.equal(applySubstitutions("the constitution: @CLAUDE.md", SUBS), "the constitution: @${CLAUDE_PLUGIN_ROOT}/CLAUDE.md");
  });
  test("every substitution is a single path token through CLAUDE_PLUGIN_ROOT or CLAUDE_PROJECT_DIR", () => {
    for (const s of SUBS) {
      assert.match(s.from, /^\S+$/);
      assert.match(s.to, /^\S*\$\{CLAUDE_(PLUGIN_ROOT|PROJECT_DIR)\}\S*$/);
    }
  });
});

describe("plugin text checks", () => {
  test("bare repository paths are found; plugin, workspace and project paths are not", () => {
    assert.deepEqual(barePaths("run `node tools/trace-extra/verify.mjs <name>`."), ["tools/trace-extra/verify.mjs"]);
    assert.deepEqual(barePaths("read `bin/vaiva` first"), ["bin/vaiva"]);
    assert.deepEqual(barePaths("`${CLAUDE_PLUGIN_ROOT}/tools/x.mjs`, projects/a/src/lib/x.ts, ~/.claude/projects, docs/a.html"), []);
  });
  test("${CLAUDE_PLUGIN_ROOT} references lose trailing punctuation", () => {
    assert.deepEqual(pluginRefs("see ${CLAUDE_PLUGIN_ROOT}/agents/*.md and $CLAUDE_PLUGIN_ROOT/tools/a.sh."), ["agents/", "tools/a.sh"]);
  });
  test("the claude CLI, terminal prompts and shell profiles are reported", () => {
    assert.deepEqual(interactiveUses('First run `claude -p "x"`'), ["calls the claude CLI"]);
    assert.deepEqual(interactiveUses('Run `read -p "Continue? " a`'), ["reads from a terminal"]);
    assert.deepEqual(interactiveUses("source ~/.bashrc"), ["relies on a shell profile"]);
    assert.deepEqual(interactiveUses("read -r -a words <<<\"$x\"; claude --version"), []);
  });
});

describe("versions", () => {
  test("changelogFor adds an entry on top only when the version is new", () => {
    const cl = "# Changelog\n\nIntro.\n\n## 1.0.0\n- First.\n";
    assert.equal(changelogFor(cl, "1.0.0"), cl);
    const next = changelogFor(cl, "1.0.1");
    assert.equal(changelogVersion(next), "1.0.1");
    assert.ok(next.startsWith("# Changelog\n\nIntro.\n\n## 1.0.1\n"));
    assert.ok(next.endsWith("## 1.0.0\n- First.\n"));
  });
  test("release versions only go up", () => {
    assert.equal(bumpPatch("1.2.3"), "1.2.4");
    assert.ok(cmpSemver("1.10.0", "1.9.9") > 0);
    assert.equal(baseVersion(null, "1.0.0"), "1.0.0");
    assert.equal(baseVersion("1.0.4", "1.0.0"), "1.0.4", "an older source version never lowers the published one");
    assert.equal(baseVersion("1.0.4", "1.1.0"), "1.1.0", "a maintainer bump wins");
  });
});

describe("guard in a clone (FR-006, SEC-002)", () => {
  const root = mkdtempSync(join(tmpdir(), "guard-ns-"));
  const proj = join(root, "projects/p");
  mkdirSync(join(proj, ".factory/requirements"), { recursive: true });
  writeFileSync(join(proj, ".factory/requirements/REQUIREMENTS.md"), "# R\n");
  const guard = (input) =>
    spawnSync("bash", [join(ROOT, ".claude/hooks/guard.sh")], { input, encoding: "utf8", env: { PATH: process.env.PATH, HOME: root, CLAUDE_PROJECT_DIR: root } }).status;
  const ev = (agent) => JSON.stringify({ tool_name: "Write", tool_input: { file_path: join(proj, "tests/acceptance/a.test.mjs"), content: "x" }, agent_type: agent });
  test("a namespaced agent_type gets the same decision as the plain name", () => {
    assert.equal(guard(ev("test-designer")), 2, "no sign-off: blocked");
    assert.equal(guard(ev("software-factory:test-designer")), 2);
    assert.equal(guard(ev("software-factory:developer")), 2);
  });
  test("input that is not a JSON object is blocked", () => {
    for (const bad of ["", "[]", '{"tool_name":']) assert.equal(guard(bad), 2, JSON.stringify(bad));
  });
});
