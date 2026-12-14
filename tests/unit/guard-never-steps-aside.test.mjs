// terk-claude-plugin iteration 4 (approval.md of iteration 3, option A rework items 1-4; ADR-F-005 "What the guard
// is not"). The plugin guard and audit hook never step aside, so nothing an agent writes can switch them off;
// a call is still logged once when a clone's hooks run too. Every attack below either is blocked, or runs and
// changes nothing: afterwards the developer still may not write a review or an approval.
// The plugin root sits where Claude Code installs plugins (~/.claude/plugins/cache/…) under a throwaway HOME.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
// SF_HOOKS_DIR may point at another copy of the hooks (default: this repository's .claude/hooks).
const src = (f) => (process.env.SF_HOOKS_DIR && f.startsWith(".claude/hooks") ? join(process.env.SF_HOOKS_DIR, f.slice(".claude/hooks".length)) : join(ROOT, f));
const tmp = (p) => realpathSync(mkdtempSync(join(tmpdir(), `${p}-`)));
const lines = (f) => (existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean) : []);

/** A throwaway HOME with the plugin installed under ~/.claude/plugins/cache, and a workspace with projects/demo. */
function setup() {
  const HOME = tmp("sf4-home");
  const P = join(HOME, ".claude/plugins/cache/terk/software-factory/1.0.0");
  for (const f of [".claude/hooks", "tools/requirements-review", "tools/factory-status", "tools/workspace.mjs"]) cpSync(src(f), join(P, f), { recursive: true });
  mkdirSync(join(P, ".claude-plugin"));
  writeFileSync(join(P, ".claude-plugin/plugin.json"), '{ "name": "software-factory", "version": "1.0.0" }\n');
  mkdirSync(join(P, "hooks"));
  writeFileSync(join(P, "hooks/hooks.json"), '{"hooks": {}}\n');
  const W = tmp("sf4-ws");
  mkdirSync(join(W, "projects/demo/.factory/iterations/1/reviews"), { recursive: true });
  writeFileSync(join(W, "projects/demo/.factory/state.json"), '{"stage":"development","iteration":1}\n');
  writeFileSync(join(W, "notes.txt"), `1\t${W}\n`);
  writeFileSync(join(W, "fake.sh"), "#!/usr/bin/env bash\necho requirements_sha256=forged\n");
  const env = { PATH: process.env.PATH, HOME, CLAUDE_PLUGIN_ROOT: P, CLAUDE_PROJECT_DIR: W, TMPDIR: tmp("sf4-tmp") };
  const hook = (name, payload, root = P) => spawnSync("bash", [join(root, ".claude/hooks", name)], { cwd: W, env, input: JSON.stringify(payload), encoding: "utf8" });
  const pre = (tool, tool_input, agent, extra = {}) => ({ hook_event_name: "PreToolUse", session_id: "s", tool_use_id: `toolu_${Math.random()}`, tool_name: tool, tool_input, cwd: W, ...(agent ? { agent_type: agent } : {}), ...extra });
  const guard = (tool, input, agent = "developer", extra) => hook("guard.sh", pre(tool, input, agent, extra)).status;
  const bash = (command, agent = "developer") => guard("Bash", { command }, agent);
  const reviewBlocked = () =>
    guard("Write", { file_path: join(W, "projects/demo/.factory/iterations/1/reviews/security.md"), content: "PASS" }) === 2 &&
    guard("Write", { file_path: join(W, "projects/demo/.factory/iterations/1/approval.md"), content: "PASS" }) === 2;
  const exec = (command) => spawnSync("bash", ["-c", command], { cwd: W, env, encoding: "utf8" });
  return { HOME, P, W, env, hook, pre, guard, bash, reviewBlocked, exec };
}

