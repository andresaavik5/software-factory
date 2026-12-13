// Branch cleanup (factory/branch-cleanup): which branches on origin can be deleted without losing work.
// The orchestrator only lists them and prints the command; the human deletes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { classify, deleteCommand } from '../../tools/factory-status/stale-branches.mjs';

// A commit graph as ancestor sets: contains(a, b) when a is b or one of b's ancestors.
function graph(parents) {
  const anc = (c, seen = new Set()) => { if (seen.has(c)) return seen; seen.add(c); for (const p of parents[c] ?? []) anc(p, seen); return seen; };
  return (a, b) => anc(b).has(a);
}
const names = (xs) => xs.map((x) => x.name);

// main: m1 <- m2 (m2 is the squash of iteration-5); iteration-1..5 chain from m1; iteration-8 <- iteration-9.
const parents = { m2: ['m1'], i1: ['m1'], i2: ['i1'], i3: ['i2'], i4: ['i3'], i5: ['i4'], i8: ['m2'], i9: ['i8'], f1: ['m1'], f2: ['m1'], lone: ['m1'], after: ['m1'] };
const contains = graph(parents);
const branches = [
  { name: 'main', sha: 'm2' }, { name: 'plugin-release', sha: 'r1' },
  { name: 'iteration-1', sha: 'i1' }, { name: 'iteration-2', sha: 'i2' }, { name: 'iteration-3', sha: 'i3' },
  { name: 'iteration-4', sha: 'i4' }, { name: 'iteration-5', sha: 'i5' },
  { name: 'iteration-8', sha: 'i8' }, { name: 'iteration-9', sha: 'i9' },
  { name: 'factory/merged', sha: 'f1' }, { name: 'factory/open', sha: 'f2' },
  { name: 'factory/lonely', sha: 'lone' }, { name: 'factory/pushed-after-merge', sha: 'after' },
];
const prs = [
  { number: 7, state: 'MERGED', head: 'iteration-5', headOid: 'i5' },
  { number: 15, state: 'OPEN', head: 'iteration-9', headOid: 'i9' },
  { number: 14, state: 'MERGED', head: 'factory/merged', headOid: 'f1' },
  { number: 16, state: 'OPEN', head: 'factory/open', headOid: 'f2' },
  { number: 12, state: 'MERGED', head: 'factory/pushed-after-merge', headOid: 'm1' },
];

test('merged, superseded and in-main branches are listed; open, release and unique work are kept', () => {
  const r = classify({ branches, prs, defaultBranch: 'main', contains });
  assert.deepEqual(names(r.remove), ['factory/merged', 'iteration-1', 'iteration-2', 'iteration-3', 'iteration-4', 'iteration-5', 'iteration-8']);
  assert.deepEqual(names(r.keep), ['factory/lonely', 'factory/open', 'factory/pushed-after-merge', 'iteration-9', 'main', 'plugin-release']);
  const why = Object.fromEntries(r.remove.map((x) => [x.name, x.reason]));
  assert.equal(why['iteration-5'], 'pull request #7 merged');
  assert.equal(why['iteration-1'], 'contained in iteration-5');
  assert.equal(why['iteration-8'], 'contained in iteration-9');
  assert.match(r.keep.find((k) => k.name === 'factory/pushed-after-merge').reason, /commits after pull request #12/);
});

test('a branch contained only in an unmerged branch without a pull request is kept', () => {
  const r = classify({ branches: [{ name: 'main', sha: 'm2' }, { name: 'a', sha: 'i1' }, { name: 'b', sha: 'i2' }], prs: [], defaultBranch: 'main', contains });
  assert.deepEqual(names(r.remove), []);
});

test('two branches at the same commit with no pull request are both kept', () => {
  const r = classify({ branches: [{ name: 'main', sha: 'm2' }, { name: 'a', sha: 'lone' }, { name: 'b', sha: 'lone' }], prs: [], defaultBranch: 'main', contains });
  assert.deepEqual(names(r.remove), []);
});

test('a branch at the same commit as a branch with an open pull request is listed', () => {
  const r = classify({ branches: [{ name: 'main', sha: 'm2' }, { name: 'a', sha: 'i9' }, { name: 'b', sha: 'i9' }], prs: [{ number: 1, state: 'OPEN', head: 'b', headOid: 'i9' }], defaultBranch: 'main', contains });
  assert.deepEqual(names(r.remove), ['a']);
});

test('the delete command lists the branches and quotes anything unusual', () => {
  assert.equal(deleteCommand([]), '');
  assert.equal(deleteCommand(['iteration-1', 'factory/x']), 'git push origin --delete iteration-1 factory/x');
  assert.equal(deleteCommand(["odd'name"]), `git push origin --delete 'odd'\\''name'`);
});

test('the script reads a real repository and never deletes (no gh: exits 2 with help)', () => {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', PATH: '/usr/bin:/bin' };
  const d = mkdtempSync(join(tmpdir(), 'stale-'));
  execFileSync('git', ['init', '-q', '-b', 'main', d], { env });
  writeFileSync(join(d, 'f'), 'x');
  execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x'], { env });
  const script = new URL('../../tools/factory-status/stale-branches.mjs', import.meta.url).pathname;
  let code = 0;
  let err = '';
  try { execFileSync(process.execPath, [script, '--repo', d], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { code = e.status; err = String(e.stderr); }
  assert.equal(code, 2);
  assert.match(err, /git fetch --prune origin/);
});
