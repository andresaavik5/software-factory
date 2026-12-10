// Repository code runs only here: a rootless container from a digest-pinned lock image with no
// network (except the install phase), no capabilities, a read-only root and no credentials
// (SEC-004, A-38, CONTRACT section 21).
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { rootless, runtime } from "./doctor.mjs";
import { UserError } from "./util.mjs";
import { lock } from "./version.mjs";

export function profileOf(repo) {
  return existsSync(join(repo, "pom.xml")) || existsSync(join(repo, "build.gradle")) ? "java-spring" : "typescript";
}

let checkedRootless = false;
/** Run `cmd` in the sandbox; returns the exit code. */
export function sandbox(repo, cmd, { phase = "run", profile, quiet = false } = {}) {
  if (!cmd.length) throw new UserError("nothing to run: give the command after --");
  if (!checkedRootless) {
    if (!rootless()) throw new UserError(`the container runtime ${runtime()} is not rootless; refusing to run repository code`);
    checkedRootless = true;
  }
  const image = lock().images?.[profile ?? profileOf(repo)];
  if (!/@sha256:[0-9a-f]{64}$/.test(image ?? "")) throw new UserError("no digest-pinned image in vaiva.lock.json for this profile");
  const install = phase === "install";
  const args = [
    "run", "--rm", "--read-only", "--cap-drop=all", "--security-opt=no-new-privileges",
    "--memory=2g", "--cpus=2", "--pids-limit=512", "--timeout=900",
    `--network=${install ? "slirp4netns" : "none"}`,
    ...(install ? ["--label=vaiva.phase=install"] : []),
    "--tmpfs", "/tmp", "-v", `${resolve(repo)}:/work`, "-w", "/work",
    image, ...cmd,
  ];
    // The runtime itself runs on the host with the caller's environment; nothing is forwarded into the
  // container (no -e, no --env-host, no --env-file).
  const r = spawnSync(runtime(), args, { stdio: quiet ? "ignore" : "inherit" });
  return r.status ?? 1;
}

/** The command that runs one test file for the profile. */
export function testCommand(profile, test) {
  return profile === "java-spring" ? ["./mvnw", "-B", "-o", "-q", `-Dtest=${test.replace(/^.*\/|\.java$/g, "")}`, "test"] : ["node", "--test", test];
}
