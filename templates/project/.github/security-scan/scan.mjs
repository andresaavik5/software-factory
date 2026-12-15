#!/usr/bin/env node
// Static security scans for a factory project, one shared definition for the reviewer, the approval gate and CI
// (SMB-SUP-5, SMB-DEP-3). The scanners, their pinned versions and the semgrep rulesets come from scanners.json
// next to this file; nothing here or in a caller chooses rules.
//
// Proof that the checks really ran: before scanning, every scanner must find a planted issue in a canary
// directory (built at run time, with the same rules and options), must be the pinned version, and must report
// non-zero coverage. A scanner that is missing, at another version, misses its canary or fails is recorded as
// such and the run is INCOMPLETE. The manifest records hashes of the config, the scanned files and every output,
// so --verify can later prove a manifest came from this config and this code.
//
// What is scanned: the files git would commit (tracked, plus untracked files that are not ignored), minus
// scan_tree.exclude, copied to a temporary scan tree. gitleaks also scans the git history of the repository.
//
// Usage:
//   node tools/security-scan/scan.mjs <repo> --out <dir>         run every scanner, write <dir>/manifest.json,
//                                                                 findings.json, SUMMARY.md and raw/
//   node tools/security-scan/scan.mjs --verify <dir> [<repo>]    check a manifest: complete, pinned, canaries
//                                                                 found, outputs intact, config current and
//                                                                 (with <repo>) the code unchanged since the scan
//   node tools/security-scan/scan.mjs --compare <dirA> <dirB>    finding IDs present in one run and not the other
//   node tools/security-scan/scan.mjs --check-triage <dir> <report.md>
//                                                                 every finding ID of the run appears in the report
// Exit codes: 0 complete and nothing blocking (or check passed); 1 complete with blocking findings (or IDs
// differ, or untriaged IDs); 2 incomplete, or the manifest failed verification; 3 usage error.
// Needs Node.js and git. The scanners are run without a shell; no project code is executed.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const CONFIG_PATH = join(HERE, 'scanners.json');
const SCHEMA = 1;
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const now = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

export function loadConfig(path = CONFIG_PATH) {
  const raw = readFileSync(path);
  return { cfg: JSON.parse(raw), sha: sha256(raw) };
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, {
    cwd: opts.cwd, encoding: 'utf8', maxBuffer: 1 << 29, timeout: opts.timeout ?? 20 * 60 * 1000,
    env: { ...process.env, SEMGREP_SEND_METRICS: 'off', SEMGREP_ENABLE_VERSION_CHECK: '0', NO_COLOR: '1', ...opts.env },
  });
  return { code: r.error ? (r.error.code === 'ENOENT' ? 'ENOENT' : 'ERROR') : r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error?.message };
}
const semver = (s) => (String(s).match(/\d+\.\d+\.\d+/) || [])[0];

// ---------- The semgrep Intel Mac exception (terk-claude-plugin v7: FR-017 AC-9, AC-12, AC-13; A-47, A-48) ----------
// semgrep publishes no macOS x86_64 wheel for its newer versions, so scanners.json holds one platform exception: on an Intel
// Mac, decided by the hardware and not the process (a Rosetta 2 process on Apple silicon also says x64),
// semgrep's pinned version is the exception's. `sysctl -in hw.optional.arm64` is 1 on Apple silicon (Rosetta too)
// and empty or 0 on an Intel Mac. Anywhere else the main pin applies and the exception is never used.
export const INTEL_KEY = 'darwin-x64';
export function isIntelMac() {
  if (process.platform !== 'darwin') return false;
  const r = run('sysctl', ['-in', 'hw.optional.arm64'], { timeout: 10000 });
  if (r.code === 'ENOENT') return process.arch === 'x64';
  return r.stdout.trim() !== '1';
}
/** The exception that applies on this machine for semgrep's entry, or null. */
export function exceptionFor(sc, intel) {
  const e = sc?.platform_exceptions?.[INTEL_KEY];
  return intel && e?.version ? { platform: INTEL_KEY, main_pin: sc.version, version: e.version, decision: e.decision } : null;
}

// ---------- Scan tree ----------
function gitFiles(repo) {
  const r = run('git', ['-c', 'core.hooksPath=/dev/null', '-C', repo, 'ls-files', '-z', '-co', '--exclude-standard']);
  if (r.code !== 0) throw new Error(`not a git repository, or git failed: ${repo}: ${r.stderr.trim()}`);
  return [...new Set(r.stdout.split('\0').filter(Boolean))].sort();
}
/** The files to scan, their combined hash and what was left out. Pure apart from reading the repo. */
export function scanTreeOf(repo, cfg) {
  const excl = cfg.scan_tree?.exclude ?? [];
  const files = [], skipped = [];
  const h = createHash('sha256');
  for (const f of gitFiles(repo)) {
    if (excl.some((e) => f === e || f.startsWith(`${e}/`))) continue;
    const p = join(repo, f);
    if (!existsSync(p)) continue; // deleted in the working tree
    const st = lstatSync(p);
    if (!st.isFile()) { skipped.push(f); continue; } // links are never followed
    files.push(f);
    h.update(`${f}\0${sha256(readFileSync(p))}\n`);
  }
  return { files, skipped, excluded: excl, tree_sha256: h.digest('hex') };
}
function copyTree(repo, files, dest) {
  for (const f of files) { mkdirSync(dirname(join(dest, f)), { recursive: true }); copyFileSync(join(repo, f), join(dest, f)); }
}

