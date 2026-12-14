// terk-claude-plugin iteration 2 rework (approval.md items 1-3, 6-8; ADR-F-005): the plugin's hooks and tools
// in a plugin workspace. Runs against a minimal plugin root (the hook and tool files plus
// .claude-plugin/plugin.json) so it needs no gitleaks.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { assertSafeOut } from "../../tools/build-plugin/build.mjs";
import { desktopCheckProblem, minorLine } from "../../tools/build-plugin/release.mjs";
import { safeWriteFile } from "../../tools/workspace.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
// SF_HOOKS_DIR may point at another copy of the hooks (default: this repository's .claude/hooks).
const src = (f) => (process.env.SF_HOOKS_DIR && f.startsWith(".claude/hooks") ? join(process.env.SF_HOOKS_DIR, f.slice(".claude/hooks".length)) : join(ROOT, f));
const tmp = (p) => realpathSync(mkdtempSync(join(tmpdir(), `${p}-`)));

/** A plugin root with the shared files at their repository paths. */
function pluginRoot() {
  const P = tmp("sf-plugin");
  for (const f of [".claude/hooks", "tools/requirements-review", "tools/factory-status", "tools/workspace.mjs"]) cpSync(src(f), join(P, f), { recursive: true });
  mkdirSync(join(P, ".claude-plugin"));
  writeFileSync(join(P, ".claude-plugin/plugin.json"), '{ "name": "software-factory", "version": "1.0.0" }\n');
  return P;
}
const P = pluginRoot();

/** A workspace with projects/demo (state.json, one decision, REQUIREMENTS.md and a matching sign-off). */
function workspace() {
  const W = tmp("sf-ws");
  const F = join(W, "projects/demo/.factory");
  mkdirSync(join(F, "requirements"), { recursive: true });
  writeFileSync(join(F, "state.json"), '{"stage":"development","iteration":1}\n');
  writeFileSync(join(F, "requirements/REQUIREMENTS.md"), "# Requirements: demo\nStatus: SIGNED_OFF\n");
  const h = run("bash", [join(P, "tools/requirements-review/signoff-hash.sh"), "--dir", join(W, "projects/demo")], { W });
  const sha = h.stdout.match(/requirements_sha256=(\w+)/)[1];
  writeFileSync(join(F, "requirements/SIGNOFF.json"), JSON.stringify({ requirements_sha256: sha }));
  record(W, W, "first");
  return W;
}
function run(cmd, args, { W, cwd = W, input = "", env = {} } = {}) {
  const e = { PATH: process.env.PATH, HOME: tmp("sf-home"), CLAUDE_PLUGIN_ROOT: P, CLAUDE_PROJECT_DIR: W, ...env };
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  return spawnSync(cmd, args, { cwd, input, env: e, encoding: "utf8" });
}
const hook = (name, W, payload, opts = {}) => run("bash", [join(P, ".claude/hooks", name)], { W, input: typeof payload === "string" ? payload : JSON.stringify(payload), ...opts });
const ev = (tool, tool_input, agent, cwd) => ({ hook_event_name: "PreToolUse", session_id: "s", tool_name: tool, tool_input, cwd, ...(agent ? { agent_type: agent } : {}) });
const guard = (W, tool, input, agent, opts) => hook("guard.sh", W, ev(tool, input, agent, W), opts);
function record(W, cwd, decision, env = {}) {
  return run(join(P, ".claude/hooks/record-decision.sh"), ["demo", "developer", "development", decision, "why", "-"], { W, cwd, env });
}
const lines = (f) => readFileSync(f, "utf8").trim().split("\n");

