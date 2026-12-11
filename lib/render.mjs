// `vaiva render <page>`: self-contained, offline, accessible HTML pages for the engineer and owner
// (FR-034, FR-007 AC-5, FR-047 AC-1). Repository text is always escaped.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { esc, need, readJson, UserError } from "./util.mjs";
import { versionInfo } from "./version.mjs";

const PAGES = ["requirements", "questions", "adoption", "status", "summary", "escalation"];
const ASPECTS = ["requirements", "production-readiness", "architecture", "security", "code", "ux", "ui", "dast"];
const CSS = `body{font:16px/1.5 system-ui,sans-serif;color:#1a1a1a;background:#fff;max-width:60rem;margin:0 auto;padding:1rem}
a{color:#0b4f9c}a:focus,[tabindex]:focus{outline:3px solid #0b4f9c;outline-offset:2px}
.c{border:1px solid #6b6b6b;border-radius:4px;padding:.5rem;margin:.5rem 0}table{border-collapse:collapse}td,th{border:1px solid #6b6b6b;padding:.25rem .5rem;text-align:left}
code{background:#f0f0f0;padding:0 .2rem}footer{margin-top:2rem;border-top:1px solid #6b6b6b;font-size:.9rem}`;

export function rating(findings, aspect) {
  const live = findings.filter((f) => (f.status ?? "open") === "open" || f.status === "accepted-risk").filter((f) => {
    const s = String(f.source ?? "");
    return s === aspect || s === `review:${aspect}`;
  });
  if (live.some((f) => f.severity === "critical")) return "D";
  const highs = live.filter((f) => f.severity === "high");
  if (highs.length) return highs.every((f) => f.status === "accepted-risk") ? "C" : "D";
  return live.some((f) => f.severity === "medium") ? "B" : "A";
}

const reqLinks = (reqs) => (reqs ?? []).map((r) => `<a data-req="${esc(r)}" href="#${esc(r)}">${esc(r)}</a>`).join(" ");

export function overviewHtml(o) {
  const comps = o.components ?? [];
  const name = (id) => comps.find((c) => c.id === id)?.name ?? id;
  const cs = comps.map((c) => `<div class="c" data-component-id="${esc(c.id)}"><h3>${esc(c.name)}</h3><p>${esc(c.desc)}</p><p>${reqLinks(c.reqs)}</p></div>`).join("");
  const links = (o.links ?? []).map((l) => `<li data-link-from="${esc(l.from)}" data-link-to="${esc(l.to)}">${esc(name(l.from))} → ${esc(name(l.to))}: ${esc(l.label)} ${reqLinks(l.reqs)}</li>`).join("");
  const flows = (o.flows ?? [])
    .map((f) => `<div class="c" data-flow-id="${esc(f.id)}"><h3>${esc(f.title)}</h3><ol>${(f.steps ?? []).map((s) => `<li data-step-id="${esc(s.id)}">${esc(name(s.actor))}: ${esc(s.label)}${(s.branches ?? []).length ? ` (${s.branches.map((b) => `${esc(b.label)} → ${esc(b.to)}`).join(", ")})` : ""} ${reqLinks(s.reqs)}</li>`).join("")}</ol></div>`)
    .join("");
  const textAlt = `<div data-overview-text><h3>Text description</h3><p>${esc(o.summary)}</p><ul>${comps.map((c) => `<li>${esc(c.name)} (${esc(c.kind)}): ${esc(c.desc)}</li>`).join("")}${(o.links ?? []).map((l) => `<li>${esc(name(l.from))} → ${esc(name(l.to))}: ${esc(l.label)}</li>`).join("")}${(o.flows ?? []).flatMap((f) => (f.steps ?? []).map((s) => `<li>${esc(f.title)}: ${esc(s.label)}</li>`)).join("")}</ul></div>`;
  return `<section aria-labelledby="ov-h"><h2 id="ov-h">Visual overview</h2><div data-overview>${cs}${links ? `<ul>${links}</ul>` : ""}${flows}</div>${textAlt}</section>`;
}

