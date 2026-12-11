#!/usr/bin/env node
// Digest write-back (ARCH-3, SMB-DEP-4, ADR-F-003): after factory CI has built, scanned and signed the
// workbench images in the one authoritative registry, this rewrites their digests in both lock files.
// CI commits the result on a branch, auto-merges it when green, and the merge tags a patch release.
// Usage: node tools/lock-writeback/writeback.mjs --typescript sha256:<64 hex> --java-spring sha256:<64 hex>
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const REGISTRY = "registry.riigipilv.ee/vaiva";
export const LOCK_FILES = ["vaiva.lock.json", "kit/vaiva-dev.lock.json"];
const PROFILES = ["typescript", "java-spring"];

/** Replace the digests of the named profiles; refuses foreign registries and malformed digests. */
export function writeBack(digests, root = ROOT) {
  for (const [p, d] of Object.entries(digests)) {
    if (!PROFILES.includes(p)) throw new Error(`unknown profile ${p}`);
    if (!/^sha256:[0-9a-f]{64}$/.test(d) || /^sha256:([0-9a-f])\1{63}$/.test(d)) throw new Error(`invalid digest for ${p}: ${d}`);
  }
  const changed = [];
  for (const rel of LOCK_FILES) {
    const file = join(root, rel);
    const lock = JSON.parse(readFileSync(file, "utf8"));
    let touched = false;
    for (const [p, d] of Object.entries(digests)) {
      const ref = lock.images?.[p];
      if (!ref) continue;
      const m = /^([^@]+)@sha256:[0-9a-f]{64}$/.exec(ref);
      if (!m || !m[1].startsWith(`${REGISTRY}/workbench-${p}:`)) throw new Error(`${rel}: images.${p} is not in ${REGISTRY}: ${ref}`);
      const next = `${m[1]}@${d}`;
      if (next !== ref) {
        lock.images[p] = next;
        touched = true;
      }
    }
    if (touched) {
      writeFileSync(file, `${JSON.stringify(lock, null, 2)}\n`);
      changed.push(rel);
    }
  }
  return { changed };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const digests = {};
  for (const p of PROFILES) {
    const i = process.argv.indexOf(`--${p}`);
    if (i > 0) digests[p] = process.argv[i + 1];
  }
  process.stdout.write(`${JSON.stringify(writeBack(digests))}\n`);
}
