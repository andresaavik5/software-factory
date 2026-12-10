// Shared helpers for bin/vaiva and bin/vaiva-dev (Node standard library only).
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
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

export function git(cwd, args, opts = {}) {
  return execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"], ...opts }).toString().trim();
}
export function tryGit(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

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