function body(page, d) {
  const run = d.run;
  switch (page) {
    case "requirements": {
      const md = d.read("requirements/REQUIREMENTS.md");
      const ids = [...new Set(md.match(/\b(FR|NFR|SEC)-\d+\b/g) ?? [])];
      const ov = readJson(join(d.dir, "requirements/overview.json"));
      return `${ov ? overviewHtml(ov) : ""}<section aria-labelledby="rq-h"><h2 id="rq-h">Requirements</h2>${ids.map((i) => `<p id="${esc(i)}"><strong>${esc(i)}</strong></p>`).join("")}<pre>${esc(md)}</pre></section>`;
    }
    case "questions": {
      const qs = readJson(join(d.dir, "questions.json"), []);
      return qs.map((q) => `<section class="c"><h2>${esc(q.text)}</h2><ul>${(q.options ?? []).map((o) => `<li>${esc(o.label)}${o.id === q.recommended ? " <strong>(recommended default)</strong>" : ""}</li>`).join("")}</ul><p>Question id: <code>${esc(q.id)}</code></p></section>`).join("") || "<p>No open questions.</p>";
    }
    case "adoption": {
      const a = readJson(join(d.dir, "adoption.json"), { artefacts: [] });
      return `<table><caption>Existing artefacts</caption><thead><tr><th scope="col">Path</th><th scope="col">Type</th><th scope="col">Disposition</th><th scope="col">Reasons</th></tr></thead><tbody>${(a.artefacts ?? []).map((x) => `<tr><td>${esc(x.path)}</td><td>${esc(x.type)}</td><td>${esc(x.disposition)}</td><td>${esc((x.reasons ?? []).join("; "))}</td></tr>`).join("")}</tbody></table>`;
    }
    case "status":
      return `<dl><dt>Stage</dt><dd>${esc(run.stage)}</dd><dt>Iteration</dt><dd>${esc(run.iteration)}</dd><dt>Status</dt><dd>${esc(run.status)}</dd><dt>Tokens</dt><dd>${esc(run.tokens?.used)} / ${esc(run.tokens?.budget)}</dd></dl>`;
    case "summary": {
      const fs = d.findings;
      return `<table><caption>Ratings</caption><thead><tr><th scope="col">Aspect</th><th scope="col">Rating</th></tr></thead><tbody>${ASPECTS.map((a) => `<tr><td>${a}</td><td>${rating(fs, a)}</td></tr>`).join("")}</tbody></table><h2>Findings</h2><ul>${fs.map((f) => `<li>${esc(f.severity)}: ${esc(f.title)} (${esc(f.source)})</li>`).join("")}</ul>`;
    }
    case "escalation": {
      const e = readJson(join(d.dir, "escalation.json"), {});
      return `<p>Risk: ${esc(e.risk)}</p><ul>${(e.options ?? []).map((o) => `<li>${esc(o.label)}${o.id === e.recommendation ? " <strong>(recommended)</strong>" : ""}</li>`).join("")}</ul>`;
    }
  }
  return "";
}

export function render(page, f) {
  need(f, "run-dir", "out");
  if (!PAGES.includes(page)) throw new UserError(`unknown page; use one of ${PAGES.join(", ")}`);
  const dir = f["run-dir"];
  const read = (p) => {
    try {
      return readFileSync(join(dir, p), "utf8");
    } catch {
      return "";
    }
  };
  const run = readJson(join(dir, "run.json"), {});
  const findings = readJson(join(dir, "findings.json"), []);
  const v = versionInfo();
  const continueCommand = `/vaiva-continue ${run.runId ?? ""}`.trim();
  const title = `${page[0].toUpperCase()}${page.slice(1)} – ${run.runId ?? "run"}`;
  const footer = `<footer><p>Next step: run <code>${esc(continueCommand)}</code> in Claude Code.</p><p>Engineer: ${esc(run.engineer?.name)}. Workbench ${esc(v.version)}, commit <code>${esc(v.commit)}</code>, lock <code>${esc(v.lockHash)}</code>, Claude Code ${esc(v.claudeCodeVersion)}, model <code>${esc(v.modelId)}</code>, images ${Object.values(v.imageDigests).map((i) => `<code>${esc(i)}</code>`).join(", ")}.</p></footer>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${esc(title)}</title><style>${CSS}</style></head><body><main><h1>${esc(title)}</h1>${body(page, { dir, run, findings, read })}</main>${footer}</body></html>\n`;
  writeFileSync(f.out, html);
  return { file: f.out, continueCommand };
}
