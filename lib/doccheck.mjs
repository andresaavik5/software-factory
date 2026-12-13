// `vaiva doc-check`: the guides must name every command, agent and CLI subcommand, and every
// /command in the guides must exist (FR-046 AC-1).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const SUBCOMMANDS = {
  vaiva: ["version", "doctor", "login", "claim", "handover", "release", "check", "sandbox", "record-owner-decision", "record-answer", "render", "publish", "resume", "verify-trail", "doc-check"],
  "vaiva-dev": ["doctor", "check", "capture", "package"],
};
const DOCS = ["ONBOARDING.md", "HANDOVER.md", "PROCESS.md", "DEVELOPER-GUIDE.md"];
const names = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".md")).map((f) => f.slice(0, -3)) : []);

export function docCheck(root) {
  const text = DOCS.map((d) => (existsSync(join(root, d)) ? readFileSync(join(root, d), "utf8") : "")).join("\n");
  const commands = names(join(root, ".claude/commands"));
  const missing = [];
  // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- n is the name of one of this repo's own command or agent files, with every regex metacharacter escaped
  const mentioned = (n) => new RegExp(`(^|[^\\w-])${n.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&")}($|[^\\w-])`, "m").test(text);
  for (const c of commands) if (!mentioned(c)) missing.push({ item: c, kind: "command" });
  for (const a of names(join(root, ".claude/agents"))) if (!mentioned(a)) missing.push({ item: a, kind: "agent" });
  for (const [bin, subs] of Object.entries(SUBCOMMANDS)) {
    for (const s of subs) if (!new RegExp(`${bin}\\s+${s}\\b`).test(text)) missing.push({ item: `${bin} ${s}`, kind: "subcommand" });
  }
  const unknown = [...new Set([...text.matchAll(/(^|[\s`(])\/((?:vaiva|factory)[a-z0-9-]*)(?![\w/-])/g)].map((m) => m[2]))].filter((c) => !commands.includes(c));
  return { ok: missing.length === 0 && unknown.length === 0, missing, unknown };
}
