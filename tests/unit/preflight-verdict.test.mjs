// Gate 8 UX-1: the preflight's last line says "passed with warnings" whenever it printed a warn line, and plain
// "passed" only when it printed none.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const PREFLIGHT = join(ROOT, "tools/build-plugin/plugin/scripts/preflight.sh");

function run(path) {
  const r = spawnSync("bash", [PREFLIGHT], { encoding: "utf8", env: { PATH: path, HOME: realpathSync(mkdtempSync(join(tmpdir(), "sf-home-"))) } });
  const lines = r.stdout.trim().split("\n");
  return { status: r.status, lines, last: lines.at(-1) };
}

test("the verdict matches the warn lines on this machine", () => {
  const r = run(process.env.PATH);
  if (r.status !== 0) return; // a required tool is missing here: the verdict is "failed", covered elsewhere
  const warned = r.lines.some((l) => l.startsWith("warn "));
  assert.equal(r.last, warned ? "Preflight passed with warnings: see the lines marked warn above." : "Preflight passed.", r.lines.join("\n"));
});

test("with the optional tools and scanners missing, it passes with warnings", { skip: process.platform === "win32" }, () => {
  const bin = realpathSync(mkdtempSync(join(tmpdir(), "sf-bin-")));
  for (const t of ["bash", "jq", "git", "node", "grep", "sed", "head", "uname", "cat", "dirname", "sort", "tr", "cut", "ls", "awk", "sw_vers", "basename", "find", "printf", "tail", "wc"]) {
    const p = spawnSync("bash", ["-c", `command -v ${t}`], { encoding: "utf8" }).stdout.trim();
    if (p.startsWith("/")) symlinkSync(p, join(bin, t));
  }
  const r = run(bin);
  assert.equal(r.status, 0, r.lines.join("\n"));
  assert.ok(r.lines.some((l) => l.startsWith("warn ")), r.lines.join("\n"));
  assert.equal(r.last, "Preflight passed with warnings: see the lines marked warn above.");
});
