// tools/requirements-review/prototype-check.mjs: a prototype is complete and clickable only when every link and
// flow step exists, nothing loads from outside, every page has the offline CSP and every screen is in the manifest.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TOOL = join(REPO, 'tools/requirements-review/prototype-check.mjs');
const root = mkdtempSync(join(tmpdir(), 'proto-check-'));
after(() => rmSync(root, { recursive: true, force: true }));

const CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; form-action 'self'">`;
const page = (reqs, body) => `<!doctype html><html lang="en"><head>${CSP}<meta name="factory:requirements" content="${reqs}"><link rel="stylesheet" href="prototype.css"><script src="prototype.js" defer></script></head><body>${body}</body></html>`;

let n = 0;
function proto(overrides = {}) {
  const d = join(root, `p${n++}`);
  mkdirSync(d, { recursive: true });
  const files = {
    'index.html': page('FR-001', '<a href="list.html">Feedback</a><a href="#main">Skip</a>'),
    'list.html': page('FR-002', '<a href="index.html">Home</a><form action="sent.html" method="get"><button>Send</button></form>'),
    'sent.html': page('FR-002 AC-3', '<a href="list.html">Back</a>'),
    'screens.html': `<!doctype html><html><head>${CSP}</head><body><a href="index.html">Start</a></body></html>`,
    'prototype.css': ':root{--c:#123}',
    'prototype.js': 'void 0;',
    'manifest.json': JSON.stringify({
      version: 1, start: 'index.html',
      screens: [
        { file: 'index.html', title: 'Home', persona: 'Citizen', requirements: ['FR-001'] },
        { file: 'list.html', title: 'List', persona: 'Citizen', requirements: ['FR-002'] },
        { file: 'sent.html', title: 'Sent', persona: 'Citizen', requirements: ['FR-002 AC-3'] },
      ],
      flows: [{ title: 'Send feedback', persona: 'Citizen', steps: ['index.html', 'list.html', 'sent.html'] }],
    }),
    ...overrides,
  };
  for (const [f, t] of Object.entries(files)) if (t !== null) writeFileSync(join(d, f), t);
  return d;
}
const run = (d) => spawnSync(process.execPath, [TOOL, '--dir', d], { encoding: 'utf8' });

test('a complete prototype passes and says how much it checked', () => {
  const r = run(proto());
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^PROTOTYPE OK: 4 pages, 3 screens, 1 flows, \d+ links checked, start index\.html/);
});

test('a dead link is a problem that names the page and the missing file', () => {
  const r = run(proto({ 'list.html': page('FR-002', '<a href="edit.html">Edit</a>') }));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^PROTOTYPE PROBLEMS: 1/);
  assert.match(r.stdout, /list\.html: href="edit\.html" points to edit\.html, which does not exist/);
});

test('anything loaded from outside the prototype is a problem', () => {
  const r = run(proto({ 'index.html': page('FR-001', '<a href="list.html">x</a><link href="https://cdn.example/font.css" rel="stylesheet"><a href="../../secret">y</a>') }));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /https:\/\/cdn\.example\/font\.css" points outside the prototype/);
  assert.match(r.stdout, /\.\.\/\.\.\/secret" points outside the prototype/);
});

test('a page without the offline CSP or without requirement tags is a problem', () => {
  const r = run(proto({ 'sent.html': '<!doctype html><html><body><a href="list.html">Back</a></body></html>' }));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /sent\.html has no Content-Security-Policy meta tag/);
  assert.match(r.stdout, /sent\.html has no factory:requirements meta tag/);
});

test('a screen missing from the manifest, a missing flow step and a missing review map are problems', () => {
  const r = run(proto({
    'extra.html': page('FR-003', '<a href="index.html">Home</a>'),
    'screens.html': null,
    'manifest.json': JSON.stringify({
      version: 1,
      screens: [{ file: 'index.html', title: 'Home', persona: 'C', requirements: ['FR-001'] }, { file: 'list.html', title: 'L', persona: 'C', requirements: ['FR-002'] }, { file: 'sent.html', title: 'S', persona: 'C', requirements: ['FR-002'] }],
      flows: [{ title: 'Send', steps: ['index.html', 'gone.html'] }],
    }),
  }));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /extra\.html is not in manifest\.json's screens/);
  assert.match(r.stdout, /flow "Send" has a step gone\.html that does not exist/);
  assert.match(r.stdout, /screens\.html \(the review map\) is missing/);
});

test('a manifest with no flows, and a second script file, are problems', () => {
  const r = run(proto({
    'more.js': 'void 0;',
    'manifest.json': JSON.stringify({ version: 1, screens: [{ file: 'index.html', requirements: ['FR-001'] }, { file: 'list.html', requirements: ['FR-002'] }, { file: 'sent.html', requirements: ['FR-002'] }] }),
  }));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /manifest\.json has no "flows"/);
  assert.match(r.stdout, /more\.js: the only script allowed is prototype\.js/);
});

test('a bad project name is refused with the allowed form', () => {
  const r = spawnSync(process.execPath, [TOOL, '../escape'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: prototype-check\.mjs/);
});
