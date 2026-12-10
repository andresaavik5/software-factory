#!/usr/bin/env node
// Assembles the installable developer-kit plugin from kit/manifest.json (ARCH-5, FR-055 AC-3, A-45,
// ADR-F-002). Deterministic: the same commit always gives the same tree. Output layout:
//   <out>/.claude-plugin/marketplace.json   release marketplace, source ./vaiva-dev
//   <out>/vaiva-dev/                         plugin root (CLAUDE_PLUGIN_ROOT)
//     .claude-plugin/plugin.json, commands/  from kit/plugin/
//     bin/, lib/, rules/, standards/, kit/…  the declared subset, one copy of each rule
// Usage: node tools/build-kit/build.mjs [--out dist/kit]
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export function buildKit(out = join(ROOT, "dist/kit")) {
  const manifest = JSON.parse(readFileSync(join(ROOT, "kit/manifest.json"), "utf8"));
  const plugin = JSON.parse(readFileSync(join(ROOT, "kit/plugin/.claude-plugin/plugin.json"), "utf8"));
  const root = join(out, plugin.name);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  for (const entry of manifest.include) {
    const rel = entry.replace(/\/$/, "");
    const src = join(ROOT, rel);
    if (!existsSync(src)) throw new Error(`kit/manifest.json lists ${entry}, which does not exist`);
    // kit/plugin/ supplies the plugin's own files at the plugin root.
    const dst = rel === "kit/plugin" ? root : join(root, rel);
    cpSync(src, dst, { recursive: true, dereference: false, filter: (p) => !/(^|\/)(node_modules|\.DS_Store)$/.test(p) });
  }
  for (const f of readdirSync(join(root, "commands"))) {
    const body = readFileSync(join(root, "commands", f), "utf8");
    for (const m of body.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^"`\s]+)/g)) {
      if (!existsSync(join(root, m[1]))) throw new Error(`commands/${f} refers to ${m[1]}, which is not in the kit`);
    }
    if (/\$VAIVA_KIT_DIR/.test(body)) throw new Error(`commands/${f} uses VAIVA_KIT_DIR; use \${CLAUDE_PLUGIN_ROOT}`);
  }
  const market = { name: "vaiva", owner: { name: "Tervisekassa VAIVA" }, plugins: [{ name: plugin.name, version: plugin.version, source: `./${plugin.name}`, description: plugin.description }] };
  mkdirSync(join(out, ".claude-plugin"), { recursive: true });
  writeFileSync(join(out, ".claude-plugin/marketplace.json"), `${JSON.stringify(market, null, 2)}\n`);
  return { out, pluginRoot: root, version: plugin.version };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf("--out");
  const r = buildKit(i > 0 ? resolve(process.argv[i + 1]) : undefined);
  process.stdout.write(`${JSON.stringify(r)}\n`);
}