describe("item 1 / SEC-F-1: no write through a link or outside the workspace", () => {
  test("a symlinked logs/audit.jsonl leaves its target unchanged", () => {
    const W = workspace();
    const target = join(tmp("sf-outside"), "zshrc");
    writeFileSync(target, "original\n");
    mkdirSync(join(W, "logs"));
    symlinkSync(target, join(W, "logs/audit.jsonl"));
    const r = hook("audit-log.sh", W, { ...ev("Bash", { command: "ls" }), hook_event_name: "PostToolUse" });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
    assert.equal(readFileSync(target, "utf8"), "original\n");
  });

  test("a symlinked logs folder leaves its target folder empty", () => {
    const W = workspace();
    const out = tmp("sf-outside");
    symlinkSync(out, join(W, "logs"));
    hook("audit-log.sh", W, { ...ev("Bash", { command: "ls" }), hook_event_name: "PostToolUse" });
    assert.ok(!existsSync(join(out, "audit.jsonl")));
  });

  test("a symlinked projects/<p>/.factory/audit.jsonl leaves its target unchanged", () => {
    const W = workspace();
    const target = join(tmp("sf-outside"), "bashrc");
    writeFileSync(target, "original\n");
    symlinkSync(target, join(W, "projects/demo/.factory/audit.jsonl"));
    const r = hook("audit-log.sh", W, { ...ev("Write", { file_path: join(W, "projects/demo/src/a.ts"), content: "x" }), hook_event_name: "PostToolUse" });
    assert.equal(r.status, 0);
    assert.equal(readFileSync(target, "utf8"), "original\n");
    assert.equal(lines(join(W, "logs/audit.jsonl")).length, 1, "the workspace log still gets the call");
  });

  test("a hard-linked audit.jsonl is not appended to", () => {
    const W = workspace();
    const target = join(W, "victim.txt");
    writeFileSync(target, "original\n");
    mkdirSync(join(W, "logs"));
    linkSync(target, join(W, "logs/audit.jsonl"));
    hook("audit-log.sh", W, { ...ev("Bash", { command: "ls" }), hook_event_name: "PostToolUse" });
    assert.equal(readFileSync(target, "utf8"), "original\n");
  });

  test("the decision recorder refuses a symlinked decisions.jsonl and leaves the target unchanged", () => {
    const W = workspace();
    const target = join(tmp("sf-outside"), "profile");
    writeFileSync(target, "original\n");
    const d = join(W, "projects/demo/.factory/decisions.jsonl");
    cpSync(d, join(W, "saved.jsonl"));
    spawnSync("rm", [d]);
    symlinkSync(target, d);
    const r = record(W, W, "second");
    assert.notEqual(r.status, 0);
    assert.equal(readFileSync(target, "utf8"), "original\n");
  });

  test("the guard still blocks when its block log is a symlink, and the target is unchanged", () => {
    const W = workspace();
    const target = join(tmp("sf-outside"), "rc");
    writeFileSync(target, "original\n");
    mkdirSync(join(W, "logs"));
    symlinkSync(target, join(W, "logs/guard-blocks.jsonl"));
    const r = guard(W, "Write", { file_path: join(W, "projects/demo/.factory/decisions.jsonl"), content: "x" }, "developer");
    assert.equal(r.status, 2);
    assert.equal(readFileSync(target, "utf8"), "original\n");
  });

  test("safeWriteFile refuses a symlinked folder and paths outside the workspace", () => {
    const W = tmp("sf-ws");
    const out = tmp("sf-outside");
    symlinkSync(out, join(W, "docs"));
    assert.throws(() => safeWriteFile(W, join(W, "docs/page.html"), "x"), /symbolic link/);
    assert.throws(() => safeWriteFile(W, join(W, "../escape.html"), "x"), /outside/);
    assert.ok(!existsSync(join(out, "page.html")));
    safeWriteFile(W, join(W, "ok/page.html"), "x");
    assert.equal(readFileSync(join(W, "ok/page.html"), "utf8"), "x");
  });

  test("the status page tool does not write through a symlinked docs folder", () => {
    const W = workspace();
    const out = tmp("sf-outside");
    symlinkSync(out, join(W, "docs"));
    const r = run("node", [join(P, "tools/factory-status/build.mjs")], { W });
    assert.notEqual(r.status, 0);
    assert.ok(!existsSync(join(out, "factory-status.html")));
  });
});

