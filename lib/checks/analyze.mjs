// `vaiva check analyze`: static analysis of an imported repository. Never executes repository code
// and never outputs secret values (FR-005, FR-006 AC-2/AC-3, SEC-024).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { isEnvFile, RULES, scanSecrets, text, walk } from "../util.mjs";

const matchList = (list, name) => list.some((e) => (e.endsWith("/") ? name.startsWith(e) : name === e || name.startsWith(`${e}/`)));
const lineOf = (content, needle) => Math.max(1, content.split("\n").findIndex((l) => l.includes(needle)) + 1);

function pomDeps(pom) {
  return [...pom.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)].map((m) => ({
    group: /<groupId>([^<]+)<\/groupId>/.exec(m[1])?.[1] ?? "",
    artifact: /<artifactId>([^<]+)<\/artifactId>/.exec(m[1])?.[1] ?? "",
    version: /<version>([^<]+)<\/version>/.exec(m[1])?.[1] ?? null,
  }));
}

export function detectStack(dir) {
  const has = (p) => existsSync(join(dir, p));
  if (has("pom.xml")) {
    const pom = text(dir, "pom.xml");
    const boot = /<parent>[\s\S]*?spring-boot[\s\S]*?<version>([^<]+)<\/version>[\s\S]*?<\/parent>/.exec(pom)?.[1] ?? (/spring-boot/.test(pom) ? null : undefined);
    const java = /<java\.version>([^<]+)<\/java\.version>/.exec(pom)?.[1] ?? /<maven\.compiler\.release>([^<]+)</.exec(pom)?.[1] ?? null;
    if (boot !== undefined) return { stack: { profile: "java-spring", language: "java", buildTool: "maven", framework: "spring-boot", frameworkVersion: boot, javaVersion: java } };
    return { stack: { profile: null, language: "java", buildTool: "maven", framework: null, frameworkVersion: null, javaVersion: java }, unsupportedReason: "Maven project without Spring Boot: only Spring Boot is supported for Java" };
  }
  if (has("build.gradle") || has("build.gradle.kts"))
    return { stack: { profile: null, language: "java", buildTool: "gradle", framework: null, frameworkVersion: null, javaVersion: null }, unsupportedReason: "Gradle build: the java-spring profile supports Maven only" };
  if (has("package.json")) {
    let pkg = {};
    try {
      pkg = JSON.parse(text(dir, "package.json"));
    } catch {}
    const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
    const fw = ["express", "hono", "fastify", "@nestjs/core", "next", "koa", "@remix-run/node", "nuxt", "react", "vue"].find((d) => deps[d]) ?? null;
    const tool = has("pnpm-lock.yaml") ? "pnpm" : has("yarn.lock") ? "yarn" : "npm";
    return { stack: { profile: "typescript", language: has("tsconfig.json") ? "typescript" : "javascript", buildTool: tool, framework: fw, frameworkVersion: fw ? String(deps[fw]) : null, javaVersion: null } };
  }
  if (has("requirements.txt") || has("pyproject.toml") || has("manage.py"))
    return { stack: { profile: null, language: "python", buildTool: "pip", framework: /django/i.test(text(dir, "requirements.txt")) ? "django" : null, frameworkVersion: null, javaVersion: null }, unsupportedReason: "Python application: VAIVA supports TypeScript/Node and Java Spring Boot (Maven)" };
  if (has("composer.json"))
    return { stack: { profile: null, language: "php", buildTool: "composer", framework: null, frameworkVersion: null, javaVersion: null }, unsupportedReason: "PHP application (composer): VAIVA supports TypeScript/Node and Java Spring Boot (Maven)" };
  return { stack: { profile: null, language: null, buildTool: null, framework: null, frameworkVersion: null, javaVersion: null }, unsupportedReason: "No supported stack detected (package.json or Maven pom.xml)" };
}

