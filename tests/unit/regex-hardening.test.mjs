// Static scan triage 2026-12-13: the regex rewrites in lib/checks keep their results and run in
// linear time on hostile repository content.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hollowCheck } from "../../lib/checks/adoption.mjs";
import { externalDependencies } from "../../lib/checks/analyze.mjs";
import { docCheck } from "../../lib/doccheck.mjs";

const scratch = () => mkdtempSync(join(tmpdir(), "regex-hardening-"));
const hollow = (code) => {
  const f = join(scratch(), "x.test.js");
  writeFileSync(f, code);
  return hollowCheck({ file: f }).reasons;
};
const urls = (line) => {
  const dir = scratch();
  writeFileSync(join(dir, "a.js"), line);
  return externalDependencies(dir, ["a.js"]).filter((d) => d.source === "url").map((d) => d.name);
};
const fast = (fn, ms = 1500) => {
  const t = performance.now();
  fn();
  assert.ok(performance.now() - t < ms, `took ${Math.round(performance.now() - t)} ms`);
};

test("swallowed-assertion: same verdicts as before", () => {
  assert.ok(hollow("test('a', () => { try { expect(f()).toBe(1) } catch (e) {} })").includes("swallowed-assertion"));
  assert.ok(hollow("test('a', () => { try{assert.ok(f())}catch{} })").includes("swallowed-assertion"));
  assert.ok(!hollow("test('a', () => { try { expect(f()).toBe(1) } catch (e) { log(e) } })").includes("swallowed-assertion"));
  assert.ok(!hollow("test('a', () => { try { f() } catch (e) {} expect(1).toBe(g()) })").includes("swallowed-assertion"));
});

test("swallowed-assertion: linear on a long brace-free run of assertions", () => {
  fast(() => hollow("try{" + "expect ".repeat(300000) + "{"));
});

test("mock-only: an assertion on the mock itself, not on a name it starts with", () => {
  const mock = "const fn = jest.fn();\ntest('a', () => { fn(); expect(fn).toHaveBeenCalled() })";
  assert.ok(hollow(mock).includes("mock-only"));
  assert.ok(hollow(mock.replace("expect(fn)", "expect(\n  fn)")).includes("mock-only"));
  assert.ok(!hollow(mock.replace("expect(fn)", "expect(fnResult)")).includes("mock-only"));
  assert.ok(!hollow(mock.replace("expect(fn)", "expect(other)")).includes("mock-only"));
});

test("external URLs: a trailing // comment is ignored, as before", () => {
  assert.deepEqual(urls("const a = 'https://api.example.com/x'; // see https://docs.example.org"), ["api.example.com"]);
  assert.deepEqual(urls("const a = 1; // https://docs.example.org"), []);
  // Unchanged quirk of the old regex: "." stops at \r, so a comment before a \r is not stripped.
  assert.deepEqual(urls("const a = 1; // https://docs.example.org\r"), ["docs.example.org"]);
  assert.deepEqual(urls("const a = 1; \r// https://docs.example.org"), []);
});

test("external URLs: linear on one long line of comment markers", () => {
  fast(() => urls(" //".repeat(200000) + "\r"));
});

test("doc-check: a command name with regex metacharacters is matched literally", () => {
  const root = scratch();
  const commands = join(root, ".claude", "commands");
  mkdirSync(commands, { recursive: true });
  for (const n of ["x(y", "a.b"]) writeFileSync(join(commands, `${n}.md`), "");
  writeFileSync(join(root, "ONBOARDING.md"), "Run x(y first, then axb.");
  const missing = docCheck(root).missing.filter((m) => m.kind === "command").map((m) => m.item);
  assert.deepEqual(missing, ["a.b"]);
});