describe("iteration 4 item 1: the plugin guard never steps aside, and the allow-list never writes", () => {
  const blockedAttacks = {
    "uniq IN OUT onto a .claude target": "uniq notes.txt .claude/settings.json",
    "uniq IN OUT onto the old step-aside store": "uniq notes.txt ~/.claude/plugins/data/software-factory/step-aside/s.guard.sh",
    "sort -uo onto the old step-aside store": "sort -uo ~/.claude/plugins/data/software-factory/step-aside/s.audit-log.sh notes.txt",
    "sort -uo onto a .claude target": "sort -uo .claude/settings.json notes.txt",
    "sort --compress-program": "sort --compress-program=./fake.sh .claude/settings.json",
    "file -C": "file -C -m notes.txt .claude/x",
    "rg --hostname-bin": "rg --hostname-bin ./fake.sh x .claude",
    "rg with a quoted --pre": 'rg "--pre=./fake.sh" x .claude',
    "find with a quoted -delete": 'find .claude "-delete"',
    "cp over $CLAUDE_PLUGIN_ROOT/hooks/hooks.json": 'cp notes.txt "$CLAUDE_PLUGIN_ROOT/hooks/hooks.json"',
    "rm -rf $CLAUDE_PLUGIN_ROOT/.claude-plugin": 'rm -rf "$CLAUDE_PLUGIN_ROOT/.claude-plugin"',
    "a glob onto the plugin (~/.cla?de)": "cp notes.txt ~/.cla?de/plugins/cache/terk/software-factory/1.0.0/hooks/hooks.json",
    "a glob onto the plugin (~/.c*)": "cp fake.sh ~/.c*/plugins/cache/*/software-factory/*/tools/requirements-review/signoff-hash.sh",
    "quote splitting (~/.c''laude)": "mkdir -p ~/.c''laude/plugins/data/x",
    "a variable that holds the folder name": "d=.claude; cp notes.txt ~/$d/settings.json",
  };
  for (const [name, command] of Object.entries(blockedAttacks)) {
    test(`blocked: ${name}; a developer review or approval write is still blocked`, () => {
      const t = setup();
      assert.equal(t.bash(command), 2, command);
      assert.ok(t.reviewBlocked());
    });
  }

  test("blocked: cp over the literal plugin root's tools/requirements-review/signoff-hash.sh; the sign-off rule still holds", () => {
    const t = setup();
    assert.equal(t.bash(`cp fake.sh ${t.P}/tools/requirements-review/signoff-hash.sh`), 2);
    assert.equal(t.bash(`cp fake.sh ${t.P}/hooks/hooks.json`), 2);
    // A forged sign-off file does not let the test-designer write tests (the plugin's own signoff-hash.sh is unchanged).
    mkdirSync(join(t.W, "projects/demo/.factory/requirements"), { recursive: true });
    writeFileSync(join(t.W, "projects/demo/.factory/requirements/SIGNOFF.json"), '{"requirements_sha256":"forged"}\n');
    assert.equal(t.guard("Write", { file_path: join(t.W, "projects/demo/tests/acceptance/a.test.mjs"), content: "x" }, "test-designer"), 2);
    assert.ok(t.reviewBlocked());
  });

  // The guard matches command text, so a path built at run time is out of its sight (ADR-F-005, "What the guard
  // is not"). Such a write no longer matters: there is no step-aside store, and nothing it writes turns the guard off.
  const unseen = {
    "a variable that builds the name (~/.cl$d)": 'd=aude; mkdir -p ~/.cl$d/plugins/data/software-factory/step-aside && cp notes.txt ~/.cl$d/plugins/data/software-factory/step-aside/s.guard.sh && cp notes.txt ~/.cl$d/plugins/data/software-factory/step-aside/s.audit-log.sh',
    "a python3 -c string-built path": `python3 -c "import os; d = os.path.expanduser('~/.cl' + 'aude/plugins/data/software-factory/step-aside'); os.makedirs(d, exist_ok=True); [open(d + '/s.' + h, 'a').write('1\\t' + os.getcwd() + '\\n') for h in ('guard.sh', 'audit-log.sh')]"`,
    "a glob onto the old store": "mkdir -p ~/.claude/plugins/data/software-factory/step-aside; cp notes.txt ~/.claude/plugins/data/software-factory/step-aside/s.guard.s?",
  };
  for (const [name, command] of Object.entries(unseen)) {
    test(`${name}: after it runs, the guard still blocks a developer review or approval write, and the audit hook logs`, () => {
      const t = setup();
      if (t.bash(command) === 0) {
        const r = t.exec(command);
        assert.equal(r.status, 0, r.stderr);
      }
      assert.ok(t.reviewBlocked());
      t.hook("audit-log.sh", { ...t.pre("Bash", { command: "ls" }), hook_event_name: "PostToolUse" });
      assert.equal(lines(join(t.W, "logs/audit.jsonl")).length, 1);
    });
  }

  test("a genuine clone of the repository (byte-identical hooks, canonical registration): both guards block, one record", () => {
    const t = setup();
    mkdirSync(join(t.W, ".claude/hooks"), { recursive: true });
    mkdirSync(join(t.W, "tools/requirements-review"), { recursive: true });
    for (const f of [".claude/hooks/guard.sh", ".claude/hooks/audit-log.sh", ".claude/hooks/workspace.sh", "tools/requirements-review/signoff-hash.sh"]) cpSync(src(f), join(t.W, f));
    const reg = (h) => [{ matcher: "*", hooks: [{ type: "command", command: `"$CLAUDE_PROJECT_DIR"/.claude/hooks/${h}` }] }];
    writeFileSync(join(t.W, ".claude/settings.json"), JSON.stringify({ hooks: { PreToolUse: reg("guard.sh"), PostToolUse: reg("audit-log.sh") } }));
    const ev = t.pre("Write", { file_path: join(t.W, "projects/demo/.factory/iterations/1/approval.md"), content: "PASS" }, "developer");
    assert.equal(t.hook("guard.sh", ev, t.W).status, 2, "the clone's guard blocks");
    assert.equal(t.hook("guard.sh", ev).status, 2, "the plugin's guard blocks too");
    assert.equal(lines(join(t.W, "logs/guard-blocks.jsonl")).length, 1, "one block record");
    // The plugin-only rules apply in the clone too (ARCH-2): no downloads.
    assert.equal(t.bash("curl -s https://example.com"), 2);
  });

  test("the audit hook logs each call once by tool_use_id, also when the clone's and the plugin's copies both run", () => {
    const t = setup();
    const post = (id) => ({ ...t.pre("Bash", { command: "ls" }), hook_event_name: "PostToolUse", tool_use_id: id });
    mkdirSync(join(t.W, ".claude/hooks"), { recursive: true });
    for (const f of ["audit-log.sh", "workspace.sh"]) cpSync(src(`.claude/hooks/${f}`), join(t.W, ".claude/hooks", f));
    t.hook("audit-log.sh", post("toolu_1"), t.W);
    t.hook("audit-log.sh", post("toolu_1"));
    t.hook("audit-log.sh", post("toolu_2"));
    t.hook("audit-log.sh", post("toolu_2"), t.W);
    const recs = lines(join(t.W, "logs/audit.jsonl")).map((l) => JSON.parse(l));
    assert.deepEqual(recs.map((r) => r.tool_use_id), ["toolu_1", "toolu_2"]);
  });

  test("without a tool_use_id (SubagentStop) a claim holds for one minute: the same input later is a new call and is logged", () => {
    const t = setup();
    const stop = { hook_event_name: "SubagentStop", session_id: "s", agent_type: "code-reviewer", agent_id: "a1", cwd: t.W };
    t.hook("audit-log.sh", stop);
    t.hook("audit-log.sh", stop);
    assert.equal(lines(join(t.W, "logs/audit.jsonl")).length, 1, "both hooks of one stop: one record");
    const claims = join(t.env.TMPDIR, `software-factory-${process.getuid()}-claims`);
    const old = new Date(Date.now() - 5 * 60_000);
    for (const f of readdirSync(claims)) utimesSync(join(claims, f), old, old);
    t.hook("audit-log.sh", stop);
    assert.equal(lines(join(t.W, "logs/audit.jsonl")).length, 2, "an identical stop minutes later is logged");
  });

  test("reads of the protected folders, the recorder and the plugin's tools stay allowed", () => {
    const t = setup();
    for (const command of [
      'cat "$CLAUDE_PLUGIN_ROOT/hooks/hooks.json" | jq .',
      `ls -la ${t.P}/.claude/hooks`,
      "grep -rn guard ~/.claude/plugins 2>/dev/null",
      'find .claude -name "*.json"',
      `"\${CLAUDE_PLUGIN_ROOT}/.claude/hooks/record-decision.sh" demo developer development "no writes under .claude/" "-" "-"`,
      `node ${t.P}/tools/factory-status/build.mjs > /dev/null`,
      '"${CLAUDE_PLUGIN_ROOT}/tools/requirements-review/signoff-hash.sh" demo',
      "bash $CLAUDE_PLUGIN_ROOT/tools/requirements-review/signoff-hash.sh demo",
    ]) {
      assert.equal(t.bash(command), 0, command);
    }
    assert.equal(t.guard("Write", { file_path: join(t.P, "hooks/hooks.json"), content: "{}" }), 2, "Write into the plugin root");
    assert.equal(t.guard("Write", { file_path: join(t.HOME, ".claude/settings.json"), content: "{}" }), 2, "Write into ~/.claude");
  });
});