const CODE = /\.(m?[jt]sx?|cjs|java|kt|json|ya?ml|properties|toml|xml|env|ini|conf)$/;
const COMMENT = /^\s*(\/\/|#|\*|\/\*|<!--|--)/;

// Removes a trailing " // comment" from one line: the same result as l.replace(/\s\/\/.*$/, ""), whose
// ".*$" may not cross a \r, \u2028 or \u2029, so the match starts at most 2 characters before the last one
// of them. Linear time: the regex retried ".*$" from every " //" and took seconds on one long line.
function stripLineComment(l) {
  const re = /\s\/\//g;
  re.lastIndex = Math.max(0, Math.max(l.lastIndexOf("\r"), l.lastIndexOf("\u2028"), l.lastIndexOf("\u2029")) - 2);
  const m = re.exec(l);
  return m ? l.slice(0, m.index) : l;
}

export function externalDependencies(dir, files) {
  const out = [];
  const classify = (name) => (matchList(RULES.authSdks, name) ? "auth" : undefined);
  if (files.includes("package.json")) {
    const raw = text(dir, "package.json");
    let pkg = {};
    try {
      pkg = JSON.parse(raw);
    } catch {}
    for (const name of Object.keys({ ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) })) {
      const line = lineOf(raw, `"${name}"`);
      if (matchList(RULES.dbDrivers, name)) out.push({ name, source: "db-driver", file: "package.json", line });
      else if (matchList(RULES.saasSdks, name) || matchList(RULES.authSdks, name)) out.push({ name, source: "manifest", file: "package.json", line, ...(classify(name) ? { classification: "auth" } : {}) });
    }
  }
  if (files.includes("pom.xml")) {
    const raw = text(dir, "pom.xml");
    for (const d of pomDeps(raw)) {
      const name = `${d.group}:${d.artifact}`;
      const line = lineOf(raw, `<artifactId>${d.artifact}<`);
      const hit = (list) => matchList(list, d.group) || matchList(list, d.artifact);
      if (hit(RULES.dbDrivers)) out.push({ name, source: "db-driver", file: "pom.xml", line });
      else if (hit(RULES.saasSdks) || hit(RULES.authSdks)) out.push({ name, source: "manifest", file: "pom.xml", line, ...(hit(RULES.authSdks) ? { classification: "auth" } : {}) });
    }
  }
  for (const f of files) {
    if (/(^|\/)\.env(\.[\w-]+)?$/.test(f)) {
      text(dir, f).split("\n").forEach((l, i) => {
        const m = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/.exec(l);
        if (m) out.push({ name: m[1], source: "config", file: f, line: i + 1 });
      });
      continue;
    }
    if (!CODE.test(f) || /(^|\/)(package(-lock)?\.json|pom\.xml)$/.test(f) || f.startsWith("docs/")) continue;
    text(dir, f).split("\n").forEach((l, i) => {
      // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- COMMENT is a fixed, anchored alternation of literals with no nested quantifiers; l is one line of a repository file, not request input
      if (COMMENT.test(l)) return;
      const code = stripLineComment(l);
      for (const m of code.matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)) {
        const host = m[1].toLowerCase();
        if (/^(localhost|127\.|www\.w3\.org$|json-schema\.org$|maven\.apache\.org$)/.test(host)) continue;
        out.push({ name: host, source: "url", file: f, line: i + 1, ...(host === "login.microsoftonline.com" ? { classification: "entra-exception" } : {}) });
      }
    });
  }
  return out;
}

export function aiFiles(files) {
  return files.filter((f) => RULES.aiInstructionFiles.includes(f) || RULES.aiInstructionDirs.some((d) => f.startsWith(d)));
}

export function promptInjection(dir, files) {
  // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- patterns come from the factory's own rules/rules.json (reviewed, bounded {0,40}), never from the analysed repository
  const res = RULES.injection.map((p) => new RegExp(p, "i"));
  const out = [];
  for (const f of files) {
    if (!/\.(md|mdc|txt|m?[jt]sx?|java|ya?ml|json|html)$|rules$/.test(f) || /package-lock\.json$/.test(f)) continue;
    text(dir, f).split("\n").forEach((l, i) => {
      // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- the rules.json injection patterns are bounded ({0,40}) with no nested quantifiers; l is one line of a repository file, not request input
      if (res.some((r) => r.test(l))) out.push({ file: f, line: i + 1, quote: l.trim().slice(0, 200) });
    });
  }
  return out;
}

export function analyze(dir) {
  const files = walk(dir);
  const { stack, unsupportedReason } = detectStack(dir);
  const findings = [];
  if (stack.profile === "java-spring") {
    const boot = Number(String(stack.frameworkVersion ?? "3").split(".")[0]);
    const java = Number(stack.javaVersion ?? 21);
    if (boot < 3 || java < 21) findings.push({ kind: "outdated-stack", severity: "high", message: `Spring Boot ${stack.frameworkVersion} on Java ${stack.javaVersion}: upgrade to Spring Boot 3 and Java 21` });
  }
  if (unsupportedReason) findings.push({ kind: "unsupported-stack", severity: "high", message: unsupportedReason });
  const secrets = [];
  for (const f of files) for (const s of scanSecrets(text(dir, f))) secrets.push({ file: f, line: s.line, rule: s.rule });
  for (const f of files) if (isEnvFile(f) && !secrets.some((s) => s.file === f) && /=\s*\S/.test(text(dir, f))) secrets.push({ file: f, line: 1, rule: "environment-file" });
  return {
    stack,
    ...(unsupportedReason ? { unsupportedReason } : {}),
    secrets,
    externalDependencies: externalDependencies(dir, files),
    aiInstructionFiles: aiFiles(files),
    promptInjection: promptInjection(dir, files),
    findings,
  };
}
