#!/usr/bin/env node
// CI `checks` job (terk-claude-plugin FR-009 AC-3/AC-4, A-19, NFR-001, ARCH-1, ADR-F-005): fails a pull request
// or a Renovate branch when the supported Claude Code version (`claudeCode` in vaiva.lock.json) is in another
// minor line (major.minor) than the one in the published release and there is no passed Desktop check record
// for that line, so main always stays releasable. A patch-level change within the line passes. v4 (FR-009 AC-5):
// while no published release supports Windows, a plugin that declares Windows also needs a passed Windows record.
// The same gate runs again in the release job (release.mjs), as defence in depth.
// Usage: node tools/build-plugin/desktop-gate.mjs [--published <checkout of plugin-release>]
// Prints one JSON line; exit 1 when the gate fails. Before the first release there is nothing to compare with,
// so it passes and the release job asks for a record for the current pin's line.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ROOT, supportedClaudeCode } from './build.mjs';
import { desktopGateProblem, publishedClaudeCode, publishedPlatforms } from './release.mjs';

const i = process.argv.indexOf('--published');
const dir = resolve(i > 0 ? process.argv[i + 1] : 'published-release');
const readPublished = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : '');
const publishedCC = publishedClaudeCode(readPublished);
if (publishedCC === null) {
  process.stdout.write(`${JSON.stringify({ ok: true, note: 'no published release yet; the first release is gated by the release job' })}\n`);
} else {
  // v4: macOS records for a new minor line; one Windows record for the first release that supports Windows.
  const problem = desktopGateProblem(ROOT, publishedCC, publishedPlatforms(readPublished));
  process.stdout.write(`${JSON.stringify({ ok: !problem, claudeCode: supportedClaudeCode(), published: publishedCC, ...(problem ? { problem } : {}) })}\n`);
  if (problem) process.exit(1);
}
