#!/usr/bin/env node
// Builds docs/requirements-<project>.html: a review page for a project's requirements.
// Reads only local files (REQUIREMENTS.md, TRACEABILITY.md, decisions.jsonl, state.json, JUnit XML).
// Zero dependencies (node stdlib). Run: node tools/requirements-review/build.mjs [project]
// The markdown is untrusted text. It is parsed into plain strings, embedded as JSON and escaped
// by the page before rendering; only **bold**, `code` and ID cross-references become markup.
import { readFileSync, writeFileSync, readdirSync, existsSync, statSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
const isDir = (p) => existsSync(p) && statSync(p).isDirectory();
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const unbold = (s) => clean(s).replace(/^\*\*|\*\*$/g, '').replace(/^\*\*(.*)\*\*$/, '$1').trim();

// ---- REQUIREMENTS.md ---------------------------------------------------------------------------
function sections(text) {
  const out = [{ heading: '', lines: [] }];
  for (const l of text.split(/\r?\n/)) {
    const m = l.match(/^##\s+(.*)$/);
    if (m) out.push({ heading: m[1].trim(), lines: [] });
    else out.at(-1).lines.push(l);
  }
  return out;
}
const kindOf = (h) => {
  if (/withdrawn|removed|retired/i.test(h)) return 'withdrawn';
  if (/out of scope|non-goal/i.test(h)) return 'oos';
  if (/open question|questions/i.test(h)) return 'questions';
  if (/residual|risk/i.test(h)) return 'risks';
  if (/assumption/i.test(h)) return 'assumptions';
  if (/persona|users/i.test(h)) return 'personas';
  if (/non[- ]?functional|\bnfr/i.test(h)) return 'nfr';
  if (/security|privacy/i.test(h)) return 'sec';
  if (/functional/i.test(h)) return 'fr';
  if (/goal|problem|purpose|overview/i.test(h)) return 'goals';
  return 'other';
};
const WITHDRAWN = /\bwithdrawn\b|\bretired\b|\bremoved in v\d/i;
const bullet = (l) => l.match(/^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/);
const tableCells = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
const isRule = (l) => /^\s*\|?\s*:?-{2,}/.test(l);

function parseRequirements(text) {
  const R = {
    exists: !!text.trim(), title: '', status: null, version: null, signoffId: null, signoffNote: '', changeNotes: [],
    problem: [], goals: [], personas: [], outOfScope: [], definitions: [], fr: [], nfr: [], sec: [],
    assumptionHeaders: [], assumptions: [], risks: [], questions: [], questionNotes: [], extra: [],
  };
  if (!R.exists) return R;
  const byId = new Map();
  const add = (item) => {
    const prev = byId.get(item.id);
    if (prev) { if (item.withdrawn) prev.withdrawn = true; return prev; }
    byId.set(item.id, item);
    ({ FR: R.fr, NFR: R.nfr, SEC: R.sec })[item.group].push(item);
    return item;
  };

  for (const sec of sections(text)) {
    const kind = sec.heading ? kindOf(sec.heading) : 'head';
    let cur = null, curAc = null, mode = 'open', inTable = null;
    for (const raw of sec.lines) {
      const l = raw.replace(/\s+$/, '');
      let m;
      if (kind === 'head') {
        if ((m = l.match(/^#\s+(.*)$/))) { R.title = m[1].trim(); continue; }
        if (/^\s*Status:/i.test(l)) {
          R.status = (l.match(/Status:\s*\**\s*([A-Za-z_ -]+?)\s*\**\s*(?:·|\||$)/) || [])[1]?.trim().toUpperCase().replace(/[ -]+/g, '_') ?? null;
          R.version = (l.match(/Version:\s*\**\s*v?(\d+(?:\.\d+)*)/i) || [])[1] ?? null;
          const s = l.match(/Sign-?off decision(?: ID)?:\s*\**\s*([0-9A-Fa-f]{8}(?:-[0-9A-Fa-f-]{4,27})?)?\s*(.*)$/i);
          if (s) { R.signoffId = s[1] ? s[1].toUpperCase() : null; R.signoffNote = s[1] ? clean(s[2]).replace(/^\((.*)\)$/, '$1') : ''; }
          continue;
        }
        if (l.trim()) R.changeNotes.push(clean(l));
        continue;
      }
      // headings inside a section: FR blocks, or sub-headings that end the current item
      if ((m = l.match(/^#{3,5}\s+\**((?:FR|NFR|SEC)-\d+)\**\s*[:.\-–—]?\s*(.*)$/))) {
        const title = unbold(m[2]);
        cur = add({ id: m[1], group: m[1].split('-')[0], title: title.replace(/\s*\((?:withdrawn|new|changed|updated)[^)]*\)\s*/gi, ' ').trim() || m[1], tags: (title.match(/\(([^)]*)\)/g) || []).map((t) => t.slice(1, -1)), meta: '', body: [], acs: [], withdrawn: kind === 'withdrawn' || WITHDRAWN.test(title), block: true });
        curAc = null; continue;
      }
      if (/^#{3,6}\s/.test(l)) { cur = null; curAc = null; if (kind === 'questions') mode = /answer|resolved|closed/i.test(l) ? 'answered' : 'open'; continue; }

      // tables (assumptions; anything else is kept as plain rows)
      if (/^\s*\|/.test(l)) {
        if (isRule(l)) continue;
        const cells = tableCells(l);
        if (/^A-?\d+/i.test(cells[0])) {
          R.assumptions.push({ id: cells[0], cells: cells.slice(1) });
        } else if (!inTable) { inTable = cells; if (kind === 'assumptions' || /assumption/i.test(cells.join(' '))) R.assumptionHeaders = cells.slice(1); }
        continue;
      }
      inTable = null;

      const b = bullet(l);
      if (b) {
        const indent = b[1].length, t = b[2].trim();
        if (cur?.block && (m = t.match(/^\**(AC-\d+)\**\s*[:.)\-–]\s*(.*)$/))) {
          curAc = { id: m[1], text: clean(m[2]) }; cur.acs.push(curAc); continue;
        }
        if ((m = t.match(/^\**((?:FR|NFR|SEC)-\d+)\b\**\s*[:.\-–—]?\s*(.*)$/)) && indent < 2) {
          const rest = unbold(m[2]);
          const c = rest.indexOf(': ');
          const title = c > 0 && c < 100 ? rest.slice(0, c).replace(/\*\*/g, '') : '';
          const body = c > 0 && c < 100 ? rest.slice(c + 2) : rest;
          cur = add({ id: m[1], group: m[1].split('-')[0], title: title || m[1], tags: [], meta: '', body: body ? [clean(body)] : [], acs: [], withdrawn: kind === 'withdrawn' || WITHDRAWN.test(title) || /^\(?\s*withdrawn/i.test(body), block: false });
          curAc = null; continue;
        }
        if ((m = t.match(/^\*\*\s*(RR-\d+)\b\s*[:.\-–—]?\s*(.*?)\*\*\s*(.*)$/)) || (m = t.match(/^(RR-\d+)\b\s*[:.\-–—]?\s*([^:.]{0,120})[:.]\s*(.*)$/))) {
          R.risks.push({ id: m[1], title: clean(m[2]).replace(/[.:]$/, ''), text: clean(m[3]), heading: sec.heading });
          cur = null; curAc = null; continue;
        }
        if (indent >= 2 && curAc) { curAc.text += ' ' + clean(t); continue; }
        if (indent >= 2 && cur) { cur.body.push(clean(t)); continue; }
        if (cur?.block) { cur.body.push(clean(t)); continue; }
        cur = null; curAc = null;
        if (kind === 'goals') { const g = t.match(/^\**(G-?\d+)\**\s*[:.)]\s*(.*)$/); R.goals.push(g ? { id: g[1], text: clean(g[2]) } : { id: '', text: clean(t) }); }
        else if (kind === 'personas') { const p = t.match(/^\*\*(.+?)\*\*\s*[:\-–—]?\s*(.*)$/); R.personas.push(p ? { name: p[1].replace(/:$/, ''), text: clean(p[2]) } : { name: '', text: clean(t) }); }
        else if (kind === 'oos') R.outOfScope.push(clean(t));
        else if (kind === 'fr') R.definitions.push(clean(t));
        else if (kind === 'questions') {
          const q = t.match(/^\**(Q[-\w.]*\d[\w]*)\**\s*[:.)]?\s+(.*)$/);
          const txt = clean(q ? q[2] : t);
          if (!q && !/\?\s*(\(.*\))?\s*$/.test(txt)) { R.questionNotes.push(txt); continue; }
          const answered = mode === 'answered' || /\*\*answer|\banswer(?:ed)?\s*:|\bresolved\b/i.test(txt);
          R.questions.push({ id: q ? q[1] : '', text: txt, answered });
        } else if (kind === 'assumptions') { const a = t.match(/^\**(A-?\d+)\**\s*[:.)]\s*(.*)$/); if (a) R.assumptions.push({ id: a[1], cells: [clean(a[2])] }); }
        else R.extra.push({ heading: sec.heading, text: clean(t) });
        continue;
      }

      if (!l.trim()) { if (cur && !cur.block) cur = null; curAc = null; if (kind === 'goals') R.problem.push(''); continue; }
      // plain text line
      if (curAc && /^\s{2,}/.test(l)) { curAc.text += ' ' + clean(l); continue; }
      if (cur) {
        if (cur.block && !cur.meta && /^\s*(Priority|Persona)\s*:/i.test(l)) cur.meta = clean(l);
        else if (!cur.block) cur.body.push(clean(l));
        else cur.body.push(clean(l));
        continue;
      }
      if (kind === 'goals') { if (!/^goals?\s*:?\s*$/i.test(l.trim())) R.problem.push(clean(l)); }
      else if (kind === 'questions') { R.questionNotes.push(clean(l)); mode = /\banswered\b|\bresolved\b|\bclosed\b/i.test(l) && !/no open/i.test(l) ? 'answered' : /\bopen\b|unanswered|pending/i.test(l) ? 'open' : mode; }
      else if (kind === 'oos' || kind === 'fr' || kind === 'personas' || kind === 'risks' || kind === 'assumptions') { if (kind === 'oos') R.outOfScope.push(clean(l)); else if (kind === 'fr') R.definitions.push(clean(l)); }
    }
  }
  // hard-wrapped markdown lines -> paragraphs
  R.problem = R.problem.join('\n').split(/\n{2,}/).map((p) => clean(p)).filter(Boolean);
  if (!R.assumptionHeaders.length && R.assumptions.some((a) => a.cells.length > 1)) R.assumptionHeaders = ['Assumption'];
  return R;
}

// ---- TRACEABILITY.md ---------------------------------------------------------------------------
function parseTrace(text) {
  const map = {};
  for (const l of text.split(/\r?\n/)) {
    if (!/^\s*\|/.test(l) || isRule(l)) continue;
    const cells = tableCells(l);
    const m = cells[0].match(/^((?:FR-\d+(?:\s*\/?\s*AC-\d+)?)|(?:NFR|SEC)-\d+)$/);
    if (!m) continue;
    const id = m[1].replace(/\s*\/?\s*(AC-\d+)/, ' $1');
    const cell = cells.slice(1).join(' | ');
    const entries = cell.split(/;\s+(?=[\w./-]+\.(?:test|spec)\.\w+\s*::|MANUAL|PARTIAL|[A-Z][a-z])/).map(clean).filter(Boolean);
    const hasTest = /::/.test(cell);
    const manual = /\bMANUAL\b/.test(cell);
    (map[id] ??= { entries: [], manual: false, partial: false });
    map[id].entries.push(...entries);
    if (manual && !hasTest) map[id].manual = true;
    else if (manual || /\bPARTIAL\b/.test(cell)) map[id].partial = true;
  }
  return map;
}

// ---- JUnit (copied from tools/factory-status/build.mjs, ID matching extended to AC lists) -------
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
  const out = new Set();
  for (const m of name.matchAll(/\b(FR-\d+)\s*\/\s*(AC-\d+(?:\s*(?:,|\+|&|and|\.\.|–)\s*AC-\d+)*)|\b((?:FR|SEC|NFR)-\d+)\b/g)) {
    if (m[3]) { out.add(m[3]); continue; }
    const acs = [...m[2].matchAll(/AC-(\d+)/g)].map((x) => +x[1]);
    if (/\.\.|–/.test(m[2]) && acs.length === 2) for (let i = acs[0]; i <= acs[1]; i++) out.add(`${m[1]} AC-${i}`);
    else for (const a of acs) out.add(`${m[1]} AC-${a}`);
    out.add(m[1]);
  }
  return [...out];
};

// ---- decisions ---------------------------------------------------------------------------------
function decisions(dir) {
  return read(join(dir, 'decisions.jsonl')).split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
    .map((d) => ({ id: String(d.id ?? '').toUpperCase(), ts: d.ts, actor: d.actor, stage: d.stage, iteration: d.iteration, decision: d.decision, rationale: d.rationale, alternatives: d.alternatives, risk: d.risk }));
}
const HEX = /\b[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})?\b/g;

// ---- overview.json (optional): components, links and flows for the visual overview -------------
// Only known fields are kept, every value is coerced to a short plain string, and sizes are capped.
const str = (v, n = 600) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, n) : '');
const arr = (v, n = 200) => (Array.isArray(v) ? v.slice(0, n) : []);
const KINDS = ['actor', 'ui', 'service', 'agent', 'store', 'external'];
function overview(path) {
  const raw = read(path);
  if (!raw.trim()) return null;
  let o;
  try { o = JSON.parse(raw); } catch (err) { return { error: `overview.json is not valid JSON: ${err.message}` }; }
  if (!o || typeof o !== 'object') return { error: 'overview.json is not a JSON object' };
  const reqs = (v) => arr(v, 40).map((x) => str(x, 40)).filter(Boolean);
  const components = arr(o.components).map((c) => ({ id: str(c?.id, 80), name: str(c?.name, 120) || str(c?.id, 80), kind: KINDS.includes(c?.kind) ? c.kind : 'service', desc: str(c?.desc), reqs: reqs(c?.reqs) })).filter((c) => c.id);
  const ids = new Set(components.map((c) => c.id));
  const links = arr(o.links, 400).map((l) => ({ from: str(l?.from, 80), to: str(l?.to, 80), label: str(l?.label, 80) })).filter((l) => ids.has(l.from) && ids.has(l.to));
  const flows = arr(o.flows, 40).map((f, i) => {
    const steps = arr(f?.steps, 80).map((s) => ({
      id: str(s?.id, 80), actor: str(s?.actor, 80), label: str(s?.label, 160), detail: str(s?.detail, 1200), reqs: reqs(s?.reqs),
      next: arr(s?.next, 10).map((x) => str(x, 80)).filter(Boolean), decision: s?.decision === true,
      branches: arr(s?.branches, 10).map((b) => ({ to: str(b?.to, 80), label: str(b?.label, 60) })).filter((b) => b.to),
    })).filter((s) => s.id);
    const sid = new Set(steps.map((s) => s.id));
    for (const s of steps) { s.next = s.next.filter((x) => sid.has(x)); s.branches = s.branches.filter((b) => sid.has(b.to)); }
    return { id: str(f?.id, 80) || `flow-${i + 1}`, title: str(f?.title, 160) || `Flow ${i + 1}`, steps };
  }).filter((f) => f.steps.length);
  const G = o.glance && typeof o.glance === 'object' ? o.glance : null;
  const glance = G ? {
    summary: str(G.summary, 1500),
    groups: arr(G.groups, 6).map((g, i) => ({ id: str(g?.id, 80) || `group-${i + 1}`, name: str(g?.name, 120) || `Group ${i + 1}`, tag: str(g?.tag, 40), desc: str(g?.desc, 300), user: g?.user === true,
      items: arr(g?.items, 12).map((it) => ({ name: str(it?.name, 80), who: str(it?.who, 60), desc: str(it?.desc, 200) })).filter((it) => it.name) })),
    links: arr(G.links, 30).map((l) => ({ from: str(l?.from, 120), to: str(l?.to, 120), label: str(l?.label, 60) })).filter((l) => l.from && l.to),
  } : null;
  return { glance, summary: str(o.summary, 4000), components, links, flows, source: path.startsWith(ROOT) ? path.slice(ROOT.length + 1) : 'overview.json (external path)' };
}

