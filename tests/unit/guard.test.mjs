// SEC-F-2 / SMB-AI-3 / SMB-AI-8: the guard is wired for every tool it has rules for, and in a VAIVA run
// the working copy is an allowlist. Every "allowed" row of the iteration-2 security probe table is
// asserted blocked here; the read-only and sandbox forms stay allowed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
// SF_HOOKS_DIR may point at another copy of the hooks (default: this repository's .claude/hooks).
const GUARD = process.env.SF_HOOKS_DIR ? join(process.env.SF_HOOKS_DIR, "guard.sh") : join(ROOT, ".claude/hooks/guard.sh");
const PARENT = mkdtempSync(join(tmpdir(), "guard-parent-"));
const WD = join(PARENT, "wd");
mkdirSync(join(WD, ".git"), { recursive: true });
writeFileSync(join(WD, "index.js"), "");
const SIBLING = join(PARENT, "sib");
mkdirSync(SIBLING);
const OUTSIDE = mkdtempSync(join(tmpdir(), "guard-out-"));

function guard({ tool = "Bash", agent = "developer", input = {}, cwd = ROOT }) {
  const ev = { hook_event_name: "PreToolUse", tool_name: tool, tool_input: input, cwd, ...(agent ? { agent_type: agent } : {}) };
  const r = spawnSync("bash", [GUARD], {
    input: JSON.stringify(ev),
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: OUTSIDE, CLAUDE_PROJECT_DIR: ROOT, VAIVA_GUARD_LOG: join(OUTSIDE, "g.log"), VAIVA_TARGET_HOSTS: "preview.localhost", VAIVA_WORKDIR: WD },
  });
  return r.status;
}
const bash = (command, cwd, agent = "developer") => guard({ input: { command }, cwd, agent });

describe("guard wiring (SEC-F-2 a)", () => {
  test("settings.json routes every tool guard.sh has rules for to the guard", () => {
    const settings = JSON.parse(readFileSync(join(ROOT, ".claude/settings.json"), "utf8"));
    const entries = (settings.hooks?.PreToolUse ?? []).filter((e) => e.hooks?.some((h) => String(h.command).includes("guard.sh")));
    assert.ok(entries.length > 0, "guard registered as a PreToolUse hook");
    const src = readFileSync(GUARD, "utf8");
    const tools = new Set();
    for (const m of src.matchAll(/"\$tool" == "([A-Za-z]+)"/g)) tools.add(m[1]);
    for (const m of src.matchAll(/(?:^|\bin)\s*([A-Z][A-Za-z]+(?:\|[A-Z][A-Za-z]+)+)\)/gm)) for (const t of m[1].split("|")) tools.add(t);
    for (const t of ["Read", "Grep", "Glob", "WebFetch", "WebSearch", "Bash", "Write", "Edit"]) assert.ok(tools.has(t), `guard has rules for ${t}`);
    const covers = (t) => entries.some((e) => e.matcher === "*" || e.matcher === "" || new RegExp(`^(?:${e.matcher})$`).test(t));
    for (const t of tools) assert.ok(covers(t), `matcher covers ${t}`);
  });
});

