// terk-claude-plugin iteration 10 (human decision 70ACF026, ADR-F-007): CI installs the static scanners one way,
// tools/ci/install-pinned-scanner.sh, from the versions and SHA-256 hashes pinned in scanners.json. PR #15's checks job
// was SCAN INCOMPLETE because `go install` builds of gitleaks and trivy report no version.
// The network is faked: curl serves local archives, uname picks the platform, python3 makes a fake venv.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT = join(ROOT, "tools/ci/install-pinned-scanner.sh");
const TEMPLATE_COPY = join(ROOT, "templates/project/.github/security-scan/install-pinned-scanner.sh");
const SCANNERS_SH = join(ROOT, "tools/build-plugin/plugin/scripts/scanners.sh");
const tmp = (p) => realpathSync(mkdtempSync(join(tmpdir(), `sf-${p}-`)));
const sha256 = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");

/** A release archive holding one fake scanner program that reports `reports`. */
function archive(tool, asset, reports) {
  const src = tmp("arc-src");
  const arg = tool === "gitleaks" ? "version" : "--version";
  writeFileSync(join(src, tool), `#!/bin/sh\n[ "$1" = "${arg}" ] && echo "${tool} version ${reports}"\n`, { mode: 0o755 });
  const out = join(tmp("arc"), asset);
  execFileSync("tar", ["-czf", out, "-C", src, tool]);
  return out;
}

/** A fake machine: uname, curl (serves only the given archives, logs each URL) and python3 (a fake venv). */
function machine({ s = "Linux", m = "x86_64", archives = {} } = {}) {
  const bin = tmp("bin");
  const log = join(tmp("log"), "curl.log");
  writeFileSync(join(bin, "uname"), `#!/bin/sh\ncase "$1" in -s) echo ${s} ;; -m) echo ${m} ;; esac\n`, { mode: 0o755 });
  const table = Object.entries(archives).map(([url, file]) => `    "${url}") cp "${file}" "$out" ;;`).join("\n");
  writeFileSync(join(bin, "curl"), `#!/bin/sh
out=""; url=""; prev=""
for a in "$@"; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; url="$a"; done
echo "$*" >>"${log}"
case "$url" in
${table}
    *) exit 22 ;;
esac
`, { mode: 0o755 });
  // python3 -m venv <dir> makes <dir>/bin/python; that python's "-m pip install ... semgrep==X" makes bin/semgrep.
  writeFileSync(join(bin, "python3"), `#!/bin/sh
[ "$1 $2" = "-m venv" ] || exit 2
mkdir -p "$3/bin"
cat >"$3/bin/python" <<'PY'
#!/bin/sh
d="$(cd "$(dirname "$0")" && pwd)"
for a in "$@"; do case "$a" in semgrep==*) v="\${a#semgrep==}" ;; esac; done
[ -n "\${FAKE_PIP_FAIL:-}" ] && exit 1
printf '#!/bin/sh\\necho "%s"\\n' "\${FAKE_SEMGREP_REPORTS:-$v}" >"$d/semgrep"; chmod 755 "$d/semgrep"
PY
chmod 755 "$3/bin/python"
`, { mode: 0o755 });
  return { bin, log };
}

/** A scanners.json with the given pins and hashes. */
function pins(scanners) {
  const f = join(tmp("pins"), "scanners.json");
  writeFileSync(f, JSON.stringify({ version: 1, scanners }));
  return f;
}

function install(mach, pinsFile, out, tools, env = {}) {
  const node = dirname(process.execPath);
  const r = spawnSync("bash", [SCRIPT, pinsFile, out, ...tools], {
    encoding: "utf8",
    env: { PATH: `${mach.bin}:${node}:/usr/bin:/bin`, HOME: tmp("home"), TMPDIR: tmp("t"), ...env },
  });
  return { status: r.status, text: r.stdout + r.stderr };
}

const GL = "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz";
const TV = "https://github.com/aquasecurity/trivy/releases/download/v0.77.0/trivy_0.77.0_Linux-64bit.tar.gz";

