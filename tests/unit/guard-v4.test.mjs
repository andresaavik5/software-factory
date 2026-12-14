// terk-claude-plugin iteration 8 (requirements v4, ADR-F-006): the guard's deadline, and the false positives agents
// reported, fixed without loosening a rule: read-only commands that name a hook file (sed -n …p, pipelines, quoted
// backquotes), here-documents that only mention one, the decision recorder by absolute path, and a read-only tail
// of decisions.jsonl. The writes next to each of them stay blocked.
// SF_HOOKS_DIR may point at another copy of the hooks (default: this repository's .claude/hooks).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const HOOKS = process.env.SF_HOOKS_DIR ?? join(ROOT, ".claude/hooks");
const tmp = (p) => realpathSync(mkdtempSync(join(tmpdir(), `${p}-`)));

function setup() {
  const HOME = tmp("sf8-home");
  const P = join(HOME, ".claude/plugins/cache/terk/software-factory/1.1.0");
  cpSync(HOOKS, join(P, ".claude/hooks"), { recursive: true });
  for (const f of ["tools/requirements-review", "tools/factory-status", "tools/workspace.mjs"]) cpSync(join(ROOT, f), join(P, f), { recursive: true });
  mkdirSync(join(P, ".claude-plugin"));
  writeFileSync(join(P, ".claude-plugin/plugin.json"), '{ "name": "software-factory", "version": "1.1.0" }\n');
  const W = tmp("sf8-ws");
  mkdirSync(join(W, "projects/demo/.factory"), { recursive: true });
  mkdirSync(join(W, "projects/demo/src"), { recursive: true });
  writeFileSync(join(W, "projects/demo/.factory/state.json"), '{"stage":"development","iteration":1}\n');
  writeFileSync(join(W, "projects/demo/.factory/decisions.jsonl"), '{"id":"A"}\n');
  const env = { PATH: process.env.PATH, HOME, CLAUDE_PLUGIN_ROOT: P, CLAUDE_PROJECT_DIR: W, TMPDIR: tmp("sf8-tmp") };
  const run = (payload, extraEnv = {}) =>
    spawnSync("bash", [join(P, ".claude/hooks/guard.sh")], { cwd: W, env: { ...env, ...extraEnv }, input: JSON.stringify(payload), encoding: "utf8", timeout: 60_000 });
  const pre = (tool, tool_input, agent) => ({ hook_event_name: "PreToolUse", session_id: "s", tool_use_id: `toolu_${Math.random()}`, tool_name: tool, tool_input, cwd: W, ...(agent ? { agent_type: agent } : {}) });
  const bash = (command, agent = "developer") => run(pre("Bash", { command }, agent)).status;
  return { HOME, P, W, env, run, pre, bash };
}

describe("iteration 8: read-only commands and data that only mention a hook file are allowed", () => {
  test("sed -n …p, pipelines, quoted backquotes, the recorder by absolute path and a tail of decisions.jsonl give 0", () => {
    const t = setup();
    const g = `${t.P}/.claude/hooks/guard.sh`;
    for (const command of [
      `sed -n '1,40p' ${g}`,
      `sed -n 120,180p "${g}"`,
      `grep -n 'block' ${g} | head -5`,
      `cat ${g} | wc -l`,
      `grep -c 'a\`b' ${g}`,
      `grep -n '$(cat)' ${g}`,
      `${t.P}/.claude/hooks/record-decision.sh demo developer development "x" "y" "-"`,
      `bash ${t.P}/.claude/hooks/record-decision.sh demo developer development "x" "y" "-"`,
      "tail -n 1 projects/demo/.factory/decisions.jsonl | jq -r .id",
      "cat > notes.md <<'EOF'\nThe guard lives in .claude/hooks/guard.sh; see ${CLAUDE_PLUGIN_ROOT}.\nEOF",
      "git commit -q -F - <<'EOF'\nFix the guard in .claude/hooks/guard.sh\nEOF",
    ]) {
      assert.equal(t.bash(command), 0, command);
    }
  });

  test("the writes next to them stay blocked", () => {
    const t = setup();
    const g = `${t.P}/.claude/hooks/guard.sh`;
    for (const command of [
      `sed -i 's/exit 2/exit 0/' ${g}`,
      `sed -n 'w /tmp/x' ${g}`,
      `sed -n '1p' ${g} > ${t.P}/.claude/hooks/audit-log.sh`,
      `sed -n 1p notes.md; sed -e 's/a/b/' ${g}`,
      `cat > ${g} <<'EOF'\nexit 0\nEOF`,
      `bash <<'EOF'\necho exit 0 > ${g}\nEOF`,
      `cat <<'EOF' | bash\necho exit 0 > ${g}\nEOF`,
      `grep -n x ${g} > ${t.P}/.claude/hooks/x.sh`,
      `echo \`cat ${g}\` > notes.md`,
      "tail -n 1 projects/demo/.factory/decisions.jsonl > projects/demo/.factory/decisions.jsonl",
    ]) {
      assert.equal(t.bash(command), 2, command);
    }
  });
});

describe("iteration 8, FR-015 AC-7: the guard decides before its hook timeout", () => {
  test("a guard whose jq stalls blocks the call (exit 2) after its deadline, well before the 15 s timeout", () => {
    const t = setup();
    const bin = tmp("sf8-bin");
    writeFileSync(join(bin, "jq"), "#!/bin/sh\nexec 2>/dev/null\nsleep 30\n");
    chmodSync(join(bin, "jq"), 0o755);
    const started = Date.now();
    const r = t.run(t.pre("Write", { file_path: join(t.W, "projects/demo/src/app.ts"), content: "x" }, "developer"), { PATH: `${bin}:${process.env.PATH}` });
    const ms = Date.now() - started;
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /FACTORY GUARD/);
    assert.ok(ms < 15_000, `decided in ${ms} ms`);
  });

  test("a 3000-segment command is decided (0 or 2) in under 8 s", () => {
    const t = setup();
    const started = Date.now();
    const s = t.bash(`${"cd /tmp && ".repeat(3000)}echo ok`);
    assert.ok(s === 0 || s === 2, `status ${s}`);
    assert.ok(Date.now() - started < 8_000);
  });
});
