#!/usr/bin/env node
// Assembles the `software-factory` Claude Code plugin and its `terk` marketplace from this repository
// (ADR-F-005, terk-claude-plugin FR-004, FR-009 AC-2, FR-010, FR-013, NFR-008, SEC-004). Deterministic: the
// same commit always gives a byte-identical tree. Writes only under --out. Output layout:
//   <out>/.claude-plugin/marketplace.json   marketplace "terk", plugin source ./software-factory
//   <out>/sbom.cdx.json                     CycloneDX SBOM of the plugin tree (SEC-006)
//   <out>/software-factory/                 plugin root (CLAUDE_PLUGIN_ROOT)
//     .claude-plugin/plugin.json, hooks/hooks.json, commands/factory-preflight.md, scripts/, README.md,
//     CHANGELOG.md                         from tools/build-plugin/plugin/
//     agents/<agent>.md, commands/factory-*.md
//                                          .claude/agents and .claude/commands with the documented path
//                                          substitutions (substitutions.json) and no other change
//     CLAUDE.md, .claude/hooks/, tools/, templates/, standards/, platform/
//                                          shared files, unchanged, at their repository paths
// Usage: node tools/build-plugin/build.mjs --out <dir>
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '../..');
export const MARKETPLACE = 'terk';
export const AGENTS = ['requirements-analyst', 'prototyper', 'test-designer', 'developer', 'architecture-reviewer', 'security-reviewer', 'code-reviewer', 'ux-reviewer', 'ui-reviewer', 'approval-gate'];
export const COMMANDS = ['factory-new', 'factory-run', 'factory-status', 'factory-trace'];
// Shared files, copied to the same relative path in the plugin. Not the VAIVA workbench (bin/, lib/, kit/, rules/).
const SHARED = ['CLAUDE.md', '.claude/hooks/', 'tools/workspace.mjs', 'tools/requirements-review/', 'tools/factory-status/', 'tools/security-scan/', 'templates/', 'standards/', 'platform/README.md'];
// The maintainer's old status-page artifact record; publishing is opted in outside the workspace (publish-target.mjs).
const NOT_SHIPPED = new Set(['tools/factory-status/artifact.json']);
const SOURCE = 'tools/build-plugin/plugin';

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const CHANGELOG_VERSION = /^#+\s*\[?v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/m;
// FR-009 AC-2: nothing may need an interactive terminal, the claude CLI or a shell profile.
const INTERACTIVE = [
  [/(^|[\s;&|`($])claude\s+(-p\b|--print\b|plugin\b|mcp\b|config\b|update\b|doctor\b|--resume\b|--continue\b|-c\b)/m, 'calls the claude CLI'],
  [/\/dev\/tty|\bread\s+(-[a-zA-Z]+\s+)*-[a-zA-Z]*p\b|\bstty\b/, 'reads from a terminal'],
  [/(\bsource|(^|[\s;&|])\.)\s+["']?(~|\$HOME|\$\{HOME\})\/\.(bashrc|bash_profile|zshrc|zprofile|profile)\b|\b(bash|zsh)\s+-[a-zA-Z]*[li]\b/m, 'relies on a shell profile'],
];
// Repository directories that exist only in a clone. A plugin file may name them only through ${CLAUDE_PLUGIN_ROOT}.
const BARE_PATH = /(?<![\w./${}-])((?:\.claude|bin|lib|kit|rules|platform|samples|standards|templates|tools|images)\/[\w./<>*-]*)/g;
const PLUGIN_REF = /\$\{?CLAUDE_PLUGIN_ROOT\}?\/([A-Za-z0-9_.@+/-]+)/g;

const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const read = (p) => readFileSync(p, 'utf8');

export const applySubstitutions = (text, subs) => subs.reduce((t, s) => t.split(s.from).join(s.to), text);
/** Repository-only paths a plugin text names without ${CLAUDE_PLUGIN_ROOT}. */
export const barePaths = (text) => [...text.matchAll(BARE_PATH)].map((m) => m[1].replace(/[.,:;]+$/, ''));
/** Paths a plugin text names through ${CLAUDE_PLUGIN_ROOT}. */
export const pluginRefs = (text) => [...text.matchAll(PLUGIN_REF)].map((m) => m[1].replace(/[.,:;]+$/, '')).filter(Boolean);
export const interactiveUses = (text) => INTERACTIVE.filter(([re]) => re.test(text)).map(([, what]) => what);
// FR-009 AC-2 (v4): a hook command starts its script through bash, so it runs without the executable bit and on
// Windows (Git for Windows' bash; ADR-F-006).
export const BASH_FIRST = /^\s*(?:"[^"]*[\\/])?bash(?:\.exe)?"?\s+\S/;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const MAX_PATH = 100;

/**
 * FR-010 AC-4 (v4): problems that would break the tree on Windows. `files` are paths relative to the plugin root
 * with forward slashes; `hasCr` and `isLink` look at one of them. Each problem names the file.
 */
export function windowsProblems(files, { hasCr = () => false, isLink = () => false } = {}) {
  const problems = [];
  const seen = new Map();
  const parts = new Set();
  for (const f of files) {
    if (isLink(f)) problems.push(`${f}: a symbolic link; Windows needs a privilege to create one, so ship the file itself`);
    if (hasCr(f)) problems.push(`${f}: a text file with a CR character (Windows line ending); save it with LF line endings`);
    if (f.length > MAX_PATH) problems.push(`${f}: the path is ${f.length} characters long; keep paths in the plugin within ${MAX_PATH} characters (Windows path budget)`);
    const segs = f.split('/');
    segs.forEach((_, i) => parts.add(segs.slice(0, i + 1).join('/')));
  }
  for (const p of [...parts].sort()) {
    const name = p.slice(p.lastIndexOf('/') + 1);
    if (RESERVED.test(name)) problems.push(`${p}: "${name}" is a reserved name on Windows (con, prn, aux, nul, com1-com9, lpt1-lpt9); rename it`);
    if (/[<>:"|?*]/.test(name)) problems.push(`${p}: "${name}" contains a character Windows does not allow in names (< > : " | ? *); rename it`);
    if (/[. ]$/.test(name)) problems.push(`${p}: "${name}" ends in a dot or a space, which Windows drops; rename it`);
    const k = p.toLowerCase();
    if (seen.has(k)) problems.push(`${p} and ${seen.get(k)} differ only in letter case, which Windows cannot hold in one folder; rename one`);
    else seen.set(k, p);
  }
  return problems;
}
export const changelogVersion = (text) => (text.match(CHANGELOG_VERSION) || [])[1];

/** The CHANGELOG for a release version: an automatic entry on top when CI bumps past the source version. */
export function changelogFor(text, version) {
  if (changelogVersion(text) === version) return text;
  const entry = `## ${version}\n- Automatic release: packaged files changed since the previous release (see the repository history).\n\n`;
  const i = text.search(CHANGELOG_VERSION);
  return i < 0 ? `${text.trimEnd()}\n\n${entry}` : `${text.slice(0, i)}${entry}${text.slice(i)}`;
}

/** Source files of the checkout (tracked and new, not ignored), so the same commit gives the same plugin. */
function sourceFiles(root) {
  try {
    const out = execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-C', root, 'ls-files', '-z', '-co', '--exclude-standard'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split('\0').filter((f) => f && existsSync(join(root, f)) && lstatSync(join(root, f)).isFile()).sort();
  } catch {
    return walk(root).filter((f) => !/^(\.git|node_modules|projects|logs|dist)\//.test(f));
  }
}
function walk(dir, base = dir) {
  const out = [];
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    const st = lstatSync(p);
    if (st.isDirectory()) out.push(...walk(p, base));
    else if (st.isFile()) out.push(relative(base, p));
  }
  return out;
}
function put(dst, content, executable) {
  mkdirSync(dirname(dst), { recursive: true });
  writeFileSync(dst, content);
  chmodSync(dst, executable ? 0o755 : 0o644);
}
const isExecutable = (p) => (statSync(p).mode & 0o111) !== 0;

/** The version sources must agree (NFR-008). Returns the source version. */
export function sourceVersion(root = ROOT) {
  const manifest = JSON.parse(read(join(root, SOURCE, '.claude-plugin/plugin.json')));
  const top = changelogVersion(read(join(root, SOURCE, 'CHANGELOG.md')));
  if (!SEMVER.test(String(manifest.version))) throw new Error(`${SOURCE}/.claude-plugin/plugin.json: version "${manifest.version}" is not a semantic version`);
  if (top !== manifest.version) throw new Error(`version mismatch: ${SOURCE}/.claude-plugin/plugin.json has version ${manifest.version} but the newest ${SOURCE}/CHANGELOG.md entry is ${top ?? 'missing'}; give both the same version`);
  return manifest.version;
}

// FR-018 AC-6 (v6, A-39, ADR-F-008): Windows is "untested" until the Desktop check records hold one passed Windows
// record with a human decision ID, for any Claude Code version; then it is "checked" for good (human 1DC888DE).
export const CHECKS_DIR = 'tools/build-plugin/desktop-checks';
/** The files that carry the untested notice, marked <!-- windows-untested --> … <!-- /windows-untested -->. */
export const STATUS_DOCS = [`${SOURCE}/README.md`, 'docs/plugin-setup-guide.html'];
const NOTICE_OPEN = /<!--\s*windows-untested\s*-->/g;
const NOTICE_CLOSE = /<!--\s*\/windows-untested\s*-->/g;

export function windowsStatus(root = ROOT) {
  const dir = join(root, CHECKS_DIR);
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
  const passed = files.some((f) => {
    try {
      const r = JSON.parse(read(join(dir, f)));
      return r.platform === 'windows' && r.result === 'passed' && typeof r.decision === 'string' && r.decision.trim() !== '';
    } catch {
      return false;
    }
  });
  return passed ? 'checked' : 'untested';
}

/** FR-018 AC-6: each status document that does not match `status`, named with what to change. */
export function windowsDocProblems(root, status) {
  const problems = [];
  for (const f of STATUS_DOCS) {
    const text = existsSync(join(root, f)) ? read(join(root, f)) : '';
    const opens = (text.match(NOTICE_OPEN) ?? []).length;
    const closes = (text.match(NOTICE_CLOSE) ?? []).length;
    if (opens !== closes) problems.push(`${f}: the untested-Windows notice markers do not pair up (${opens} <!-- windows-untested --> and ${closes} <!-- /windows-untested -->); close every block (FR-018 AC-6)`);
    else if (status === 'untested' && !opens) problems.push(`${f}: Windows is untested (no passed Windows record in ${CHECKS_DIR}/), but the file has no untested-Windows notice marked <!-- windows-untested --> … <!-- /windows-untested -->; put it back (FR-018 AC-6)`);
    else if (status === 'checked' && opens) problems.push(`${f}: a passed Windows Desktop check record in ${CHECKS_DIR}/ ends the untested status, but the file still carries the untested-Windows notice; remove every <!-- windows-untested --> … <!-- /windows-untested --> block and say that Windows 11 on x64 is supported (FR-018 AC-6)`);
  }
  return problems;
}

/** The supported (minimum) Claude Code version: the factory's Renovate-managed pin, declared once (NFR-005). */
export const supportedClaudeCode = (root = ROOT) => JSON.parse(read(join(root, 'vaiva.lock.json'))).claudeCode;

function cycloneDx(pluginRoot, manifest) {
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    version: 1,
    metadata: { component: { type: 'application', 'bom-ref': manifest.name, name: manifest.name, version: manifest.version, description: manifest.description } },
    // No npm runtime dependencies (NFR-002): the plugin is its own files, listed with their hashes.
    components: walk(pluginRoot).map((f) => ({ type: 'file', 'bom-ref': `file:${f}`, name: f, hashes: [{ alg: 'SHA-256', content: sha256(readFileSync(join(pluginRoot, f))) }] })),
  };
}

function secretScan(out) {
  try {
    execFileSync('gitleaks', ['detect', '--no-git', '--source', out, '--no-banner', '--redact', '--exit-code', '1'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return [];
  } catch (e) {
    if (e.code === 'ENOENT') return ['gitleaks is not on the PATH: the build needs it to prove the plugin holds no secret (SEC-004); install gitleaks'];
    return [`gitleaks found a secret in the built plugin (SEC-004); remove it from the packaged file:\n${`${e.stdout ?? ''}${e.stderr ?? ''}`.trim()}`];
  }
}

/**
 * The build replaces `out`, so it refuses a folder that is not a previous build (CODE-2): the repository or a
 * folder above it, or an existing non-empty folder without .claude-plugin/marketplace.json.
 */
export function assertSafeOut(out, root = ROOT) {
  const rel = relative(out, resolve(root));
  if (rel === '' || !rel.startsWith('..')) throw new Error(`--out ${out} is the repository or a folder above it; give an empty or new folder, for example dist/plugin`);
  if (existsSync(out) && readdirSync(out).length && !existsSync(join(out, '.claude-plugin/marketplace.json'))) {
    throw new Error(`--out ${out} is not empty and holds no earlier plugin build; give an empty or new folder, for example dist/plugin`);
  }
}

/**
 * Builds the marketplace tree into `out`. `version` overrides the source version (the release job uses it to
 * publish a higher patch version); plugin.json, the marketplace entry and the CHANGELOG then all carry it.
 * Throws an Error listing every problem, and leaves no tree behind, when the plugin would be unsafe or broken.
 */
export function buildPlugin({ root = ROOT, out, version } = {}) {
  if (!out) throw new Error('usage: node tools/build-plugin/build.mjs --out <dir>');
  out = resolve(out);
  const problems = [];
  const srcVersion = sourceVersion(root);
  const v = version ?? srcVersion;
  if (!SEMVER.test(v)) throw new Error(`version "${v}" is not a semantic version`);
  const subs = JSON.parse(read(join(root, 'tools/build-plugin/substitutions.json')));
  const manifest = { ...JSON.parse(read(join(root, SOURCE, '.claude-plugin/plugin.json'))), version: v };
  const files = sourceFiles(root);
  const plugin = join(out, manifest.name);

  assertSafeOut(out, root);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(plugin, { recursive: true });
  // The plugin's own files.
  for (const f of files.filter((x) => x.startsWith(`${SOURCE}/`))) put(join(plugin, f.slice(SOURCE.length + 1)), readFileSync(join(root, f)), isExecutable(join(root, f)));
  // Shared files at their repository paths.
  for (const f of files.filter((x) => SHARED.some((s) => (s.endsWith('/') ? x.startsWith(s) : x === s)) && !NOT_SHIPPED.has(x))) {
    put(join(plugin, f), readFileSync(join(root, f)), isExecutable(join(root, f)));
  }
  // Agents and commands: the repository text with the documented substitutions only (FR-004 AC-1).
  for (const [kind, names] of [['agents', AGENTS], ['commands', COMMANDS]]) {
    for (const n of names) {
      const src = join(root, '.claude', kind, `${n}.md`);
      if (!existsSync(src)) problems.push(`.claude/${kind}/${n}.md is missing`);
      else put(join(plugin, kind, `${n}.md`), applySubstitutions(read(src), subs), false);
    }
  }
  put(join(plugin, '.claude-plugin/plugin.json'), `${JSON.stringify(manifest, null, 2)}\n`, false);
  put(join(plugin, 'CHANGELOG.md'), changelogFor(read(join(root, SOURCE, 'CHANGELOG.md')), v), false);
  // The minimum Claude Code version the preflight states: the factory's Renovate-managed pin (NFR-005).
  const claudeCode = supportedClaudeCode(root);
  if (!SEMVER.test(String(claudeCode))) problems.push('vaiva.lock.json has no claudeCode version for the preflight');
  put(join(plugin, 'scripts/claude-code-version'), `${claudeCode}\n`, false);
  // FR-018 AC-6: the Windows status for the preflight, from the Desktop check records; the docs must match it.
  const winStatus = windowsStatus(root);
  put(join(plugin, 'scripts/windows-status'), `${winStatus}\n`, false);
  problems.push(...windowsDocProblems(root, winStatus));

  // ---- checks ----
  const texts = [];
  for (const kind of ['agents', 'commands']) for (const f of readdirSync(join(plugin, kind)).sort()) texts.push({ file: `${kind}/${f}`, source: kind === 'commands' && f === 'factory-preflight.md' ? `${SOURCE}/commands/${f}` : `.claude/${kind}/${f}`, text: read(join(plugin, kind, f)) });
  const hooksFile = join(plugin, 'hooks/hooks.json');
  const hooks = JSON.parse(read(hooksFile));
  texts.push({ file: 'hooks/hooks.json', source: `${SOURCE}/hooks/hooks.json`, text: read(hooksFile) });
  for (const { file, source, text } of texts) {
    for (const p of barePaths(text)) problems.push(`${source}: refers to ${p}, a repository path that is not in a plugin install (route it through \${CLAUDE_PLUGIN_ROOT} in tools/build-plugin/substitutions.json and package it, or remove it)`);
    for (const r of pluginRefs(text)) if (!existsSync(join(plugin, r))) problems.push(`${source}: refers to ${r} (as ${file} in the plugin), which is not in the plugin`);
    for (const what of interactiveUses(text)) problems.push(`${source}: ${what}; the plugin must run without a terminal (FR-009 AC-2)`);
  }
  const commands = Object.values(hooks.hooks ?? {}).flatMap((entries) => entries.flatMap((e) => (e.hooks ?? []).map((h) => h.command)));
  for (const c of commands) if (!/\$\{CLAUDE_PLUGIN_ROOT\}/.test(c)) problems.push(`hooks/hooks.json: the hook command ${c} does not use \${CLAUDE_PLUGIN_ROOT}`);
  for (const c of commands) if (!BASH_FIRST.test(c)) problems.push(`${SOURCE}/hooks/hooks.json: the hook command ${c} does not start with bash; write it as bash "\${CLAUDE_PLUGIN_ROOT}/…" (FR-009 AC-2, FR-015 AC-1)`);
  for (const f of walk(join(plugin, '.claude/hooks'))) {
    for (const what of interactiveUses(read(join(plugin, '.claude/hooks', f)))) problems.push(`.claude/hooks/${f}: ${what}; hooks must run without a terminal (FR-009 AC-2)`);
  }
  // FR-013: every factory command loads the constitution, and the shipped copy is CLAUDE.md itself.
  for (const c of COMMANDS) if (!read(join(plugin, 'commands', `${c}.md`)).includes('@${CLAUDE_PLUGIN_ROOT}/CLAUDE.md')) problems.push(`.claude/commands/${c}.md does not load the constitution (@CLAUDE.md)`);
  if (!readFileSync(join(plugin, 'CLAUDE.md')).equals(readFileSync(join(root, 'CLAUDE.md')))) problems.push('the plugin copy of CLAUDE.md differs from CLAUDE.md');

  // FR-010 AC-4 (v4): the tree must check out and run on Windows. Links are never copied (sourceFiles keeps
  // regular files only), so a link in the source is simply not shipped.
  const shipped = walk(plugin).map((f) => f.split(sep).join('/'));
  problems.push(
    ...windowsProblems(shipped, {
      hasCr: (f) => {
        const b = readFileSync(join(plugin, f));
        return !b.subarray(0, 8000).includes(0) && b.includes(13);
      },
      isLink: (f) => lstatSync(join(plugin, f)).isSymbolicLink(),
    }),
  );

  const market = {
    name: MARKETPLACE,
    owner: { name: 'terk' },
    plugins: [{ name: manifest.name, source: `./${manifest.name}`, version: v, description: manifest.description }],
  };
  put(join(out, '.claude-plugin/marketplace.json'), `${JSON.stringify(market, null, 2)}\n`, false);
  // Git must not convert line endings in a checkout of the release branch (FR-015 AC-3): a Windows clone with
  // core.autocrlf=true gets the committed bytes.
  put(join(out, '.gitattributes'), '* -text\n', false);
  put(join(out, 'sbom.cdx.json'), `${JSON.stringify(cycloneDx(plugin, manifest), null, 2)}\n`, false);
  if (!problems.length) problems.push(...secretScan(out));

  if (problems.length) {
    rmSync(out, { recursive: true, force: true });
    throw new Error(`plugin build failed:\n- ${problems.join('\n- ')}`);
  }
  return { out, pluginRoot: plugin, version: v };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--out');
  try {
    const r = buildPlugin({ out: i > 0 ? process.argv[i + 1] : undefined });
    process.stdout.write(`${JSON.stringify(r)}\n`);
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(1);
  }
}
