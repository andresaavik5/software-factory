#!/usr/bin/env node
// Builds projects/<name>/.factory/requirements/review.html: the local page where the human edits the
// requirements in place before sign-off. Requirements are grouped by feature area (the `Area:` on each
// FR's meta line) and linked to the prototype screens tagged with their IDs (.factory/prototype/manifest.json).
// The page saves the human's edits as JSON; the requirements-analyst reads them back.
// Zero dependencies (node stdlib). Run: node tools/requirements-review/editor.mjs <project>
// The markdown and manifest are untrusted text: parsed into plain strings, embedded as JSON with `<`
// escaped and rendered with textContent. The inline script is pinned by its hash in the page's CSP.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRequirements } from './parse.mjs';
import { bashPath, NAME_HELP, NAME_RE, safeMkdir, safeWriteFile, workspaceRoot } from '../workspace.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const WORK = workspaceRoot(ROOT, process.argv[2]);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');

const name = process.argv[2];
if (!NAME_RE.test(name ?? '')) {
  console.error(`usage: editor.mjs <project>   (${NAME_HELP})`);
  process.exit(2);
}
if (!existsSync(join(WORK, 'projects', name, '.factory'))) {
  console.error(`usage: editor.mjs <project>   (no factory project ${name} under projects/ in ${WORK})`);
  process.exit(2);
}
const dir = join(WORK, 'projects', name, '.factory');
const text = read(join(dir, 'requirements', 'REQUIREMENTS.md'));
if (!text.trim()) { console.error(`no REQUIREMENTS.md for ${name}`); process.exit(1); }
const R = parseRequirements(text);

// hashes: the same definition the guard and the sign-off use. Run through bash, so it needs no executable bit
// and works on Windows (Git for Windows' bash; FR-015 AC-6).
const hashes = Object.fromEntries(execFileSync('bash', [bashPath(join(HERE, 'signoff-hash.sh')), '--dir', bashPath(join(WORK, 'projects', name))], { encoding: 'utf8' })
  .trim().split(/\r?\n/).map((l) => l.split('=')));

const webLine = (text.match(/^\s*\**Web interface:?\**\s*:?\s*(yes|no)\b/im) || [])[1];
const web = webLine ? webLine.toLowerCase() === 'yes' : null;

// prototype manifest: only known fields, plain strings, safe file names
let prototype = null;
const mf = read(join(dir, 'prototype', 'manifest.json'));
if (mf.trim()) {
  // nosemgrep: ajinabraham.njsscan.generic.error_disclosure.generic_error_disclosure -- local CLI: only err.message (no stack) goes to the operator's own stderr so they can fix their manifest; nothing is served to a remote user
  try {
    const m = JSON.parse(mf);
    const screens = (Array.isArray(m?.screens) ? m.screens.slice(0, 200) : [])
      .map((s) => ({ file: str(s?.file, 120), title: str(s?.title, 120), requirements: (Array.isArray(s?.requirements) ? s.requirements : []).map((x) => str(x, 40)).filter(Boolean) }))
      .filter((s) => /^[\w.-]+\.html$/.test(s.file));
    prototype = { index: existsSync(join(dir, 'prototype', 'index.html')), screens, notShown: (Array.isArray(m?.notShown) ? m.notShown : []).map((x) => str(x, 40)).filter(Boolean) };
  } catch (err) {
    console.error(`warning: prototype/manifest.json is not valid JSON (${err.message}); page built without prototype links`);
  }
} else if (existsSync(join(dir, 'prototype', 'index.html'))) {
  prototype = { index: true, screens: [], notShown: [] };
}
const screensFor = (id) => (prototype?.screens ?? []).filter((s) => s.requirements.some((x) => x === id || x.startsWith(id + ' '))).map(({ file, title }) => ({ file, title }));

// group by feature area: FRs by their `Area:`, then NFR and SEC in their own groups
const areaOf = (meta) => (meta.match(/\bArea\s*:\s*([^·|]+)/i) || [])[1]?.trim() || null;
// shown as plain text for a non-technical reader: markdown emphasis and code marks dropped
const plain = (s) => String(s).replace(/\*\*|`/g, '');
const item = (r) => ({ id: r.id, group: r.group, title: plain(r.title), meta: plain(r.meta.replace(/\s*·?\s*\bArea\s*:\s*[^·|]+/i, '')).trim(), body: r.body.map(plain), acs: r.acs.map((a) => ({ id: a.id, text: plain(a.text) })), screens: screensFor(r.id) });
const areas = [];
const push = (area, r) => { let a = areas.find((x) => x.name === area); if (!a) areas.push((a = { name: area, items: [] })); a.items.push(item(r)); };
for (const r of R.fr.filter((x) => !x.withdrawn)) push(areaOf(r.meta) ?? 'Other features', r);
for (const r of R.nfr.filter((x) => !x.withdrawn)) push('Quality (non-functional)', r);
for (const r of R.sec.filter((x) => !x.withdrawn)) push('Security and privacy', r);

const data = {
  generated: new Date().toISOString(), project: name, version: R.version, status: R.status, web,
  requirements_sha256: hashes.requirements_sha256, prototype_sha256: hashes.prototype_sha256,
  edits_dir: join(dir, 'requirements', 'review-edits'), areas, prototype,
};

const tpl = read(join(HERE, 'editor.html'));
const script = (tpl.match(/<script>([\s\S]*?)<\/script>/) || [])[1];
if (!script) { console.error('editor.html has no inline script'); process.exit(1); }
const cspHash = 'sha256-' + createHash('sha256').update(script, 'utf8').digest('base64');
const json = JSON.stringify(data).replace(/</g, '\\u003c');
const html = tpl.replace('__SCRIPT_HASH__', cspHash).replace('/*__DATA__*/null', () => json);
safeMkdir(WORK, join(dir, 'requirements', 'review-edits'));
const out = join(dir, 'requirements', 'review.html');
safeWriteFile(WORK, out, html);
const missingArea = R.fr.filter((x) => !x.withdrawn && !areaOf(x.meta)).map((x) => x.id);
console.log(`wrote ${out} (${areas.length} areas, ${areas.reduce((s, a) => s + a.items.length, 0)} requirements, web=${web ?? 'undecided'}, prototype=${prototype ? prototype.screens.length + ' screens' : 'none'})`);
if (missingArea.length) console.log(`note: ${missingArea.length} FR without an Area: ${missingArea.slice(0, 12).join(', ')}${missingArea.length > 12 ? ', …' : ''}`);
if (web === null) console.log('note: no "Web interface: yes|no" line in REQUIREMENTS.md');
