#!/usr/bin/env node
// CI only (terk-claude-plugin FR-017 AC-15, v7, human 087397E1; A-47, A-48; ADR-F-009): the semgrep Intel Mac
// exception in tools/security-scan/scanners.json stays only while it is needed and CI can prove it. The
// scanner-hashes workflow runs this on every pull request that changes scanners.json and once a week. It fails, with
// a message that names the condition, when:
//   - wheel:  the main semgrep pin has a macOS x86_64 wheel on PyPI, so Intel Macs can take the main pin again and
//             the exception must be removed (and darwin-x64 taken out of no_wheel);
//   - none:   the main pin has no such wheel, and scanners.json has neither the exception nor darwin-x64 in
//             no_wheel, so the preflight would offer Intel Macs an install that cannot work;
//   - exception wheel: the exception's own version has no macOS x86_64 wheel;
//   - runner: GitHub no longer lists the hosted Intel macOS runner that ci.yml and weekly.yml use.
// It reads PyPI's JSON API and the runner-images README over HTTPS with Node's fetch: no new tool, no token.
//   node tools/build-plugin/intel-exception-check.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
export const INTEL_KEY = 'darwin-x64';
export const pypiUrl = (v) => `https://pypi.org/pypi/semgrep/${v}/json`;
export const RUNNERS_URL = 'https://raw.githubusercontent.com/actions/runner-images/main/README.md';
const REMOVE = 'the Intel Mac exception must be removed in a pull request: delete scanners.semgrep.platform_exceptions.darwin-x64 from tools/security-scan/scanners.json and its template copy';

/** True when a PyPI release (its JSON) has a wheel an Intel Mac can install (macosx_*_x86_64 or universal2). */
export function hasIntelWheel(release) {
  return (release?.urls ?? []).some((u) => /\.whl$/.test(u.filename ?? '') && /macosx_\d+_\d+_(x86_64|universal2)\b/.test(u.filename));
}

/** What scanners.json says about Intel Macs: { main, exception (version or null), noWheel }. */
export function intelState(cfg) {
  const s = cfg.scanners.semgrep;
  return { main: s.version, exception: s.platform_exceptions?.[INTEL_KEY]?.version ?? null, noWheel: (s.no_wheel ?? []).includes(INTEL_KEY) };
}

/** Problems for the wheel conditions: st from intelState, mainWheel/excWheel from hasIntelWheel. */
export function wheelProblems(st, mainWheel, excWheel) {
  const out = [];
  if (mainWheel && (st.exception || st.noWheel)) {
    out.push(`wheel: semgrep ${st.main} (the main pin) has a macOS x86_64 wheel on PyPI, so Intel Macs can install it: ${REMOVE}, and darwin-x64 taken out of no_wheel.`);
  }
  if (!mainWheel && !st.exception && !st.noWheel) {
    out.push(`wheel: semgrep ${st.main} (the main pin) has no macOS x86_64 wheel on PyPI, and scanners.json has neither an Intel Mac exception nor darwin-x64 in no_wheel: add darwin-x64 to no_wheel in a pull request, so the preflight tells Intel Mac users the scanners cannot be installed there.`);
  }
  if (st.exception && excWheel === false) {
    out.push(`wheel: semgrep ${st.exception} (the Intel Mac exception) has no macOS x86_64 wheel on PyPI, so it cannot be installed: ${REMOVE}.`);
  }
  return out;
}

/** The runner condition: the Intel runner label ci.yml uses must still be listed by GitHub (runner-images README). */
export function runnerProblems(st, label, readme) {
  if (!st.exception) return [];
  if (!label) return ['runner: no job in .github/workflows/ci.yml runs on a hosted Intel macOS runner (runs-on: macos-<n>-intel), so the Intel Mac exception is not proven in CI: add the job back, or the Intel Mac exception must be removed in a pull request.'];
  if (readme.includes(label)) return [];
  const others = [...new Set(readme.match(/macos-\d+-intel/g) ?? [])];
  if (others.length) return [`runner: GitHub no longer lists the hosted Intel macOS runner ${label}; move the Intel jobs in ci.yml and weekly.yml to ${others.join(' or ')} in a pull request. If no Intel runner is left, the Intel Mac exception must be removed in a pull request.`];
  return [`runner: GitHub offers no hosted Intel macOS runner any more (none in ${RUNNERS_URL}), so CI cannot prove the Intel Mac exception: ${REMOVE}.`];
}

async function getJson(url) {
  const r = await fetch(url, { redirect: 'follow' });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

async function main() {
  const st = intelState(JSON.parse(readFileSync(join(ROOT, 'tools/security-scan/scanners.json'), 'utf8')));
  const main = await getJson(pypiUrl(st.main));
  if (!main) throw new Error(`PyPI has no semgrep ${st.main}`);
  const exc = st.exception ? await getJson(pypiUrl(st.exception)) : null;
  const label = (readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8').match(/runs-on:\s*["']?(macos-\d+-intel)\b/) || [])[1];
  const r = st.exception ? await fetch(RUNNERS_URL) : null;
  if (r && !r.ok) throw new Error(`${RUNNERS_URL}: HTTP ${r.status}`);
  const problems = [...wheelProblems(st, hasIntelWheel(main), st.exception ? hasIntelWheel(exc) : null), ...runnerProblems(st, label, r ? await r.text() : '')];
  for (const p of problems) console.log(`::error::${p}`);
  if (!problems.length) console.log(st.exception ? `Intel Mac exception still needed: semgrep ${st.main} has no macOS x86_64 wheel; ${st.exception} has one; ${label} is listed.` : `No Intel Mac exception; scanners.json matches PyPI for semgrep ${st.main}.`);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().then((c) => { process.exitCode = c; }, (e) => { console.error(`::error::intel-exception-check: ${e.message}`); process.exitCode = 1; });
}
