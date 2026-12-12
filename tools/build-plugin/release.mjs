#!/usr/bin/env node
// Publishes the built `terk` marketplace as a commit on the `plugin-release` branch (ADR-F-005, FR-011,
// SEC-006). Builds from the repository this file lives in; commits into --repo with git plumbing only (a
// private index, no checkout, no push). CI pushes the branch; the install guide adds the marketplace from
// `<repo url>#plugin-release`.
// - Nothing packaged changed since the last release: nothing is committed (changed: false).
// - Something did: the version goes up. The source version (tools/build-plugin/plugin/) is used when the
//   maintainer raised it; otherwise the last published patch version + 1, with an automatic CHANGELOG entry.
// Usage: node tools/build-plugin/release.mjs [--repo .] [--branch plugin-release] [--sign]
// The last stdout line is JSON: {"branch", "commit", "version", "changed"}.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPlugin, ROOT, sourceVersion } from './build.mjs';

export const RELEASE_BRANCH = 'plugin-release';

export function cmpSemver(a, b) {
  const pa = a.split(/[.-]/).slice(0, 3).map(Number);
  const pb = b.split(/[.-]/).slice(0, 3).map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}
export const bumpPatch = (v) => {
  const [maj, min, pat] = v.split(/[.-]/).map(Number);
  return `${maj}.${min}.${pat + 1}`;
};

/** The version to build first: the last published one, unless the source version is higher. */
export const baseVersion = (published, source) => (published && cmpSemver(published, source) >= 0 ? published : source);

export function releasePlugin({ repo = ROOT, branch = RELEASE_BRANCH, sign = false } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'plugin-release-'));
  const index = join(work, 'index');
  const env = { ...process.env, GIT_INDEX_FILE: index, GIT_CONFIG_NOSYSTEM: '1' };
  const g = (args, dir = repo) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-C', dir, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const tryG = (args, dir) => {
    try {
      return g(args, dir);
    } catch {
      return '';
    }
  };
  // Builds the tree for a version and returns its git tree id.
  const treeFor = (version) => {
    const out = join(work, 'tree');
    buildPlugin({ out, version });
    rmSync(index, { force: true });
    g(['--work-tree', out, 'add', '-A', '--force', '.']);
    return g(['write-tree']);
  };
  try {
    const parent = tryG(['rev-parse', '--verify', '-q', `refs/heads/${branch}`]);
    let published = null;
    if (parent) {
      const market = JSON.parse(g(['show', `${parent}:.claude-plugin/marketplace.json`]));
      published = market.plugins.find((p) => p.name === 'software-factory')?.version ?? null;
    }
    let version = baseVersion(published, sourceVersion());
    let tree = treeFor(version);
    if (parent && g(['rev-parse', `${parent}^{tree}`]) === tree) return { branch, commit: parent, version, changed: false };
    if (version === published) {
      version = bumpPatch(published);
      tree = treeFor(version);
    }
    const source = tryG(['rev-parse', 'HEAD'], ROOT) || 'unknown';
    const message = `software-factory plugin ${version}\n\nBuilt by tools/build-plugin/release.mjs from ${source}.`;
    const commit = g(['commit-tree', tree, ...(parent ? ['-p', parent] : []), ...(sign ? ['-S'] : []), '-m', message]);
    g(['update-ref', `refs/heads/${branch}`, commit, ...(parent ? [parent] : [])]);
    return { branch, commit, version, changed: true };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (n) => {
    const i = process.argv.indexOf(`--${n}`);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  try {
    const r = releasePlugin({ repo: resolve(arg('repo') ?? ROOT), branch: arg('branch') ?? RELEASE_BRANCH, sign: process.argv.includes('--sign') });
    process.stdout.write(`${JSON.stringify(r)}\n`);
  } catch (e) {
    process.stderr.write(`${e.stderr ?? ''}${e.message}\n`);
    process.exit(1);
  }
}