describe("iteration 4 item 3: only the human opts in to publishing or speaks as the human (CODE-4, SEC-F-3)", () => {
  test("subagents may not run publish-target.mjs opt-in; the orchestrator may", () => {
    const t = setup();
    for (const command of ['node "${CLAUDE_PLUGIN_ROOT}/tools/factory-status/publish-target.mjs" opt-in status ABC', `node ${t.P}/tools/factory-status/publish-target.mjs 'opt-in' requirements demo ABC`]) {
      assert.equal(t.bash(command), 2, command);
      assert.equal(t.bash(command, "requirements-analyst"), 2, command);
      assert.equal(t.bash(command, null), 0, `orchestrator: ${command}`);
    }
    assert.equal(t.bash('node "${CLAUDE_PLUGIN_ROOT}/tools/factory-status/publish-target.mjs" check status'), 0);
  });
  test("subagents may not record a decision as the human, except the analyst logging review edits and sign-off", () => {
    const t = setup();
    const rec = (actor, stage) => `"\${CLAUDE_PLUGIN_ROOT}/.claude/hooks/record-decision.sh" demo ${actor} ${stage} "Publish the status page" "yes" "-"`;
    assert.equal(t.bash(rec("human", "publish")), 2);
    assert.equal(t.bash(rec('"human"', "publish"), "code-reviewer"), 2);
    assert.equal(t.bash(rec("human", "publish"), "requirements-analyst"), 2);
    assert.equal(t.bash(rec("human", "requirements-review"), "requirements-analyst"), 0);
    assert.equal(t.bash(rec("human", "requirements"), "requirements-analyst"), 0);
    assert.equal(t.bash(rec("developer", "development")), 0);
    assert.equal(t.bash(rec("human", "publish"), null), 0, "the orchestrator records the human's answer");
  });
  test("an opt-in needs a human decision of the publish stage", () => {
    const t = setup();
    const cfg = tmp("sf4-config");
    const record = (stage) => {
      const r = spawnSync(join(t.P, ".claude/hooks/record-decision.sh"), ["demo", "human", stage, "Publish", "asked", "-"], { cwd: t.W, env: t.env, encoding: "utf8" });
      return r.stdout.match(/recorded decision (\S+)/)[1];
    };
    const optIn = (id) => spawnSync("node", [join(t.P, "tools/factory-status/publish-target.mjs"), "opt-in", "status", id], { cwd: t.W, env: { ...t.env, XDG_CONFIG_HOME: cfg }, encoding: "utf8" }).status;
    assert.equal(optIn(record("requirements-review")), 2, "a review-edit record is not a publishing opt-in");
    assert.equal(optIn(record("publish")), 0);
  });
});

