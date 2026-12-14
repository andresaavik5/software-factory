// terk-claude-plugin requirements v6 (FR-018 AC-6, A-39, human E242D3B3 and 1DC888DE; ADR-F-008): the Windows status
// comes from the Desktop check records alone, and the README and the setup guide must match it.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { STATUS_DOCS, windowsDocProblems, windowsStatus } from "../../tools/build-plugin/build.mjs";

const CHECKS = "tools/build-plugin/desktop-checks";
const NOTICE = "<!-- windows-untested -->Windows 11 on x64 is untested.<!-- /windows-untested -->";
function repo(records = {}, docs = {}) {
  const root = mkdtempSync(join(tmpdir(), "sf-winstatus-"));
  mkdirSync(join(root, CHECKS), { recursive: true });
  for (const [f, rec] of Object.entries(records)) writeFileSync(join(root, CHECKS, f), typeof rec === "string" ? rec : JSON.stringify(rec));
  for (const f of STATUS_DOCS) {
    mkdirSync(join(root, dirname(f)), { recursive: true });
    writeFileSync(join(root, f), docs[f] ?? `before ${NOTICE} after\n`);
  }
  return root;
}
const win = (v, extra = {}) => ({ claudeCode: v, platform: "windows", result: "passed", decision: "ABCDEF12", date: "2026-12-14", ...extra });

describe("FR-018 AC-6: the Windows status comes from the Desktop check records", () => {
  test("no record, macOS records only, or a Windows record that is failed or has no decision ID: untested", () => {
    assert.equal(windowsStatus(repo()), "untested");
    assert.equal(windowsStatus(repo({ "claude-code-2.1.0.json": { claudeCode: "2.1.0", result: "passed", decision: "X" } })), "untested");
    for (const rec of [win("2.1.0", { result: "failed" }), win("2.1.0", { decision: "" }), win("2.1.0", { decision: "  " }), win("2.1.0", { decision: undefined })]) {
      assert.equal(windowsStatus(repo({ "claude-code-2.1.0.windows.json": rec })), "untested", JSON.stringify(rec));
    }
    assert.equal(windowsStatus(repo({ "claude-code-2.1.0.windows.json": "{ not json" })), "untested");
  });
  test("one passed Windows record with a decision ID, for any line and under either file name: checked", () => {
    assert.equal(windowsStatus(repo({ "claude-code-2.1.0.windows.json": win("2.1.0") })), "checked");
    assert.equal(windowsStatus(repo({ "claude-code-9.9.0.json": win("9.9.0") })), "checked");
  });
  test("a missing records folder means untested", () => {
    assert.equal(windowsStatus(mkdtempSync(join(tmpdir(), "sf-winstatus-empty-"))), "untested");
  });
});

describe("FR-018 AC-6: the README and the guide must match the status", () => {
  test("untested with the notice in both files, and checked with it in neither, pass", () => {
    assert.deepEqual(windowsDocProblems(repo(), "untested"), []);
    const plain = Object.fromEntries(STATUS_DOCS.map((f) => [f, "Windows 11 on x64 is supported.\n"]));
    assert.deepEqual(windowsDocProblems(repo({}, plain), "checked"), []);
  });
  test("checked while a file still carries the notice fails and names that file only", () => {
    const [readme, guide] = STATUS_DOCS;
    const p = windowsDocProblems(repo({}, { [readme]: "supported\n" }), "checked");
    assert.equal(p.length, 1);
    assert.match(p[0], /plugin-setup-guide\.html/);
    assert.match(windowsDocProblems(repo({}, { [guide]: "supported\n" }), "checked")[0], /README\.md/);
  });
  test("untested while a file lacks the notice fails and names that file", () => {
    const [readme] = STATUS_DOCS;
    const p = windowsDocProblems(repo({}, { [readme]: "nothing here\n" }), "untested");
    assert.equal(p.length, 1);
    assert.match(p[0], /README\.md/);
  });
  test("a missing file or an unbalanced marker pair is a problem", () => {
    const [readme, guide] = STATUS_DOCS;
    const root = repo({}, { [guide]: "<!-- windows-untested -->open but never closed\n" });
    assert.match(windowsDocProblems(root, "untested").join("\n"), /plugin-setup-guide\.html.*(pair|close)/);
    const missing = repo();
    writeFileSync(join(missing, readme), "");
    assert.match(windowsDocProblems(missing, "untested").join("\n"), /README\.md/);
  });
  test("the documented files are the plugin README and the setup guide", () => {
    assert.deepEqual(STATUS_DOCS, ["tools/build-plugin/plugin/README.md", "docs/plugin-setup-guide.html"]);
  });
});
