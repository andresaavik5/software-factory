// `vaiva version`: what exactly is running (FR-047 AC-1, FR-056 AC-3).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readJson, ROOT, RULES, sha256, tryGit } from "./util.mjs";

export function lock() {
  return readJson(join(ROOT, "vaiva.lock.json"), {});
}

export function versionInfo() {
  const l = lock();
  const tag = tryGit(ROOT, ["describe", "--tags", "--exact-match", "HEAD"]);
  return {
    version: tag || "unreleased",
    commit: tryGit(ROOT, ["rev-parse", "HEAD"]) ?? "unknown",
    lockHash: sha256(readFileSync(join(ROOT, "vaiva.lock.json"))),
    claudeCodeVersion: l.claudeCode,
    modelId: l.modelId,
    imageDigests: l.images ?? {},
    rulesVersion: RULES.version,
  };
}
