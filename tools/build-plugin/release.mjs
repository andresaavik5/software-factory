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
// - Desktop check gate (A-19): when the supported Claude Code version is in another minor line (major.minor)
//   than the one in the last published release (or there is none yet), the release needs a passed Desktop
//   check record for that line in tools/build-plugin/desktop-checks/claude-code-<version>.json (ADR-F-005).
//   Only macOS records count for this rule (v4, FR-009 AC-3); a record's `platform` field says which platform it
//   is for, and a record without one is a macOS record.
// - No release needs a Windows record (v6, FR-009 AC-5, human E242D3B3, ADR-F-008): a passed Windows record only ends
//   the "untested" status of Windows (FR-018 AC-6, build.mjs) and never counts for the minor-line rule.
// - --sign signs the commit and the tag with the git signing configuration in effect (CI: gitsign).
// - --untested-apple-silicon <factory-ci run ID> (terk-claude-plugin FR-022, ADR-F-007): the maintainer approved this
//   release although scanner-install-macos got no machine. The commit and the tag then say so (UNTESTED), and
//   scanner-changes in ci.yml keeps the check due until a later commit on the branch does not say it. If the check
//   passes when no packaged file changed, that later commit has the same tree, no new version and no tag.
// - An old run never replaces newer content (terk-claude-plugin FR-024, SEC-006, ADR-F-007): the commit that the last release
//   was built from must be in this commit's history, else the release fails and changes no ref, not even to record a check.
// Usage: node tools/build-plugin/release.mjs [--repo .] [--branch plugin-release] [--sign] [--untested-apple-silicon <run ID>]
// The last stdout line is JSON: {"branch", "commit", "version", "changed", "tag"}, and "recorded": true for the last case.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPlugin, CHECKS_DIR, ROOT, sourceVersion, supportedClaudeCode } from './build.mjs';

export const RELEASE_BRANCH = 'plugin-release';
export const TAG_PREFIX = 'software-factory-v';
/** FR-022 AC-6: marks a release made without the Apple silicon check. ci.yml (scanner-changes) greps for this text. */
export const UNTESTED = 'not tested on an Apple silicon Mac';
export { CHECKS_DIR };
// Where a release tree records the Claude Code version it supports (written by build.mjs for the preflight).
const CC_FILE = 'scripts/claude-code-version';
const PLATFORM_NAME = { macos: 'macOS', windows: 'Windows' };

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

/** A-19: the minor line (major.minor) of a version; patch numbers and pre-release suffixes are ignored. */
export const minorLine = (v) => String(v ?? '').split(/[.-]/).slice(0, 2).join('.');

/**
 * FR-009 AC-3, A-19: why no Desktop check record unlocks a release on Claude Code `version`, or null when one does.
 * A record covers the minor line of the version it names. It counts only if its file name and `claudeCode` name
 * the same version, that version is in the line of `version`, `result` is "passed" and `decision` (the human
 * decision ID) is not empty. A line-named record (claude-code-2.2.x.json, claudeCode "2.2.x") also works.
 */
export function desktopCheckProblem(root, version, platform = 'macos') {
  const line = minorLine(version);
  const dir = join(root, CHECKS_DIR);
  const name = PLATFORM_NAME[platform] ?? platform;
  const file = platform === 'macos' ? 'claude-code-<version>.json' : `claude-code-<version>.${platform}.json`;
  const how = `run the ${name} Desktop check (ADR-F-005, ADR-F-006) on Claude Code ${line}.x, record it as a human decision and commit ${CHECKS_DIR}/${file} with "platform": "${platform}"`;
  const rejected = [];
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => /^claude-code-.+\.json$/.test(f)).sort() : [];
  for (const f of files) {
    // claude-code-<version>.json or claude-code-<version>.<platform>.json; the platform field decides (v4).
    const named = f.slice('claude-code-'.length, -'.json'.length).replace(/\.(macos|windows)$/, '');
    if (minorLine(named) !== line) continue;
    let rec;
    try {
      rec = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    } catch {
      rejected.push(`${f} is not valid JSON`);
      continue;
    }
    if ((rec?.platform ?? 'macos') !== platform) continue;
    if (rec?.claudeCode !== named) rejected.push(`${f} names Claude Code ${rec?.claudeCode}, not ${named}`);
    else if (rec.result !== 'passed') rejected.push(`the Desktop check in ${f} did not pass (result: ${rec.result})`);
    else if (typeof rec.decision !== 'string' || !rec.decision.trim()) rejected.push(`${f} names no human decision ID`);
    else return null;
  }
  const why = rejected.length ? ` (${rejected.join('; ')})` : '';
  const which = platform === 'macos' ? '' : `${name} `;
  return `the supported Claude Code version is now ${version}, and there is no passed ${which}Desktop check record for the ${line}.x line${why}; ${how}`;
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
 * FR-009 AC-3/AC-4, A-19, ARCH-1: why `root` cannot be released, or null. Only a move of the supported Claude
 * Code version (`claudeCode` in vaiva.lock.json) to another minor line than the published release's needs a
 * passed Desktop check record for the new line; the same version or a patch-level change (2.1.0 to 2.1.346)
 * never does. Before the first release (`publishedCC` null) the current line needs a record. Used by the
 * release job and, before a merge, by the CI `checks` job, so a bump to a new line without a record fails its
 * pull request and never reaches main.
 */
