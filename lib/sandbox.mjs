// Repository code runs only here: a rootless container from a digest-pinned lock image with no
// network (except the install phase), no capabilities, a read-only root and no credentials
// (SEC-004, A-38, CONTRACT section 21).
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { DEFAULT_REGISTRIES } from "./registry-proxy.mjs";
import { rootless, runtime } from "./doctor.mjs";
import { ROOT, UserError } from "./util.mjs";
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
  const work = resolve(repo);
  // The container never gets a writable .git (SEC-F-1): it is mounted again read-only on top.
  const gitCover = existsSync(join(work, ".git")) ? ["-v", `${join(work, ".git")}:/work/.git:ro`] : [];
  const proxy = install ? startRegistryProxy() : null;
  const args = [
    "run", "--rm", "--read-only", "--cap-drop=all", "--security-opt=no-new-privileges",
    "--memory=2g", "--cpus=2", "--pids-limit=512", "--timeout=900",
    // Install: an internal network whose only way out is the registry-allowlisting proxy (SEC-F-3).
    `--network=${install ? INSTALL_NET : "none"}`,
    ...(install ? ["--label=vaiva.phase=install", ...proxyEnv(profile ?? profileOf(repo))] : []),
    "--tmpfs", "/tmp", "-v", `${work}:/work`, ...gitCover, "-w", "/work",
    image, ...cmd,
  ];
  // The runtime itself runs on the host with the caller's environment; nothing but the proxy
  // address is passed into the container (no --env-host, no --env-file, no credentials).
  try {
    const r = spawnSync(runtime(), args, { stdio: quiet ? "ignore" : "inherit" });
    return r.status ?? 1;
  } finally {
    if (proxy) spawnSync(runtime(), ["rm", "-f", proxy], { stdio: "ignore" });
  }
}

const INSTALL_NET = "vaiva-install";
const PROXY_ALIAS = "vaiva-registry-proxy";
const PROXY_URL = `http://${PROXY_ALIAS}:3128`;

function proxyEnv(profile) {
  const env = [`HTTP_PROXY=${PROXY_URL}`, `HTTPS_PROXY=${PROXY_URL}`, `http_proxy=${PROXY_URL}`, `https_proxy=${PROXY_URL}`, "NO_PROXY=", "no_proxy="];
  if (profile === "java-spring") env.push(`MAVEN_OPTS=-Dhttps.proxyHost=${PROXY_ALIAS} -Dhttps.proxyPort=3128`);
  return env.flatMap((e) => ["-e", e]);
}

/**
 * Create the internal install network (idempotent) and start the proxy container on the runtime's
 * default network, then attach it to the internal one. The proxy runs only the workbench's own
 * lib/registry-proxy.mjs (no repository code) in the distroless Node image `images.proxy`, never in the
 * profile image (the Java image has no Node). Returns the proxy container name.
 */
/** The proxy's own image and command: one fixed, digest-pinned Node image for every profile (ARCH-4). */
export function proxyContainer() {
  const image = lock().images?.proxy;
  if (!/@sha256:[0-9a-f]{64}$/.test(image ?? "")) throw new UserError("no digest-pinned proxy image (images.proxy) in vaiva.lock.json; install phase refused");
  return { image, entrypoint: "/nodejs/bin/node", args: ["/proxy/registry-proxy.mjs"] };
}

function startRegistryProxy() {
  const rt = runtime();
  const pc = proxyContainer();
  spawnSync(rt, ["network", "create", "--internal", INSTALL_NET], { stdio: "ignore" });
  const name = `${PROXY_ALIAS}-${process.pid}-${Date.now().toString(36)}`;
  const allow = (lock().registries ?? DEFAULT_REGISTRIES).join(",");
  const created = spawnSync(rt, [
    "create", "--rm", "--name", name, "--read-only", "--cap-drop=all", "--security-opt=no-new-privileges",
    "--memory=256m", "--cpus=1", "--pids-limit=64",
    "-e", `VAIVA_PROXY_ALLOW=${allow}`,
    "-v", `${join(ROOT, "lib", "registry-proxy.mjs")}:/proxy/registry-proxy.mjs:ro`,
    `--entrypoint=${pc.entrypoint}`, pc.image, ...pc.args,
  ], { stdio: "ignore" });
  if (created.status !== 0) throw new UserError("could not create the registry proxy container; install phase refused");
  const connected = spawnSync(rt, ["network", "connect", "--alias", PROXY_ALIAS, INSTALL_NET, name], { stdio: "ignore" });
  const started = connected.status === 0 && spawnSync(rt, ["start", name], { stdio: "ignore" }).status === 0;
  if (!started) {
    spawnSync(rt, ["rm", "-f", name], { stdio: "ignore" });
    throw new UserError("could not start the registry proxy; install phase refused");
  }
  return name;
}

/** The command that runs one test file for the profile. */
export function testCommand(profile, test) {
  return profile === "java-spring" ? ["./mvnw", "-B", "-o", "-q", `-Dtest=${test.replace(/^.*\/|\.java$/g, "")}`, "test"] : ["node", "--test", test];
}
