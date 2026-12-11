// ARCH-3 / SMB-DEP-4: the CI digest write-back updates both lock files for the one registry and refuses
// anything else; CI wires it after build, scan and sign, then auto-merges and tags a patch release.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { LOCK_FILES, REGISTRY, writeBack } from "../../tools/lock-writeback/writeback.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
function copy() {
  const d = mkdtempSync(join(tmpdir(), "wb-"));
  mkdirSync(join(d, "kit"));
  for (const f of LOCK_FILES) cpSync(join(ROOT, f), join(d, f));
  return d;
}
const TS = `sha256:${"ab".repeat(32)}`;
const JV = `sha256:${"cd".repeat(32)}`;

test("both lock files reference the one authoritative registry", () => {
  for (const f of LOCK_FILES) {
    const l = JSON.parse(readFileSync(join(ROOT, f), "utf8"));
    for (const p of ["typescript", "java-spring"]) assert.ok(l.images[p].startsWith(`${REGISTRY}/workbench-${p}:`), `${f} ${p}`);
  }
});

test("digests are written to both locks; other entries are untouched", () => {
  const d = copy();
  const before = JSON.parse(readFileSync(join(d, "vaiva.lock.json"), "utf8"));
  assert.deepEqual(writeBack({ typescript: TS, "java-spring": JV }, d).changed, LOCK_FILES);
  for (const f of LOCK_FILES) {
    const l = JSON.parse(readFileSync(join(d, f), "utf8"));
    assert.ok(l.images.typescript.endsWith(`@${TS}`));
    assert.ok(l.images["java-spring"].endsWith(`@${JV}`));
  }
  const after = JSON.parse(readFileSync(join(d, "vaiva.lock.json"), "utf8"));
  assert.equal(after.images.proxy, before.images.proxy);
  assert.equal(after.claudeCode, before.claudeCode);
  assert.deepEqual(writeBack({ typescript: TS }, d).changed, [], "idempotent");
});

test("placeholder-like, malformed or unknown inputs are refused", () => {
  const d = copy();
  assert.throws(() => writeBack({ typescript: `sha256:${"1".repeat(64)}` }, d), /invalid digest/);
  assert.throws(() => writeBack({ typescript: "sha256:xyz" }, d), /invalid digest/);
  assert.throws(() => writeBack({ proxy: TS }, d), /unknown profile/);
});

test("factory CI pushes to that registry and runs write-back, auto-merge and patch tagging", () => {
  const ci = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
  assert.ok(!/ghcr\.io/.test(ci), "no second registry");
  assert.match(ci, /registry\.riigipilv\.ee\/vaiva\/workbench-/);
  assert.match(ci, /tools\/lock-writeback\/writeback\.mjs/);
  assert.match(ci, /gh pr merge --auto/);
  assert.match(ci, /tag-patch:/);
});
