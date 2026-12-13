// terk-claude-plugin iteration 8 (requirements v4, ADR-F-006): the domain logic behind native Windows support that
// is not in the hooks: the build's Windows-safety check, the platform-aware Desktop check gate, and the path
// conversions of the Node tools.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { BASH_FIRST, windowsProblems } from "../../tools/build-plugin/build.mjs";
import { desktopCheckProblem, parsePlatforms, publishedPlatforms } from "../../tools/build-plugin/release.mjs";
import { bashPath, fromPosixPath } from "../../tools/workspace.mjs";

const tmp = (p) => realpathSync(mkdtempSync(join(tmpdir(), `${p}-`)));

describe("FR-010 AC-4: windowsProblems names each file that would break on Windows", () => {
  test("a clean tree has no problems", () => {
    assert.deepEqual(windowsProblems(["commands/factory-new.md", ".claude/hooks/guard.sh", "scripts/preflight.sh"]), []);
  });
  for (const [label, files, name] of [
    ["reserved file name", ["standards/aux.md"], "aux.md"],
    ["reserved name in any case, as a folder", ["standards/COM1/readme.md"], "COM1"],
    ["lpt9 without an extension", ["standards/lpt9"], "lpt9"],
    ["character Windows refuses", ["standards/what?.md"], "what?.md"],
    ["colon", ["standards/a:b.md"], "a:b.md"],
    ["trailing dot", ["standards/draft."], "draft."],
    ["trailing space", ["standards/draft "], "draft "],
    ["case-only twins", ["standards/A.md", "standards/a.md"], "a.md"],
    ["path over 100 characters", [`standards/${"x".repeat(95)}.md`], "x".repeat(95)],
  ]) {
    test(label, () => {
      const p = windowsProblems(files);
      assert.equal(p.length, 1, p.join("\n"));
      assert.ok(p[0].includes(name), p[0]);
    });
  }
  test("com10 and console.md are ordinary names", () => {
    assert.deepEqual(windowsProblems(["standards/com10.md", "standards/console.md", "standards/nullable.md"]), []);
  });
  test("CR and links are reported through the callbacks", () => {
    const p = windowsProblems(["a.md", "b.md"], { hasCr: (f) => f === "a.md", isLink: (f) => f === "b.md" });
    assert.equal(p.length, 2);
    assert.match(p.join("\n"), /a\.md: a text file with a CR/);
    assert.match(p.join("\n"), /b\.md: a symbolic link/);
  });
});

describe("FR-009 AC-2: hook commands start bash", () => {
  test("BASH_FIRST accepts bash, a quoted path to bash.exe, and refuses a direct script", () => {
    assert.match('bash "${CLAUDE_PLUGIN_ROOT}/.claude/hooks/guard.sh"', BASH_FIRST);
    assert.match('"C:\\Program Files\\Git\\bin\\bash.exe" "${CLAUDE_PLUGIN_ROOT}/x.sh"', BASH_FIRST);
    assert.doesNotMatch('"${CLAUDE_PLUGIN_ROOT}/.claude/hooks/guard.sh"', BASH_FIRST);
    assert.doesNotMatch("bashful x", BASH_FIRST);
  });
});

describe("FR-009 AC-3 and AC-5: Desktop check records per platform", () => {
  const repo = (records) => {
    const root = tmp("sf8-repo");
    const dir = join(root, "tools/build-plugin/desktop-checks");
    mkdirSync(dir, { recursive: true });
    for (const [f, rec] of Object.entries(records)) writeFileSync(join(dir, f), JSON.stringify(rec));
    return root;
  };
  const passed = (v, extra = {}) => ({ claudeCode: v, result: "passed", decision: "ABCDEF12", date: "2026-12-13", ...extra });

  test("a record without a platform is a macOS record; a Windows record does not count for macOS", () => {
    assert.equal(desktopCheckProblem(repo({ "claude-code-2.2.0.json": passed("2.2.0") }), "2.2.5", "macos"), null);
    const p = desktopCheckProblem(repo({ "claude-code-2.2.0.json": passed("2.2.0", { platform: "windows" }) }), "2.2.5", "macos");
    assert.match(p, /macOS/);
  });
  test("a Windows record may sit beside a macOS record as claude-code-<v>.windows.json", () => {
    const root = repo({ "claude-code-2.2.0.json": passed("2.2.0"), "claude-code-2.2.0.windows.json": passed("2.2.0", { platform: "windows" }) });
    assert.equal(desktopCheckProblem(root, "2.2.1", "windows"), null);
    assert.equal(desktopCheckProblem(root, "2.2.1", "macos"), null);
  });
  test("a failed Windows record, one without a decision, or one for another line does not count", () => {
    for (const rec of [passed("2.2.0", { platform: "windows", result: "failed" }), passed("2.2.0", { platform: "windows", decision: "" }), passed("2.3.0", { platform: "windows" })]) {
      const root = repo({ [`claude-code-${rec.claudeCode}.windows.json`]: rec });
      assert.match(desktopCheckProblem(root, "2.2.0", "windows"), /Windows/);
    }
  });
  test("platform lists are read from scripts/platforms", () => {
    assert.deepEqual(parsePlatforms("macos\nlinux\r\nwindows\n"), ["macos", "linux", "windows"]);
    const files = { ".claude-plugin/marketplace.json": JSON.stringify({ plugins: [{ name: "software-factory", source: "./software-factory" }] }), "software-factory/scripts/platforms": "macos linux windows\n" };
    assert.deepEqual(publishedPlatforms((f) => files[f] ?? ""), ["macos", "linux", "windows"]);
    assert.deepEqual(publishedPlatforms(() => ""), []);
  });
});

describe("FR-015 AC-6: paths between Git Bash and Node on Windows", () => {
  test("fromPosixPath turns /c/Users/… into C:\\Users\\… on Windows only", () => {
    assert.equal(fromPosixPath("/c/Users/a/ws", "win32"), "C:\\Users\\a\\ws");
    assert.equal(fromPosixPath("/d", "win32"), "D:\\");
    assert.equal(fromPosixPath("C:\\Users\\a", "win32"), "C:\\Users\\a");
    assert.equal(fromPosixPath("/cache/x", "win32"), "/cache/x");
    assert.equal(fromPosixPath("/c/Users/a", "darwin"), "/c/Users/a");
    assert.equal(fromPosixPath(undefined, "win32"), undefined);
  });
  test("bashPath gives forward slashes on Windows only", () => {
    assert.equal(bashPath("C:\\Users\\a\\x.sh", "win32"), "C:/Users/a/x.sh");
    assert.equal(bashPath("/Users/a/x.sh", "darwin"), "/Users/a/x.sh");
  });
});
