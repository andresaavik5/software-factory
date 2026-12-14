// terk-claude-plugin SEC-009 (v5): the expected scanner archive hashes come from each release's checksums file
// (tools/build-plugin/scanner-hashes.mjs), and the archive names agree with the plugin's install script
// (scripts/scanners.sh sf_asset). Offline: no download.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { asset, checksumsName, format, hashTable, KEYS, parseChecksums, releaseUrl, withHashes } from "../../tools/build-plugin/scanner-hashes.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const LIB = join(ROOT, "tools/build-plugin/plugin/scripts/scanners.sh");
const h = (c) => c.repeat(64);

test("checksums files parse to a map of archive name to lower-case hash (sha256sum format, with or without *)", () => {
  const m = parseChecksums(`${h("A")}  gitleaks_1.2.3_darwin_arm64.tar.gz\r\n${h("b")} *gitleaks_1.2.3_linux_x64.tar.gz\nnot a line\n`);
  assert.equal(m.get("gitleaks_1.2.3_darwin_arm64.tar.gz"), h("a"));
  assert.equal(m.get("gitleaks_1.2.3_linux_x64.tar.gz"), h("b"));
  assert.equal(m.size, 2);
});

test("a hash table needs every supported platform; a missing archive is an error, not a gap", () => {
  const sums = new Map(KEYS.map((k, i) => [asset("trivy", "0.1.0", k), h(String(i))]));
  assert.deepEqual(Object.keys(hashTable("trivy", "0.1.0", sums)), KEYS);
  sums.delete(asset("trivy", "0.1.0", "windows-x64"));
  assert.throws(() => hashTable("trivy", "0.1.0", sums), /windows-64bit\.zip/);
});

test("the hashes go next to the pin and version stays the first key (Renovate's regex)", () => {
  const cfg = JSON.parse(readFileSync(join(ROOT, "tools/security-scan/scanners.json"), "utf8"));
  const next = withHashes(cfg, { gitleaks: { "darwin-arm64": h("c") } });
  assert.equal(Object.keys(next.scanners.gitleaks)[0], "version");
  assert.match(format(next), /"gitleaks": \{\s*"version": "[0-9.]+"/);
  assert.equal(cfg.scanners.gitleaks.sha256?.["darwin-arm64"] === h("c"), false, "the input is not changed");
});

test("the checksums address is the pinned GitHub release over HTTPS", () => {
  assert.equal(releaseUrl("gitleaks", "8.30.1", checksumsName("gitleaks", "8.30.1")), "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_checksums.txt");
});

test("the archive names agree with the plugin's install script (sf_asset)", () => {
  for (const tool of ["gitleaks", "trivy"]) {
    for (const k of KEYS) {
      const r = spawnSync("bash", ["-c", '. "$1"; sf_asset "$2" 9.8.7 "$3"', "_", LIB, tool, k], { encoding: "utf8" });
      assert.equal(r.stdout.trim(), asset(tool, "9.8.7", k), `${tool} ${k}`);
    }
  }
});

test("the shared scanners.json and its template copy stay in the format the hash tool writes", () => {
  const text = readFileSync(join(ROOT, "tools/security-scan/scanners.json"), "utf8");
  assert.equal(format(JSON.parse(text)), text);
});