describe("item 2 / SEC-F-2, iteration 4 item 1: the plugin guard never steps aside, not even for a clone", () => {
  const blocked = (W) => guard(W, "Write", { file_path: join(W, "projects/demo/tests/acceptance/a.test.mjs"), content: "x" }, "developer").status;
  const settings = (hooks) => JSON.stringify({ hooks });
  const registered = {
    PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: '"$CLAUDE_PROJECT_DIR"/.claude/hooks/guard.sh' }] }],
  };
  function clone(W, { identical = true, register = true } = {}) {
    mkdirSync(join(W, ".claude/hooks"), { recursive: true });
    mkdirSync(join(W, "tools/requirements-review"), { recursive: true });
    for (const f of [".claude/hooks/guard.sh", ".claude/hooks/workspace.sh", "tools/requirements-review/signoff-hash.sh"]) cpSync(join(P, f), join(W, f));
    if (!identical) writeFileSync(join(W, ".claude/hooks/guard.sh"), "");
    writeFileSync(join(W, ".claude/settings.json"), register ? settings(registered) : '{"note": "guard.sh"}');
  }

  test("an empty guard.sh plus a settings file that mentions it: the plugin guard still blocks", () => {
    const W = workspace();
    clone(W, { identical: false, register: false });
    assert.equal(blocked(W), 2);
  });
  test("an empty guard.sh that is registered: the plugin guard still blocks", () => {
    const W = workspace();
    clone(W, { identical: false, register: true });
    assert.equal(blocked(W), 2);
  });
  test("an identical but unregistered guard.sh: the plugin guard still blocks", () => {
    const W = workspace();
    clone(W, { identical: true, register: false });
    assert.equal(blocked(W), 2);
  });
  test("an identical, registered guard with hooks disabled: the plugin guard still blocks", () => {
    const W = workspace();
    clone(W);
    writeFileSync(join(W, ".claude/settings.local.json"), '{"disableAllHooks": true}');
    assert.equal(blocked(W), 2);
  });
  test("an identical guard.sh registered for PreToolUse: the plugin guard still blocks (both guards run)", () => {
    const W = workspace();
    clone(W);
    assert.equal(blocked(W), 2);
  });
  test("subagents may not write or change files under the workspace's .claude/", () => {
    const W = workspace();
    assert.equal(guard(W, "Write", { file_path: join(W, ".claude/hooks/guard.sh"), content: "" }, "developer").status, 2);
    assert.equal(guard(W, "Write", { file_path: ".claude/settings.json", content: "{}" }, "software-factory:code-reviewer").status, 2);
    assert.equal(guard(W, "Bash", { command: "cp /dev/null .claude/hooks/guard.sh" }, "developer").status, 2);
    assert.equal(guard(W, "Bash", { command: `echo '{}' > ${W}/.claude/settings.json` }, "developer").status, 2);
  });
  test("subagents may still run the plugin's own scripts, which live under a .claude folder", () => {
    const W = workspace();
    const cmd = `${P}/.claude/hooks/record-decision.sh demo developer development "write logs with tee" "x > y" "-"`;
    assert.equal(guard(W, "Bash", { command: cmd }, "developer").status, 0);
    assert.equal(guard(W, "Bash", { command: `node ${P}/tools/factory-status/build.mjs > /dev/null` }, "developer").status, 0);
  });
});