describe("install-pinned-scanner.sh: gitleaks and trivy from the release archive, SHA-256 checked (SEC-009)", () => {
  test("installs exactly the pinned versions into the bin folder, over HTTPS only", () => {
    const g = archive("gitleaks", "gitleaks_8.30.1_linux_x64.tar.gz", "8.30.1");
    const t = archive("trivy", "trivy_0.77.0_Linux-64bit.tar.gz", "0.77.0");
    const mach = machine({ archives: { [GL]: g, [TV]: t } });
    const p = pins({ gitleaks: { version: "8.30.1", sha256: { "linux-x64": sha256(g) } }, trivy: { version: "0.77.0", sha256: { "linux-x64": sha256(t).toUpperCase() } } });
    const out = join(tmp("out"), "scanners");
    const r = install(mach, p, out, ["gitleaks", "trivy"]);
    assert.equal(r.status, 0, r.text);
    assert.deepEqual(readdirSync(out).sort(), ["gitleaks", "trivy"]);
    assert.match(execFileSync(join(out, "gitleaks"), ["version"], { encoding: "utf8" }), /8\.30\.1/);
    assert.match(execFileSync(join(out, "trivy"), ["--version"], { encoding: "utf8" }), /0\.77\.0/);
    for (const line of readFileSync(mach.log, "utf8").trim().split("\n")) assert.match(line, /--proto =https --tlsv1\.2 .*https:\/\/github\.com\//);
  });

  test("a SHA-256 mismatch installs nothing and says so", () => {
    const g = archive("gitleaks", "gitleaks_8.30.1_linux_x64.tar.gz", "8.30.1");
    const mach = machine({ archives: { [GL]: g } });
    const out = join(tmp("out"), "scanners");
    const r = install(mach, pins({ gitleaks: { version: "8.30.1", sha256: { "linux-x64": "0".repeat(64) } } }), out, ["gitleaks"]);
    assert.notEqual(r.status, 0);
    assert.match(r.text, /::error::SHA-256 of gitleaks_8\.30\.1_linux_x64\.tar\.gz is [0-9a-f]{64}, but scanners\.json pins 0{64}/);
    assert.deepEqual(existsSync(out) ? readdirSync(out) : [], []);
  });

  test("no pinned hash for this platform (linux-arm64 has none) installs nothing and downloads nothing", () => {
    const mach = machine({ m: "aarch64" });
    const out = join(tmp("out"), "scanners");
    const r = install(mach, pins({ trivy: { version: "0.77.0", sha256: { "linux-x64": "a".repeat(64) } } }), out, ["trivy"]);
    assert.notEqual(r.status, 0);
    assert.match(r.text, /no SHA-256 for trivy 0\.77\.0 on linux-arm64/);
    assert.ok(!existsSync(mach.log), "no download was started");
  });

  test("an archive whose program reports another version installs nothing", () => {
    const g = archive("gitleaks", "gitleaks_8.30.1_linux_x64.tar.gz", "8.29.0");
    const mach = machine({ archives: { [GL]: g } });
    const out = join(tmp("out"), "scanners");
    const r = install(mach, pins({ gitleaks: { version: "8.30.1", sha256: { "linux-x64": sha256(g) } } }), out, ["gitleaks"]);
    assert.notEqual(r.status, 0);
    assert.match(r.text, /does not report version 8\.30\.1/);
    assert.deepEqual(readdirSync(out), []);
  });

  test("a version that is not x.y.z, an unknown tool or no tool at all is refused", () => {
    const mach = machine();
    const out = join(tmp("out"), "scanners");
    assert.match(install(mach, pins({ gitleaks: { version: "latest" } }), out, ["gitleaks"]).text, /pins no version for 'gitleaks'/);
    assert.match(install(mach, pins({ syft: { version: "1.0.0" } }), out, ["syft"]).text, /not 'syft'/);
    assert.notEqual(install(mach, pins({}), out, []).status, 0);
  });

  test("macOS on Apple silicon fetches the darwin arm64 archive", () => {
    const url = "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_darwin_arm64.tar.gz";
    const g = archive("gitleaks", "gitleaks_8.30.1_darwin_arm64.tar.gz", "8.30.1");
    const mach = machine({ s: "Darwin", m: "arm64", archives: { [url]: g } });
    const out = join(tmp("out"), "b");
    const r = install(mach, pins({ gitleaks: { version: "8.30.1", sha256: { "darwin-arm64": sha256(g) } } }), out, ["gitleaks"]);
    assert.equal(r.status, 0, r.text);
    assert.match(r.text, /gitleaks 8\.30\.1 installed .*darwin-arm64/);
  });
});

describe("install-pinned-scanner.sh: semgrep in a private venv (A-32)", () => {
  test("pip installs the pinned semgrep; only semgrep reaches the bin folder", () => {
    const mach = machine();
    const out = join(tmp("out"), "scanners");
    const r = install(mach, pins({ semgrep: { version: "1.188.0" } }), out, ["semgrep"]);
    assert.equal(r.status, 0, r.text);
    assert.deepEqual(readdirSync(out).sort(), [".semgrep-venv", "semgrep"]);
    assert.ok(lstatSync(join(out, "semgrep")).isSymbolicLink());
    assert.equal(execFileSync(join(out, "semgrep"), ["--version"], { encoding: "utf8" }).trim(), "1.188.0");
  });

  test("a failed pip install or another version leaves no semgrep and no venv", () => {
    for (const env of [{ FAKE_PIP_FAIL: "1" }, { FAKE_SEMGREP_REPORTS: "1.100.0" }]) {
      const out = join(tmp("out"), "scanners");
      const r = install(machine(), pins({ semgrep: { version: "1.188.0" } }), out, ["semgrep"], env);
      assert.notEqual(r.status, 0, JSON.stringify(env));
      assert.deepEqual(readdirSync(out), [], JSON.stringify(env));
    }
  });
});

describe("one way to install the scanners in CI (iteration 10)", () => {
  test("the project template carries an unchanged copy of the installer", () => {
    assert.equal(readFileSync(TEMPLATE_COPY, "utf8"), readFileSync(SCRIPT, "utf8"));
  });

  test("the installer's release archive names are the plugin's (scripts/scanners.sh) for every platform", () => {
    const body = readFileSync(SCRIPT, "utf8");
    for (const key of ["darwin-arm64", "darwin-x64", "windows-x64", "linux-arm64", "linux-x64"]) {
      for (const tool of ["gitleaks", "trivy"]) {
        const plugin = execFileSync("bash", ["-c", `. "$1"; sf_asset "$2" 1.2.3 "$3"`, "_", SCANNERS_SH, tool, key], { encoding: "utf8" }).trim();
        const line = body.split("\n").find((l) => l.trim().startsWith(`${tool}:${key})`));
        assert.ok(line, `${tool}:${key} is in the installer`);
        assert.equal(line.match(/echo "([^"]+)"/)[1].replace("${2}", "1.2.3"), plugin, `${tool} ${key}`);
      }
    }
  });

  test("no CI workflow installs a scanner with go install, pipx or a pin of its own; each install uses the shared installer", () => {
    for (const f of [".github/workflows/ci.yml", "templates/project/.github/workflows/ci.yml"]) {
      const ci = readFileSync(join(ROOT, f), "utf8");
      assert.doesNotMatch(ci, /go install[^\n]*(gitleaks|trivy|semgrep)/, `${f}: no go install of a scanner`);
      assert.doesNotMatch(ci, /pipx install/, `${f}: no pipx`);
      assert.doesNotMatch(ci, /zricethezav/, `${f}: no gitleaks Go module`);
    }
    const ci = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
    const heads = [...ci.matchAll(/^ {2}([\w-]+):\s*$/gm)];
    const job = (id) => {
      const i = heads.findIndex((m) => m[1] === id);
      return ci.slice(heads[i].index, heads[i + 1]?.index ?? ci.length);
    };
    assert.match(job("checks"), /install-pinned-scanner\.sh tools\/security-scan\/scanners\.json "\$RUNNER_TEMP\/scanners" semgrep gitleaks trivy/);
    const checks = job("checks");
    assert.ok(checks.indexOf("install-pinned-scanner.sh") < checks.indexOf("tools/build-plugin/build.mjs"), "the build's gitleaks is installed first");
    assert.ok(checks.indexOf("install-pinned-scanner.sh") < checks.indexOf("tools/security-scan/scan.mjs ."), "the scan runs after the install");
    for (const id of ["scanner-install-macos", "windows"]) assert.match(job(id), /install-pinned-scanner\.sh factory\/tools\/security-scan\/scanners\.json "\$t\/build-gitleaks" gitleaks/, id);
    assert.match(job("plugin-release"), /install-pinned-scanner\.sh tools\/security-scan\/scanners\.json "\$RUNNER_TEMP\/scanners" gitleaks/);
    for (const id of ["checks", "scanner-install-macos", "windows"]) assert.doesNotMatch(job(id), /setup-go/, `${id} needs no Go any more`);
    const tpl = readFileSync(join(ROOT, "templates/project/.github/workflows/ci.yml"), "utf8");
    assert.match(tpl, /install-pinned-scanner\.sh \.github\/security-scan\/scanners\.json "\$RUNNER_TEMP\/scanners" semgrep gitleaks trivy/);
    assert.equal((tpl.match(/install-pinned-scanner\.sh \.github\/security-scan\/scanners\.json "\$RUNNER_TEMP\/scanners" trivy/g) ?? []).length, 2, "both image scans");
  });
});
