// The REQUIREMENTS.md parser shared by build.mjs (the published review page) and editor.mjs (the local,
// editable review page). The markdown is untrusted text: it is parsed into plain strings only.
// Zero dependencies (node stdlib).
export const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
export const unbold = (s) => clean(s).replace(/^\*\*|\*\*$/g, '').replace(/^\*\*(.*)\*\*$/, '$1').trim();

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
export const tableCells = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
export const isRule = (l) => /^\s*\|?\s*:?-{2,}/.test(l);

export function parseRequirements(text) {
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