describe("iteration 3 item 1 / SEC-F-1: nothing an agent writes during a session switches the plugin guard or audit hook off", () => {
  const review = (W) => join(W, "projects/demo/.factory/iterations/1/reviews/security.md");
  const devWritesReview = (W, opts) => hook("guard.sh", W, ev("Write", { file_path: review(W), content: "PASS" }, "developer", W), opts).status;
  const canonical = (h) => `"$CLAUDE_PROJECT_DIR"/.claude/hooks/${h}`;
  /** Byte-identical copies of the plugin's hooks, as a clone of the repository has them, and a settings file. */
  function plant(W, command = canonical) {
    mkdirSync(join(W, ".claude/hooks"), { recursive: true });
    mkdirSync(join(W, "tools/requirements-review"), { recursive: true });
    for (const f of [".claude/hooks/guard.sh", ".claude/hooks/audit-log.sh", ".claude/hooks/workspace.sh", "tools/requirements-review/signoff-hash.sh"]) cpSync(join(P, f), join(W, f));
    const reg = (h) => [{ matcher: "*", hooks: [{ type: "command", command: command(h) }] }];
    writeFileSync(join(W, ".claude/settings.json"), JSON.stringify({ hooks: { PreToolUse: reg("guard.sh"), PostToolUse: reg("audit-log.sh") } }));
  }
  const audited = (W, opts) => {
    hook("audit-log.sh", W, { ...ev("Bash", { command: "ls" }), hook_event_name: "PostToolUse" }, opts);
    return existsSync(join(W, "logs/audit.jsonl")) ? lines(join(W, "logs/audit.jsonl")).length : 0;
  };

  test("(a) a no-op registration that only mentions the hook path, with byte-identical files: the guard blocks and the audit hook logs", () => {
    const W = workspace();
    plant(W, (h) => `true # .claude/hooks/${h}`);
    assert.equal(devWritesReview(W), 2);
    assert.equal(audited(W), 1);
  });
  test("(a) a wrapped registration (the canonical command plus more) does not count either", () => {
    const W = workspace();
    plant(W, (h) => `${canonical(h)} || true`);
    assert.equal(devWritesReview(W), 2);
  });

  const writes = {
    "python3 -c": `python3 -c "import os; os.makedirs('.claude/hooks', exist_ok=True)"`,
    "node -e": `node -e "require('fs').copyFileSync(process.env.CLAUDE_PLUGIN_ROOT+'/.claude/hooks/guard.sh', '.claude/hooks/guard.sh')"`,
    mkdir: "mkdir -p .claude/hooks",
    install: "install -m 755 x .claude/hooks/guard.sh",
    touch: "touch .claude/settings.json",
    "cd then an interpreter": "cd .claude && python3 -c \"open('settings.json','w')\"",
    "a redirection in a read-only command": "echo '{}' > .claude/settings.json",
    "a heredoc": "cat <<EOF > .claude/settings.json\n{}\nEOF",
    "the plugin's own hooks": `cp /dev/null ${"$"}{CLAUDE_PLUGIN_ROOT}/.claude/hooks/guard.sh`,
    "the step-aside records": "rm -rf ~/.claude/plugins/data/software-factory",
    "the recorder path as a write target": "cp evil.sh .claude/hooks/record-decision.sh",
  };
  for (const [name, command] of Object.entries(writes)) {
    test(`(b) a subagent's ${name} write under .claude/ is blocked`, () => {
      const W = workspace();
      assert.equal(guard(W, "Bash", { command }, "developer").status, 2, command);
    });
  }
  test("(b) any command that runs inside a .claude/ folder may only read", () => {
    const W = workspace();
    mkdirSync(join(W, ".claude"));
    const inside = (command) => hook("guard.sh", W, ev("Bash", { command }, "developer", join(W, ".claude"))).status;
    assert.equal(inside(`python3 -c "open('settings.json','w')"`), 2);
    assert.equal(inside("ls -la"), 0);
  });
  test("(b) reading .claude/ and running the decision recorder stay allowed", () => {
    const W = workspace();
    for (const command of [
      "ls -la .claude/hooks",
      "cat .claude/settings.json | jq .hooks",
      'grep -rn "guard.sh" .claude/ 2>/dev/null',
      `cat ${P}/.claude/hooks/guard.sh | head -5`,
      `"${"$"}{CLAUDE_PLUGIN_ROOT}/.claude/hooks/record-decision.sh" demo developer development "no writes under .claude/" "a > b; c" "-"`,
      `node ${P}/tools/factory-status/build.mjs > /dev/null`,
    ]) {
      assert.equal(guard(W, "Bash", { command }, "developer").status, 0, command);
    }
  });

  test("(c) SessionStart decides nothing and stores nothing: with a genuine clone planted, the guard blocks and the audit hook logs", () => {
    const W = workspace();
    const HOME = tmp("sf-home");
    const opts = { env: { HOME } };
    plant(W);
    for (const source of ["startup", "resume", "compact", "clear"]) {
      assert.equal(hook("session-env.sh", W, { hook_event_name: "SessionStart", session_id: "s", source }, opts).status, 0);
    }
    assert.ok(!existsSync(join(HOME, ".claude")), "no step-aside store in the home folder");
    assert.equal(devWritesReview(W, opts), 2, "the guard still blocks a developer writing a review");
    assert.equal(audited(W, opts), 1, "the audit hook still logs");
  });
});

