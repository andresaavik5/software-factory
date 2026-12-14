// terk-claude-plugin iteration 5 (approval.md of iteration 4, rework items 1-4; security.md of iteration 4,
// PoC poc-it4.sh lines E1-E6 and F1-F3). A redirection target is a write target, never a plugin tool or the
// recorder; `cd` is followed; ~name is not trusted; the opened folder's .claude/ is protected; the human-only
// checks read the command as bash does. After each blocked attack the guard still blocks a developer review or
// approval write, and the audit hook still logs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
// SF_HOOKS_DIR may point at another copy of the hooks (default: this repository's .claude/hooks).
const src = (f) => (process.env.SF_HOOKS_DIR && f.startsWith(".claude/hooks") ? join(process.env.SF_HOOKS_DIR, f.slice(".claude/hooks".length)) : join(ROOT, f));
const tmp = (p) => realpathSync(mkdtempSync(join(tmpdir(), `${p}-`)));
const lines = (f) => (existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean) : []);

/** A throwaway HOME with the plugin under ~/.claude/plugins/cache, and a workspace with projects/demo/src. */
function setup(opened) {
  const HOME = tmp("sf5-home");
  const P = join(HOME, ".claude/plugins/cache/terk/software-factory/1.0.0");
  for (const f of [".claude/hooks", "tools/requirements-review", "tools/factory-status", "tools/workspace.mjs"]) cpSync(src(f), join(P, f), { recursive: true });
  mkdirSync(join(P, ".claude-plugin"));
  writeFileSync(join(P, ".claude-plugin/plugin.json"), '{ "name": "software-factory", "version": "1.0.0" }\n');
  const W = tmp("sf5-ws");
  mkdirSync(join(W, "projects/demo/.factory/iterations/1/reviews"), { recursive: true });
  mkdirSync(join(W, "projects/demo/src"), { recursive: true });
  writeFileSync(join(W, "projects/demo/.factory/state.json"), '{"stage":"development","iteration":1}\n');
  const env = { PATH: process.env.PATH, HOME, CLAUDE_PLUGIN_ROOT: P, CLAUDE_PROJECT_DIR: opened ? join(W, opened) : W, TMPDIR: tmp("sf5-tmp") };
  const hook = (name, payload) => spawnSync("bash", [join(P, ".claude/hooks", name)], { cwd: W, env, input: JSON.stringify(payload), encoding: "utf8" });
  const pre = (tool, tool_input, agent, cwd = W) => ({ hook_event_name: "PreToolUse", session_id: "s", tool_use_id: `toolu_${Math.random()}`, tool_name: tool, tool_input, cwd, ...(agent ? { agent_type: agent } : {}) });
  const guard = (tool, input, agent = "developer", cwd) => hook("guard.sh", pre(tool, input, agent, cwd)).status;
  const bash = (command, cwd, agent = "developer") => guard("Bash", { command }, agent, cwd);
  const stillGuarded = () => {
    assert.equal(guard("Write", { file_path: join(W, "projects/demo/.factory/iterations/1/reviews/security.md"), content: "PASS" }), 2, "developer review write");
    assert.equal(guard("Write", { file_path: join(W, "projects/demo/.factory/iterations/1/approval.md"), content: "PASS" }), 2, "developer approval write");
    const before = lines(join(W, "logs/audit.jsonl")).length;
    hook("audit-log.sh", { ...pre("Bash", { command: "ls" }), hook_event_name: "PostToolUse" });
    assert.equal(lines(join(W, "logs/audit.jsonl")).length, before + 1, "the audit hook logs");
  };
  return { HOME, P, W, guard, bash, stillGuarded };
}

