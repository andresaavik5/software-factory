#!/usr/bin/env node
// Checks that a project's prototype (.factory/prototype/) is complete and clickable, so the orchestrator does not
// have to take the prototyper's word for it: every link, form action and script or style reference points to a file
// that exists in the prototype, nothing loads from outside, every page carries the offline Content-Security-Policy,
// every screen file is in manifest.json with its requirement tags, and the start page and every flow step exist.
// Zero dependencies (node stdlib).
//   node tools/requirements-review/prototype-check.mjs <project>
//   node tools/requirements-review/prototype-check.mjs --dir <path to a prototype folder>
// First line of output: "PROTOTYPE OK: ..." (exit 0) or "PROTOTYPE PROBLEMS: <n>" followed by one line each (exit 1).
// The prototype is untrusted text: it is only read and matched, never run.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAME_HELP, NAME_RE, workspaceRoot } from '../workspace.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');

function usage(msg) {
  console.error(`usage: prototype-check.mjs <project> | --dir <prototype folder>${msg ? `   (${msg})` : ''}`);
  process.exit(2);
}

let dir;
if (process.argv[2] === '--dir') {
  dir = process.argv[3];
  if (!dir) usage();
} else {
  const name = process.argv[2];
  if (!NAME_RE.test(name ?? '')) usage(NAME_HELP);
  dir = join(workspaceRoot(ROOT, name), 'projects', name, '.factory', 'prototype');
}
if (!existsSync(dir) || !statSync(dir).isDirectory()) usage(`no prototype folder at ${dir}`);

const problems = [];
const add = (p) => problems.push(p);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } };

// every file in the prototype, as forward-slash paths relative to it
function walk(d, out = []) {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(relative(dir, p).split(sep).join('/'));
  }
  return out;
}
const files = new Set(walk(dir));
const html = [...files].filter((f) => f.endsWith('.html')).sort();

// ---- manifest ----
let manifest = null;
const mtext = read(join(dir, 'manifest.json'));
if (mtext === null) add('manifest.json is missing');
else {
  try { manifest = JSON.parse(mtext); } catch (e) { add(`manifest.json is not valid JSON (${e.message})`); }
}
const screens = Array.isArray(manifest?.screens) ? manifest.screens : [];
if (manifest && !Array.isArray(manifest.screens)) add('manifest.json has no "screens" list');
const listed = new Set();
for (const s of screens) {
  const f = typeof s?.file === 'string' ? s.file : '';
  if (!f) { add('manifest.json has a screen without a "file"'); continue; }
  listed.add(f);
  if (!files.has(f)) add(`manifest.json lists ${f}, which does not exist`);
  if (!Array.isArray(s.requirements) || s.requirements.length === 0) add(`manifest.json: ${f} names no requirements`);
}
const start = typeof manifest?.start === 'string' ? manifest.start : 'index.html';
if (!files.has(start)) add(`the start page ${start} does not exist`);
const flows = Array.isArray(manifest?.flows) ? manifest.flows : [];
if (manifest && flows.length === 0) add('manifest.json has no "flows": list each user journey as its steps');
for (const fl of flows) {
  const steps = Array.isArray(fl?.steps) ? fl.steps : [];
  if (steps.length === 0) add(`flow "${fl?.title ?? '?'}" has no steps`);
  for (const st of steps) if (typeof st !== 'string' || !files.has(st.split('#')[0])) add(`flow "${fl?.title ?? '?'}" has a step ${st} that does not exist`);
}
for (const f of html) {
  if (f === 'screens.html' || f === start) continue;
  if (!listed.has(f)) add(`${f} is not in manifest.json's screens`);
}
if (!files.has('screens.html')) add('screens.html (the review map) is missing');

// ---- pages ----
const REF = /\b(href|action|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const CSP = /<meta\s[^>]*http-equiv\s*=\s*["']Content-Security-Policy["'][^>]*>/i;
const REQ_META = /<meta\s[^>]*name\s*=\s*["']factory:requirements["'][^>]*content\s*=\s*["'][^"']*\b(?:FR|NFR|SEC)-\d+/i;
let refs = 0;
for (const f of html) {
  const t = read(join(dir, f)) ?? '';
  const csp = t.match(CSP)?.[0] ?? '';
  if (!csp) add(`${f} has no Content-Security-Policy meta tag`);
  else if (!/connect-src\s+'none'/i.test(csp)) add(`${f}: its Content-Security-Policy does not say connect-src 'none'`);
  if (f !== 'screens.html' && !REQ_META.test(t)) add(`${f} has no factory:requirements meta tag with requirement IDs`);
  for (const m of t.matchAll(REF)) {
    const v = (m[2] ?? m[3] ?? '').trim();
    if (v === '' || v.startsWith('#')) continue;
    refs++;
    if (/^data:image\//i.test(v)) continue;
    if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(v)) { add(`${f}: ${m[1]}="${v}" points outside the prototype`); continue; }
    let path = v.split('#')[0].split('?')[0];
    try { path = decodeURI(path); } catch { add(`${f}: ${m[1]}="${v}" is not a valid address`); continue; }
    const target = normalize(join(dirname(f), path)).split(sep).join('/');
    if (target.startsWith('..')) { add(`${f}: ${m[1]}="${v}" points outside the prototype`); continue; }
    if (!files.has(target)) add(`${f}: ${m[1]}="${v}" points to ${target}, which does not exist`);
  }
}
for (const f of [...files].filter((x) => x.endsWith('.js'))) if (f !== 'prototype.js') add(`${f}: the only script allowed is prototype.js`);

if (problems.length) {
  console.log(`PROTOTYPE PROBLEMS: ${problems.length}`);
  for (const p of problems) console.log(`- ${p}`);
  process.exit(1);
}
console.log(`PROTOTYPE OK: ${html.length} pages, ${screens.length} screens, ${flows.length} flows, ${refs} links checked, start ${start}`);