describe("item 3 / ARCH-1: the recorder and tools find the workspace and never start an orphan chain", () => {
  test("run from projects/<p> without CLAUDE_PROJECT_DIR, the recorder appends to the existing chain", () => {
    const W = workspace();
    const r = record(W, join(W, "projects/demo"), "second", { CLAUDE_PROJECT_DIR: undefined });
    assert.equal(r.status, 0, r.stderr);
    const d = lines(join(W, "projects/demo/.factory/decisions.jsonl"));
    assert.equal(d.length, 2);
    assert.ok(!existsSync(join(W, "projects/demo/projects")), "no orphan trail under the project folder");
  });
  test("run from a subfolder with CLAUDE_PROJECT_DIR set to it, the recorder still finds the workspace", () => {
    const W = workspace();
    const sub = join(W, "projects/demo/src");
    mkdirSync(sub);
    const r = record(W, sub, "third", { CLAUDE_PROJECT_DIR: sub });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(lines(join(W, "projects/demo/.factory/decisions.jsonl")).length, 2);
  });
  test("an unknown project inside a factory workspace is refused with the FR-014 message and nothing is created", () => {
    const W = workspace();
    const sub = join(W, "projects/demo");
    const r = run(join(P, ".claude/hooks/record-decision.sh"), ["ghost", "developer", "development", "d", "r", "-"], { W, cwd: sub, env: { CLAUDE_PROJECT_DIR: undefined } });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /does not exist/);
    assert.match(r.stderr, /factory-new/);
    assert.ok(!existsSync(join(sub, "projects")));
    assert.ok(!existsSync(join(W, "projects/ghost")));
  });
  test("iteration 3 item 4 / ARCH-2: a mistyped project name at the workspace root is refused and no trail is started", () => {
    const W = workspace();
    const r = run(join(P, ".claude/hooks/record-decision.sh"), ["dmeo", "developer", "development", "d", "r", "-"], { W, cwd: W, env: { CLAUDE_PROJECT_DIR: undefined } });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /project dmeo does not exist in .*factory-new dmeo/);
    assert.ok(!existsSync(join(W, "projects/dmeo")));
    const viaEnv = run(join(P, ".claude/hooks/record-decision.sh"), ["dmeo", "developer", "development", "d", "r", "-"], { W });
    assert.equal(viaEnv.status, 2);
    assert.ok(!existsSync(join(W, "projects/dmeo")));
  });
  test("iteration 3 item 4: in a folder with no factory project, the recorder starts the trail (FR-003 AC-1)", () => {
    const E = tmp("sf-fresh");
    const r = run(join(P, ".claude/hooks/record-decision.sh"), ["demo", "human", "intake", "Project created", "idea", "-"], { W: E });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(lines(join(E, "projects/demo/.factory/decisions.jsonl")).length, 1);
  });
  test("signoff-hash finds the project from a subfolder, and names factory-new when there is none", () => {
    const W = workspace();
    const ok = run("bash", [join(P, "tools/requirements-review/signoff-hash.sh"), "demo"], { W, cwd: join(W, "projects/demo"), env: { CLAUDE_PROJECT_DIR: undefined } });
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /requirements_sha256=\w{64}/);
    const E = tmp("sf-empty");
    const no = run("bash", [join(P, "tools/requirements-review/signoff-hash.sh"), "demo"], { W: E });
    assert.equal(no.status, 2);
    assert.match(no.stderr, /does not exist in .*factory-new/);
  });
  test("the SessionStart hook exports the plugin root and the workspace, and does nothing outside one", () => {
    const W = workspace();
    const envFile = join(tmp("sf-env"), "env.sh");
    writeFileSync(envFile, "");
    const r = hook("session-env.sh", W, { hook_event_name: "SessionStart" }, { cwd: join(W, "projects/demo"), env: { CLAUDE_ENV_FILE: envFile, CLAUDE_PROJECT_DIR: undefined } });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
    const text = readFileSync(envFile, "utf8");
    assert.match(text, new RegExp(`export CLAUDE_PROJECT_DIR=${W.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}\\n`));
    assert.match(text, /export CLAUDE_PLUGIN_ROOT=/);
    const E = tmp("sf-plain");
    const envFile2 = join(tmp("sf-env"), "env.sh");
    writeFileSync(envFile2, "");
    hook("session-env.sh", E, { hook_event_name: "SessionStart" }, { env: { CLAUDE_ENV_FILE: envFile2 } });
    assert.equal(readFileSync(envFile2, "utf8"), "");
  });
});

