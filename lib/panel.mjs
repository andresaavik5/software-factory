// Thin claim-API client for the engineer's own commands: login, claim, handover, release.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { panelToken } from "./doctor.mjs";
import { need, UserError } from "./util.mjs";

async function api(method, path, body) {
  const t = panelToken();
  if (!t) throw new UserError("not signed in: run bin/vaiva login");
  const r = await fetch(`${process.env.VAIVA_PANEL_URL}${path}`, { method, headers: { authorization: `Bearer ${t}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new UserError(j.message ?? j.error ?? `panel answered ${r.status}`);
  return j;
}

/** Store an Entra access token for the panel API (from `az account get-access-token` or the device-code flow), read from stdin. */
export function login() {
  const token = readFileSync(0, "utf8").trim();
  if (!/^[\w-]+\.[\w-]+\.[\w-]*$/.test(token)) throw new UserError("pipe an Entra access token for the VAIVA API audience into bin/vaiva login");
  const exp = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")).exp;
  const dir = join(process.env.HOME ?? "", ".config/vaiva");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, "panel-token.json"), JSON.stringify({ access_token: token, expires_at: new Date(exp * 1000).toISOString() }), { mode: 0o600 });
  return { ok: true, expiresAt: new Date(exp * 1000).toISOString() };
}
export const claim = (id) => api("POST", `/api/run-requests/${encodeURIComponent(id)}/claim`);
export function handover(runId, f) {
  need(f, "to", "note");
  return api("POST", `/api/claims/${encodeURIComponent(runId)}/handover`, { to: f.to, note: f.note });
}
export const release = (runId) => api("POST", `/api/claims/${encodeURIComponent(runId)}/release`);
