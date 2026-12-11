// Shared helpers for bin/vaiva and bin/vaiva-dev (Node standard library only).
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const sha256 = (b) => createHash("sha256").update(b).digest("hex");
export const readJson = (p, dflt = null) => {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return dflt;
  }
};
export const RULES = readJson(join(ROOT, "rules/rules.json"));

export class UserError extends Error {}

/** Parse `--flag value` pairs and positionals; `--` ends options. Flags without a value are true. */
export function parseArgs(argv) {
  const flags = {};
  const pos = [];
  let rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      rest = argv.slice(i + 1);
      break;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 0) flags[a.slice(2, eq)] = a.slice(eq + 1);
      else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) flags[a.slice(2)] = argv[++i];
      else flags[a.slice(2)] = true;
    } else pos.push(a);
  }
  return { flags, pos, rest };
}

export const need = (flags, ...names) => {
  for (const n of names) if (flags[n] === undefined || flags[n] === true || flags[n] === "") throw new UserError(`missing --${n}`);
};
export const out = (o) => process.stdout.write(`${JSON.stringify(o, null, 2)}\n`);

/**
 * Every host git call ignores repository-controlled code paths (SEC-004, SEC-F-1): no hooks, no
 * fsmonitor, no ext:: transport. Command-line -c beats repository config. Other dangerous keys
 * (filters, includes, sshCommand, gpg programs) are refused by assertCleanGitDir before publish.
 */
export const SAFE_GIT = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "protocol.ext.allow=never", "-c", "core.untrackedCache=false"];

export function git(cwd, args, opts = {}) {
  return execFileSync("git", [...SAFE_GIT, ...args], { cwd, stdio: ["ignore", "pipe", "pipe"], ...opts }).toString().trim();
}
export function tryGit(cwd, args, opts = {}) {
  const r = spawnSync("git", [...SAFE_GIT, ...args], { cwd, encoding: "utf8", ...opts });
  return r.status === 0 ? r.stdout.trim() : null;
}

/**
 * Host git that must never read a repository's config (SEC-F-16): doctor checks, the credential
 * helper and clones run from an empty private directory (or the factory ROOT), with system config
 * off and repository discovery stopped at that directory. Only the engineer's global config applies.
 */
let neutral = null;
export function neutralDir() {
  if (!neutral || !existsSync(neutral)) neutral = mkdtempSync(join(tmpdir(), "vaiva-git-"));
  return neutral;
}
export function isolatedGitEnv(cwd, base = process.env) {
  return { ...base, GIT_CONFIG_NOSYSTEM: "1", GIT_CEILING_DIRECTORIES: dirname(cwd), GIT_TERMINAL_PROMPT: "0" };
}
/** Read-only git in the factory ROOT (trusted), isolated from system config and outer repositories. */
export const rootGit = (args) => tryGit(ROOT, args, { env: isolatedGitEnv(ROOT) });

const SKIP = new Set([".git", "node_modules", "target", "dist", "build", ".vaiva-report"]);
/** Repository files (relative paths), skipping VCS, dependency and build directories. */
export function walk(dir, base = dir, outList = []) {
  if (!existsSync(dir)) return outList;
  for (const n of readdirSync(dir)) {
    if (SKIP.has(n)) continue;
    const p = join(dir, n);
    const st = statSync(p, { throwIfNoEntry: false });
    if (!st) continue;
    if (st.isDirectory()) walk(p, base, outList);
    else if (st.isFile() && st.size < 2_000_000) outList.push(relative(base, p));
  }
  return outList;
}
export const text = (dir, rel) => {
  try {
    return readFileSync(join(dir, rel), "utf8");
  } catch {
    return "";
  }
};

/** Secret scan of a text: [{ line, rule }] (values are never returned). */
export function scanSecrets(content) {
  const found = [];
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    for (const r of RULES.secrets) if (new RegExp(r.pattern).test(lines[i])) found.push({ line: i + 1, rule: r.id });
  }
  return found;
}
export const isEnvFile = (rel) => /(^|\/)\.env(\.[\w-]+)?$/.test(rel) && !/\.env\.(example|sample|template)$/.test(rel);

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** Append a record to a hash-chained JSONL file (prev_hash = sha256 of the previous line + "\n"). */
export function chainHead(textContent) {
  const lines = textContent.split("\n").filter((l) => l.trim());
  return lines.length ? sha256(`${lines.at(-1)}\n`) : "genesis";
}
export function verifyChain(textContent) {
  const lines = textContent.split("\n").filter((l) => l.trim());
  let prev = "genesis";
  for (let i = 0; i < lines.length; i++) {
    let rec;
    try {
      rec = JSON.parse(lines[i]);
    } catch {
      return { ok: false, brokenAt: i + 1, count: lines.length, head: prev };
    }
    if (rec?.prev_hash !== prev) return { ok: false, brokenAt: i + 1, count: lines.length, head: prev };
    prev = sha256(`${lines[i]}\n`);
  }
  return { ok: true, count: lines.length, head: prev };
}

/** Repository-local config keys a normal clone has; anything else (filters, includes, sshCommand, gpg.*, hooksPath, fsmonitor, aliases…) is refused. */
const SAFE_LOCAL_KEYS = [
  /^core\.(repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks)$/,
  /^remote\.[^\s]+\.(url|fetch)$/,
  /^branch\.[^\s]+\.(remote|merge)$/,
  /^extensions\.objectformat$/,
  /^user\.(name|email)$/,
];

/**
 * Refuse a working copy whose .git could steer host git into running code (SEC-F-1): the git dir
 * must be a plain directory, `.git/config` may only hold the keys of a normal clone (read without
 * includes), and `.git/hooks` may only hold the stock `*.sample` files.
 */
export function assertCleanGitDir(work) {
  const dir = join(work, ".git");
  let st;
  try {
    st = lstatSync(dir);
  } catch {
    throw new UserError(`${work} is not a git working copy`);
  }
  if (!st.isDirectory()) throw new UserError("the working copy's .git is not a plain directory; refusing to run git on it");
  const cfg = join(dir, "config");
  const r = spawnSync("git", ["config", "--file", cfg, "--no-includes", "--list", "--name-only"], { encoding: "utf8", env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } });
  if (r.status !== 0) throw new UserError("the working copy's .git/config cannot be read; nothing was published");
  const bad = r.stdout.split("\n").filter(Boolean).filter((k) => !SAFE_LOCAL_KEYS.some((re) => re.test(k.toLowerCase())));
  if (bad.length) throw new UserError(`the working copy's .git/config sets ${[...new Set(bad)].join(", ")}; repository-controlled git settings are not allowed, nothing was run`);
  for (const extra of ["config.worktree", "commondir"]) if (existsSync(join(dir, extra))) throw new UserError(`the working copy has .git/${extra}; nothing was run`);
  const hooks = join(dir, "hooks");
  const planted = existsSync(hooks) ? readdirSync(hooks).filter((f) => !f.endsWith(".sample")) : [];
  if (planted.length) throw new UserError(`the working copy has git hooks (${planted.join(", ")}); nothing was run`);
}
