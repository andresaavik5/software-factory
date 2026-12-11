// `vaiva publish` and `vaiva resume` (FR-035 AC-1, FR-044 AC-4/AC-5, FR-045 AC-2, FR-047 AC-3).
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { me, panelToken, preflight } from "./doctor.mjs";
import { appendChained, DECISIONS } from "./records.mjs";
import { assertCleanGitDir, git, isolatedGitEnv, need, neutralDir, readJson, scanSecrets, UserError, verifyChain, walk } from "./util.mjs";
import { versionInfo } from "./version.mjs";

async function holderIsMe(runId) {
  const m = await me();
  const r = await fetch(`${process.env.VAIVA_PANEL_URL}/api/claims/${encodeURIComponent(runId)}`, { headers: { authorization: `Bearer ${panelToken()}` }, signal: AbortSignal.timeout(5_000) });
  if (r.status === 404) throw new UserError(`run ${runId} has no claim; claim it in the panel first`);
  if (!r.ok) throw new UserError(`the panel refused the claim lookup (${r.status})`);
  const c = await r.json();
  if (c.holder?.oid !== m.oid) throw new UserError(`the claim for ${runId} is held by ${c.holder?.name ?? "someone else"}, not you; nothing was published`);
  return m;
}

export async function publish(f) {
  need(f, "run");
  const runId = String(f.run);
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(runId)) throw new UserError("invalid run id");
  const work = resolve(typeof f.workdir === "string" ? f.workdir : process.cwd());
  // First, before preflight or any other git call: refuse a .git that sandboxed code or an agent could
  // have steered (SEC-F-1, SEC-F-16). Preflight's own git calls never read the working copy anyway.
  assertCleanGitDir(work);
  await preflight();
  await holderIsMe(runId);
  const bundleDir = join(work, ".factory/runs", runId);
  if (!existsSync(bundleDir)) throw new UserError(`no run bundle at .factory/runs/${runId}`);
  const hits = [];
  for (const rel of walk(bundleDir)) for (const s of scanSecrets(readFileSync(join(bundleDir, rel), "utf8"))) hits.push(`.factory/runs/${runId}/${rel}:${s.line} (${s.rule})`);
  if (hits.length) throw new UserError(`credentials found in the run bundle, nothing was published: ${hits.join(", ")}`);
  const branch = `vaiva/runs/${runId}`;
  const current = git(work, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (current !== branch) git(work, ["checkout", "-q", "-B", branch]);
  const run = readJson(join(bundleDir, "run.json"), {});
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-S", "--allow-empty", "-m", `vaiva: ${run.stage ?? "stage"} (${runId})`]);
  const commit = git(work, ["rev-parse", "HEAD"]);
  git(work, ["push", "-q", "origin", `HEAD:refs/heads/${branch}`]);
  return { commit, branch, pushed: true };
}

export async function resume(runId, f) {
  need(f, "repo", "workdir");
  if (!runId) throw new UserError("give the run id");
  await preflight();
  const m = await holderIsMe(runId);
  const dir = resolve(f.workdir);
  // Clone from a neutral directory, never the caller's cwd (SEC-F-16); the clone is checked before checkout.
  git(neutralDir(), ["clone", "-q", "--no-checkout", "--branch", `vaiva/runs/${runId}`, existsSync(f.repo) ? resolve(f.repo) : f.repo, dir], { env: isolatedGitEnv(neutralDir()) });
  assertCleanGitDir(dir);
  git(dir, ["checkout", "-q", `vaiva/runs/${runId}`]);
  const bundle = join(dir, ".factory/runs", runId);
  const log = join(bundle, DECISIONS);
  const v = verifyChain(existsSync(log) ? readFileSync(log, "utf8") : "");
  if (!v.ok) throw new UserError(`the decision hash chain is broken at record ${v.brokenAt}; refusing to resume`);
  const run = readJson(join(bundle, "run.json"), {});
  const mine = versionInfo().version;
  const theirs = run.workbench?.version;
  if (theirs && theirs !== mine) {
    if (f["confirm-upgrade"] !== true) throw new UserError(`the run was started with workbench ${theirs}, this is ${mine}; re-run with --confirm-upgrade to continue under the new version`);
    appendChained(log, { type: "workbench-upgrade", actor: `human:${m.name}`, stage: run.stage, decision: `Continued run under workbench ${mine}`, from: theirs, to: mine, engineer: { oid: m.oid, name: m.name } });
  }
  return { runId, stage: run.stage, iteration: run.iteration, testLockHash: run.testLockHash ?? null };
}
