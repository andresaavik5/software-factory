#!/usr/bin/env node
// Builds docs/factory-status.html: a progress dashboard for every factory project.
// Reads only local files (projects/*/.factory, requirements, test results, audit log, source tree).
// Zero dependencies (node stdlib). Run: node tools/factory-status/build.mjs
// All project data is embedded as JSON and rendered with escaping; nothing in it is treated as markup.
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname, relative, extname } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { isPluginInstall, safeMkdir, safeWriteFile, workspaceRoot } from '../workspace.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// Projects and the page live in the workspace: the repository in a clone, the user's folder in a plugin install.
const WORK = workspaceRoot(ROOT);
const OUT = join(WORK, 'docs', 'factory-status.html');
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
const lines = (p) => read(p).split('\n').filter(Boolean);
const sha = (s) => createHash('sha256').update(s).digest('hex');
const isDir = (p) => existsSync(p) && statSync(p).isDirectory();
const walk = (d, out = []) => {
  if (!isDir(d)) return out;
  for (const n of readdirSync(d)) {
    if (n === 'node_modules' || n.startsWith('.')) continue;
    const p = join(d, n);
    isDir(p) ? walk(p, out) : out.push(p);
  }
  return out;
};
const KINDS = ['architecture', 'security', 'code', 'ux', 'ui'];
const EST = (() => { try { return JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'estimates.json'), 'utf8')); } catch { return {}; } })();
const STAGES = ['requirements', 'prototype', 'requirements-review', 'tests', 'development', 'review', 'approval', 'release'];
const WEIGHTS = { requirements: 6, prototype: 4, 'requirements-review': 4, tests: 12, development: 44, review: 10, approval: 10, release: 10 };
// stages before the first iteration that belong to the requirements phase (interview, prototype, review loop and sign-off)
const REQ_STAGES = ['requirements', 'prototype', 'requirements-review'];
const PHASE = { 'requirements-analyst': 'Requirements', prototyper: 'Prototype', 'test-designer': 'Tests', developer: 'Development', 'approval-gate': 'Approval' };
for (const k of KINDS) PHASE[`${k}-reviewer`] = 'Reviews';

