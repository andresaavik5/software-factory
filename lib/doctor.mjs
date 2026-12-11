// `vaiva doctor` and the preflight of publish/resume/record-owner-decision (FR-033, FR-043 AC-2,
// NFR-005, NFR-021, SEC-022, SEC-023). Every check returns { id, status, hint }.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { modelEndpoint } from "./endpoint.mjs";
import { isolatedGitEnv, neutralDir, readJson, rootGit } from "./util.mjs";
import { lock, versionInfo } from "./version.mjs";

const env = process.env;
export const runtime = () => env.VAIVA_CONTAINER_RUNTIME || "podman";
const home = () => env.HOME ?? "";
const sh = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8", timeout: 60_000 });
const pass = (id) => ({ id, status: "pass", hint: "" });

/**
 * The engineer's GitLab token (SEC-F-2): from the git credential helper (OS keychain) for the GitLab
 * host, so it never has to sit in the environment Claude Code and its tools inherit. GITLAB_TOKEN is
 * still read for shells outside Claude Code, but a Claude Code session carrying it is refused below.
 */
export function gitlabToken() {
  if (env.GITLAB_TOKEN) return env.GITLAB_TOKEN;
  let host = "";
  try {
    host = new URL(env.VAIVA_GITLAB_URL ?? "").host;
  } catch {
    return "";
  }
  // Never in the caller's cwd: a working copy's .git/config could name a `!cmd` helper (SEC-F-16).
  const cwd = neutralDir();
  const r = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "credential", "fill"], {
    cwd,
    input: `protocol=https\nhost=${host}\n\n`,
    encoding: "utf8",
    timeout: 10_000,
    env: isolatedGitEnv(cwd, env),
  });
  return r.status === 0 ? (/^password=(.*)$/m.exec(r.stdout)?.[1] ?? "") : "";
}
const fail = (id, hint) => ({ id, status: "fail", hint });