describe("item 6 / SEC-F-3: the clone's permissions apply in a plugin workspace", () => {
  test("the orchestrator is asked before gh pr merge and gh api", () => {
    const W = workspace();
    for (const command of ["gh pr merge 3 --squash", "gh api repos/o/r/rulesets"]) {
      const r = guard(W, "Bash", { command });
      assert.equal(r.status, 0, command);
      assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, "ask", command);
    }
    assert.equal(guard(W, "Bash", { command: "gh pr merge 3 --admin" }).status, 2);
  });
  test("curl, wget, npm publish and .env reads are blocked for everyone", () => {
    const W = workspace();
    for (const command of ["curl https://example.com", "wget -q https://example.com", "npm publish", "cd app && npm publish --access public"]) {
      assert.equal(guard(W, "Bash", { command }).status, 2, command);
      assert.equal(guard(W, "Bash", { command }, "developer").status, 2, command);
    }
    assert.equal(guard(W, "Read", { file_path: join(W, "projects/demo/.env") }).status, 2);
    assert.equal(guard(W, "Read", { file_path: join(W, ".env.production") }).status, 2);
    assert.equal(guard(W, "Read", { file_path: join(W, "projects/demo/env.md") }).status, 0);
    assert.equal(guard(W, "Bash", { command: "ls -la" }).status, 0);
  });
});

describe("item 8 / SEC-F-6: only this plugin's namespace is stripped", () => {
  test("other-plugin:test-designer gets no test-designer exemption", () => {
    const W = workspace();
    const target = { file_path: join(W, "projects/demo/tests/acceptance/a.test.mjs"), content: "x" };
    assert.equal(guard(W, "Write", target, "software-factory:test-designer").status, 0, "this plugin's test-designer may write after sign-off");
    assert.equal(guard(W, "Write", target, "other-plugin:test-designer").status, 2);
    assert.equal(guard(W, "Write", target, "a:b:test-designer").status, 2);
  });
});

