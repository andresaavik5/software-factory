// ARCH-4: the install-phase registry proxy runs from one fixed, digest-pinned Node image
// (images.proxy), whatever the profile. The Java profile image has no Node, so using it would fail.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const LOCK = JSON.parse(readFileSync(join(ROOT, "vaiva.lock.json"), "utf8"));

function stubRuntime() {
  const dir = mkdtempSync(join(tmpdir(), "rt-"));
  const log = join(dir, "calls.jsonl");
  const bin = join(dir, "podman");
  writeFileSync(
    bin,
    `#!/bin/sh\nif [ "$1" = info ]; then echo '{"host":{"security":{"rootless":true}}}'; exit 0; fi\nnode -e 'require("fs").appendFileSync(process.argv[1], JSON.stringify(process.argv.slice(2))+"\\n")' "${log}" "$@"\nexit 0\n`,
  );
  chmodSync(bin, 0o755);
  return { bin, calls: () => readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) };
}

test("the lock pins a proxy image by digest, separate from the profile images", () => {
  assert.match(LOCK.images.proxy ?? "", /@sha256:[0-9a-f]{64}$/);
  assert.notEqual(LOCK.images.proxy, LOCK.images.typescript);
  assert.notEqual(LOCK.images.proxy, LOCK.images["java-spring"]);
});

for (const [profile, files] of [
  ["typescript", { "package.json": "{}" }],
  ["java-spring", { "pom.xml": "<project/>" }],
]) {
  test(`${profile}: the proxy container uses images.proxy with the Node entrypoint; the install run uses the profile image`, () => {
    const repo = mkdtempSync(join(tmpdir(), "repo-"));
    for (const [f, c] of Object.entries(files)) writeFileSync(join(repo, f), c);
    const rt = stubRuntime();
    const r = spawnSync(process.execPath, [join(ROOT, "bin/vaiva"), "sandbox", "--repo", repo, "--phase", "install", "--", "true"], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: repo, VAIVA_CONTAINER_RUNTIME: rt.bin },
    });
    assert.equal(r.status, 0, r.stderr);
    const calls = rt.calls();
    const create = calls.find((c) => c[0] === "create");
    assert.ok(create, "proxy container created");
    const i = create.indexOf(LOCK.images.proxy);
    assert.ok(i > 0, `proxy image ${LOCK.images.proxy} in ${create.join(" ")}`);
    assert.ok(create.includes("--entrypoint=/nodejs/bin/node"));
    assert.deepEqual(create.slice(i + 1), ["/proxy/registry-proxy.mjs"]);
    assert.ok(!create.includes(LOCK.images[profile]), "never the profile image");
    const run = calls.find((c) => c[0] === "run");
    assert.ok(run.includes(LOCK.images[profile]), "the install itself runs in the profile image");
  });
}