// ---------- Canaries: planted issues every scanner must find ----------
function writeCanary(dir) {
  // The token is random and built here, so no secret-looking literal sits in this file.
  const tok = `ghp_${[...randomBytes(36)].map((b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[b % 62]).join('')}`;
  writeFileSync(join(dir, 'app.js'), `const cp = require("child_process");\nmodule.exports = (req) => cp.exec("ls " + req.query.dir);\nmodule.exports.run = (req) => eval(req.body.code);\n`);
  writeFileSync(join(dir, 'config.js'), `module.exports = { token: "${tok}" };\n`);
  writeFileSync(join(dir, 'Dockerfile'), 'FROM alpine:3.10\nRUN apk add curl\n');
  writeFileSync(join(dir, 'package.json'), '{"name":"canary","version":"1.0.0","dependencies":{"lodash":"4.17.15"}}\n');
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({ name: 'canary', version: '1.0.0', lockfileVersion: 3, requires: true, packages: {
    '': { name: 'canary', version: '1.0.0', dependencies: { lodash: '4.17.15' } },
    'node_modules/lodash': { version: '4.17.15', resolved: 'https://registry.npmjs.org/lodash/-/lodash-4.17.15.tgz', integrity: 'sha512-8xOcRHvCjnocdS5cpwXQXVzmmh5e5+saE2QGoeQmbKmRS6J3VQppPOIt0MnmE+4xlZoumy0GPG0D0MVIQbNA1A==' } } }));
}

// ---------- Scanners. Each returns { status, version, command, exit_code, canary, coverage, findings, raw } ----------
const parseJson = (s) => { try { return JSON.parse(s); } catch { return undefined; } };
function versionOf(bin, args) {
  const r = run(bin, args, { timeout: 60000 });
  if (r.code === 'ENOENT') return { missing: true };
  return { version: semver(r.stdout + r.stderr) };
}
function preflight(name, sc, bin, vargs) {
  const v = versionOf(bin, vargs);
  if (v.missing) return { status: 'missing', pinned: sc.version, problem: `${name} is not installed (need ${sc.version})` };
  if (sc.version !== 'any' && v.version !== sc.version) return { status: 'wrong_version', version: v.version, pinned: sc.version, problem: `${name} ${v.version ?? '?'} is installed; the pinned version is ${sc.version}` };
  return { version: v.version, pinned: sc.version };
}

function semgrepArgs(sc, target, localRulesDir) {
  const a = ['scan', '--metrics=off', '--disable-version-check', '--json', '--time', '--no-git-ignore', '--exclude', '.factory'];
  for (const r of sc.rulesets) a.push('--config', r);
  for (const r of sc.excluded_rules ?? []) a.push('--exclude-rule', r.id);
  if (localRulesDir) for (const f of readdirSync(localRulesDir).filter((n) => /\.ya?ml$/.test(n)).sort()) a.push('--config', join(localRulesDir, f));
  a.push(target);
  return a;
}
// semgrep errors that mean a configured ruleset or rule did not load: the run is incomplete, never silently partial.
const ruleErrors = (j) => (j?.errors ?? []).filter((e) => e?.level === 'error' && /rule|config|pattern/i.test(`${e.type ?? ''}`));
const ruleProblem = (errs, where) => `semgrep reported ${errs.length} error(s) loading its rules (${where}): ${errs.slice(0, 3).map((e) => `${e.type}${e.rule_id ? ` ${e.rule_id}` : ''}: ${String(e.message ?? '').split('\n')[0]}`).join('; ')}`;
function semgrep(scMain, tree, canary, intel) {
  const exception = exceptionFor(scMain, intel);
  const sc = exception ? { ...scMain, version: exception.version } : scMain;
  const pre0 = preflight('semgrep', sc, 'semgrep', ['--version']);
  const pre = exception ? { ...pre0, exception } : pre0;
  if (pre.status) return pre;
  const c = run('semgrep', semgrepArgs(sc, '.', null), { cwd: canary });
  const cj = parseJson(c.stdout);
  if (c.code !== 0 || !cj) return { ...pre, status: 'failed', exit_code: c.code, problem: `semgrep could not scan the canary (exit ${c.code}): ${(c.stderr || '').trim().split('\n').slice(-3).join(' ')}` };
  if (ruleErrors(cj).length) return { ...pre, status: 'failed', problem: ruleProblem(ruleErrors(cj), 'canary') };
  if (!cj.results?.length) return { ...pre, status: 'failed', canary: 'missed', problem: 'semgrep found nothing in the canary: the rulesets did not load or did not apply' };
  const local = sc.local_rules_dir && existsSync(join(tree, sc.local_rules_dir)) ? join(tree, sc.local_rules_dir) : null;
  const args = semgrepArgs(sc, '.', local);
  const r = run('semgrep', args, { cwd: tree });
  const j = parseJson(r.stdout);
  const base = { ...pre, canary: 'detected', command: ['semgrep', ...args.map((x) => x.replace(tree, '<scan-tree>'))], exit_code: r.code, raw: r.stdout };
  if (r.code !== 0 || !j) return { ...base, status: 'failed', problem: `semgrep failed (exit ${r.code}): ${(r.stderr || '').trim().split('\n').slice(-3).join(' ')}` };
  const rules = Array.isArray(j.time?.rules) ? j.time.rules.length : 0;
  const scanned = j.paths?.scanned?.length ?? 0;
  const out = { ...base, status: 'ran', coverage: { rules, files: scanned, scanned_paths: j.paths?.scanned ?? [], errors: (j.errors ?? []).length } };
  if (rules === 0) return { ...out, status: 'failed', problem: 'semgrep ran 0 rules' };
  if (ruleErrors(j).length) return { ...out, status: 'failed', problem: ruleProblem(ruleErrors(j), 'scan') };
  out.findings = (j.results ?? []).map((x) => ({ tool: 'semgrep', rule: x.check_id, severity: x.extra?.severity ?? 'INFO', file: x.path, line: x.start?.line ?? 0, title: (x.extra?.message ?? '').split('\n')[0].slice(0, 160) }));
  return out;
}

