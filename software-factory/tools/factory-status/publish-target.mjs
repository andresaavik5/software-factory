#!/usr/bin/env node
// Whether /factory-run may publish a page as a claude.ai artifact, and to which slug (SEC-F-3, ADR-F-005).
// The opt-in is a human act that files in the workspace cannot fake: it lives in the user's own configuration,
// ${XDG_CONFIG_HOME:-~/.config}/software-factory/publish.json, keyed by the workspace's real path, and it names
// the human decision (actor "human") that asked for it. A cloned repository can plant any file in the workspace
// and still neither opt in nor point a page at another slug.
// Usage (the page is "status" for the factory status page, or "requirements <name>" for a project's page):
//   publish-target.mjs check <page>              {"publish":false,"reason"} or {"publish":true,"slug":<slug>|null}
//                                                (slug null: create the artifact, then run save)
//   publish-target.mjs opt-in <page> <decision>  record the opt-in; <decision> is the ID of a human decision in the
//                                                project's trail (status page: in any project's trail here)
//   publish-target.mjs save <page> <slug> <url>  store the slug of the artifact just created; never replaces one
// Prints one JSON line. Exit 0, or 2 on a usage error or a refused opt-in or save.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAME_HELP, NAME_RE, safeWriteFile, workspaceRoot } from '../workspace.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SLUG_RE = /^[A-Za-z0-9-]{8,64}$/;

export const configFile = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'software-factory', 'publish.json');
const loadConfig = () => {
  try {
    return JSON.parse(readFileSync(configFile(), 'utf8'));
  } catch {
    return {};
  }
};

/** The human decision `id` of the publish stage in the trail of project `name` (any project when name is null), or
 * null. Only that stage counts, so a human record of another kind (such as a logged review edit) is never an opt-in. */
function humanDecision(ws, name, id) {
  const projects = name ? [name] : existsSync(join(ws, 'projects')) ? readdirSync(join(ws, 'projects')) : [];
  for (const p of projects) {
    let text = '';
    try {
      text = readFileSync(join(ws, 'projects', p, '.factory', 'decisions.jsonl'), 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      try {
        const d = JSON.parse(line);
        if (d.id === id && d.actor === 'human' && d.stage === 'publish') return d;
      } catch {
        /* not a record */
      }
    }
  }
  return null;
}

export function publishTarget(args) {
  const [action, page, ...rest] = args;
  const name = page === 'requirements' ? rest.shift() : null;
  if (!['check', 'opt-in', 'save'].includes(action) || !['status', 'requirements'].includes(page)) {
    return { code: 2, out: { error: 'usage: publish-target.mjs check|opt-in|save status|requirements <name> [...]' } };
  }
  if (page === 'requirements' && !NAME_RE.test(name ?? '')) return { code: 2, out: { error: `invalid project name: ${name}; ${NAME_HELP}` } };
  const ws = realpathSync(workspaceRoot(ROOT, name ?? undefined));
  const cfg = loadConfig();
  const entry = cfg[ws] ?? {};
  const cur = page === 'status' ? entry.status : entry.requirements?.[name];
  const label = page === 'status' ? 'the status page' : `the requirements page of ${name}`;

  if (action === 'check') {
    if (!cur?.decision) return { code: 0, out: { publish: false, reason: `${label} is not opted in for ${ws}; nothing is published (a human opts in through /factory-run, which records the decision and runs opt-in)` } };
    return { code: 0, out: { publish: true, slug: cur.slug ?? null } };
  }
  const put = (v) => {
    const next = { ...cfg, [ws]: { ...entry } };
    if (page === 'status') next[ws].status = v;
    else next[ws].requirements = { ...(entry.requirements ?? {}), [name]: v };
    mkdirSync(dirname(configFile()), { recursive: true, mode: 0o700 });
    writeFileSync(configFile(), `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  };
  if (action === 'opt-in') {
    const [decision] = rest;
    if (!decision || !humanDecision(ws, name, decision)) return { code: 2, out: { error: `no human decision ${decision ?? '(none given)'} in ${name ? `projects/${name}` : 'any project'} of ${ws}; ask the human, record their answer with actor human and stage publish, then opt in with that decision ID` } };
    put({ ...(cur ?? {}), decision });
    return { code: 0, out: { publish: true, slug: cur?.slug ?? null } };
  }
  // save
  const [slug, url] = rest;
  if (!cur?.decision) return { code: 2, out: { error: `${label} is not opted in; nothing saved` } };
  if (!SLUG_RE.test(slug ?? '') || !/^https:\/\//.test(url ?? '')) return { code: 2, out: { error: 'usage: publish-target.mjs save <page> <slug> <https url>' } };
  if (cur.slug && cur.slug !== slug) return { code: 2, out: { error: `${label} is already published to ${cur.slug}; it is never moved to another slug` } };
  put({ ...cur, slug, url });
  // The status page shows the link to a project's requirements page (display only, never an opt-in).
  if (page === 'requirements') safeWriteFile(ws, join(ws, 'projects', name, '.factory', 'requirements-page.json'), `${JSON.stringify({ slug, url })}\n`);
  return { code: 0, out: { publish: true, slug } };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { code, out } = publishTarget(process.argv.slice(2));
    process.stdout.write(`${JSON.stringify(out)}\n`);
    process.exit(code);
  } catch (e) {
    process.stdout.write(`${JSON.stringify({ error: e.message })}\n`);
    process.exit(2);
  }
}
