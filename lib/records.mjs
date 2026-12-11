// Local records: relayed owner decisions, interview answers and trail verification (FR-007 AC-3,
// FR-011 AC-4, FR-034 AC-3, FR-045 AC-1, FR-057 AC-2). Logs are append-only and hash-chained.
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { me, preflight } from "./doctor.mjs";
import { chainHead, need, sha256, UserError, verifyChain } from "./util.mjs";

export const DECISIONS = "decisions.jsonl";
const CHANNELS = ["meeting", "email", "teams", "other"];
const TYPES = ["signoff", "answer", "escalation"];
const isIso = (s) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(s) && !Number.isNaN(Date.parse(s));

/** Append one record to a hash-chained JSONL log, adding id, ts and prev_hash. */
export function appendChained(file, rec) {
  const before = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (before && !verifyChain(before).ok) throw new UserError(`the decision chain in ${file} is broken; refusing to append`);
  const line = JSON.stringify({ id: randomUUID(), ts: new Date().toISOString(), ...rec, prev_hash: chainHead(before) });
  appendFileSync(file, `${before && !before.endsWith("\n") ? "\n" : ""}${line}\n`);
  return line;
}

export async function recordOwnerDecision(f) {
  need(f, "run-dir", "type", "owner-oid", "owner-name", "channel", "channel-description", "given-at", "requirements", "requirements-version");
  if (!TYPES.includes(f.type)) throw new UserError(`--type must be one of ${TYPES.join(", ")}`);
  if (!CHANNELS.includes(f.channel)) throw new UserError(`--channel must be one of ${CHANNELS.join(", ")}`);
  if (!isIso(f["given-at"])) throw new UserError("--given-at must be an ISO 8601 date-time");
  if (!existsSync(f.requirements)) throw new UserError("--requirements file not found");
  await preflight();
  const m = await me();
  const rec = {
    type: `owner-${f.type}-relayed`,
    actor: `human:${f["owner-name"]}`,
    stage: "requirements",
    decision: `Owner ${f.type} relayed by ${m.name}`,
    owner: { oid: f["owner-oid"], name: f["owner-name"] },
    engineer: { oid: m.oid, name: m.name },
    channel: { kind: f.channel, description: f["channel-description"] },
    ownerGaveAt: f["given-at"],
    ...(typeof f.reference === "string" ? { reference: f.reference } : {}),
    requirements: { version: Number(f["requirements-version"]) || f["requirements-version"], sha256: sha256(readFileSync(f.requirements)) },
  };
  appendChained(join(f["run-dir"], DECISIONS), rec);
  return { ok: true, type: rec.type };
}

export async function recordAnswer(f) {
  need(f, "run-dir", "question-id", "answer");
  const relayed = f["owner-oid"] !== undefined;
  if (relayed) {
    need(f, "owner-name", "channel");
    if (!CHANNELS.includes(f.channel)) throw new UserError(`--channel must be one of ${CHANNELS.join(", ")}`);
    if (f["given-at"] && !isIso(f["given-at"])) throw new UserError("--given-at must be an ISO 8601 date-time");
  }
  const m = await me();
  const rec = {
    questionId: f["question-id"],
    answer: f.answer,
    engineer: { oid: m.oid, name: m.name },
    ...(relayed ? { owner: { oid: f["owner-oid"], name: f["owner-name"] }, channel: { kind: f.channel, description: f["channel-description"] ?? "" }, ...(f["given-at"] ? { ownerGaveAt: f["given-at"] } : {}) } : {}),
    ts: new Date().toISOString(),
  };
  appendFileSync(join(f["run-dir"], "interview-log.jsonl"), `${JSON.stringify(rec)}\n`);
  return { ok: true };
}

export function verifyTrail(f) {
  need(f, "dir");
  const d = existsSync(join(f.dir, DECISIONS)) ? readFileSync(join(f.dir, DECISIONS), "utf8") : "";
  const auditPath = join(f.dir, "audit.jsonl");
  const audit = existsSync(auditPath) ? readFileSync(auditPath) : Buffer.alloc(0);
  const v = verifyChain(d);
  const lastLine = d.split("\n").filter((l) => l.trim()).at(-1);
  return {
    ok: v.ok,
    head: lastLine ? sha256(`${lastLine}\n`) : "genesis",
    decisions: v.count,
    ...(v.ok ? {} : { brokenAt: v.brokenAt }),
    auditLines: audit.toString("utf8").split("\n").filter((l) => l.trim()).length,
    auditSha256: sha256(audit),
  };
}
