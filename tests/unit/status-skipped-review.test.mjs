// FR-020 AC-8: the status page shows a UI review stub ("Verdict: SKIPPED (no web interface)") as "skipped",
// and pass, fail and n/a as before. Runs tools/factory-status/build.mjs in a temporary copy of the repository.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'status-skipped-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const review = (verdict) => `# Review: iteration 1\nReviewer: x · Date: 2026-01-03 · Verdict: ${verdict} · Critical: 0 · High: 0\n## Findings\n| ID | Severity | Finding |\n|---|---|---|\n`;
const STUB = `# UI review: iteration 1
Reviewer: orchestrator · Date: 2026-01-03 · Verdict: SKIPPED (no web interface) · Critical: 0 · High: 0 · ESCALATE_RECOMMENDED: no
## Why there is no UI review
- state.json: web=false
- SIGNOFF.json: version 1, web=false, prototype_sha256=none
- Prototype skipped: decision A
- UI review skipped: decision B
## Findings
None (critical=0, high=0)
`;

function build(reviews) {
  rmSync(join(dir, 'projects'), { recursive: true, force: true });
  mkdirSync(join(dir, 'tools'), { recursive: true });
  cpSync(join(REPO, 'tools/factory-status'), join(dir, 'tools/factory-status'), { recursive: true });
  cpSync(join(REPO, 'tools/workspace.mjs'), join(dir, 'tools/workspace.mjs'));
  const f = join(dir, 'projects/demo/.factory');
  mkdirSync(join(f, 'iterations/1/reviews'), { recursive: true });
  writeFileSync(join(f, 'state.json'), JSON.stringify({ project: 'demo', stage: 'approval', iteration: 1, status: 'in_progress', web: false }));
  writeFileSync(join(f, 'iterations/1/dev-report.md'), '# Dev report\n');
  for (const [k, t] of Object.entries(reviews)) writeFileSync(join(f, `iterations/1/reviews/${k}.md`), t);
  const r = spawnSync(process.execPath, [join(dir, 'tools/factory-status/build.mjs')], { cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const html = readFileSync(join(dir, 'docs/factory-status.html'), 'utf8');
  const data = JSON.parse(html.match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  return data.projects.find((p) => p.name === 'demo').iterations.find((i) => i.n === 1).reviews;
}

test('a UI review stub shows as skipped with no critical or high findings; other verdicts as before', () => {
  const rv = build({ architecture: review('PASS'), security: review('**FAIL**'), code: review('N/A'), ux: review('pass'), ui: STUB });
  assert.deepEqual(rv.ui && { v: rv.ui.verdict, c: rv.ui.critical, h: rv.ui.high }, { v: 'skipped', c: 0, h: 0 });
  assert.deepEqual(['architecture', 'security', 'code', 'ux'].map((k) => rv[k].verdict), ['pass', 'fail', 'n/a', 'pass']);
});

test('a review with no recognised verdict still shows as unknown', () => {
  const rv = build({ ui: '# UI review\nVerdict: maybe\n' });
  assert.equal(rv.ui.verdict, 'unknown');
});