// ---- requirements: FR acceptance criteria + SEC/NFR items --------------------------------------
function requirements(dir) {
  const t = read(join(dir, 'requirements', 'REQUIREMENTS.md'));
  const items = [];
  let fr = null;
  for (const l of t.split('\n')) {
    let m;
    if ((m = l.match(/^#{2,4}\s+(FR-\d+)\s+(.*)$/))) { fr = { id: m[1], title: m[2].trim() }; continue; }
    if (/^#{1,3}\s/.test(l)) fr = null;
    if (fr && (m = l.match(/^\s*-\s+(AC-\d+)\s*:/))) items.push({ id: `${fr.id} ${m[1]}`, group: 'FR', parent: fr.id, title: fr.title });
    if ((m = l.match(/^\s*-\s+((SEC|NFR)-\d+)\s+([^:]{2,80}):/))) items.push({ id: m[1], group: m[2], parent: m[1], title: m[3].trim() });
  }
  const trace = read(join(dir, 'requirements', 'TRACEABILITY.md'));
  const manual = new Set(), partial = new Set();
  for (const l of trace.split('\n')) {
    const m = l.match(/^\|\s*((?:FR-\d+ AC-\d+)|(?:SEC|NFR)-\d+)\s*\|(.*)$/);
    if (!m) continue;
    if (/MANUAL/.test(m[2]) && !/::/.test(m[2])) manual.add(m[1]);
    else if (/MANUAL|PARTIAL/.test(m[2])) partial.add(m[1]);
  }
  for (const i of items) { i.manual = manual.has(i.id); i.partial = partial.has(i.id); }
  return { items, status: (t.match(/Status:\s*([A-Z_]+)/) || [])[1] ?? 'none', version: (t.match(/Version:\s*(\d+)/) || [])[1] ?? null };
}

// ---- test inventory (static) and results (JUnit) ----------------------------------------------
function inventory(proj) {
  const files = walk(join(proj, 'tests', 'acceptance')).filter((f) => /\.(test|spec)\.m?[jt]s$/.test(f));
  return files.map((f) => ({ file: relative(join(proj, 'tests', 'acceptance'), f), count: (read(f).match(/\b(?:test|it)\s*\(\s*['"`]/g) || []).length }));
}
const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'").replace(/&amp;/g, '&');
function junit(dir) {
  if (!isDir(dir)) return null;
  const files = readdirSync(dir).filter((f) => f.endsWith('.xml'));
  if (!files.length) return null;
  const cases = [];
  let at = 0;
  for (const f of files) {
    const p = join(dir, f);
    at = Math.max(at, statSync(p).mtimeMs);
    const x = read(p);
    for (const m of x.matchAll(/<testcase\b((?:[^>"]|"[^"]*")*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
      const name = unxml((m[1].match(/\bname="([^"]*)"/) || [])[1] ?? '');
      const body = m[2] ?? '';
      const status = /<(failure|error)\b/.test(body) ? 'fail' : /<skipped\b/.test(body) ? 'skip' : 'pass';
      cases.push({ name, status, suite: f.replace(/\.xml$/, '') });
    }
  }
  return { cases, at: new Date(at).toISOString(), files };
}
const idsIn = (name) => {
  const out = [];
  for (const m of name.matchAll(/\b(FR-\d+)\s*\/\s*(AC-\d+)|\b((?:SEC|NFR)-\d+)\b/g)) out.push(m[3] ?? `${m[1]} ${m[2]}`);
  return out;
};

// ---- effort and timeline from the audit log ---------------------------------------------------
function effort(dir) {
  const ev = lines(join(dir, 'audit.jsonl')).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((e) => e && e.ts);
  const by = {};
  for (const e of ev) {
    const a = e.agent_type || 'unknown';
    const b = (by[a] ??= { agent: a, calls: 0, writes: 0, times: [] });
    b.calls++;
    if (/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(e.tool)) b.writes++;
    b.times.push(Date.parse(e.ts));
  }
  const active = (ts) => { let s = 0; ts.sort((x, y) => x - y); for (let i = 1; i < ts.length; i++) { const g = ts[i] - ts[i - 1]; if (g <= 5 * 60e3) s += g; } return s / 60e3; };
  const agents = Object.values(by).map((b) => ({ agent: b.agent, calls: b.calls, writes: b.writes, minutes: Math.round(active([...b.times])), first: new Date(Math.min(...b.times)).toISOString(), last: new Date(Math.max(...b.times)).toISOString() })).sort((x, y) => y.calls - x.calls);
  const phases = {};
  for (const e of ev) { const ph = PHASE[e.agent_type]; if (!ph) continue; (phases[ph] ??= []).push(Date.parse(e.ts)); }
  const timeline = ['Requirements', 'Tests', 'Development', 'Reviews', 'Approval'].filter((p) => phases[p]).map((p) => ({ phase: p, start: new Date(Math.min(...phases[p])).toISOString(), end: new Date(Math.max(...phases[p])).toISOString(), active: Math.round(active([...phases[p]])), calls: phases[p].length }));
  return { agents, timeline, totalCalls: ev.length, totalMinutes: agents.reduce((s, a) => s + a.minutes, 0) };
}


// ---- token usage from Claude Code session transcripts (timestamps and usage counts only) -------
// Transcripts live in ~/.claude/projects/<repo path with / -> ->/<session>.jsonl and
// <session>/subagents/agent-*.jsonl. Only assistant messages' timestamp and message.usage are read.
// A plugin install reads nothing outside the workspace and the plugin folder (FR-008 AC-3), so it skips them.
const USAGE = (() => {
  if (isPluginInstall(ROOT)) return [];
  const base = join(homedir(), '.claude', 'projects', ROOT.replace(/[^A-Za-z0-9]/g, '-'));
  const files = [];
  if (isDir(base)) for (const f of readdirSync(base)) {
    const p = join(base, f);
    if (f.endsWith('.jsonl')) files.push(p);
    else if (isDir(join(p, 'subagents'))) for (const g of readdirSync(join(p, 'subagents'))) if (g.endsWith('.jsonl')) files.push(join(p, 'subagents', g));
  }
  const ev = [], seen = new Set();
  for (const f of files) for (const l of lines(f)) {
    if (!l.includes('"usage"')) continue;
    let m; try { m = JSON.parse(l); } catch { continue; }
    const u = m?.message?.usage; if (!u || !m.timestamp) continue;
    const id = m.message.id || m.uuid; if (id) { if (seen.has(id)) continue; seen.add(id); }
    ev.push({ t: Date.parse(m.timestamp), cached: u.cache_read_input_tokens || 0, total: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.output_tokens || 0), out: u.output_tokens || 0 });
  }
  return ev;
})();

// Iteration windows from state.history: an iteration runs from its first history entry to the
// first entry of the next iteration. Entries before iteration 1 form "setup" (requirements + tests).
function iterationLog(dir, state, iterations) {
  const h = (state.history || []).filter((x) => x.ts).map((x) => ({ ...x, t: Date.parse(x.ts), it: x.iteration ?? 0 })).sort((a, b) => a.t - b.t);
  if (!h.length) return [];
  const keys = [...new Set(h.map((x) => x.it))];
  const audit = lines(join(dir, 'audit.jsonl')).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((e) => e && e.ts).map((e) => Date.parse(e.ts));
  const active = (ts) => { let s = 0; for (let i = 1; i < ts.length; i++) { const g = ts[i] - ts[i - 1]; if (g <= 5 * 60e3) s += g; } return Math.round(s / 60e3); };
  return keys.map((k, idx) => {
    const start = h.find((x) => x.it === k).t;
    const next = keys[idx + 1];
    const done = next !== undefined || state.status === 'approved';
    const end = next !== undefined ? h.find((x) => x.it === next).t : done ? h.at(-1).t : Date.now();
    const inW = (t) => t >= start && t < end;
    const tok = USAGE.filter((u) => inW(u.t));
    const it = iterations.find((i) => i.n === k);
    const p = join(dir, 'iterations', String(k));
    const sum = (read(join(p, 'dev-report.md')).split(/^##\s+Summary of changes.*$/m)[1] || '').split(/^##\s/m)[0];
    const changes = sum.split('\n').map((l) => l.match(/^[-*]\s+\*\*(.+?)\*\*/)).filter(Boolean).map((m) => m[1].replace(/[:.]\s*$/, '').replace(/`/g, '')).slice(0, 8);
    const verdict = (read(join(p, 'approval.md')).trim().split('\n').reverse().join('\n').match(/VERDICT:\s*\**\s*(PASS|REWORK|ESCALATE)/) || [])[1] ?? null;
    const gateRuns = h.filter((x) => x.it === k && x.stage === 'approval' && /^(PASS|REWORK|ESCALATE)/.test(x.result || '')).map((x) => x.result.match(/^\w+/)[0]);
    const events = h.filter((x) => x.it === k).map((x) => x.result).filter(Boolean);
    return {
      n: k, label: k === 0 ? 'Setup (requirements and tests)' : 'Iteration ' + k, done,
      start: new Date(start).toISOString(), end: done ? new Date(end).toISOString() : null,
      wallMin: Math.round((end - start) / 60e3), activeMin: active(audit.filter(inW)),
      tokens: tok.reduce((s, u) => s + u.total, 0), outTokens: tok.reduce((s, u) => s + u.out, 0), cachedTokens: tok.reduce((s, u) => s + u.cached, 0), calls: tok.length,
      changes: changes.length ? changes : events.slice(0, 4), verdict, gateRuns, tests: it?.results ? { pass: it.results.cases.filter((c) => c.status === 'pass').length, total: it.results.cases.length } : null,
    };
  });
}

// ---- code size ---------------------------------------------------------------------------------
function code(proj) {
  const count = (files) => ({ files: files.length, lines: files.reduce((s, f) => s + read(f).split('\n').filter((l) => l.trim()).length, 0) });
  const areas = [
    ['Application code', walk(join(proj, 'src')).filter((f) => /\.(ts|tsx|js|mjs|css|html)$/.test(f))],
    ['Unit tests', walk(join(proj, 'tests', 'unit'))],
    ['Acceptance tests', walk(join(proj, 'tests', 'acceptance')).filter((f) => /\.m?[jt]s$/.test(f))],
    ['Database migrations', walk(join(proj, 'migrations')).filter((f) => extname(f) === '.sql')],
    ['Runbook and ADRs', [join(proj, 'RUNBOOK.md'), ...walk(join(proj, '.factory', 'adr'))].filter((f) => existsSync(f) && f.endsWith('.md'))],
  ];
  return areas.map(([area, files]) => ({ area, ...count(files) }));
}

function findings(file) {
  const t = read(file);
  if (!t) return null;
  const sec = (t.split(/^##\s+Findings.*$/m)[1] || '').split(/^##\s/m)[0];
  const c = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const l of sec.split('\n')) {
    if (!/^\|/.test(l) || /^\|\s*-/.test(l) || /\|\s*Severity\s*\|/i.test(l)) continue;
    const m = l.toLowerCase().match(/\b(critical|high|medium|low)\b/);
    if (m) c[m[1]]++;
  }
  const verdict = (t.match(/Verdict:\s*\**\s*(pass|fail|n\/a|skipped)/i) || [])[1]?.toLowerCase() ?? 'unknown';
  return { verdict, ...c };
}

// ---- narrative: current state, waiting-on, timeline segments ----------------------------------
// Pipeline agents (the factory's own roles). The orchestrator and helper agents are reported
// separately, because their tool calls are not stage work.
const PIPELINE = ['requirements-analyst', 'prototyper', 'test-designer', 'developer', 'approval-gate', ...KINDS.map((k) => `${k}-reviewer`)];
const STAGE_AGENT = { requirements: ['requirements-analyst'], prototype: ['prototyper'], 'requirements-review': ['requirements-analyst', 'prototyper'], tests: ['test-designer'], development: ['developer'], review: KINDS.map((k) => `${k}-reviewer`), approval: ['approval-gate'] };
const isStart = (r) => /^(started\b|gate re-run$)/i.test(r || '');
function narrative(dir, state, req, decisions) {
  const created = state.created ? Date.parse(state.created) : null;
  const hist = (state.history || []).map((x) => ({ ts: x.ts || x.at, stage: x.stage, it: x.iteration ?? 0, result: x.result || x.status || '' }))
    .filter((x) => x.ts).map((x) => ({ ...x, t: Date.parse(x.ts) })).sort((a, b) => a.t - b.t);

  // segments: setup (iteration 0), each iteration, and a requirements change wherever requirements reopen later
  const segs = [];
  let prev = null;
  for (const x of hist) {
    const reopen = x.stage === 'requirements' && x.it > 0 && prev && !REQ_STAGES.includes(prev.stage);
    let cur = segs.at(-1);
    const phase = REQ_STAGES.includes(x.stage) ? 'requirements' : 'tests';
    if (!cur || reopen || (x.it !== cur.it && cur.kind !== 'setup') || (cur.kind === 'setup' && (x.it !== 0 || (phase === 'tests' && cur.phase !== 'tests')))) {
      cur = { kind: x.it === 0 ? 'setup' : reopen ? 'reqchange' : 'iteration', phase: x.it === 0 ? phase : null, it: x.it, start: x.t, entries: [] };
      segs.push(cur);
    }
    cur.entries.push({ type: 'step', ts: x.ts, t: x.t, stage: x.stage, it: x.it, result: x.result });
    prev = x;
  }
  if (segs.length && created && created < segs[0].start) segs[0].start = created;
  // the phase in progress may have no history entry yet (e.g. tests just started): add it empty
  const curPhase = (state.iteration ?? 0) === 0 && [...REQ_STAGES, 'tests'].includes(state.stage) ? (REQ_STAGES.includes(state.stage) ? 'requirements' : 'tests') : null;
  if (curPhase && !(segs.at(-1)?.kind === 'setup' && segs.at(-1).phase === curPhase)) segs.push({ kind: 'setup', phase: curPhase, it: 0, start: hist.at(-1)?.t ?? created ?? Date.now(), entries: [] });
  if (!segs.length) segs.push({ kind: 'setup', phase: 'requirements', it: 0, start: created ?? Date.now(), entries: [] });
  segs.at(-1).current = true;
  for (const d of decisions) {
    if (d.actor !== 'human' || !d.ts) continue;
    const t = Date.parse(d.ts);
    const sg = [...segs].reverse().find((s) => s.start <= t) ?? segs[0];
    if (sg) sg.entries.push({ type: 'human', ts: d.ts, t, stage: d.stage, decision: d.decision, rationale: d.rationale, risk: d.risk });
  }
  segs.forEach((s, i) => {
    s.entries.sort((a, b) => a.t - b.t);
    s.end = segs[i + 1] ? segs[i + 1].start : state.status === 'in_progress' ? Date.now() : (s.entries.at(-1)?.t ?? s.start);
    const steps = s.entries.filter((e) => e.type === 'step');
    const verdict = [...steps].reverse().find((e) => /^(PASS|REWORK|ESCALATE)\b/.test(e.result));
    const signed = [...steps].reverse().find((e) => /SIGNED_OFF|signed_off/.test(e.result));
    const ver = (steps.map((e) => e.result.match(/\bv(\d+)\b/)).find(Boolean) || [])[1] ?? null;
    if (s.kind === 'setup') s.label = s.phase === 'tests' ? 'Acceptance tests (before iteration 1)' : 'Requirements, prototype, review and sign-off';
    else if (s.kind === 'reqchange') s.label = 'Requirements reopened' + (signed ? ' → v' + (ver ?? '?') + ' signed off' : '') + ' (between iteration ' + s.it + ' and ' + (s.it + 1) + ')';
    else s.label = 'Iteration ' + s.it;
    s.version = ver;
    s.outcome = verdict ? verdict.result : s.kind !== 'iteration' ? ([...steps].reverse().find((e) => !isStart(e.result))?.result ?? null) : null;
    s.verdict = verdict ? verdict.result.match(/^\w+/)[0] : null;
    s.human = s.entries.filter((e) => e.type === 'human').length;
    if (s.kind === 'iteration') {
      const first = steps[0], p = segs[i - 1];
      const detail = first && !/^started$/i.test(first.result) ? first.stage + ' ' + s.it + ' ' + first.result : '';
      let why = '';
      if (s.it === 1 && (!p || p.kind === 'setup')) why = 'First build against the locked acceptance tests';
      else if (p?.kind === 'reqchange') why = 'Requirements changed (v' + (p.version ?? '?') + '): ' + (p.entries.find((e) => e.type === 'step')?.result ?? '');
      else if (p?.outcome) why = 'Iteration ' + p.it + ' gate: ' + p.outcome;
      s.why = [why, detail].filter(Boolean).join(' · ') || null;
    }
  });

  // audit: who is working
  const ev = lines(join(dir, 'audit.jsonl')).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((e) => e && e.ts);
  const lastOf = (f) => { const e = [...ev].reverse().find(f); return e ? { agent: e.agent_type || 'unknown', ts: e.ts, tool: e.tool } : null; };
  const lastPipeline = lastOf((e) => PIPELINE.includes(e.agent_type));
  const expected = STAGE_AGENT[state.stage] ?? [];
  const lastExpected = expected.length ? lastOf((e) => expected.includes(e.agent_type)) : null;
  const lastOther = lastOf((e) => !PIPELINE.includes(e.agent_type));

  const last = hist.at(-1) ?? null;
  const lastDone = [...hist].reverse().find((x) => !isStart(x.result) && !/^awaiting\b/i.test(x.result)) ?? null;
  const approved = state.status === 'approved';
  const waitingOnYou = state.status === 'awaiting_human' || (state.stage === 'requirements-review' && state.status === 'in_progress') || (state.stage === 'release' && approved) || /awaiting|waiting for (you|human)|human (merge|approval|sign)/i.test(last?.result || '');
  const bindingRaw = (([...hist].reverse().find((x) => /binding:/i.test(x.result)) || {}).result || '').split(/binding:\s*/i)[1] || null;
  const binding = bindingRaw;
  const it = state.iteration ?? 0;
  // open actions for the human, most specific first
  const actions = [];
  if (state.status === 'awaiting_human') actions.push({ text: 'Decide: ' + (last?.result || 'the pipeline is waiting for your decision'), how: 'Answer in the Claude Code session (/factory-run ' + (state.project || '') + ')' });
  if (state.stage === 'requirements-review' && state.status === 'in_progress') actions.push({ text: 'Review the requirements' + (state.web ? ' and the prototype' : '') + ', edit them in place, then sign off', how: 'Open .factory/requirements/review.html; answer in the Claude Code session (/factory-run ' + (state.project || '') + ')' });
  if (state.stage === 'release' && approved) {
    if (binding && /smoke/i.test(binding)) {
      const port = (read(join(dir, '..', 'RUNBOOK.md')).match(/`PORT`\s*\|[^|\n]*default\s+(\d+)/) || [])[1];
      actions.push({ text: 'Run the real-Google smoke test' + (port ? ' at http://localhost:' + port + '/admin' : ''), how: 'Follow RUNBOOK › "Real-Google smoke test before an auth release" and record date, image digest, who and pass/fail. Gate condition: ' + binding });
    }
    actions.push({ text: 'Merge PR iteration-' + it + ' → main' + (actions.length ? ' (after the smoke test passes)' : ''), how: 'GitHub flow: main changes only through a pull request you approve; deployment follows' });
  }
  if (!actions.length && waitingOnYou && last) actions.push({ text: last.result.replace(/^awaiting\s*/i, ''), how: '' });
  const later = segs.find((s) => s.kind === 'iteration' && s.it > 3);
  const extra = it > 3 ? (segs[segs.indexOf(later) - 1]?.kind === 'reqchange' ? 'extra round after requirements change' : 'extra round approved by you') : null;
  const NEXT = {
    requirements: state.web === false ? 'No web interface, so no prototype: you review the requirements and sign off' : 'A clickable prototype; then you review the requirements and sign off',
    prototype: 'You review the requirements and the prototype, edit them in place and sign off',
    'requirements-review': 'You sign off; then the test designer writes the acceptance tests',
    tests: 'Tests are locked; then the developer builds iteration ' + (segs.some((s) => s.kind === 'iteration') ? (Math.max(...segs.filter((s) => s.kind === 'iteration').map((s) => s.it)) + 1) : 1),
    development: 'All five independent reviews of iteration ' + it,
    review: 'Approval gate verdict for iteration ' + it,
    approval: 'Gate verdict: PASS goes to release, REWORK starts iteration ' + (it + 1),
    release: approved ? 'You: ' + (last?.stage === 'release' ? last.result.replace(/^awaiting\s*/i, '') : 'approve the PR merge to main') + '; then deploy' : 'Deploy',
  };
  let next = NEXT[state.stage] ?? '';
  if (state.status === 'done') next = 'Nothing: work closed' + (last?.result ? ' (' + last.result + ')' : '');
  if (state.status === 'awaiting_human') next = 'Your decision; then ' + (({ requirements: 'requirements', prototype: 'the prototype', 'requirements-review': 'the requirements review', tests: 'test design', development: 'development', review: 'reviews', approval: 'the gate', release: 'release' })[state.stage] ?? 'the pipeline') + ' continues';
  const activity = Math.max(0, ...hist.map((x) => x.t), ...decisions.filter((d) => d.ts && d.stage !== 'factory-config').map((d) => Date.parse(d.ts)), lastExpected ? Date.parse(lastExpected.ts) : 0);
  const rp = (() => { try { return JSON.parse(read(join(dir, 'requirements-page.json'))); } catch { return null; } })();

  return {
    stage: state.stage, status: state.status, iteration: it, extra,
    req: { status: req.status, version: req.version },
    reqPage: rp?.url && /^https:\/\//.test(rp.url) ? rp.url : null,
    waitingOnYou: waitingOnYou || actions.length > 0, actions, binding, next, last, lastDone,
    lastPipeline, lastExpected, lastOther, expected,
    activity: activity ? new Date(activity).toISOString() : null,
    segments: segs.map(({ start, end, ...s }) => ({ ...s, start: new Date(start).toISOString(), end: new Date(end).toISOString(), entries: s.entries.map(({ t, ...e }) => e) })),
  };
}

// ---- one project -------------------------------------------------------------------------------
function project(name) {
  const proj = join(WORK, 'projects', name), dir = join(proj, '.factory');
  const state = JSON.parse(read(join(dir, 'state.json')) || '{}');
  const req = requirements(dir);

  const rawD = lines(join(dir, 'decisions.jsonl'));
  let chainOk = true;
  const decisions = rawD.map((l, i) => {
    let d = {};
    try { d = JSON.parse(l); } catch { chainOk = false; }
    if (d.prev_hash !== (i === 0 ? 'genesis' : sha(rawD[i - 1] + '\n'))) chainOk = false;
    return { ts: d.ts, actor: d.actor, stage: d.stage, iteration: d.iteration, decision: d.decision, rationale: d.rationale, risk: d.risk };
  });

  const lockLines = lines(join(proj, 'tests', 'acceptance', '.lock'));
  const lockOk = lockLines.length ? lockLines.every((l) => { const [h, f] = l.split(/\s+/); return existsSync(join(proj, f)) && sha(readFileSync(join(proj, f))) === h; }) : null;

  const itDir = join(dir, 'iterations');
  const iterations = isDir(itDir) ? readdirSync(itDir).filter((n) => /^\d+$/.test(n)).map(Number).sort((a, b) => a - b).map((n) => {
    const p = join(itDir, String(n));
    const appr = read(join(p, 'approval.md'));
    const reviews = Object.fromEntries(KINDS.map((k) => [k, findings(join(p, 'reviews', `${k}.md`))]));
    const res = junit(join(p, 'results'));
    return { n, dev: existsSync(join(p, 'dev-report.md')), reviews, verdict: (appr.match(/VERDICT:\s*\**\s*(PASS|REWORK|ESCALATE)/) || [])[1] ?? null, results: res };
  }) : [];

  // tests
  const inv = inventory(proj);
  const staticTotal = inv.reduce((s, f) => s + f.count, 0);
  const withRes = iterations.filter((i) => i.results);
  const latest = withRes.at(-1)?.results ?? null;
  const prev = withRes.at(-2)?.results ?? null;
  const tally = (r) => r ? { total: r.cases.length, pass: r.cases.filter((c) => c.status === 'pass').length, fail: r.cases.filter((c) => c.status === 'fail').length, skip: r.cases.filter((c) => c.status === 'skip').length } : null;
  const tests = { staticTotal, files: inv, latest: tally(latest), prev: tally(prev), at: latest?.at ?? null, iteration: withRes.at(-1)?.n ?? null, failing: latest ? latest.cases.filter((c) => c.status !== 'pass').map((c) => ({ name: c.name, status: c.status, suite: c.suite })).slice(0, 300) : [] };

  // requirement item status from latest results
  const st = {};
  if (latest) for (const c of latest.cases) for (const id of idsIn(c.name)) { const s = (st[id] ??= { pass: 0, fail: 0 }); c.status === 'pass' ? s.pass++ : s.fail++; }
  for (const i of req.items) {
    const s = st[i.id];
    i.tests = s ? s.pass + s.fail : 0;
    i.status = s ? (s.fail ? 'fail' : 'pass') : i.manual ? 'manual' : 'notrun';
  }
  const cnt = (f) => req.items.filter(f).length;
  const reqSum = { total: req.items.length, pass: cnt((i) => i.status === 'pass'), fail: cnt((i) => i.status === 'fail'), manual: cnt((i) => i.status === 'manual'), notrun: cnt((i) => i.status === 'notrun'), groups: ['FR', 'SEC', 'NFR'].map((g) => ({ g, total: cnt((i) => i.group === g), pass: cnt((i) => i.group === g && i.status === 'pass'), fail: cnt((i) => i.group === g && i.status === 'fail'), manual: cnt((i) => i.group === g && i.status === 'manual') })) };

  // progress
  const cur = iterations.find((i) => i.n === state.iteration) ?? iterations.at(-1);
  const idx = STAGES.indexOf(state.stage);
  const passRate = tests.latest && tests.latest.total ? tests.latest.pass / tests.latest.total : 0;
  const frac = (s, i) => {
    if (state.status === 'done') return 1;
    if (s === 'release') return 0;
    if (i < idx || (state.status === 'approved' && s !== 'release')) return 1;
    if (i > idx) return 0;
    if (s === 'development') return passRate;
    if (s === 'review') return cur ? KINDS.filter((k) => cur.reviews[k]).length / 5 : 0;
    return 0;
  };
  const parts = STAGES.map((s, i) => ({ stage: s, weight: WEIGHTS[s], done: frac(s, i) }));
  const pct = Math.round(parts.reduce((x, p) => x + p.weight * p.done, 0));

  const open = cur ? KINDS.reduce((o, k) => { const r = cur.reviews[k]; if (r) for (const s of ['critical', 'high', 'medium', 'low']) o[s] += r[s]; return o; }, { critical: 0, high: 0, medium: 0, low: 0 }) : null;
  const reviewsDone = cur ? KINDS.filter((k) => cur.reviews[k]).length : 0;
  const adr = walk(join(dir, 'adr'));
  const gate = [
    { label: 'Requirements signed off', ok: req.status === 'SIGNED_OFF', detail: req.status.replace(/_/g, ' ').toLowerCase() + (req.version ? ', version ' + req.version : '') },
    { label: 'Acceptance tests locked and unchanged', ok: lockOk, detail: lockOk === null ? 'no lock file yet' : lockLines.length + ' files verified against .lock' },
    { label: 'Threat model ADR present', ok: adr.some((f) => /threat|stride/i.test(f)) || null, detail: adr.length + ' ADR file(s)' },
    { label: 'Dev report for this iteration', ok: cur ? cur.dev || null : null, detail: cur ? (cur.dev ? 'written' : 'not yet') : 'no iteration' },
    { label: 'All acceptance tests pass', ok: tests.latest ? tests.latest.fail === 0 && tests.latest.pass === tests.latest.total : null, detail: tests.latest ? tests.latest.pass + ' of ' + tests.latest.total + ' pass' : 'no recorded test run' },
    { label: 'Five independent reviews', ok: reviewsDone === 5 ? true : null, detail: reviewsDone + ' of 5 written' },
    { label: 'No open critical or high findings', ok: reviewsDone ? open.critical + open.high === 0 : null, detail: reviewsDone ? open.critical + ' critical, ' + open.high + ' high' : 'no reviews yet' },
    { label: 'Decision log intact', ok: chainOk, detail: decisions.length + ' records, hash chain ' + (chainOk ? 'verified' : 'BROKEN') },
    { label: 'Approval gate verdict', ok: cur?.verdict === 'PASS' ? true : cur?.verdict ? false : null, detail: cur?.verdict ?? 'not yet' },
  ];

  // forecast: remaining time per stage and per scenario, from estimates.json typical durations
  const forecast = (() => {
    if (state.status === 'approved' || state.status === 'done' || !EST.stages) return null;
    const now = Date.now(), FLOW = ['requirements', 'prototype', 'requirements-review', 'tests', 'development', 'review', 'approval'];
    const ci = FLOW.indexOf(state.stage);
    if (ci < 0) return null;
    const h = (state.history || []).filter((x) => x.stage === state.stage && (x.iteration ?? 0) === (state.iteration ?? 0) && x.ts).at(-1);
    const since = Date.parse(h?.ts ?? state.created ?? new Date().toISOString());
    const elapsed = Math.max(0, (now - since) / 60e3);
    const rows = FLOW.slice(ci).map((s, i) => {
      let [lo, hi] = EST.stages[s] ?? [0, 0];
      if (i === 0) {
        if (s === 'development' && passRate > 0) { lo *= 1 - passRate; hi *= 1 - passRate; }
        else { lo = Math.max(lo * 0.1, lo - elapsed); hi = Math.max(hi * 0.15, hi - elapsed); }
        if (s === 'review' && cur) { const left = 1 - KINDS.filter((k) => cur.reviews[k]).length / 5; lo *= left || 0.2; hi *= left || 0.2; }
      }
      return { stage: s, lo: Math.round(lo), hi: Math.round(hi), current: i === 0, elapsed: i === 0 ? Math.round(elapsed) : null };
    });
    const base = rows.reduce((a, r) => [a[0] + r.lo, a[1] + r.hi], [0, 0]);
    const left = Math.max(0, 3 - (state.iteration || 1));
    const [rlo, rhi] = EST.reworkRound ?? [60, 90];
    const sc = [{ key: 'pass', label: 'Passes this iteration', lo: base[0], hi: base[1], note: EST.scenarios?.pass ?? '' }];
    if (left >= 1) sc.push({ key: 'oneRework', label: 'One more rework round', lo: base[0] + rlo, hi: base[1] + rhi, note: EST.scenarios?.oneRework ?? '' });
    if (left >= 2) sc.push({ key: 'limit', label: 'Runs to the 3-iteration limit, then you decide', lo: base[0] + left * rlo, hi: base[1] + left * rhi, note: EST.scenarios?.limit ?? '' });
    const likely = sc.find((s) => s.key === 'oneRework') ?? sc[0];
    return { rows, scenarios: sc, likely: likely.key, stageElapsed: Math.round(elapsed), waiting: state.status === 'awaiting_human' };
  })();

  // ---- what is happening now, what happened, and why each round started ----------------------
  const story = narrative(dir, state, req, decisions);
  const log = iterationLog(dir, state, iterations);
  for (const l of log) { const sg = story.segments.find((x) => x.kind === 'iteration' && x.it === l.n); if (sg) l.why = sg.why; }

  return {
    forecast, story,
    name, idea: read(join(dir, 'requirements', 'IDEA.md')).trim(), state, pct, parts, req: reqSum, items: req.items, tests, gate, open, reviewsDone,
    iterations: iterations.map((i) => ({ n: i.n, dev: i.dev, verdict: i.verdict, reviews: i.reviews, tests: tally(i.results) })),
    log,
    effort: effort(dir), code: code(proj), chainOk, lockOk,
    decisions: { total: decisions.length, human: decisions.filter((d) => d.actor === 'human').length, risks: decisions.filter((d) => d.risk === 'high' || d.risk === 'critical').reverse(), recent: decisions.slice(-25).reverse() },
  };
}

const pdir = join(WORK, 'projects');
const projects = isDir(pdir) ? readdirSync(pdir).filter((n) => existsSync(join(pdir, n, '.factory', 'state.json'))).map(project) : [];
const json = JSON.stringify({ generated: new Date().toISOString(), weights: WEIGHTS, projects }).replace(/</g, '\\u003c');
const tpl = read(join(dirname(fileURLToPath(import.meta.url)), 'template.html'));
safeMkdir(WORK, dirname(OUT));
safeWriteFile(WORK, OUT, tpl.replace('/*__DATA__*/null', () => json));
console.log(`wrote ${OUT} (${projects.length} project(s))`);
