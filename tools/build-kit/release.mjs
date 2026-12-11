#!/usr/bin/env node
// Publishes the assembled developer kit as a commit on the `kit-release` branch (ARCH-5, FR-049 AC-1,
// ADR-F-002). The factory release job runs this on every release tag and pushes the branch; the install
// command in DEVELOPER-GUIDE.md points at that branch, so engineers install the assembled plugin, not the
// source tree. Git plumbing only (a private index, no worktree checkout).
// Usage: node tools/build-kit/release.mjs [--repo .] [--branch kit-release] [--message "kit vX"]
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildKit } from "./build.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const KIT_BRANCH = "kit-release";

/** The install command's marketplace source, as written in DEVELOPER-GUIDE.md: "<git url>#<branch>". */
export function guideMarketplace(guide = readFileSync(join(ROOT, "DEVELOPER-GUIDE.md"), "utf8")) {
  const m = /claude plugin marketplace add (\S+)/.exec(guide);
  if (!m) return null;
  const [url, ref = ""] = m[1].split("#");
  return { url, ref };
}

export function releaseKit({ repo = ROOT, branch = KIT_BRANCH, message } = {}) {
  const out = mkdtempSync(join(tmpdir(), "kit-release-"));
  const index = join(out, "..", `${out.split("/").pop()}.index`);
  try {
    const { version } = buildKit(join(out, "tree"));
    const env = { ...process.env, GIT_INDEX_FILE: index, GIT_CONFIG_NOSYSTEM: "1" };
    const g = (args, extra = {}) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-C", repo, ...args], { env, encoding: "utf8", ...extra }).trim();
    g(["--work-tree", join(out, "tree"), "add", "-A", "--force", "."]);
    const tree = g(["write-tree"]);
    let parent = "";
    try {
      parent = g(["rev-parse", "--verify", "-q", `refs/heads/${branch}`]);
    } catch {}
    if (parent && g(["rev-parse", `${parent}^{tree}`]) === tree) return { branch, commit: parent, version, changed: false };
    const commit = g(["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", message ?? `vaiva-dev kit ${version}`]);
    g(["update-ref", `refs/heads/${branch}`, commit, ...(parent ? [parent] : [])]);
    return { branch, commit, version, changed: true };
  } finally {
    rmSync(out, { recursive: true, force: true });
    rmSync(index, { force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (n) => {
    const i = process.argv.indexOf(`--${n}`);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  process.stdout.write(`${JSON.stringify(releaseKit({ repo: arg("repo") ? resolve(arg("repo")) : ROOT, branch: arg("branch") ?? KIT_BRANCH, message: arg("message") }))}\n`);
}
