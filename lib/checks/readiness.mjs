// `vaiva check readiness`: production-readiness rules for the hardened repository (FR-008, NFR-016,
// NFR-015). Pure static checks; nothing from the repository is executed.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { need, RULES, scanSecrets, text, walk } from "../util.mjs";

const matchList = (list, name) => list.some((e) => (e.endsWith("/") ? name.startsWith(e) : name === e || name.startsWith(`${e}/`)));
const SECRET_NAME = /(PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|PRIVATE_?KEY|CREDENTIAL)/i;

function loadManifests(dir, files) {
  const objs = [];
  for (const f of files.filter((p) => /^deploy\/.+\.(json|ya?ml)$/.test(p))) {
    try {
      const v = JSON.parse(text(dir, f));
      for (const o of Array.isArray(v) ? v : v?.kind === "List" ? v.items : [v]) if (o && typeof o === "object") objs.push({ file: f, o });
    } catch {}
  }
  return objs;
}

function dockerfile(dir, v) {
  if (!existsSync(join(dir, "Dockerfile"))) return v("dockerfile-missing", "Dockerfile", "Add a multi-stage Dockerfile with a distroless runtime image");
  const df = text(dir, "Dockerfile");
  const stages = df.split(/^FROM\s+/im).slice(1);
  const names = new Set();
  for (const s of stages) {
    const [ref, , alias] = s.split(/\s+/);
    if (!names.has(ref) && !/@sha256:[0-9a-f]{64}$/.test(ref)) v("base-not-digest-pinned", "Dockerfile", `Pin ${ref} by digest`);
    if (alias) names.add(alias);
  }
  const last = stages.at(-1) ?? "";
  const base = last.split(/\s+/)[0] ?? "";
  if (!/^(gcr\.io\/distroless\/|cgr\.dev\/chainguard\/)/.test(base)) v("dockerfile-not-distroless", "Dockerfile", "Use a distroless runtime image");
  const user = [...last.matchAll(/^USER\s+(\S+)/gim)].at(-1)?.[1];
  if ((user && /^(root|0)(:|$)/.test(user)) || (!user && !/:nonroot\b/.test(base))) v("dockerfile-root-user", "Dockerfile", "Run as a non-root user (USER nonroot)");
}

function k8s(dir, files, v) {
  const objs = loadManifests(dir, files);
  for (const kind of ["Deployment", "Service", "Ingress", "NetworkPolicy"]) {
    const ok = objs.some(({ o }) => o.kind === kind || (kind === "Deployment" && o.kind === "StatefulSet"));
    if (!ok) v(`manifest-missing-${kind.toLowerCase()}`, "deploy/", `Add a ${kind} manifest under deploy/`);
  }
  for (const { file, o } of objs) {
    if (o.kind === "Secret" && (Object.keys(o.data ?? {}).length || Object.keys(o.stringData ?? {}).length)) v("inline-secret", file, "Do not commit Secret data; reference a secret managed by the platform");
    if (scanSecrets(JSON.stringify(o)).length) v("inline-secret", file, "A credential value is committed in a manifest");
    const pod = o.spec?.template?.spec;
    if (pod) {
      if (pod.automountServiceAccountToken !== false) v("sa-token-automount", file, "Set automountServiceAccountToken: false");
      for (const c of [...(pod.containers ?? []), ...(pod.initContainers ?? [])]) {
        if (!c.resources?.limits?.cpu || !c.resources?.limits?.memory) v("resource-limits-missing", file, `Set CPU and memory limits for ${c.name}`);
        if (!c.readinessProbe || !c.livenessProbe) v("probes-missing", file, `Add readiness and liveness probes to ${c.name}`);
        if (c.securityContext?.readOnlyRootFilesystem !== true) v("rootfs-writable", file, `Set readOnlyRootFilesystem: true for ${c.name}`);
        for (const e of c.env ?? []) if (typeof e.value === "string" && e.value && SECRET_NAME.test(e.name ?? "")) v("inline-secret", file, `Move ${e.name} to a secret reference`);
      }
    }
  }
  const netpols = objs.filter(({ o }) => o.kind === "NetworkPolicy");
  if (netpols.length && !netpols.some(({ o }) => (o.spec?.policyTypes ?? []).includes("Egress") && (o.spec?.policyTypes ?? []).includes("Ingress")))
    v("networkpolicy-not-default-deny", netpols[0].file, "The NetworkPolicy must deny both Ingress and Egress by default (policyTypes: [Ingress, Egress])");
  for (const { file, o } of netpols)
    for (const r of o.spec?.egress ?? []) if (!r.to?.length || r.to.some((t) => ["0.0.0.0/0", "::/0"].includes(t.ipBlock?.cidr))) v("egress-too-wide", file, "Egress may only go to DNS, Postgres and the Entra ID gateway");
}