describe("working copy is an allowlist in a VAIVA run (SEC-F-2 b)", () => {
  const probes = [
    ['cd "$VAIVA_WORKDIR" && npm test', OUTSIDE],
    ["cd $VAIVA_WORKDIR && npm test", OUTSIDE],
    ["cd ${VAIVA_WORKDIR} && npm test", OUTSIDE],
    ["cd ../wd && npm test", SIBLING],
    ["cd wd; npm test", PARENT],
    ["node wd/index.js", PARENT],
    ["timeout 60 npm test", WD],
    ["nice node index.js", WD],
    ["command npm test", WD],
    ["exec node x.js", WD],
    ["N=1 npm test", WD],
    ["/usr/local/bin/node index.js", WD],
    ["echo x | xargs npm test", WD],
    ["find . -name x -exec node {} \\;", WD],
    [". ./script.sh", WD],
    ["source script.sh", WD],
    ["git -c core.hooksPath=/dev/null -c core.fsmonitor=false -c alias.t='!npm test' t", WD],
    ["git -c core.hooksPath=/dev/null -c core.fsmonitor=false -c core.pager='sh x' log", WD],
    ["git log", WD],
    ["awk 'BEGIN{system(\"npm test\")}'", WD],
    ["cat $(echo package.json)", WD],
    ["cd $X && npm test", OUTSIDE],
    ["bin/vaiva sandbox --repo . -- npm test", WD],
    ["rg --pre ./x foo", WD],
    // iteration 4 (CODE-2, SEC-F-1): read-only tools with options that run a program or write a file
    ["rg --hostname-bin ./x foo", WD],
    ['rg "--pre=./x" foo', WD],
    ["sort -uo out.txt index.js", WD],
    ["sort --output=out.txt index.js", WD],
    ["sort --compress-program=./x index.js", WD],
    ["sort -T . index.js", WD],
    ["uniq index.js out.txt", WD],
    ["uniq -c index.js out.txt", WD],
    ["file -C -m x", WD],
    ['find . "-delete"', WD],
    ["echo hi > out.txt", WD],
    ["npm test", WD],
  ];
  for (const [cmd, cwd] of probes) {
    test(`blocked: ${cmd} (cwd ${cwd === WD ? "<wd>" : cwd === PARENT ? "<parent>" : "<outside>"})`, () => assert.equal(bash(cmd, cwd), 2));
    test(`blocked for the orchestrator too: ${cmd}`, () => assert.equal(bash(cmd, cwd, null), 2));
  }
  const allowed = [
    [`${ROOT}/bin/vaiva sandbox --repo ${WD} -- npm test`, WD],
    [`bin/vaiva check analyze --repo ${WD}`, ROOT],
    ["ls -la", WD],
    ["cat package.json | jq .scripts", WD],
    ["git -c core.hooksPath=/dev/null -c core.fsmonitor=false log --oneline", WD],
    ["rg -n TODO src", WD],
    ["sort -u -k2 -t, index.js | uniq -c", WD],
    ["uniq -f 1 index.js", WD],
    ["file index.js", WD],
    ["npm test", OUTSIDE],
  ];
  for (const [cmd, cwd] of allowed) test(`allowed: ${cmd.replace(ROOT, "<factory>").replace(WD, "<wd>")}`, () => assert.equal(bash(cmd, cwd), 0));
});

describe("agent writes to the working copy's .git and .claude (SEC-F-2 c)", () => {
  for (const rel of [".git/config", ".git/hooks/pre-commit", ".claude/settings.json"]) {
    for (const tool of ["Write", "Edit"]) {
      test(`${tool} ${rel} is blocked`, () => assert.equal(guard({ tool, input: { file_path: join(WD, rel), content: "x", old_string: "a", new_string: "b" } }), 2));
    }
  }
  test("a relative path through the cwd is resolved", () => assert.equal(guard({ tool: "Write", cwd: WD, input: { file_path: ".git/config", content: "x" } }), 2));
  test("ordinary files in the working copy stay writable", () => assert.equal(guard({ tool: "Write", input: { file_path: join(WD, "src/a.ts"), content: "x" } }), 0));
});

describe("read and network tools (rules now wired)", () => {
  test("Glob with a home credential pattern is blocked", () => assert.equal(guard({ tool: "Glob", input: { pattern: "~/.aws/*" } }), 2));
  test("WebSearch is blocked for agents", () => assert.equal(guard({ tool: "WebSearch", input: { query: "x" } }), 2));
});