async function getJson(url, headers) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(5_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export function panelToken() {
  const t = readJson(join(home(), ".config/vaiva/panel-token.json"));
  if (!t?.access_token || (t.expires_at && Date.parse(t.expires_at) < Date.now())) return null;
  return t.access_token;
}

/** The engineer's identity, always from the panel (never from flags). */
export async function me() {
  const token = panelToken();
  if (!token || !env.VAIVA_PANEL_URL) throw new Error("not signed in to the panel: run bin/vaiva login");
  return getJson(`${env.VAIVA_PANEL_URL}/api/me`, { authorization: `Bearer ${token}` });
}

export function rootless() {
  const r = sh(runtime(), ["info", "--format", "json"]);
  if (r.status !== 0) return false;
  try {
    return JSON.parse(r.stdout)?.host?.security?.rootless === true;
  } catch {
    return false;
  }
}

const checks = {
  "claude-code-version": () => {
    const r = sh("claude", ["--version"]);
    const v = (r.stdout ?? "").trim().split(/\s+/)[0];
    return v === lock().claudeCode ? pass("claude-code-version") : fail("claude-code-version", `Install Claude Code ${lock().claudeCode} exactly (found ${v || "none"}): npm i -g @anthropic-ai/claude-code@${lock().claudeCode}`);
  },
  "model-endpoint": () => {
    const m = modelEndpoint(env);
    return m.ok ? pass("model-endpoint") : fail("model-endpoint", m.why);
  },
  "cloud-identity": () => {
    if (/^AKIA/.test(env.AWS_ACCESS_KEY_ID ?? "")) return fail("cloud-identity", "Remove the long-lived AWS access key; sign in with `aws sso login --profile vaiva-sso`");
    if (env.CLAUDE_CODE_USE_VERTEX === "1") return pass("cloud-identity");
    const r = sh("aws", ["sts", "get-caller-identity", "--output", "json"]);
    let arn = "";
    try {
      arn = JSON.parse(r.stdout).Arn ?? "";
    } catch {}
    return r.status === 0 && /:assumed-role\//.test(arn) ? pass("cloud-identity") : fail("cloud-identity", "Sign in with your personal SSO role: `aws sso login --profile vaiva-sso`");
  },
  "container-runtime": () => (rootless() ? pass("container-runtime") : fail("container-runtime", `Use rootless ${runtime()} (\`podman info\` must report rootless: true)`)),
  "git-access": async () => {
    try {
      await getJson(`${env.VAIVA_GITLAB_URL}/api/v4/groups/${encodeURIComponent(env.VAIVA_MANAGED_GROUP ?? "")}`, { "private-token": gitlabToken() });
      return pass("git-access");
    } catch {
      return fail("git-access", "Store your personal GitLab token in the git credential helper (git credential approve) and ask an administrator to add you to the managed group");
    }
  },
  "signing-key": async () => {
    const hint = "Configure SSH commit signing (git config --global gpg.format ssh; user.signingkey <key.pub>; commit.gpgsign true) and add the key to GitLab as a signing key";
    if (rootGit(["config", "--get", "gpg.format"]) !== "ssh") return fail("signing-key", hint);
    const k = rootGit(["config", "--get", "user.signingkey"]);
    if (!k) return fail("signing-key", hint);
    const pub = (existsSync(k) ? readFileSync(k, "utf8") : k).trim().split(/\s+/).slice(0, 2).join(" ");
    try {
      const keys = await getJson(`${env.VAIVA_GITLAB_URL}/api/v4/user/keys`, { "private-token": gitlabToken() });
      return keys.some((x) => String(x.key).trim().split(/\s+/).slice(0, 2).join(" ") === pub) ? pass("signing-key") : fail("signing-key", hint);
    } catch {
      return fail("signing-key", hint);
    }
  },
  "panel-signin": async () => {
    try {
      const m = await me();
      return (m.roles ?? []).includes("engineer") ? pass("panel-signin") : fail("panel-signin", "Your account has no engineer role in VAIVA; ask an administrator");
    } catch {
      return fail("panel-signin", "Sign in to the panel again: bin/vaiva login");
    }
  },
  images: () => {
    const missing = Object.values(lock().images ?? {}).filter((ref) => sh(runtime(), ["image", "exists", ref]).status !== 0 && sh(runtime(), ["pull", ref]).status !== 0);
    return missing.length ? fail("images", `Pull the locked images: ${runtime()} pull <image> (missing ${missing.length})`) : pass("images");
  },
  "release-tag": () => {
    const tag = rootGit(["describe", "--tags", "--exact-match", "HEAD"]);
    const dirty = rootGit(["status", "--porcelain"]);
    return tag && dirty === "" ? pass("release-tag") : fail("release-tag", "Check out a released tag with no local changes: git checkout <latest tag> && git status");
  },
  "no-cluster-credentials": () => {
    const found = [];
    for (const k of ["KUBECONFIG", "K8S_TOKEN", "VAIVA_DEPLOY_TOKEN"]) if (env[k]) found.push(k);
    // Inside Claude Code (CLAUDECODE=1) the GitLab token must come from the credential helper (SEC-F-2).
    if (env.CLAUDECODE && env.GITLAB_TOKEN) found.push("GITLAB_TOKEN in the Claude Code environment (use the git credential helper)");
    if (existsSync(join(home(), ".kube/config"))) found.push("~/.kube/config");
    const auths = readJson(join(home(), ".docker/config.json"))?.auths;
    if (auths && Object.keys(auths).length) found.push("registry credentials in ~/.docker/config.json");
    return found.length ? fail("no-cluster-credentials", `Remove cluster and registry credentials from this session: ${found.join(", ")}`) : pass("no-cluster-credentials");
  },
  "device-declaration": () =>
    existsSync(join(home(), ".config/vaiva/device-declaration.json")) ? pass("device-declaration") : fail("device-declaration", "Read the device declaration in ONBOARDING.md and run bin/vaiva doctor --accept-declaration"),
};

function newerRelease(current) {
  const r = rootGit(["ls-remote", "--tags", "origin"]);
  if (!r) return null;
  const num = (t) => (/^v(\d+)\.(\d+)\.(\d+)$/.exec(t) ?? []).slice(1).map(Number);
  const cur = num(current);
  let best = null;
  for (const line of r.split("\n")) {
    const t = line.split("refs/tags/")[1]?.replace(/\^\{\}$/, "");
    const v = t ? num(t) : [];
    if (v.length !== 3) continue;
    const gt = (a, b) => (b.length !== 3 ? true : a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;
    if ((cur.length !== 3 || gt(v, cur)) && (!best || gt(v, num(best)))) best = t;
  }
  return best;
}

export async function doctor({ accept = false } = {}) {
  if (accept) {
    let engineer = null;
    try {
      const m = await me();
      engineer = { oid: m.oid, name: m.name };
    } catch {}
    mkdirSync(join(home(), ".config/vaiva"), { recursive: true });
    writeFileSync(join(home(), ".config/vaiva/device-declaration.json"), JSON.stringify({ acceptedAt: new Date().toISOString(), engineer, version: versionInfo().version }, null, 2));
  }
  const results = [];
  for (const fn of Object.values(checks)) results.push(await fn());
  return { ok: results.every((c) => c.status !== "fail"), newerRelease: newerRelease(versionInfo().version), checks: results };
}

/** Refuse (exit 1, naming each failed check) unless every doctor check passes. */
export async function preflight() {
  const d = await doctor();
  const failed = d.checks.filter((c) => c.status === "fail");
  if (failed.length) {
    process.stderr.write(`preflight failed: ${failed.map((c) => `${c.id} (${c.hint})`).join("; ")}\n`);
    process.exit(1);
  }
}