function deps(dir, files) {
  const names = [];
  if (files.includes("package.json")) {
    try {
      const p = JSON.parse(text(dir, "package.json"));
      names.push(...Object.keys({ ...(p.dependencies ?? {}) }));
    } catch {}
  }
  if (files.includes("pom.xml")) for (const m of text(dir, "pom.xml").matchAll(/<groupId>([^<]+)<\/groupId>\s*<artifactId>([^<]+)<\/artifactId>/g)) names.push(m[1], m[2]);
  return names;
}

function java(dir, files, v) {
  const pom = text(dir, "pom.xml");
  for (const m of pom.matchAll(/<(dependency|plugin)>([\s\S]*?)<\/\1>/g)) {
    const version = /<version>([^<]+)<\/version>/.exec(m[2])?.[1];
    const group = /<groupId>([^<]+)<\/groupId>/.exec(m[2])?.[1] ?? "org.apache.maven.plugins";
    if (version && /^[[(]/.test(version)) v("maven-version-range", "pom.xml", `Pin an exact version instead of ${version}`);
    if (version && /SNAPSHOT/i.test(version)) v("maven-snapshot", "pom.xml", "Do not depend on SNAPSHOT versions");
    if (m[1] === "plugin" && !version && !/^org\.springframework\.boot$/.test(group)) v("maven-plugin-unpinned", "pom.xml", "Pin every Maven plugin version");
  }
  const wrapper = ".mvn/wrapper/maven-wrapper.properties";
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- literal prefix then a fixed {64}; linear on the wrapper properties file, not request input
  if ((files.includes("mvnw") || files.includes(wrapper)) && !/distributionSha256Sum=\s*[0-9a-f]{64}/.test(text(dir, wrapper))) v("maven-wrapper-unverified", wrapper, "Add distributionSha256Sum to the Maven Wrapper properties");
  if (files.some((f) => /(^|\/)build\.gradle(\.kts)?$/.test(f))) v("gradle-build", "build.gradle", "The java-spring profile supports Maven only");
  for (const f of files.filter((p) => p.endsWith(".java") || p.endsWith(".kt")))
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- alternation of literals with single, non-overlapping quantifiers; linear on a repository source file, not request input
    if (/csrf\s*\(\s*\w+\s*->\s*\w+\.disable\(\)\s*\)|\.csrf\(\)\s*\.disable\(\)|csrf\(AbstractHttpConfigurer::disable\)/.test(text(dir, f))) v("spring-csrf-disabled", f, "Keep Spring Security CSRF protection enabled");
  for (const f of files.filter((p) => /application[\w-]*\.(properties|ya?ml)$/.test(p))) {
    const m = /management\.endpoints\.web\.exposure\.include\s*[=:]\s*(.+)/.exec(text(dir, f)) ?? /include:\s*["']?\*["']?/.exec(text(dir, f));
    if (m && (m[0].includes("*") || m[1].split(",").some((x) => !["health", "info"].includes(x.trim())))) v("actuator-exposed", f, "Expose only the health (and info) actuator endpoints");
  }
}

export function readiness(f) {
  need(f, "repo", "profile");
  const dir = f.repo;
  const files = walk(dir);
  const violations = [];
  const v = (rule, file, message) => {
    if (!violations.some((x) => x.rule === rule && x.file === file)) violations.push({ rule, file, message });
  };
  dockerfile(dir, v);
  k8s(dir, files, v);
  const ci = [".gitlab-ci.yml", ...files.filter((p) => /^\.github\/workflows\/.+\.ya?ml$/.test(p))].filter((p) => files.includes(p)).map((p) => text(dir, p)).join("\n");
  if (!ci) v("ci-missing", ".github/workflows/", "Add a CI pipeline");
  else for (const [re, what] of [[/gitleaks|trufflehog/i, "secret scanning"], [/semgrep|codeql/i, "SAST"], [/syft|cyclonedx|sbom/i, "an SBOM"], [/cosign sign/i, "image signing"]]) if (!re.test(ci)) v("ci-missing", "ci", `CI lacks ${what}`);
  if (![("renovate.json"), "renovate.json5", ".renovaterc", ".renovaterc.json", ".github/renovate.json"].some((p) => files.includes(p))) v("renovate-missing", "renovate.json", "Add a Renovate configuration");
  if (!files.includes("RUNBOOK.md")) v("runbook-missing", "RUNBOOK.md", "Add RUNBOOK.md (deploy, roll back, rotate secrets, urgent patch)");
  const names = deps(dir, files);
  if (names.some((n) => matchList(RULES.authSdks, n))) v("third-party-auth", "dependencies", "Replace the third-party login SDK with Entra ID (OIDC)");
  if (names.some((n) => matchList(RULES.dbDrivers, n))) v("non-postgres-driver", "dependencies", "Use the platform Postgres; remove other database drivers");
  if (f.profile === "java-spring") java(dir, files, v);
  return { ok: violations.length === 0, violations };
}
