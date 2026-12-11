// Registry-allowlisting HTTPS proxy for the dependency-install phase (SEC-004 "egress only to the
// stack's package registries", review SEC-F-3). Node standard library only. It runs in its own
// container (see lib/sandbox.mjs): the install container sits on an internal network whose only way
// out is this proxy. Only CONNECT to an allowlisted registry host on port 443 is relayed, and only
// when every resolved address is public (no loopback, RFC1918, CGNAT, link-local or ULA) and the TLS
// ClientHello's SNI names that same host (no ECH).
import { lookup } from "node:dns/promises";
import { createServer } from "node:http";
import { isIPv4, isIPv6, connect as tcp } from "node:net";

/** Registries per profile; the lock file may override with `registries`. */
export const DEFAULT_REGISTRIES = ["registry.npmjs.org", "repo.maven.apache.org", "repo1.maven.org", "plugins.gradle.org", "services.gradle.org"];

/** The 8 16-bit groups of an IPv6 address (handles "::" and a dotted IPv4 tail), or null. */
export function expandV6(ip) {
  let x = String(ip).toLowerCase().split("%")[0];
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(x);
  if (v4) {
    if (!isIPv4(v4[1])) return null;
    const [a, b, c, d] = v4[1].split(".").map(Number);
    x = `${x.slice(0, -v4[1].length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = x.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const groups = [...head, ...Array(fill).fill("0"), ...tail].map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? Number.parseInt(g, 16) : Number.NaN));
  return groups.length === 8 && groups.every((g) => !Number.isNaN(g)) ? groups : null;
}

export function isPrivateAddress(ip) {
  if (isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  if (isIPv6(ip)) {
    const g = expandV6(ip);
    if (!g) return true;
    const v4of = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
    // Unspecified, loopback, IPv4-compatible (::a.b.c.d) and IPv4-mapped (::ffff:…, any notation, CODE-4).
    if (g.slice(0, 5).every((n) => n === 0) && (g[5] === 0 || g[5] === 0xffff)) return g[5] === 0 && g[6] === 0 && g[7] <= 1 ? true : isPrivateAddress(v4of(g[6], g[7]));
    // NAT64 (64:ff9b::/96) embeds an IPv4 address too.
    if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((n) => n === 0)) return isPrivateAddress(v4of(g[6], g[7]));
    return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xff00) === 0xff00;
  }
  return true;
}

/**
 * Parse the start of a TLS stream (SEC-F-3): returns { complete: false } until the first record is in,
 * then { sni, ech } or { error }. Only a ClientHello in one handshake record is accepted.
 */
export function parseClientHello(buf) {
  if (buf.length < 5) return { complete: false };
  if (buf[0] !== 0x16) return { error: "not a TLS handshake" };
  const recLen = buf.readUInt16BE(3);
  if (buf.length < 5 + recLen) return { complete: false };
  const b = buf.subarray(5, 5 + recLen);
  try {
    if (b[0] !== 0x01) return { error: "not a ClientHello" };
    const hsLen = (b[1] << 16) | (b[2] << 8) | b[3];
    if (hsLen + 4 > b.length) return { error: "ClientHello spans records" };
    let o = 4 + 2 + 32;
    o += 1 + b[o];
    o += 2 + b.readUInt16BE(o);
    o += 1 + b[o];
    const extEnd = o + 2 + b.readUInt16BE(o);
    o += 2;
    let sni = null;
    let ech = false;
    while (o + 4 <= extEnd) {
      const type = b.readUInt16BE(o);
      const len = b.readUInt16BE(o + 2);
      const d = b.subarray(o + 4, o + 4 + len);
      if (type === 0xfe0d) ech = true;
      if (type === 0x0000 && d.length >= 5 && d[2] === 0x00) sni = d.subarray(5, 5 + d.readUInt16BE(3)).toString("latin1").toLowerCase().replace(/\.$/, "");
      o += 4 + len;
    }
    return { sni, ech };
  } catch {
    return { error: "malformed ClientHello" };
  }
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

export function startProxy({ port = 3128, allow = DEFAULT_REGISTRIES, resolve = lookup, dial = tcp, log = (l) => process.stdout.write(`${l}\n`) } = {}) {
  const server = createServer((req, res) => {
    log(JSON.stringify({ event: "proxy_refused", reason: "plain HTTP is not relayed", target: String(req.url).slice(0, 200) }));
    res.writeHead(403).end("only HTTPS CONNECT to allowed registries\n");
  });
  server.on("connect", async (req, client, head) => {
    const t = parseTarget(req.url, allow);
    const refuse = (reason, established = false) => {
      log(JSON.stringify({ event: "proxy_refused", reason, target: String(req.url).slice(0, 200) }));
      if (established) client.destroy();
      else client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    };
    client.on("error", () => client.destroy());
    if (typeof t === "string") return refuse(t);
    let addrs;
    try {
      addrs = await resolve(t.host, { all: true });
    } catch {
      return refuse("name does not resolve");
    }
    if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) return refuse("resolves to a non-public address");
    // Peek at the ClientHello before dialling: the TLS SNI must name the CONNECT host, and ECH (which
    // hides the real name) is refused, so a CDN-shared registry address cannot reach another tenant.
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    let buf = head?.length ? Buffer.from(head) : Buffer.alloc(0);
    const timer = setTimeout(() => refuse("no ClientHello", true), 10_000);
    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length > 20_000) return done({ error: "ClientHello too large" });
      const h = parseClientHello(buf);
      if (h.complete !== false) done(h);
    };
    const done = (h) => {
      clearTimeout(timer);
      client.off("data", onData);
      if (h.error) return refuse(h.error, true);
      if (h.ech) return refuse("encrypted ClientHello (ECH) is not allowed", true);
      if (h.sni !== t.host) return refuse(`TLS SNI ${h.sni ?? "(none)"} does not match ${t.host}`, true);
      client.pause();
      const upstream = dial({ host: addrs[0].address, port: t.port }, () => {
        upstream.write(buf);
        upstream.pipe(client);
        client.pipe(upstream);
        client.resume();
      });
      upstream.setTimeout?.(120_000, () => upstream.destroy());
      upstream.on("error", () => client.destroy());
      client.on("close", () => upstream.destroy());
    };
    client.on("data", onData);
    const first = parseClientHello(buf);
    if (first.complete !== false) done(first);
  });
  server.listen(port, "0.0.0.0");
  return server;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const allow = (process.env.VAIVA_PROXY_ALLOW ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  startProxy({ allow: allow.length ? allow : DEFAULT_REGISTRIES });
}
