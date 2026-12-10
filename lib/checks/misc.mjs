// Small deterministic checks: overview validation, ratings, baseline profile coverage, package
// verification and self-check agreement (FR-007 AC-6, FR-013 AC-2, NFR-015, FR-052, NFR-022, FR-053).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { rating } from "../render.mjs";
import { need, readJson, ROOT, RULES, sha256, tryGit } from "../util.mjs";

export const ASPECTS = ["requirements", "production-readiness", "architecture", "security", "code", "ux", "ui", "dast"];

export function validateOverview(f) {
  need(f, "overview", "requirements");
  const ids = new Set(readFileSync(f.requirements, "utf8").match(/\b(FR|NFR|SEC|A)-\d+\b/g) ?? []);
  const o = readJson(f.overview);
  if (!o) return { ok: false, errors: [{ ref: null, path: "overview" }] };
  const errors = [];
  const check = (reqs, path) => (reqs ?? []).forEach((r, i) => !ids.has(r) && errors.push({ ref: r, path: `${path}.reqs[${i}]` }));
  (o.components ?? []).forEach((c, i) => check(c.reqs, `components[${i}]`));
  (o.links ?? []).forEach((l, i) => check(l.reqs, `links[${i}]`));
  (o.flows ?? []).forEach((fl, i) => (fl.steps ?? []).forEach((s, j) => check(s.reqs, `flows[${i}].steps[${j}]`)));
  const comp = new Set((o.components ?? []).map((c) => c.id));
  (o.links ?? []).forEach((l, i) => [l.from, l.to].forEach((x) => !comp.has(x) && errors.push({ ref: x, path: `links[${i}]` })));
  return { ok: errors.length === 0, errors };
}

export function ratings(f) {
  need(f, "findings");
  const fs = readJson(f.findings, []);
  return { ratings: Object.fromEntries(ASPECTS.map((a) => [a, rating(fs, a)])) };
}

export function profile(f) {
  need(f, "profile");
  if (!["typescript", "java-spring"].includes(f.profile)) throw new Error("unknown profile");
  const ids = [...new Set(readFileSync(join(ROOT, "standards/security-maintainability-baseline.md"), "utf8").match(/\bSMB-[\w-]+\b/g) ?? [])];
  return {
    profile: f.profile,
    items: ids.map((id) => {
      const fam = id.replace(/-\d+$/, "");
      const extra = f.profile === "java-spring" && /^SMB-(DEP|RUN|APP)/.test(id) ? `; ${RULES.profileChecks["java-spring"]}` : "";
      return { id, check: `${RULES.baselineChecks[fam] ?? "security-reviewer"}${extra}` };
    }),
  };
}

/** SHA-256 of the sorted "<path>\0<blob sha>\n" lines of HEAD, excluding .vaiva/. */
export function treeHash(dir) {
  const ls = tryGit(dir, ["ls-tree", "-r", "HEAD"]) ?? "";
  const entries = ls.split("\n").filter(Boolean).map((l) => {
    const [meta, path] = l.split("\t");
    return { path, sha: meta.split(" ")[2] };
  }).filter((e) => !e.path.startsWith(".vaiva/")).sort((a, b) => (a.path < b.path ? -1 : 1));
  return sha256(entries.map((e) => `${e.path}\0${e.sha}\n`).join(""));
}

export function verifyPackage(f) {
  need(f, "repo");
  const p = join(f.repo, ".vaiva/manifest.json");
  if (!existsSync(p)) return { present: false, status: null, kitVersion: null, support: null };
  const m = readJson(p, {});
  const kit = readJson(join(ROOT, "kit/vaiva-dev.lock.json"), {}).version ?? "0.0.0";
  const [km, kn] = kit.split(".").map(Number);
  const [pm, pn] = String(m.kitVersion ?? "0.0.0").split(".").map(Number);
  return { present: true, status: m.treeHash === treeHash(f.repo) ? "current" : "stale", kitVersion: m.kitVersion ?? null, support: pm === km && (pn === kn || pn === kn - 1) ? "supported" : "outdated" };
}

export function agreement(f) {
  need(f, "package", "results");
  const self = readJson(join(f.package, "check-results.json"), { checks: [] }).checks ?? [];
  const vaiva = readJson(f.results, { checks: [] }).checks ?? [];
  const items = vaiva.map((v) => {
    const s = self.find((x) => x.id === v.id);
    const status = !s ? "not-run" : s.status === v.status ? "agree" : s.status === "pass" ? "self-pass/VAIVA-fail" : "self-fail/VAIVA-pass";
    return { check: v.id, status };
  });
  const order = { "self-pass/VAIVA-fail": 0, "self-fail/VAIVA-pass": 1, "not-run": 2, agree: 3 };
  items.sort((a, b) => order[a.status] - order[b.status]);
  return { items, agreementPercent: items.length ? Math.round((100 * items.filter((i) => i.status === "agree").length) / items.length) : 0 };
}