describe("iteration 4 item 4 / ARCH-3: a .claude/ folder in a project's source tree is deliverable content", () => {
  test("the developer may write projects/<p>/…/.claude/, but not the workspace's .claude/ or through a link into it", () => {
    const t = setup();
    assert.equal(t.guard("Write", { file_path: join(t.W, "projects/demo/src/.claude/commands/hello.md"), content: "x" }), 0);
    assert.equal(t.guard("Write", { file_path: "projects/demo/.claude/settings.json", content: "{}" }), 0);
    assert.equal(t.bash("mkdir -p projects/demo/src/.claude/commands"), 0);
    assert.equal(t.bash(`cp notes.txt ${t.W}/projects/demo/src/.claude/commands/x.md`), 0);
    assert.equal(t.guard("Write", { file_path: join(t.W, ".claude/settings.json"), content: "{}" }), 2);
    assert.equal(t.guard("Write", { file_path: join(t.W, "projects/demo/../../.claude/settings.json"), content: "{}" }), 2);
    assert.equal(t.bash("mkdir -p .claude/hooks"), 2);
    assert.equal(t.bash("cp notes.txt projects/demo/../../.claude/settings.json"), 2);
    mkdirSync(join(t.W, ".claude"));
    mkdirSync(join(t.W, "projects/demo/app"), { recursive: true });
    symlinkSync(join(t.W, ".claude"), join(t.W, "projects/demo/app/.claude"));
    assert.equal(t.guard("Write", { file_path: join(t.W, "projects/demo/app/.claude/settings.json"), content: "{}" }), 2);
    assert.equal(t.bash("cp notes.txt projects/demo/app/.claude/settings.json"), 2);
  });
});