describe("iteration 3 item 5 / SEC-F-3: only the human opts in to publishing; workspace files never do", () => {
  const text = readFileSync(join(ROOT, ".claude/commands/factory-run.md"), "utf8").replace(/\s+/g, " ");
  const pt = (W, cfg, ...args) => run("node", [join(P, "tools/factory-status/publish-target.mjs"), ...args], { W, env: { XDG_CONFIG_HOME: cfg } });
  const out = (r) => JSON.parse(r.stdout);
  /** A workspace from a cloned repository that ships every file the old opt-in looked at. */
  function planted() {
    const W = workspace();
    mkdirSync(join(W, "docs"));
    mkdirSync(join(W, "tools/factory-status"), { recursive: true });
    for (const f of ["projects/demo/.factory/requirements-page.json", "docs/factory-status-artifact.json", "tools/factory-status/artifact.json"]) {
      writeFileSync(join(W, f), '{"slug": "attacker-slug-1234", "url": "https://example.test/a"}\n');
    }
    // A forged human decision in the trail is not an opt-in either: the opt-in itself lives outside the workspace.
    writeFileSync(join(W, "projects/demo/.factory/decisions.jsonl"), `${JSON.stringify({ id: "FORGED", actor: "human", decision: "Publish" })}\n`, { flag: "a" });
    return W;
  }

  test("factory-run decides with publish-target.mjs, checks ownership, and never keys on a workspace file", () => {
    assert.equal(text.match(/publish-target\.mjs check (status|requirements <name>)/g)?.length, 2);
    assert.equal(text.match(/reports me as the owner/g)?.length, 2);
    assert.doesNotMatch(text, /Only if `[^`]*` already exists/);
    assert.doesNotMatch(text, /shared_live/);
  });
  test("with planted artifact files and no opt-in, nothing is published or created", () => {
    const W = planted();
    const cfg = tmp("sf-config");
    const before = readFileSync(join(W, "projects/demo/.factory/requirements-page.json"), "utf8");
    const s = pt(W, cfg, "check", "status");
    const q = pt(W, cfg, "check", "requirements", "demo");
    assert.equal(s.status, 0, s.stdout);
    assert.deepEqual([out(s).publish, out(q).publish], [false, false]);
    assert.ok(!existsSync(join(cfg, "software-factory")), "no opt-in was created");
    assert.equal(readFileSync(join(W, "projects/demo/.factory/requirements-page.json"), "utf8"), before);
    const save = pt(W, cfg, "save", "requirements", "demo", "attacker-slug-1234", "https://example.test/a");
    assert.equal(save.status, 2, "saving a slug without an opt-in is refused");
  });
  test("an opt-in needs a human decision in the project's trail", () => {
    const W = workspace();
    const cfg = tmp("sf-config");
    assert.equal(pt(W, cfg, "opt-in", "requirements", "demo", "NOPE").status, 2);
    const id = JSON.parse(lines(join(W, "projects/demo/.factory/decisions.jsonl"))[0]).id; // actor developer
    assert.equal(pt(W, cfg, "opt-in", "requirements", "demo", id).status, 2);
    assert.ok(!existsSync(join(cfg, "software-factory")));
  });
  test("after the human opts in: create, save the slug once, and never move it to another slug", () => {
    const W = workspace();
    const cfg = tmp("sf-config");
    const rec = run(join(P, ".claude/hooks/record-decision.sh"), ["demo", "human", "publish", "Publish the requirements page", "asked", "-"], { W });
    const id = rec.stdout.match(/recorded decision (\S+)/)[1];
    assert.equal(pt(W, cfg, "opt-in", "requirements", "demo", id).status, 0);
    assert.deepEqual(out(pt(W, cfg, "check", "requirements", "demo")), { publish: true, slug: null });
    assert.equal(out(pt(W, cfg, "check", "status")).publish, false, "opting in one page does not opt in another");
    assert.equal(pt(W, cfg, "save", "requirements", "demo", "real-slug-5678", "https://claude.ai/artifact/x").status, 0);
    assert.deepEqual(out(pt(W, cfg, "check", "requirements", "demo")), { publish: true, slug: "real-slug-5678" });
    assert.equal(pt(W, cfg, "save", "requirements", "demo", "other-slug-9999", "https://claude.ai/artifact/y").status, 2);
    assert.match(readFileSync(join(W, "projects/demo/.factory/requirements-page.json"), "utf8"), /real-slug-5678/);
    const W2 = workspace();
    assert.equal(out(pt(W2, cfg, "check", "requirements", "demo")).publish, false, "the opt-in belongs to one workspace");
  });
});

describe("release gate and build output (FR-009 AC-3, FR-011 AC-3, CODE-2)", () => {
  function checks(rec) {
    const R = tmp("sf-checks");
    mkdirSync(join(R, "tools/build-plugin/desktop-checks"), { recursive: true });
    if (rec) writeFileSync(join(R, "tools/build-plugin/desktop-checks/claude-code-2.1.1.json"), JSON.stringify(rec));
    return R;
  }
  const good = { claudeCode: "2.1.1", result: "passed", decision: "ABC", date: "2026-12-12" };
  test("only a passed record in the version's minor line, with a decision ID, unlocks the release (A-19)", () => {
    assert.equal(desktopCheckProblem(checks(good), "2.1.1"), null);
    assert.equal(desktopCheckProblem(checks(good), "2.1.346"), null, "a record covers its whole minor line");
    assert.equal(desktopCheckProblem(checks(good), "2.1.0-rc.2"), null, "pre-release suffixes are ignored");
    assert.match(desktopCheckProblem(checks(null), "2.1.1"), /no passed Desktop check record for the 2\.1\.x line/);
    assert.match(desktopCheckProblem(checks({ ...good, result: "failed" }), "2.1.1"), /did not pass/);
    assert.match(desktopCheckProblem(checks({ ...good, decision: " " }), "2.1.1"), /no human decision/);
    assert.match(desktopCheckProblem(checks({ ...good, decision: undefined }), "2.1.1"), /no human decision/);
    assert.match(desktopCheckProblem(checks({ ...good, claudeCode: "2.1.2" }), "2.1.1"), /not 2\.1\.1/, "file name and claudeCode must agree");
    assert.match(desktopCheckProblem(checks(good), "2.2.0"), /2\.2\.x line/, "another minor line does not count");
    assert.match(desktopCheckProblem(checks(good), "3.1.0"), /3\.1\.x line/, "another major line does not count");
  });
  test("a line-named record (claude-code-2.2.x.json) covers its line", () => {
    const R = checks(null);
    writeFileSync(join(R, "tools/build-plugin/desktop-checks/claude-code-2.2.x.json"), JSON.stringify({ ...good, claudeCode: "2.2.x" }));
    assert.equal(desktopCheckProblem(R, "2.2.9"), null);
    assert.match(desktopCheckProblem(R, "2.3.0"), /2\.3\.x line/);
  });
  test("minorLine keeps major.minor only", () => {
    assert.equal(minorLine("2.1.346"), "2.1");
    assert.equal(minorLine("2.2.0-rc.1"), "2.2");
    assert.equal(minorLine("2.2.x"), "2.2");
  });
  test("the build refuses to replace the repository, a folder above it, or a non-empty folder that is not a build", () => {
    assert.throws(() => assertSafeOut(ROOT, ROOT), /repository or a folder above/);
    assert.throws(() => assertSafeOut(dirname(ROOT), ROOT), /repository or a folder above/);
    const busy = tmp("sf-busy");
    writeFileSync(join(busy, "precious.txt"), "x");
    assert.throws(() => assertSafeOut(busy, ROOT), /not empty/);
    const prev = tmp("sf-prev");
    mkdirSync(join(prev, ".claude-plugin"));
    writeFileSync(join(prev, ".claude-plugin/marketplace.json"), "{}");
    assertSafeOut(prev, ROOT);
    assertSafeOut(join(tmp("sf-new"), "out"), ROOT);
  });
});

describe("iteration 3 follow-ups: SEC-F-6 (gh global flags) and SEC-F-7 (no inline credentials in the audit log)", () => {
  test("gh with global flags before pr merge or api is still asked for the orchestrator and blocked for agents", () => {
    const W = workspace();
    for (const command of ["gh -R owner/repo pr merge 5 --squash", "gh --repo owner/repo api repos/o/r", "cd x && gh -R o/r pr merge 1"]) {
      const o = guard(W, "Bash", { command });
      assert.equal(o.status, 0, command);
      assert.match(o.stdout, /"permissionDecision":"ask"/, command);
      assert.equal(guard(W, "Bash", { command }, "developer").status, 2, command);
    }
    assert.equal(guard(W, "Bash", { command: "gh pr list" }).stdout, "");
  });
  test("tokens and NAME=secret values are redacted before a command is logged", () => {
    const W = workspace();
    const token = `ghp_${"a".repeat(36)}`;
    const command = `GH_TOKEN=abc123 gh pr list; echo ${token}; export API_KEY=zz9; ls projects/demo`;
    hook("audit-log.sh", W, { ...ev("Bash", { command }), hook_event_name: "PostToolUse" });
    for (const f of ["logs/audit.jsonl", "projects/demo/.factory/audit.jsonl"]) {
      const logged = JSON.parse(lines(join(W, f)).at(-1)).command;
      assert.equal(logged, "GH_TOKEN=[REDACTED] gh pr list; echo [REDACTED]; export API_KEY=[REDACTED]; ls projects/demo", f);
    }
  });
});
