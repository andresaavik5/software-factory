// Existing-artefact tools: inventory, baseline runs, hollow-test checks and lock verification
// (FR-029, FR-031, FR-009 AC-2). Tests run only through the sandbox.
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { profileOf, sandbox, testCommand } from "../sandbox.mjs";
import { git, need, sha256, text, tryGit, UserError, walk } from "../util.mjs";

export const TYPES = ["unit-test", "integration-test", "e2e-test", "bdd-feature", "acceptance-criteria", "api-spec", "ci-check", "test-data"];

function typeOf(f, content) {
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- f is a repository file path (length bounded by PATH_MAX), not request input; no nested or overlapping quantifiers
  if (/(^|\/)(\.github\/workflows\/.+\.ya?ml|\.gitlab-ci\.yml|Jenkinsfile|biome\.jsonc?|\.eslintrc(\.\w+)?|eslint\.config\.\w+|\.prettierrc(\.\w+)?|checkstyle\.xml|sonar-project\.properties|\.pre-commit-config\.yaml)$/.test(f)) return "ci-check";
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- f is a repository file path (length bounded by PATH_MAX), not request input; no nested or overlapping quantifiers
  if (/(^|\/)(openapi|swagger)(\.[\w-]+)?\.(ya?ml|json)$|\.openapi\.(ya?ml|json)$/.test(f)) return "api-spec";
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- f is a repository file path (length bounded by PATH_MAX), not request input; no nested or overlapping quantifiers
  if (/\.feature$/.test(f)) return "bdd-feature";
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- f is a repository file path (length bounded by PATH_MAX), not request input; no nested or overlapping quantifiers
  if (/(^|\/)(fixtures|__fixtures__|testdata|test-data|seeds)\/|^src\/test\/resources\//.test(f)) return "test-data";
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- linear regexes over a file path and the file text (no nested or overlapping quantifiers); not request input
  if (/(^|\/)(e2e|cypress|playwright)\//.test(f) || /from ['"]@playwright\/test['"]|cy\.visit\(/.test(content)) return /\.(m?[jt]sx?)$/.test(f) ? "e2e-test" : null;
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- f is a repository file path (length bounded by PATH_MAX), not request input; no nested or overlapping quantifiers
  if (/(^|\/)(integration|it)\/|\.(it|int|integration)\.(test|spec)\.|IT\.java$/.test(f)) return "integration-test";
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- f is a repository file path (length bounded by PATH_MAX), not request input; no nested or overlapping quantifiers
  if (/\.(test|spec)\.(m?[jt]sx?|cjs)$|Test\.java$|(^|\/)test_[\w]+\.py$/.test(f)) return "unit-test";
  return null;
}

export function inventory(f) {
  need(f, "repo");
  const dir = f.repo;
  const sha = tryGit(dir, ["rev-parse", "HEAD"]);
  const artefacts = [];
  for (const p of walk(dir)) {
    const c = text(dir, p);
    const t = typeOf(p, c);
    if (t) artefacts.push({ path: p, type: t, commitSha: sha });
    else if (/\.md$/i.test(p) && (/^#+\s*acceptance criteria/im.test(c) || /\bGiven\b.+\bWhen\b.+\bThen\b/.test(c))) artefacts.push({ path: p, type: "acceptance-criteria", commitSha: sha });
  }
  return { artefacts, noneFound: TYPES.filter((t) => !artefacts.some((a) => a.type === t)) };
}

const runTest = (dir, test, profile) => (sandbox(dir, testCommand(profile, test), { quiet: true, profile }) === 0 ? "pass" : "fail");

export function baseline(f) {
  need(f, "repo", "test");
  if (!existsSync(join(f.repo, f.test))) return { runs: ["not-runnable", "not-runnable", "not-runnable"], result: "not-runnable", flaky: false };
  const profile = profileOf(f.repo);
  const runs = [0, 1, 2].map(() => runTest(f.repo, f.test, profile));
  const flaky = new Set(runs).size > 1;
  return { runs, result: flaky ? "flaky" : runs[0], flaky };
}

/** Assertions as [{ arg, matcher }] with balanced parentheses: expect(arg).matcher, assert*(args). */
function assertions(c) {
  const out = [];
  const re = /\b(expect|assert(?:\.\w+)?)\(/g;
  for (let m = re.exec(c); m; m = re.exec(c)) {
    let depth = 1;
    let i = re.lastIndex;
    for (; i < c.length && depth > 0; i++) depth += c[i] === "(" ? 1 : c[i] === ")" ? -1 : 0;
    const arg = c.slice(re.lastIndex, i - 1);
    const matcher = m[1] === "expect" ? (/^\s*(?:\.not)?\.(\w+)/.exec(c.slice(i))?.[1] ?? "") : m[1];
    out.push({ arg, matcher, kind: m[1] === "expect" ? "expect" : "assert" });
  }
  if (/\.should\./.test(c)) out.push({ arg: "", matcher: "should", kind: "should" });
  return out;
}

// True when s, after leading whitespace, starts with the identifier n as a whole word (the same test as
// /^\s*<n>\b/ for a \w+ name, without building a RegExp from file content).
function startsWithWord(s, n) {
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- /\w/ without quantifiers, tested on a single character
  const t = s.trimStart();
  return t.startsWith(n) && !/\w/.test(t.charAt(n.length));
}

export function hollowCheck(f) {
  need(f, "file");
  const c = readFileSync(f.file, "utf8");
  const reasons = [];
  if (/\b(test|it|describe)\.(skip|todo)\(|\bx(it|test|describe)\(/.test(c)) reasons.push("skipped");
  if (/\b(test|it|describe)\.only\(|\bf(it|describe)\(/.test(c)) reasons.push("focused");
  const asserts = assertions(c);
  if (!asserts.length) reasons.push("no-assertion");
  const LIT = /^\s*(true|false|null|undefined|-?\d+(\.\d+)?|'[^']*'|"[^"]*")\s*$/;
  if (asserts.length && asserts.every((a) => (a.kind === "expect" ? LIT.test(a.arg) : a.kind === "assert" && a.arg.split(",").every((x) => LIT.test(x))))) reasons.push("constant-assertion");
  if (/try\s*\{(?=[^{}]*(?:expect|assert))[^{}]*\}\s*catch\s*(\([^)]*\))?\s*\{\s*\}/.test(c)) reasons.push("swallowed-assertion");
  const mocks = [...c.matchAll(/(?:const|let|var)\s+(\w+)\s*=\s*(?:(?:jest|vi)\.fn|sinon\.stub)\(/g)].map((m) => m[1]);
  if (mocks.length && asserts.length && asserts.every((a) => mocks.some((n) => startsWithWord(a.arg, n)))) reasons.push("mock-only");
  if (asserts.length && asserts.every((a) => /^to(Match|MatchInline)Snapshot$/.test(a.matcher))) reasons.push("snapshot-only");
  return { hollow: reasons.length > 0, reasons };
}

export function nonHollow(f) {
  need(f, "repo", "test", "patch");
  const profile = profileOf(f.repo);
  const copy = (label) => {
    const d = join(mkdtempSync(join(tmpdir(), `vaiva-nh-${label}-`)), "repo");
    cpSync(f.repo, d, { recursive: true });
    return d;
  };
  const a = copy("orig");
  const b = copy("patched");
  try {
    const original = runTest(a, f.test, profile);
    try {
      git(b, ["apply", "--whitespace=nowarn", f.patch]);
    } catch {
      throw new UserError("the fault patch does not apply");
    }
    const patched = runTest(b, f.test, profile);
    return { original, patched, nonHollow: original === "pass" && patched === "fail" };
  } finally {
    rmSync(join(a, ".."), { recursive: true, force: true });
    rmSync(join(b, ".."), { recursive: true, force: true });
  }
}

export function verifyLock(f) {
  need(f, "repo", "lock");
  const changed = [];
  const missing = [];
  for (const line of readFileSync(f.lock, "utf8").split("\n").filter((l) => l.trim())) {
    const m = /^([0-9a-f]{64})\s+\*?(.+)$/.exec(line.trim());
    if (!m) continue;
    const p = join(f.repo, m[2]);
    if (!existsSync(p)) missing.push(m[2]);
    else if (sha256(readFileSync(p)) !== m[1]) changed.push(m[2]);
  }
  return { ok: changed.length === 0 && missing.length === 0, changed, missing };
}
