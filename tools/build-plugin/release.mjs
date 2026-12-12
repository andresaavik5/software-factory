#!/usr/bin/env node
// Publishes the built `terk` marketplace as a commit on the `plugin-release` branch (ADR-F-005, FR-011,
// FR-009 AC-3/AC-4, SEC-006). Builds from the repository this file lives in; commits into --repo with git
// plumbing only (a private index, no checkout, no push). CI pushes the branch and the tag; the install guide
// adds the marketplace from `<repo url>#plugin-release` (default) or `#software-factory-v<version>` (pinned).
// - Nothing packaged changed since the last release: nothing is committed (changed: false), no tag.
// - Something did: the version goes up. The source version (tools/build-plugin/plugin/) is used when the
//   maintainer raised it; otherwise the last published patch version + 1, with an automatic CHANGELOG entry.
// - Every published release gets the annotated tag software-factory-v<version> on its commit. An existing tag
//   is never moved or deleted: if the tag for the new version exists, the release fails and publishes nothing.
// - Desktop check gate: when the supported Claude Code version differs from the one in the last published
//   release (or there is none yet), the release needs a passed Desktop check record for exactly that version
//   in tools/build-plugin/desktop-checks/claude-code-<version>.json (format: ADR-F-005).
// - --sign signs the commit and the tag with the git signing configuration in effect (CI: gitsign).
// Usage: node tools/build-plugin/release.mjs [--repo .] [--branch plugin-release] [--sign]
// The last stdout line is JSON: {"branch", "commit", "version", "changed", "tag"}.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPlugin, ROOT, sourceVersion, supportedClaudeCode } from './build.mjs';

export const RELEASE_BRANCH = 'plugin-release';
export const TAG_PREFIX = 'software-factory-v';
export const CHECKS_DIR = 'tools/build-plugin/desktop-checks';
// Where a release tree records the Claude Code version it supports (written by build.mjs for the preflight).
const CC_FILE = 'scripts/claude-code-version';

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

/**
 * FR-009 AC-3: why the Desktop check record for Claude Code `version` does not unlock a release, or null when
 * it does. A record counts only if its file name and `claudeCode` are that version, `result` is "passed" and
 * `decision` (the human decision ID) is not empty.
 */
export function desktopCheckProblem(root, version) {
  const file = `${CHECKS_DIR}/claude-code-${version}.json`;
  const how = `run the Desktop check (ADR-F-005) for Claude Code ${version}, record it as a human decision and commit ${file}`;
  if (!existsSync(join(root, file))) return `the supported Claude Code version is now ${version}, and there is no Desktop check record for it (${file}); ${how}`;
  let rec;
  try {
    rec = JSON.parse(readFileSync(join(root, file), 'utf8'));
  } catch {
    return `${file} is not valid JSON; ${how}`;
  }
  if (rec?.claudeCode !== version) return `${file} is for Claude Code ${rec?.claudeCode}, not ${version}; ${how}`;
  if (rec.result !== 'passed') return `the Desktop check for Claude Code ${version} did not pass (result: ${rec.result}); fix the plugin and ${how}`;
  if (typeof rec.decision !== 'string' || !rec.decision.trim()) return `${file} names no human decision ID for the Desktop check of Claude Code ${version}; ${how}`;
  return null;
}

/**
 * The Claude Code version a published release tree supports, or null when there is no release. `read(path)`
 * returns the text of a file in that tree, or '' when it does not exist.
 */
export function publishedClaudeCode(read) {
  const m = read('.claude-plugin/marketplace.json');
  if (!m) return null;
  const entry = JSON.parse(m).plugins.find((p) => p.name === 'software-factory');
  const src = String(entry?.source ?? './software-factory').replace(/^\.\//, '').replace(/\/$/, '');
  return read(`${src}/${CC_FILE}`).trim() || null;
}

/**
 * FR-009 AC-3/AC-4, ARCH-1: why `root` cannot be released, or null. Only a change of the supported Claude Code
 * version (`claudeCode` in vaiva.lock.json) against the published release needs a passed Desktop check record;
 * an unchanged version never does. Used by the release job and, before a merge, by the CI `checks` job, so a
 * Claude Code bump without a record fails its pull request and never reaches main.
 */
export function desktopGateProblem(root, publishedCC) {
  const cc = supportedClaudeCode(root);
  return cc === publishedCC ? null : desktopCheckProblem(root, cc);
}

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
    let publishedCC = null;
    if (parent) {
      const market = JSON.parse(g(['show', `${parent}:.claude-plugin/marketplace.json`]));
      published = market.plugins.find((p) => p.name === 'software-factory')?.version ?? null;
      publishedCC = publishedClaudeCode((f) => tryG(['show', `${parent}:${f}`]));
    }
    let version = baseVersion(published, sourceVersion());
    let tree = treeFor(version);
    if (parent && g(['rev-parse', `${parent}^{tree}`]) === tree) return { branch, commit: parent, version, changed: false, tag: null };
    if (version === published) {
      version = bumpPatch(published);
      tree = treeFor(version);
    }
    // FR-009 AC-3/AC-4: a new supported Claude Code version needs a passed Desktop check; an unchanged one does
    // not. The CI checks job runs the same gate on every pull request (desktop-gate.mjs); this is defence in depth.
    const problem = desktopGateProblem(ROOT, publishedCC);
    if (problem) throw new Error(`release blocked, nothing published: ${problem}`);
    // FR-011 AC-3: tags are immutable. Check before anything is written, so a collision publishes nothing.
    const tag = `${TAG_PREFIX}${version}`;
    if (tryG(['rev-parse', '-q', '--verify', `refs/tags/${tag}`])) {
      throw new Error(`release blocked, nothing published: the tag ${tag} already exists, and a release never moves or deletes a tag; raise the version in tools/build-plugin/plugin/.claude-plugin/plugin.json and CHANGELOG.md`);
    }
    const source = tryG(['rev-parse', 'HEAD'], ROOT) || 'unknown';
    const message = `software-factory plugin ${version}\n\nBuilt by tools/build-plugin/release.mjs from ${source}.`;
    const commit = g(['commit-tree', tree, ...(parent ? ['-p', parent] : []), ...(sign ? ['-S'] : []), '-m', message]);
    // Tag first: if the branch update then fails, the next run stops at the existing tag instead of
    // publishing an untagged release.
    g(['tag', '-a', ...(sign ? ['-s'] : []), '-m', `software-factory plugin ${version} (from ${source})`, tag, commit]);
    g(['update-ref', `refs/heads/${branch}`, commit, ...(parent ? [parent] : [])]);
    return { branch, commit, version, changed: true, tag };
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
