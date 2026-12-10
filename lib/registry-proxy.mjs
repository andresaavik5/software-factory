// Registry-allowlisting HTTPS proxy for the dependency-install phase (SEC-004 "egress only to the
// stack's package registries", review SEC-F-3). Node standard library only. It runs in its own
// container (see lib/sandbox.mjs): the install container sits on an internal network whose only way
// out is this proxy. Only CONNECT to an allowlisted registry host on port 443 is relayed, and only
// when every resolved address is public (no loopback, RFC1918, CGNAT, link-local or ULA).
import { lookup } from "node:dns/promises";
import { createServer } from "node:http";
import { isIPv4, isIPv6, connect as tcp } from "node:net";

/** Registries per profile; the lock file may override with `registries`. */
export const DEFAULT_REGISTRIES = ["registry.npmjs.org", "repo.maven.apache.org", "repo1.maven.org", "plugins.gradle.org", "services.gradle.org"];

export function isPrivateAddress(ip) {
  if (isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  if (isIPv6(ip)) {
    const x = ip.toLowerCase();
    if (x === "::" || x === "::1") return true;
    if (x.startsWith("::ffff:")) return isPrivateAddress(x.slice(7));
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(x);
  }
  return true;
}

/** Decide a CONNECT target "host:port": returns { host, port } or a refusal reason string. */
export function parseTarget(target, allow) {
  const m = /^([a-z0-9.-]{1,253}):(\d{1,5})$/i.exec(String(target ?? ""));
  if (!m) return "malformed target";
  const host = m[1].toLowerCase().replace(/\.$/, "");
  const port = Number(m[2]);
  if (port !== 443) return "only port 443";
  if (!allow.includes(host)) return `host ${host} is not an allowed registry`;
  return { host, port };
}

export function startProxy({ port = 3128, allow = DEFAULT_REGISTRIES, resolve = lookup, log = (l) => process.stdout.write(`${l}\n`) } = {}) {
  const server = createServer((req, res) => {
    log(JSON.stringify({ event: "proxy_refused", reason: "plain HTTP is not relayed", target: String(req.url).slice(0, 200) }));
    res.writeHead(403).end("only HTTPS CONNECT to allowed registries\n");
  });
  server.on("connect", async (req, client, head) => {
    const t = parseTarget(req.url, allow);
    const refuse = (reason) => {
      log(JSON.stringify({ event: "proxy_refused", reason, target: String(req.url).slice(0, 200) }));
      client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    };
    if (typeof t === "string") return refuse(t);
    let addrs;
    try {
      addrs = await resolve(t.host, { all: true });
    } catch {
      return refuse("name does not resolve");
    }
    if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) return refuse("resolves to a non-public address");
    const upstream = tcp({ host: addrs[0].address, port: t.port }, () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head?.length) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.setTimeout(120_000, () => upstream.destroy());
    upstream.on("error", () => client.destroy());
    client.on("error", () => upstream.destroy());
  });
  server.listen(port, "0.0.0.0");
  return server;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const allow = (process.env.VAIVA_PROXY_ALLOW ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  startProxy({ allow: allow.length ? allow : DEFAULT_REGISTRIES });
}