export function desktopGateProblem(root, publishedCC) {
  const cc = supportedClaudeCode(root);
  return publishedCC && minorLine(cc) === minorLine(publishedCC) ? null : desktopCheckProblem(root, cc, 'macos');
}

/**
 * FR-024: why HEAD must not be released after the release whose commit message is `last`, or null. `git(args)` runs git in
 * the source repository and returns its output, or '' when it fails. Any doubt is a problem.
 */
function releaseOrderProblem(last, git) {
  const from = last.match(/^Built by \S+ from ([0-9a-f]{40,64})\.$/m)?.[1];
  if (!from || !git(['rev-parse', '--verify', '-q', `${from}^{commit}`])) {
    const why = from ? `names ${from} as its source, which is not in this repository` : 'does not name the commit it was built from';
    return `the order of the releases cannot be confirmed, because the last release commit on ${RELEASE_BRANCH} ${why}. Check that commit before anything is released (docs/adr/ADR-F-007-scanner-install.md, "An old run cannot replace newer content")`;
  }
  if (git(['merge-base', from, 'HEAD']) === from) return null;
  return `the last release was built from ${from}, which this commit does not contain, so a newer version is already released. Use the newest run on main instead`;
}

export function releasePlugin({ repo = ROOT, branch = RELEASE_BRANCH, sign = false, untestedRun = null } = {}) {
  if (untestedRun !== null && !/^\d+$/.test(untestedRun)) throw new Error('--untested-apple-silicon needs the ID of the factory-ci run in which the release was approved');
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
    const last = parent ? g(['log', '-1', '--format=%B', parent]) : '';
    const orderProblem = parent && releaseOrderProblem(last, (args) => tryG(args, ROOT));
    if (orderProblem) throw new Error(`release blocked, nothing published: ${orderProblem}`);
    let version = baseVersion(published, sourceVersion());
    let tree = treeFor(version);
    const source = tryG(['rev-parse', 'HEAD'], ROOT) || 'unknown';
    const builtBy = `Built by tools/build-plugin/release.mjs from ${source}.`;
    const commitTree = (message) => g(['commit-tree', tree, ...(parent ? ['-p', parent] : []), ...(sign ? ['-S'] : []), '-m', message]);
    const moveBranch = (commit) => g(['update-ref', `refs/heads/${branch}`, commit, ...(parent ? [parent] : [])]);
    if (parent && g(['rev-parse', `${parent}^{tree}`]) === tree) {
      if (untestedRun || !last.includes(UNTESTED)) return { branch, commit: parent, version, changed: false, tag: null };
      // FR-022 AC-6: the last release is untested on Apple silicon and the check has passed since. An unchanged plugin
      // is not republished (FR-011 AC-1), so a commit with the same tree records it and the check is no longer due.
      const commit = commitTree(`software-factory plugin ${version}: Apple silicon scanner install check passed\n\nNo plugin file changed, so this is not a new version. The check has passed for the scanner files of this commit.\n\n${builtBy}`);
      moveBranch(commit);
      return { branch, commit, version, changed: false, tag: null, recorded: true };
    }
    if (version === published) {
      version = bumpPatch(published);
      tree = treeFor(version);
    }
    // FR-009 AC-3/AC-4: a new Claude Code minor line needs a passed Desktop check; the same line does not. The CI checks job runs the same gate on every pull request (desktop-gate.mjs); this is defence in depth.
    // FR-009 AC-5 (v6): no release needs a Windows Desktop check record.
    const problem = desktopGateProblem(ROOT, publishedCC);
    if (problem) throw new Error(`release blocked, nothing published: ${problem}`);
    // FR-011 AC-3: tags are immutable. Check before anything is written, so a collision publishes nothing.
    const tag = `${TAG_PREFIX}${version}`;
    if (tryG(['rev-parse', '-q', '--verify', `refs/tags/${tag}`])) {
      throw new Error(`release blocked, nothing published: the tag ${tag} already exists, and a release never moves or deletes a tag; raise the version in tools/build-plugin/plugin/.claude-plugin/plugin.json and CHANGELOG.md`);
    }
    const note = untestedRun ? `The scanner install of this version was ${UNTESTED}: GitHub had no machine for that check, and the maintainer approved the release without it in factory-ci run ${untestedRun} (FR-022).\n\n` : '';
    const commit = commitTree(`software-factory plugin ${version}\n\n${note}${builtBy}`);
    // Tag first: if the branch update then fails, the next run stops at the existing tag instead of
    // publishing an untagged release.
    g(['tag', '-a', ...(sign ? ['-s'] : []), '-m', `software-factory plugin ${version} (from ${source})\n\n${note}`, tag, commit]);
    moveBranch(commit);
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
    const r = releasePlugin({ repo: resolve(arg('repo') ?? ROOT), branch: arg('branch') ?? RELEASE_BRANCH, sign: process.argv.includes('--sign'), untestedRun: process.argv.includes('--untested-apple-silicon') ? String(arg('untested-apple-silicon')) : null });
    process.stdout.write(`${JSON.stringify(r)}\n`);
  } catch (e) {
    process.stderr.write(`${e.stderr ?? ''}${e.message}\n`);
    process.exit(1);
  }
}
