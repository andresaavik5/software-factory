#!/usr/bin/env node
// Fills in the expected SHA-256 of each gitleaks and trivy release archive next to its pin in
// tools/security-scan/scanners.json and its unchanged copy in templates/project/.github/security-scan/
// (terk-claude-plugin SEC-009, human decision 67A2CACC; ADR-F-007). The hashes come from each release's own
// checksums file on GitHub; nobody types them in. CI runs it on the branch that moves a pin
// (.github/workflows/scanner-hashes.yml) and commits the result to that branch.
//
//   node tools/build-plugin/scanner-hashes.mjs --check   exit 1 if a hash is missing or differs from the release
//   node tools/build-plugin/scanner-hashes.mjs --write   write the hashes into both files
//
// Not part of the plugin (it uses the network). The platform keys and archive names match scripts/scanners.sh
// (sf_asset); tests/unit/scanner-hashes.test.mjs checks that they agree.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
export const FILES = ['tools/security-scan/scanners.json', 'templates/project/.github/security-scan/scanners.json'];
export const KEYS = ['darwin-arm64', 'darwin-x64', 'windows-x64', 'linux-x64'];
export const REPOS = { gitleaks: 'gitleaks/gitleaks', trivy: 'aquasecurity/trivy' };

/** The release archive name of a tool version for a platform key (the same names as sf_asset in scanners.sh). */
export function asset(tool, v, key) {
  const names = {
    gitleaks: { 'darwin-arm64': `gitleaks_${v}_darwin_arm64.tar.gz`, 'darwin-x64': `gitleaks_${v}_darwin_x64.tar.gz`, 'windows-x64': `gitleaks_${v}_windows_x64.zip`, 'linux-x64': `gitleaks_${v}_linux_x64.tar.gz` },
    trivy: { 'darwin-arm64': `trivy_${v}_macOS-ARM64.tar.gz`, 'darwin-x64': `trivy_${v}_macOS-64bit.tar.gz`, 'windows-x64': `trivy_${v}_windows-64bit.zip`, 'linux-x64': `trivy_${v}_Linux-64bit.tar.gz` },
  };
  return names[tool][key];
}
export const checksumsName = (tool, v) => `${tool}_${v}_checksums.txt`;
export const releaseUrl = (tool, v, file) => `https://github.com/${REPOS[tool]}/releases/download/v${v}/${file}`;

/** "<sha256>  <file>" lines (sha256sum format) to a Map of file name to lower-case hash. */
export function parseChecksums(text) {
  const out = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = line.trim().match(/^([0-9a-fA-F]{64})\s+\*?(\S+)$/);
    if (m) out.set(m[2], m[1].toLowerCase());
  }
  return out;
}

/** The hash table of one tool for its pinned version, from that release's checksums. Throws when one is missing. */
export function hashTable(tool, v, sums) {
  const table = {};
  for (const k of KEYS) {
    const h = sums.get(asset(tool, v, k));
    if (!h) throw new Error(`${checksumsName(tool, v)} has no entry for ${asset(tool, v, k)}`);
    table[k] = h;
  }
  return table;
}

/** The config with scanners.<tool>.sha256 replaced; "version" stays the first key (Renovate's regex needs it). */
export function withHashes(cfg, tables) {
  const next = structuredClone(cfg);
  for (const [tool, table] of Object.entries(tables)) next.scanners[tool].sha256 = table;
  return next;
}
export const format = (cfg) => `${JSON.stringify(cfg, null, 2)}\n`;

async function fetchText(url) {
  const r = await fetch(url, { redirect: 'follow' });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.text();
}

async function main(mode) {
  if (!['--check', '--write'].includes(mode)) {
    console.error('usage: scanner-hashes.mjs --check | --write');
    return 2;
  }
  const cfg = JSON.parse(readFileSync(join(ROOT, FILES[0]), 'utf8'));
  const tables = {};
  for (const tool of Object.keys(REPOS)) {
    const v = cfg.scanners[tool].version;
    tables[tool] = hashTable(tool, v, parseChecksums(await fetchText(releaseUrl(tool, v, checksumsName(tool, v)))));
  }
  const text = format(withHashes(cfg, tables));
  const stale = FILES.filter((f) => readFileSync(join(ROOT, f), 'utf8') !== text);
  if (mode === '--check') {
    console.log(stale.length ? `stale: ${stale.join(', ')}` : 'scanner hashes match the releases');
    return stale.length ? 1 : 0;
  }
  for (const f of stale) writeFileSync(join(ROOT, f), text);
  console.log(stale.length ? `updated: ${stale.join(', ')}` : 'scanner hashes already up to date');
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv[2]).then(
    (code) => { process.exitCode = code; },
    (e) => { console.error(`scanner-hashes: ${e.message}`); process.exitCode = 1; },
  );
}