// ---- one project -------------------------------------------------------------------------------
function build(name, overviewPath) {
  const dir = join(ROOT, 'projects', name, '.factory');
  const state = (() => { try { return JSON.parse(read(join(dir, 'state.json')) || '{}'); } catch { return {}; } })();
  const R = parseRequirements(read(join(dir, 'requirements', 'REQUIREMENTS.md')));
  const trace = parseTrace(read(join(dir, 'requirements', 'TRACEABILITY.md')));
  const all = decisions(dir);
  const find = (hex) => { const h = hex.toUpperCase(); return all.find((d) => d.id === h || d.id.startsWith(h)); };
  const brief = (d) => d && { id: d.id, ts: d.ts, actor: d.actor, decision: d.decision, risk: d.risk };

  // latest iteration with JUnit results
  const itDir = join(dir, 'iterations');
  const its = isDir(itDir) ? readdirSync(itDir).filter((n) => /^\d+$/.test(n)).map(Number).sort((a, b) => b - a) : [];
  let res = null, resIt = null;
  for (const n of its) { const r = junit(join(itDir, String(n), 'results')); if (r) { res = r; resIt = n; break; } }
  const hits = {};
  if (res) for (const c of res.cases) for (const id of idsIn(c.name)) (hits[id] ??= []).push({ name: c.name, status: c.status === 'pass' ? 'pass' : c.status === 'skip' ? 'skip' : 'fail' });

  const caseFor = (entry) => {
    const n = clean(entry.split('::')[1] ?? '');
    if (!res || !n) return null;
    const c = res.cases.find((x) => x.name === n) || res.cases.find((x) => x.name.startsWith(n) || n.startsWith(x.name + ' ') || x.name.endsWith(' ' + n));
    return c ? (c.status === 'pass' ? 'pass' : c.status === 'skip' ? 'skip' : 'fail') : null;
  };
  const statusFor = (id) => {
    const t = trace[id];
    let h = hits[id] || [], via = [];
    // no test carries this ID: fall back to the tests TRACEABILITY.md names for it (e.g. "FR-013 / AC-1, AC-2")
    if (!h.length && t) {
      via = [...new Set(t.entries.filter((x) => x.includes('::')).flatMap((x) => idsIn(x.split('::')[1])))].filter((v) => v !== id && hits[v]);
      const seen = new Set();
      h = via.flatMap((v) => hits[v]).filter((x) => !seen.has(x.name) && seen.add(x.name));
    }
    const pass = h.filter((x) => x.status === 'pass').length, fail = h.filter((x) => x.status === 'fail').length;
    const status = fail ? 'fail' : pass ? 'pass' : t?.manual ? 'manual' : 'notrun';
    return { status, pass, fail, via, partial: !!t?.partial, manual: !!t?.manual, trace: (t?.entries ?? []).map((x) => ({ text: x, status: x.includes('::') ? caseFor(x) : null })), results: h };
  };
  for (const r of [...R.fr, ...R.nfr, ...R.sec]) {
    if (r.group === 'FR') {
      r.acs = r.acs.map((a) => ({ ...a, ...statusFor(`${r.id} ${a.id}`) }));
      const own = statusFor(r.id);
      r.trace = own.trace; r.results = (hits[r.id] || []).filter((x) => !r.acs.some((a) => a.results.some((y) => y.name === x.name)));
      const ss = r.acs.map((a) => a.status);
      r.status = r.withdrawn ? 'withdrawn' : ss.includes('fail') ? 'fail' : ss.includes('notrun') ? 'notrun' : ss.length && ss.every((s) => s === 'manual') ? 'manual' : ss.length ? 'pass' : own.status;
      r.statuses = [...new Set(ss.length ? ss : [r.status])];
      if (r.acs.some((a) => a.partial)) r.statuses.push('manual');
    } else {
      Object.assign(r, statusFor(r.id));
      if (r.withdrawn) r.status = 'withdrawn';
      r.statuses = [r.status, ...(r.partial ? ['manual'] : [])];
    }
  }

  // residual risks: accepting decisions = IDs in the text or section heading, plus human decisions naming the risk
  for (const rr of R.risks) {
    const ids = new Set([...(rr.text + ' ' + rr.title).matchAll(HEX), ...rr.heading.matchAll(HEX)].map((m) => m[0]));
    const ds = [...ids].map(find).filter(Boolean);
    for (const d of all) if (d.actor === 'human' && new RegExp(`\\b${rr.id}\\b`).test(`${d.decision} ${d.rationale}`) && !ds.includes(d)) ds.push(d);
    rr.accepted = /accept/i.test(rr.heading + ' ' + rr.title + ' ' + rr.text) || ds.length > 0;
    rr.decisions = ds.sort((a, b) => String(a.ts).localeCompare(String(b.ts))).map(brief);
    delete rr.heading;
  }

  const active = (xs) => xs.filter((x) => !x.withdrawn);
  const checkable = [...active(R.fr).flatMap((f) => f.acs), ...active(R.nfr), ...active(R.sec)];
  const count = (s) => checkable.filter((x) => x.status === s).length;
  const reqDecisions = all.filter((d) => d.actor === 'human' && d.stage === 'requirements').map((d) => ({ ...d }));

  return {
    generated: new Date().toISOString(), project: name,
    state: { stage: state.stage ?? null, iteration: state.iteration ?? null, status: state.status ?? null },
    req: { ...R, signoff: R.signoffId ? (brief(find(R.signoffId)) ?? { id: R.signoffId }) : null },
    withdrawn: [...R.fr, ...R.nfr, ...R.sec].filter((x) => x.withdrawn).map((x) => x.id),
    results: res ? { iteration: resIt, at: res.at, total: res.cases.length, pass: res.cases.filter((c) => c.status === 'pass').length, fail: res.cases.filter((c) => c.status === 'fail').length } : null,
    counts: {
      fr: active(R.fr).length, ac: active(R.fr).reduce((s, f) => s + f.acs.length, 0), nfr: active(R.nfr).length, sec: active(R.sec).length,
      openQuestions: R.questions.filter((q) => !q.answered).length, risks: R.risks.length, withdrawn: [...R.fr, ...R.nfr, ...R.sec].filter((x) => x.withdrawn).length,
      checkable: checkable.length, pass: count('pass'), fail: count('fail'), manual: count('manual'), notrun: count('notrun'),
      partial: checkable.filter((x) => x.partial).length,
    },
    decisions: reqDecisions,
    overview: overview(overviewPath || join(dir, 'requirements', 'overview.json')),
  };
}