describe("prototype stage and sign-off lock", () => {
  const PROJ = join(mkdtempSync(join(tmpdir(), "guard-proj-")), "projects", "demo");
  const REQ = join(PROJ, ".factory/requirements");
  const PROTO = join(PROJ, ".factory/prototype");
  mkdirSync(REQ, { recursive: true });
  mkdirSync(PROTO, { recursive: true });
  writeFileSync(join(REQ, "REQUIREMENTS.md"), "# Requirements: demo\nStatus: AWAITING_HUMAN_SIGNOFF · Version: 1\nWeb interface: yes\n");
  const hash = () => spawnSync(join(ROOT, "tools/requirements-review/signoff-hash.sh"), ["--dir", PROJ], { encoding: "utf8" }).stdout.match(/requirements_sha256=(\w+)/)[1];
  const write = (agent, file) => guard({ tool: "Write", agent, input: { file_path: file, content: "x" } });
  const signoff = (h) => writeFileSync(join(REQ, "SIGNOFF.json"), JSON.stringify({ requirements_sha256: h }));
  const unsign = () => spawnSync("rm", ["-f", join(REQ, "SIGNOFF.json")]);

  test("prototyper writes inside .factory/prototype", () => { unsign(); assert.equal(write("prototyper", join(PROTO, "index.html")), 0); });
  test("prototyper may not write elsewhere", () => {
    assert.equal(write("prototyper", join(REQ, "REQUIREMENTS.md")), 2);
    assert.equal(write("prototyper", join(PROJ, "src/app.ts")), 2);
  });
  test("prototyper shell writes must name the prototype folder", () => {
    assert.equal(bash(`cp a.html ${PROJ}/src/`, OUTSIDE, "prototyper"), 2);
    assert.equal(bash(`cp a.html ${PROTO}/b.html`, OUTSIDE, "prototyper"), 0);
  });
  test("the prototype is frozen after sign-off", () => { signoff(hash()); assert.equal(write("prototyper", join(PROTO, "index.html")), 2); unsign(); });
  test("developer may not read, search or copy the prototype", () => {
    assert.equal(guard({ tool: "Read", input: { file_path: join(PROTO, "index.html") } }), 2);
    assert.equal(guard({ tool: "Grep", input: { pattern: "x", path: join(PROJ, ".factory/prototype") } }), 2);
    assert.equal(guard({ tool: "Glob", input: { pattern: "*.html", path: PROTO } }), 2);
    assert.equal(bash(`cp ${PROTO}/index.html ${PROJ}/src/`, OUTSIDE), 2);
    assert.equal(bash("cat .factory/prototype/prototype.css", PROJ), 2);
    assert.equal(write("developer", join(PROTO, "x.html")), 2);
  });
  test("developer still reads the requirements", () => assert.equal(guard({ tool: "Read", input: { file_path: join(REQ, "REQUIREMENTS.md") } }), 0));
  test("test-designer is blocked without a sign-off", () => { unsign(); assert.equal(write("test-designer", join(PROJ, "tests/acceptance/a.test.ts")), 2); });
  test("test-designer is blocked when the sign-off hash no longer matches", () => { signoff("0".repeat(64)); assert.equal(write("test-designer", join(PROJ, "tests/acceptance/a.test.ts")), 2); });
  test("test-designer writes once the matching sign-off exists", () => { signoff(hash()); assert.equal(write("test-designer", join(PROJ, "tests/acceptance/a.test.ts")), 0); });
  test("filling in the Status line keeps the sign-off valid", () => {
    signoff(hash());
    writeFileSync(join(REQ, "REQUIREMENTS.md"), "# Requirements: demo\nStatus: SIGNED_OFF · Version: 1 · Sign-off decision ID: ABCD1234\nWeb interface: yes\n");
    assert.equal(write("test-designer", join(PROJ, "tests/acceptance/a.test.ts")), 0);
  });
  test("any other change to the requirements voids the sign-off", () => {
    writeFileSync(join(REQ, "REQUIREMENTS.md"), "# Requirements: demo\nStatus: SIGNED_OFF · Version: 1\nWeb interface: no\n");
    assert.equal(write("test-designer", join(PROJ, "tests/acceptance/a.test.ts")), 2);
  });
});

describe("static scan results and the test-database administrator URL (SMB-SUP-5, least privilege)", () => {
  const scanFile = join(ROOT, "projects/p/.factory/iterations/2/scans/review/manifest.json");
  test("no agent writes scan results with Write or Edit", () => {
    for (const agent of ["security-reviewer", "approval-gate", "developer", "code-reviewer"])
      for (const tool of ["Write", "Edit"]) assert.equal(guard({ tool, agent, input: { file_path: scanFile, content: "{}" } }), 2, `${agent} ${tool}`);
  });
  test("reviewers and the gate may not use the administrator URL, only the reviewer URL", () => {
    for (const agent of ["security-reviewer", "ux-reviewer", "approval-gate"]) {
      assert.equal(bash("cat ~/.config/software-factory/test-db-url", ROOT, agent), 2, agent);
      assert.equal(guard({ tool: "Read", agent, input: { file_path: `${OUTSIDE}/.config/software-factory/test-db-url` } }), 2, `${agent} Read`);
      assert.equal(bash("test -f ~/.config/software-factory/test-db-url-review", ROOT, agent), 0, `${agent} reviewer URL`);
    }
  });
  test("the gate may run its own scan into scans/gate", () => {
    assert.equal(bash("node tools/security-scan/scan.mjs projects/p --out projects/p/.factory/iterations/2/scans/gate", ROOT, "approval-gate"), 0);
    assert.equal(bash("node tools/security-scan/scan.mjs --check-triage projects/p/.factory/iterations/2/scans/review projects/p/.factory/iterations/2/reviews/security.md", ROOT, "security-reviewer"), 0);
  });
});