function gitleaksRun(args, cwd) { return run('gitleaks', args, { cwd }); }
function gitleaks(sc, tree, canary, repo, nfiles) {
  const pre = preflight('gitleaks', sc, 'gitleaks', ['version']);
  if (pre.status) return pre;
  const tmp = mkdtempSync(join(tmpdir(), 'gl-'));
  try {
    const rep = (n) => join(tmp, `${n}.json`);
    const common = (n) => ['--no-banner', '--redact', '--report-format', 'json', '--report-path', rep(n), '--exit-code', '0'];
    const c = gitleaksRun(['dir', ...common('canary'), '.'], canary);
    const cj = parseJson(existsSync(rep('canary')) ? readFileSync(rep('canary'), 'utf8') : '');
    if (c.code !== 0 || !cj) return { ...pre, status: 'failed', exit_code: c.code, problem: `gitleaks could not scan the canary (exit ${c.code})` };
    if (!cj.length) return { ...pre, status: 'failed', canary: 'missed', problem: 'gitleaks found nothing in the canary' };
    // Run from inside the tree so paths are relative and a project's anchored allowlist paths (^tests/…) match.
    const d = gitleaksRun(['dir', ...common('dir'), '.'], tree);
    const dj = parseJson(existsSync(rep('dir')) ? readFileSync(rep('dir'), 'utf8') : '');
    const hasHistory = run('git', ['-C', repo, 'rev-parse', '--verify', '-q', 'HEAD']).code === 0;
    let g = { code: 0 }, gj = [];
    if (hasHistory) { g = gitleaksRun(['git', ...common('git'), repo]); gj = parseJson(existsSync(rep('git')) ? readFileSync(rep('git'), 'utf8') : ''); }
    const commits = hasHistory ? Number(run('git', ['-C', repo, 'rev-list', '--all', '--count']).stdout.trim()) || 0 : 0;
    const base = { ...pre, canary: 'detected', command: ['gitleaks dir <scan-tree>', hasHistory ? 'gitleaks git <repo>' : 'gitleaks git skipped: no commits'].map((s) => `${s} --no-banner --redact --report-format json --exit-code 0`), exit_code: Math.max(Number(d.code) || 0, Number(g.code) || 0), raw: JSON.stringify({ dir: dj, git: gj }, null, 1) };
    if (d.code !== 0 || !dj || g.code !== 0 || !gj) return { ...base, status: 'failed', problem: `gitleaks failed (dir exit ${d.code}, git exit ${g.code})` };
    const norm = (x, src) => ({ tool: 'gitleaks', rule: x.RuleID, severity: 'SECRET', file: src === 'dir' ? String(x.File).replace(`${tree}/`, '').replace(/^\.\//, '') : x.File, line: x.StartLine ?? 0, title: `${x.Description ?? 'secret'}${src === 'git' ? ` (commit ${String(x.Commit).slice(0, 12)})` : ''}` });
    return { ...base, status: 'ran', coverage: { files: nfiles, commits }, findings: [...dj.map((x) => norm(x, 'dir')), ...gj.map((x) => norm(x, 'git'))] };
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

function trivyArgs(sc, target) { return ['fs', '--quiet', '--scanners', sc.scanners, '--format', 'json', target]; }
function trivy(sc, tree, canary) {
  const pre = preflight('trivy', sc, 'trivy', ['--version']);
  if (pre.status) return pre;
  const c = run('trivy', trivyArgs(sc, canary));
  const cj = parseJson(c.stdout);
  if (c.code !== 0 || !cj) return { ...pre, status: 'failed', exit_code: c.code, problem: `trivy could not scan the canary (exit ${c.code}): ${(c.stderr || '').trim().split('\n').slice(-2).join(' ')}` };
  const res = cj.Results ?? [];
  const seen = { vuln: res.some((x) => x.Vulnerabilities?.length), misconfig: res.some((x) => x.Misconfigurations?.length), secret: res.some((x) => x.Secrets?.length) };
  const missed = sc.scanners.split(',').filter((k) => !seen[k]);
  if (missed.length) return { ...pre, status: 'failed', canary: 'missed', problem: `trivy missed the canary for: ${missed.join(', ')} (vulnerability database or checks not loaded)` };
  const args = trivyArgs(sc, tree);
  const r = run('trivy', args);
  const j = parseJson(r.stdout);
  const base = { ...pre, canary: 'detected', command: ['trivy', ...args.map((x) => x.replace(tree, '<scan-tree>'))], exit_code: r.code, raw: r.stdout };
  if (r.code !== 0 || !j) return { ...base, status: 'failed', problem: `trivy failed (exit ${r.code}): ${(r.stderr || '').trim().split('\n').slice(-2).join(' ')}` };
  const findings = [];
  for (const t of j.Results ?? []) {
    for (const v of t.Vulnerabilities ?? []) findings.push({ tool: 'trivy', rule: v.VulnerabilityID, severity: v.Severity, file: t.Target, line: 0, title: `${v.PkgName}@${v.InstalledVersion}${v.FixedVersion ? ` (fixed in ${v.FixedVersion})` : ''}: ${v.Title ?? ''}`.slice(0, 160) });
    for (const m of t.Misconfigurations ?? []) if (m.Status !== 'PASS') findings.push({ tool: 'trivy', rule: m.ID, severity: m.Severity, file: t.Target, line: m.CauseMetadata?.StartLine ?? 0, title: (m.Title ?? '').slice(0, 160) });
    for (const s of t.Secrets ?? []) findings.push({ tool: 'trivy', rule: s.RuleID, severity: s.Severity, file: t.Target, line: s.StartLine ?? 0, title: (s.Title ?? 'secret').slice(0, 160) });
  }
  return { ...base, status: 'ran', coverage: { targets: (j.Results ?? []).length }, findings };
}

function npmAudit(sc, tree, canary) {
  if (!existsSync(join(tree, 'package-lock.json'))) return { status: 'not_applicable', pinned: sc.version, reason: 'no package-lock.json' };
  const pre = preflight('npm', sc, 'npm', ['--version']);
  if (pre.status) return pre;
  const args = ['audit', '--package-lock-only', '--omit=dev', '--json'];
  const c = parseJson(run('npm', args, { cwd: canary }).stdout);
  if (!c?.metadata) return { ...pre, status: 'failed', problem: 'npm audit could not audit the canary (registry unreachable?)' };
  if (!c.metadata.vulnerabilities?.total) return { ...pre, status: 'failed', canary: 'missed', problem: 'npm audit found nothing in the canary' };
  const r = run('npm', args, { cwd: tree });
  const j = parseJson(r.stdout);
  const base = { ...pre, canary: 'detected', command: ['npm', ...args], exit_code: r.code, raw: r.stdout };
  if (!j?.metadata || j.error) return { ...base, status: 'failed', problem: `npm audit failed: ${j?.error?.summary ?? r.stderr.trim().split('\n').pop()}` };
  const findings = Object.values(j.vulnerabilities ?? {}).map((v) => ({ tool: 'npm-audit', rule: (v.via ?? []).map((x) => (typeof x === 'object' ? x.url?.split('/').pop() : x)).filter(Boolean)[0] ?? v.name, severity: v.severity, file: 'package-lock.json', line: 0, title: `${v.name} ${v.range ?? ''}${v.fixAvailable ? ' (fix available)' : ''}`.slice(0, 160) }));
  return { ...base, status: 'ran', coverage: { dependencies: j.metadata.dependencies?.total ?? j.metadata.dependencies ?? 0 }, findings };
}

// ---------- CI runs the same scan ----------
// A factory project's CI must run a byte-identical copy of this script and config from .github/security-scan/,
// so CI and the review cover the same rules (SMB-SUP-5). Each gap is a blocking finding of tool "factory".
export const CI_COPY_DIR = '.github/security-scan';
export function ciCopyFindings(repo) {
  if (existsSync(join(repo, 'tools/security-scan/scan.mjs'))) return []; // the factory itself runs tools/security-scan directly
  if (!existsSync(join(repo, '.factory'))) return [];
  const out = [];
  for (const f of ['scan.mjs', 'scanners.json']) {
    const p = join(repo, CI_COPY_DIR, f);
    if (!existsSync(p)) out.push({ rule: 'ci-scan-copy-missing', file: `${CI_COPY_DIR}/${f}`, title: `CI has no copy of the factory's ${f}: copy it unchanged from templates/project/${CI_COPY_DIR}/` });
    else if (sha256(readFileSync(p)) !== sha256(readFileSync(join(HERE, f)))) out.push({ rule: 'ci-scan-copy-drift', file: `${CI_COPY_DIR}/${f}`, title: `CI's ${f} differs from the factory's: CI would scan with other scanners, versions or rules; copy it unchanged` });
  }
  const wf = join(repo, '.github/workflows');
  const calls = existsSync(wf) && readdirSync(wf).filter((n) => /\.ya?ml$/.test(n)).some((n) => readFileSync(join(wf, n), 'utf8').includes(`${CI_COPY_DIR}/scan.mjs`));
  if (!calls) out.push({ rule: 'ci-scan-not-called', file: '.github/workflows/', title: `no CI workflow runs ${CI_COPY_DIR}/scan.mjs` });
  return out.map((f) => ({ tool: 'factory', severity: 'HIGH', line: 0, ...f }));
}

// ---------- Release-age policy (SMB-DEP-8) ----------
// New versions wait cfg.min_release_age_days before they are installed or proposed. This replaces semgrep's
// release-age rules, which demand 7 days (scanners.json excluded_rules). Checks the repository's own root files.
export function daysOf(v) {
  if (typeof v === 'number') return v;
  const m = String(v ?? '').trim().match(/^(\d+)\s*(d|days?|h|hours?|w|weeks?)$/i);
  if (!m) return null;
  const n = Number(m[1]), u = m[2][0].toLowerCase();
  return u === 'h' ? n / 24 : u === 'w' ? n * 7 : n;
}
export function releaseAgeFindings(repo, cfg) {
  const min = cfg.min_release_age_days;
  if (!min) return [];
  const out = [];
  const f = (rule, file, title) => out.push({ tool: 'factory', rule, severity: 'HIGH', file, line: 0, title });
  if (existsSync(join(repo, 'package.json'))) {
    const rc = existsSync(join(repo, '.npmrc')) ? readFileSync(join(repo, '.npmrc'), 'utf8') : '';
    const vals = [...rc.matchAll(/^\s*min-release-age\s*=\s*(\S+)\s*$/gm)].map((m) => Number(m[1]));
    const v = vals.length ? vals[vals.length - 1] : null;
    if (!(v >= min)) f('release-age-npm', '.npmrc', `.npmrc must set min-release-age=${min} or more (has ${v ?? 'none'}); an urgent patch overrides it on the command line (SMB-DEP-8)`);
  }
  const rp = ['renovate.json', '.github/renovate.json', '.renovaterc.json', '.renovaterc'].find((p) => existsSync(join(repo, p)));
  if (rp) {
    let r;
    try { r = JSON.parse(readFileSync(join(repo, rp), 'utf8')); } catch { r = null; }
    if (!r) f('release-age-renovate', rp, `${rp} is not plain JSON, so its minimumReleaseAge cannot be checked (SMB-DEP-8)`);
    else {
      const top = daysOf(r.minimumReleaseAge);
      if (!(top >= min)) f('release-age-renovate', rp, `${rp} must set "minimumReleaseAge": "${min} days" or more at the top level (has ${r.minimumReleaseAge ?? 'none'}) (SMB-DEP-8)`);
      for (const [i, pr] of (r.packageRules ?? []).entries()) {
        if (!('minimumReleaseAge' in pr)) continue;
        const d = daysOf(pr.minimumReleaseAge);
        if (pr.automerge && !(d >= min)) f('release-age-renovate', rp, `${rp} packageRules[${i}] auto-merges with minimumReleaseAge ${JSON.stringify(pr.minimumReleaseAge)}, below ${min} days (SMB-DEP-8)`);
      }
    }
  }
  return out;
}

// ---------- Findings ----------
export function findingId(f) { return `SCAN-${sha256(`${f.tool}|${f.rule}|${f.file}|${f.line}`).slice(0, 8)}`; }
export function isBlocking(f, cfg) {
  if (f.tool === 'factory') return true;
  const key = f.tool === 'npm-audit' ? 'npm-audit' : f.tool;
  const list = cfg.scanners[key]?.blocking_severities ?? [];
  return list.includes('ANY') || list.map((s) => s.toUpperCase()).includes(String(f.severity).toUpperCase());
}

function suppressions(tree, files) {
  const read = (f) => (existsSync(join(tree, f)) ? readFileSync(join(tree, f), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')) : null);
  let nosemgrep = 0;
  const where = [];
  for (const f of files) {
    if (/\.(png|jpe?g|gif|ico|woff2?|pdf|zip|gz)$/i.test(f)) continue;
    const n = (readFileSync(join(tree, f), 'utf8').match(/no[s]emgrep|gitleaks[:]allow/g) || []).length;
    if (n) { nosemgrep += n; where.push(`${f} (${n})`); }
  }
  return { semgrepignore: read('.semgrepignore'), gitleaks_config: existsSync(join(tree, '.gitleaks.toml')), gitleaksignore: read('.gitleaksignore'), trivyignore: read('.trivyignore'), inline: { count: nosemgrep, files: where } };
}
const CODE_EXT = /\.(m?[jt]sx?|cjs|java|kt|py|rb|go|php|sh|bash|ya?ml|json|html?|sql|tf|toml)$|(^|\/)Dockerfile[^/]*$/i;

// ---------- Run ----------
export function scan(repoArg, outArg, { configPath = CONFIG_PATH } = {}) {
  const repo = resolve(repoArg), out = resolve(outArg);
  const { cfg, sha } = loadConfig(configPath);
  const started = now();
  const st = scanTreeOf(repo, cfg);
  const work = mkdtempSync(join(tmpdir(), 'factory-scan-'));
  const tree = join(work, 'tree'), canary = join(work, 'canary');
  mkdirSync(tree); mkdirSync(canary);
  const head = run('git', ['-C', repo, 'rev-parse', '-q', '--verify', 'HEAD']).stdout.trim() || null;
  let results;
  try {
    copyTree(repo, st.files, tree);
    writeCanary(canary);
    const sc = cfg.scanners;
    results = {
      semgrep: semgrep(sc.semgrep, tree, canary, isIntelMac()),
      gitleaks: gitleaks(sc.gitleaks, tree, canary, repo, st.files.length),
      trivy: trivy(sc.trivy, tree, canary),
      'npm-audit': npmAudit(sc['npm-audit'], tree, canary),
    };
    results.supp = suppressions(tree, st.files);
  } finally { rmSync(work, { recursive: true, force: true }); }
  const supp = results.supp; delete results.supp;

  for (const f of ['manifest.json', 'findings.json', 'SUMMARY.md']) rmSync(join(out, f), { force: true });
  rmSync(join(out, 'raw'), { recursive: true, force: true });
  mkdirSync(join(out, 'raw'), { recursive: true });
  const problems = [], scanners = {}, findings = [];
  for (const [name, r] of Object.entries(results)) {
    if (r.problem) problems.push(r.problem);
    const entry = { required: cfg.scanners[name].required, status: r.status, version: r.version ?? null, pinned: r.pinned, canary: r.canary ?? (r.status === 'not_applicable' ? 'skipped' : 'not_run'), command: r.command ?? null, exit_code: r.exit_code ?? null, coverage: r.coverage ? { ...r.coverage, scanned_paths: undefined } : null, reason: r.reason, exception: r.exception };
    if (r.raw !== undefined) { const p = `raw/${name}.json`; writeFileSync(join(out, p), r.raw); entry.output = p; entry.output_sha256 = sha256(r.raw); }
    for (const f of r.findings ?? []) findings.push({ id: findingId(f), ...f, blocking: isBlocking(f, cfg) });
    entry.findings = (r.findings ?? []).length;
    scanners[name] = entry;
  }
  for (const f of [...ciCopyFindings(repo), ...releaseAgeFindings(repo, cfg)]) findings.push({ id: findingId(f), ...f, blocking: true });
  const uniq = [...new Map(findings.map((f) => [f.id, f])).values()].sort((a, b) => Number(b.blocking) - Number(a.blocking) || a.tool.localeCompare(b.tool) || a.file.localeCompare(b.file) || a.line - b.line);
  for (const [name, e] of Object.entries(scanners)) { e.blocking = uniq.filter((f) => f.tool === name && f.blocking).length; }
  const okStatus = (e) => e.status === 'ran' || e.status === 'not_applicable';
  const complete = Object.values(scanners).every(okStatus) && problems.length === 0;
  const scannedPaths = new Set(results.semgrep.coverage?.scanned_paths ?? []);
  const notScanned = st.files.filter((f) => CODE_EXT.test(f) && !scannedPaths.has(f));
  const findingsJson = `${JSON.stringify(uniq, null, 1)}\n`;
  writeFileSync(join(out, 'findings.json'), findingsJson);
  const manifest = {
    tool: 'factory security-scan', schema: SCHEMA, config: 'tools/security-scan/scanners.json', config_sha256: sha,
    repo: basename(repo), git_head: head, source: { files: st.files.length, tree_sha256: st.tree_sha256, excluded: st.excluded, links_skipped: st.skipped },
    started, finished: now(), complete, problems, scanners,
    excluded_rules: cfg.scanners.semgrep.excluded_rules ?? [],
    coverage_gaps: { code_files_semgrep_did_not_scan: notScanned.length, examples: notScanned.slice(0, 50) },
    suppressions: supp,
    findings: { total: uniq.length, blocking: uniq.filter((f) => f.blocking).length, file: 'findings.json', sha256: sha256(findingsJson) },
  };
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 1)}\n`);
  writeFileSync(join(out, 'SUMMARY.md'), summary(manifest, uniq));
  return manifest;
}

function summary(m, findings) {
  const L = [];
  L.push(`# Static security scan: ${m.repo}`, '');
  L.push(`Result: **${m.complete ? 'COMPLETE' : 'INCOMPLETE'}** · findings ${m.findings.total} · blocking ${m.findings.blocking} · commit ${m.git_head?.slice(0, 12) ?? 'none'} · scanned files ${m.source.files} · tree ${m.source.tree_sha256.slice(0, 12)} · config ${m.config_sha256.slice(0, 12)} · ${m.finished}`, '');
  const ex = m.scanners.semgrep?.exception;
  if (ex) L.push(`Note: semgrep ${ex.version} ran under the Intel Mac exception (${ex.platform}, human decision ${ex.decision}) instead of the main pin ${ex.main_pin}: newer semgrep versions are not published for Intel Macs. The project's CI scans with ${ex.main_pin}.`, '');
  if (m.problems.length) { L.push('## Why the run is incomplete', ...m.problems.map((p) => `- ${p}`), ''); }
  L.push('## Scanners', '| Scanner | Status | Version (pinned) | Canary | Coverage | Findings | Blocking |', '|---|---|---|---|---|---|---|');
  for (const [n, e] of Object.entries(m.scanners)) L.push(`| ${n} | ${e.status}${e.reason ? ` (${e.reason})` : ''} | ${e.version ?? '-'} (${e.pinned}) | ${e.canary} | ${e.coverage ? Object.entries(e.coverage).filter(([, v]) => v !== undefined).map(([k, v]) => `${k} ${v}`).join(', ') : '-'} | ${e.findings} | ${e.blocking ?? 0} |`);
  L.push('', '## Coverage gaps and suppressions (the reviewer judges each one)');
  L.push(`- Code or config files semgrep did not scan: ${m.coverage_gaps.code_files_semgrep_did_not_scan}${m.coverage_gaps.examples.length ? `: ${m.coverage_gaps.examples.slice(0, 15).join(', ')}${m.coverage_gaps.examples.length > 15 ? ', …' : ''}` : ''}`);
  L.push(`- Excluded from every scan: ${m.source.excluded.join(', ') || 'nothing'}; links skipped: ${m.source.links_skipped.length}`);
  for (const r of m.excluded_rules ?? []) L.push(`- semgrep rule off by factory policy: ${r.id} (${r.reason})`);
  const s = m.suppressions;
  L.push(`- .semgrepignore: ${s.semgrepignore ? s.semgrepignore.join(', ') : 'none (semgrep defaults)'}`);
  L.push(`- Inline suppression markers (semgrep, gitleaks): ${s.inline.count}${s.inline.files.length ? ` in ${s.inline.files.join(', ')}` : ''}`);
  L.push(`- .gitleaks.toml: ${s.gitleaks_config ? 'present (check its allowlists)' : 'none'}; .gitleaksignore: ${s.gitleaksignore ? s.gitleaksignore.length : 0} entries; .trivyignore: ${s.trivyignore ? s.trivyignore.join(', ') : 'none'}`);
  L.push('', '## Findings (each ID must appear in the security review: as a SEC-F finding or in the scan triage table)');
  L.push('| ID | Blocking | Tool | Rule | Scanner severity | Location | Title |', '|---|---|---|---|---|---|---|');
  for (const f of findings) L.push(`| ${f.id} | ${f.blocking ? 'yes' : 'no'} | ${f.tool} | ${f.rule} | ${f.severity} | ${f.file}${f.line ? `:${f.line}` : ''} | ${String(f.title).replace(/\|/g, '\\|')} |`);
  if (!findings.length) L.push('| - | - | - | - | - | - | none |');
  return `${L.join('\n')}\n`;
}

// ---------- Verify, compare, triage ----------
export function verify(dirArg, repoArg, { configPath = CONFIG_PATH } = {}) {
  const dir = resolve(dirArg), problems = [];
  const mp = join(dir, 'manifest.json');
  if (!existsSync(mp)) return { ok: false, problems: [`no manifest at ${mp}: the scan did not run`] };
  const m = parseJson(readFileSync(mp, 'utf8'));
  if (!m || m.schema !== SCHEMA) return { ok: false, problems: ['manifest.json is not a security-scan manifest of this schema'] };
  const { cfg, sha } = loadConfig(configPath);
  const intel = isIntelMac();
  if (m.config_sha256 !== sha) problems.push('the scan used a different scanners.json than the current one');
  if (!m.complete) problems.push(`the run is marked incomplete: ${(m.problems ?? []).join('; ')}`);
  for (const [name, sc] of Object.entries(cfg.scanners)) {
    const e = m.scanners?.[name];
    if (!e) { problems.push(`${name}: no record`); continue; }
    if (e.status === 'not_applicable' && sc.required !== true) continue;
    if (e.status !== 'ran') { problems.push(`${name}: status ${e.status}`); continue; }
    let want = sc.version;
    if (name === 'semgrep' && e.exception) {
      // FR-017 AC-13: accepted only with the exception recorded, as scanners.json has it, and on an Intel Mac again.
      const ex = exceptionFor(sc, true);
      if (!ex || e.exception.platform !== ex.platform || e.exception.decision !== ex.decision || e.exception.main_pin !== sc.version || e.exception.version !== ex.version) problems.push(`semgrep: the recorded Intel Mac exception does not match scanners.json`);
      else if (!intel) problems.push(`semgrep: the scan ran ${e.version} under the Intel Mac exception, and this machine is not an Intel Mac (by hardware): run the scan here with ${sc.version}`);
      else want = ex.version;
    }
    if (sc.version !== 'any' && e.version !== want) problems.push(`${name}: version ${e.version}, pinned ${want}`);
    if (e.canary !== 'detected') problems.push(`${name}: canary ${e.canary}`);
    if (!e.output || !existsSync(join(dir, e.output))) problems.push(`${name}: raw output missing`);
    else if (sha256(readFileSync(join(dir, e.output))) !== e.output_sha256) problems.push(`${name}: raw output was changed after the scan`);
  }
  if (m.scanners?.semgrep?.coverage?.rules === 0) problems.push('semgrep: 0 rules');
  const fp = join(dir, 'findings.json');
  if (!existsSync(fp) || sha256(readFileSync(fp)) !== m.findings?.sha256) problems.push('findings.json is missing or was changed after the scan');
  if (repoArg) {
    const st = scanTreeOf(resolve(repoArg), cfg);
    if (st.tree_sha256 !== m.source?.tree_sha256) problems.push('the code changed since the scan (scan-tree hash differs): run the scan again');
  }
  return { ok: problems.length === 0, problems, manifest: m, exception: m.scanners?.semgrep?.exception ?? null };
}
const idsOf = (dir) => new Set((parseJson(readFileSync(join(resolve(dir), 'findings.json'), 'utf8')) ?? []).map((f) => f.id));
export function compare(a, b) {
  const A = idsOf(a), B = idsOf(b);
  return { onlyA: [...A].filter((x) => !B.has(x)).sort(), onlyB: [...B].filter((x) => !A.has(x)).sort() };
}
export function untriaged(dir, report) {
  const text = readFileSync(report, 'utf8');
  return [...idsOf(dir)].filter((id) => !text.includes(id)).sort();
}

// ---------- CLI ----------
function main(argv) {
  const usage = () => { console.error('usage: scan.mjs <repo> --out <dir> | --verify <dir> [<repo>] | --compare <dirA> <dirB> | --check-triage <dir> <report.md>'); return 3; };
  if (argv[0] === '--verify') {
    if (!argv[1]) return usage();
    const v = verify(argv[1], argv[2]);
    const ex = v.exception;
    if (v.ok) { console.log(`VERIFIED: complete, pinned, canaries found, outputs intact${argv[2] ? ', code unchanged since the scan' : ''}${ex ? `; semgrep ${ex.version} ran under the Intel Mac exception (decision ${ex.decision}) instead of ${ex.main_pin}: say so in the verdict` : ''}`); return 0; }
    console.log(`NOT VERIFIED:\n${v.problems.map((p) => `- ${p}`).join('\n')}`); return 2;
  }
  if (argv[0] === '--compare') {
    if (!argv[2]) return usage();
    const c = compare(argv[1], argv[2]);
    console.log(`only in ${argv[1]}: ${c.onlyA.join(' ') || 'none'}\nonly in ${argv[2]}: ${c.onlyB.join(' ') || 'none'}`);
    return c.onlyA.length || c.onlyB.length ? 1 : 0;
  }
  if (argv[0] === '--check-triage') {
    if (!argv[2]) return usage();
    const u = untriaged(argv[1], argv[2]);
    console.log(u.length ? `UNTRIAGED: ${u.join(' ')}` : 'TRIAGED: every finding ID appears in the report');
    return u.length ? 1 : 0;
  }
  const oi = argv.indexOf('--out');
  const repo = argv.find((a, i) => !a.startsWith('--') && i !== oi + 1);
  if (oi < 0 || !argv[oi + 1] || !repo) return usage();
  const m = scan(repo, argv[oi + 1]);
  const line = `SCAN ${m.complete ? 'COMPLETE' : 'INCOMPLETE'}: findings=${m.findings.total} blocking=${m.findings.blocking} (${join(argv[oi + 1], 'SUMMARY.md')})`;
  console.log(line);
  for (const p of m.problems) console.log(`- ${p}`);
  return !m.complete ? 2 : m.findings.blocking ? 1 : 0;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