// ---- main --------------------------------------------------------------------------------------
// usage: build.mjs [project] [--overview <path>]   (REQ_OVERVIEW=<path> also works; for testing)
const argv = process.argv.slice(2);
const oi = argv.indexOf('--overview');
const overviewArg = oi >= 0 ? argv.splice(oi, 2)[1] : process.env.REQ_OVERVIEW;
const arg = argv[0];
if (overviewArg && !arg) { console.error('--overview needs a project name'); process.exit(1); }
const pdir = join(ROOT, 'projects');
let names;
if (arg) {
  if (!/^[A-Za-z0-9][\w.-]*$/.test(arg) || !isDir(join(pdir, arg, '.factory'))) { console.error(`no factory project named "${arg}" under projects/`); process.exit(1); }
  names = [arg];
} else {
  names = isDir(pdir) ? readdirSync(pdir).filter((n) => existsSync(join(pdir, n, '.factory', 'requirements', 'REQUIREMENTS.md'))) : [];
}
const tpl = read(join(HERE, 'template.html'));
mkdirSync(join(ROOT, 'docs'), { recursive: true });
for (const n of names) {
  const data = build(n, overviewArg);
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  const out = join(ROOT, 'docs', `requirements-${n}.html`);
  writeFileSync(out, tpl.replace('/*__DATA__*/null', () => json));
  const c = data.counts;
  console.log(`wrote ${out} (${c.fr} FR, ${c.ac} AC, ${c.nfr} NFR, ${c.sec} SEC, ${c.risks} RR, ${c.openQuestions} open Q, ${c.withdrawn} withdrawn; tests: ${c.pass} pass, ${c.fail} fail, ${c.manual} manual, ${c.notrun} not tested)`);
}
if (!names.length) console.log('no projects with requirements found');
