#!/usr/bin/env node
// Lists the branches on origin that can be deleted without losing work, and prints the one command the human
// can run to delete them. It never deletes anything: branch deletion is the human's act (factory-run, Git
// workflow; the orchestrator does not push deletions).
//
// A branch is listed only when its work is already safe elsewhere:
//   - merged:     its pull request was merged and the branch tip is still the commit that was merged
//                 (a squash merge leaves the tip outside main, so ancestry alone cannot tell);
//   - in main:    its tip is an ancestor of the default branch;
//   - superseded: its tip is an ancestor of another branch that is itself safe to rely on: the default branch,
//                 a branch with an open pull request, or a branch whose pull request was merged at its tip
//                 (for example iteration-8 inside iteration-9 while iteration-9's pull request is open).
// Never listed: the default branch, plugin-release, any branch with an open pull request, and anything else
// (including branches contained only in other unmerged branches without a pull request).
//
// Usage: node tools/factory-status/stale-branches.mjs [--repo <dir>] [--json]
//   Reads origin's branches (after `git fetch --prune origin`) and the pull requests from `gh pr list`.
//   Exit 0; 2 when git or gh fails. Needs git and an authenticated gh.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

export const ALWAYS_KEEP = ['plugin-release'];

/**
 * Pure decision. branches: [{name, sha}] (origin's branches, without "origin/"); prs: [{head, state, headOid,
 * number}] with state OPEN, MERGED or CLOSED; contains(a, b): true when commit a is an ancestor of commit b.
 * Returns {remove: [{name, reason}], keep: [{name, reason}]}, both sorted by name.
 */
export function classify({ branches, prs, defaultBranch, contains }) {
  const byName = new Map(branches.map((b) => [b.name, b]));
  const prsOf = (name) => prs.filter((p) => p.head === name);
  const open = (name) => prsOf(name).some((p) => p.state === 'OPEN');
  const mergedAtTip = (name) => prsOf(name).find((p) => p.state === 'MERGED' && p.headOid === byName.get(name).sha);
  const def = byName.get(defaultBranch);
  // Branches whose content is safe to rely on as a container: default, open PR, or merged at the tip.
  const anchors = branches.filter((b) => b.name === defaultBranch || open(b.name) || mergedAtTip(b.name));
  const remove = [];
  const keep = [];
  for (const b of branches) {
    if (b.name === defaultBranch) { keep.push({ name: b.name, reason: 'default branch' }); continue; }
    if (ALWAYS_KEEP.includes(b.name)) { keep.push({ name: b.name, reason: 'release branch' }); continue; }
    const openPr = prsOf(b.name).find((p) => p.state === 'OPEN');
    if (openPr) { keep.push({ name: b.name, reason: `pull request #${openPr.number} is open` }); continue; }
    const merged = mergedAtTip(b.name);
    if (merged) { remove.push({ name: b.name, reason: `pull request #${merged.number} merged` }); continue; }
    if (def && contains(b.sha, def.sha)) { remove.push({ name: b.name, reason: `contained in ${defaultBranch}` }); continue; }
    // An anchor is never listed for deletion unless its work is in the default branch (merged at its tip), so a
    // branch contained in an anchor (an identical tip included) loses nothing when deleted.
    const host = anchors.find((a) => a.name !== b.name && contains(b.sha, a.sha));
    if (host) { remove.push({ name: b.name, reason: `contained in ${host.name}` }); continue; }
    const mergedEarlier = prsOf(b.name).find((p) => p.state === 'MERGED');
    keep.push({ name: b.name, reason: mergedEarlier ? `has commits after pull request #${mergedEarlier.number} was merged` : 'work not found anywhere else' });
  }
  const byNameSort = (x, y) => x.name.localeCompare(y.name);
  return { remove: remove.sort(byNameSort), keep: keep.sort(byNameSort) };
}

/** The command the human runs; branch names are git ref names, quoted for the shell anyway. */
export function deleteCommand(names) {
  if (!names.length) return '';
  const q = (s) => (/^[A-Za-z0-9._\/-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
  return `git push origin --delete ${names.map(q).join(' ')}`;
}

// ---- I/O ------------------------------------------------------------------------------------------------------
// Host git with hooks and fsmonitor off: the repository content is data, never code to run.
const GIT = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false'];

function main(argv) {
  const json = argv.includes('--json');
  const ri = argv.indexOf('--repo');
  const repo = resolve(ri >= 0 ? argv[ri + 1] ?? '' : '.');
  const run = (cmd, args) => execFileSync(cmd, args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const git = (...a) => run('git', [...GIT, ...a]);
  let branches, prs, defaultBranch;
  try {
    branches = git('for-each-ref', '--format=%(refname:strip=3) %(objectname)', 'refs/remotes/origin/')
      .split('\n').filter(Boolean).map((l) => { const [name, sha] = l.split(' '); return { name, sha }; })
      .filter((b) => b.name !== 'HEAD');
    defaultBranch = git('symbolic-ref', '--short', 'refs/remotes/origin/HEAD').trim().replace(/^origin\//, '');
    prs = JSON.parse(run('gh', ['pr', 'list', '--state', 'all', '--limit', '1000', '--json', 'number,state,headRefName,headRefOid']))
      .map((p) => ({ number: p.number, state: p.state, head: p.headRefName, headOid: p.headRefOid }));
  } catch (err) {
    console.error(`stale-branches: ${String(err.stderr || err.message).trim()}`);
    console.error('Run `git fetch --prune origin` (and `git remote set-head origin --auto` if origin/HEAD is missing), and check that gh is signed in.');
    return 2;
  }
  const contains = (a, b) => {
    try { git('merge-base', '--is-ancestor', a, b); return true; } catch { return false; }
  };
  const result = classify({ branches, prs, defaultBranch, contains });
  const command = deleteCommand(result.remove.map((r) => r.name));
  if (json) { console.log(JSON.stringify({ ...result, command })); return 0; }
  if (!result.remove.length) { console.log('No branches to delete.'); return 0; }
  console.log(`${result.remove.length} branch(es) on origin can be deleted without losing work:`);
  for (const r of result.remove) console.log(`  ${r.name}  (${r.reason})`);
  console.log(`Kept: ${result.keep.map((k) => `${k.name} (${k.reason})`).join(', ') || 'none'}`);
  console.log(`To delete them, run:\n  ${command}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) process.exit(main(process.argv.slice(2)));
