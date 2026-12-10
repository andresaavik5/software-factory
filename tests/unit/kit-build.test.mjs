// ARCH-5: the plugin assembled from kit/manifest.json runs from a scratch copy, with commands that
// resolve through ${CLAUDE_PLUGIN_ROOT}.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildKit } from "../../tools/build-kit/build.mjs";

test("the assembled kit installs from its marketplace into a scratch directory and doctor runs", () => {
  const out = mkdtempSync(join(tmpdir(), "kit-build-"));
  const { pluginRoot } = buildKit(out);
  const market = JSON.parse(readFileSync(join(out, ".claude-plugin/marketplace.json"), "utf8"));
  const p = market.plugins.find((x) => x.name === "vaiva-dev");
  assert.ok(p, "the release marketplace lists vaiva-dev");
  // "Install": copy the plugin source the marketplace points at into an unrelated directory.
  const installed = join(mkdtempSync(join(tmpdir(), "kit-install-")), "vaiva-dev");
  cpSync(join(out, p.source), installed, { recursive: true });
  assert.ok(existsSync(join(installed, ".claude-plugin/plugin.json")));
  for (const sub of ["doctor", "check", "capture", "package"]) {
    const body = readFileSync(join(installed, "commands", `vaiva-dev-${sub}.md`), "utf8");
    assert.match(body, /\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/vaiva-dev/);
  }
  assert.ok(readdirSync(join(installed, "rules")).length > 0, "rules shipped with the kit");
  const r = spawnSync(process.execPath, [join(installed, "bin/vaiva-dev"), "doctor"], { encoding: "utf8", cwd: tmpdir(), env: { PATH: process.env.PATH, HOME: tmpdir(), VAIVA_CONTAINER_RUNTIME: "false" } });
  const d = JSON.parse(r.stdout);
  assert.ok(Array.isArray(d.checks) && d.checks.length >= 3, "doctor reports its checks");
  assert.equal(d.kitVersion, p.version);
});