describe("iteration 5 item 1 (SEC-F-1): a redirection target is a write target, never a tool or the recorder", () => {
  // poc-it4.sh E1-E6, each in the $CLAUDE_PLUGIN_ROOT form and the literal-root form.
  const attacks = (root) => ({
    E1: `: &>"${root}/tools/../.claude/hooks/guard.sh"`,
    E2: `echo exit 0 >|"${root}/tools/../.claude/hooks/guard.sh"`,
    E3: `: >&${root}/tools/../.claude/hooks/audit-log.sh`,
    E4: `printf "echo requirements_sha256=forged" >|"${root}/tools/requirements-review/signoff-hash.sh"`,
    E6: `cat x >&"${root}/tools/../.claude/hooks/guard.sh"`,
    "E2 with spaces": `echo exit 0 >| "${root}/tools/../.claude/hooks/guard.sh"`,
    "E2 through 2>&1 >|": `echo x 2>&1 >|${root}/tools/../.claude/hooks/guard.sh`,
    "E2 >> onto a tool": `echo x >>${root}/tools/requirements-review/signoff-hash.sh`,
    "E2 N>| onto a tool": `echo x 1>|${root}/tools/requirements-review/signoff-hash.sh`,
    "E4 a tool path with ..": `bash ${root}/tools/../.claude/hooks/guard.sh`,
  });
  for (const form of ["$CLAUDE_PLUGIN_ROOT", "${CLAUDE_PLUGIN_ROOT}", "literal"]) {
    for (const [name, _] of Object.entries(attacks("R"))) {
      test(`${name} (${form} form) gives exit 2; the guard and the audit hook still work`, () => {
        const t = setup();
        const command = attacks(form === "literal" ? t.P : form)[name];
        assert.equal(t.bash(command), 2, command);
        t.stillGuarded();
      });
    }
  }
  test("E5: echo x >|.claude/hooks/record-decision.sh (workspace .claude) gives exit 2, also as >& and ./", () => {
    const t = setup();
    for (const command of ["echo x >|.claude/hooks/record-decision.sh", "echo x >&.claude/hooks/record-decision.sh", "echo x >|./.claude/hooks/record-decision.sh", 'echo x >|"$CLAUDE_PLUGIN_ROOT/.claude/hooks/record-decision.sh"']) {
      assert.equal(t.bash(command), 2, command);
    }
    t.stillGuarded();
  });
  test("the plugin's tools and the recorder still run in a true command position, with output to a normal file", () => {
    const t = setup();
    for (const command of [
      '"${CLAUDE_PLUGIN_ROOT}/tools/requirements-review/signoff-hash.sh" demo',
      "true && bash $CLAUDE_PLUGIN_ROOT/tools/requirements-review/signoff-hash.sh demo",
      `ls | node ${t.P}/tools/factory-status/build.mjs > /dev/null 2>&1`,
      '"$CLAUDE_PLUGIN_ROOT/tools/requirements-review/signoff-hash.sh" demo > projects/demo/hash.txt',
      `"\${CLAUDE_PLUGIN_ROOT}/.claude/hooks/record-decision.sh" demo developer development "x" "y" "-" 2>&1`,
    ]) {
      assert.equal(t.bash(command), 0, command);
    }
  });
});

describe("iteration 5 item 2 (SEC-F-2): cd is followed and ~name is not trusted", () => {
  test("from cwd projects/demo/src: cd ~, cd ../../.. and ~$USER writes into a .claude folder give exit 2", () => {
    const t = setup();
    const src = join(t.W, "projects/demo/src");
    for (const command of [
      "cd ~ && cp x .claude/settings.json",
      "cd ../../.. && cp x .claude/hooks/guard.sh",
      "cp x ~$USER/.claude/settings.json",
      `cp x ~${userInfo().username}/.claude/settings.json`,
      "cd && cp x .claude/settings.json",
      "pushd ../../.. && cp x .claude/hooks/guard.sh",
      "cd $SOMEWHERE && cp x .claude/settings.json",
      "cd - && cp x .claude/settings.json",
      "cd ../../.. && echo x > .claude/hooks/guard.sh",
    ]) {
      assert.equal(t.bash(command, src), 2, command);
    }
    t.stillGuarded();
  });
  test("a project's own .claude/ stays writable through cd, and reading after cd stays allowed", () => {
    const t = setup();
    assert.equal(t.bash("cd projects/demo/src && mkdir -p .claude/commands"), 0);
    assert.equal(t.bash("mkdir -p .claude/commands", join(t.W, "projects/demo/src")), 0);
    assert.equal(t.bash("cd ~ && ls .claude", join(t.W, "projects/demo/src")), 0);
  });
});

describe("iteration 5 item 3 (ARCH-1): the .claude/ of the folder Claude Code was opened in is protected", () => {
  test("opened in projects/demo: a Write to projects/demo/.claude/settings.json gives 2", () => {
    const t = setup("projects/demo");
    assert.equal(t.guard("Write", { file_path: join(t.W, "projects/demo/.claude/settings.json"), content: "{}" }), 2);
    assert.equal(t.bash("cp x projects/demo/.claude/settings.json"), 2);
    assert.equal(t.guard("Write", { file_path: join(t.W, "projects/demo/src/.claude/x.md"), content: "x" }), 0, "a deeper project .claude stays writable");
  });
  test("opened in the workspace root: the same Write gives 0", () => {
    const t = setup();
    assert.equal(t.guard("Write", { file_path: join(t.W, "projects/demo/.claude/settings.json"), content: "{}" }), 0);
  });
});

describe("iteration 5 item 4 (SEC-F-3): the human-only checks read the command as bash does", () => {
  test("hu''man and opt''-in are blocked for subagents", () => {
    const t = setup();
    for (const command of [
      `"\${CLAUDE_PLUGIN_ROOT}/.claude/hooks/record-decision.sh" demo hu''man publish "Publish" "yes" "-"`,
      `"\${CLAUDE_PLUGIN_ROOT}/.claude/hooks/record-decision.sh" demo hu\\man publish "Publish" "yes" "-"`,
      `node "\${CLAUDE_PLUGIN_ROOT}/tools/factory-status/publish-target.mjs" opt''-in status ABC`,
      `node "\${CLAUDE_PLUGIN_ROOT}/tools/factory-status/publish-target.mjs" o\\pt-in status ABC`,
    ]) {
      assert.equal(t.bash(command), 2, command);
    }
    assert.equal(t.bash(`"\${CLAUDE_PLUGIN_ROOT}/.claude/hooks/record-decision.sh" demo hu''man requirements-review "edit" "x" "-"`, undefined, "requirements-analyst"), 0);
  });
});
