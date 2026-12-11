// SEC-F-3: the install-phase proxy relays only HTTPS to allowlisted registries with public addresses.
import assert from "node:assert/strict";
import { connect } from "node:net";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { DEFAULT_REGISTRIES, isPrivateAddress, parseTarget, startProxy } from "../../lib/registry-proxy.mjs";

test("private, loopback, link-local and metadata addresses are refused", () => {
  for (const ip of ["10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "127.0.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ["104.16.0.1", "151.101.0.1", "2606:4700::1"]) assert.equal(isPrivateAddress(ip), false, ip);
});

test("only allowlisted registry hosts on port 443 are accepted", () => {
  assert.deepEqual(parseTarget("registry.npmjs.org:443", DEFAULT_REGISTRIES), { host: "registry.npmjs.org", port: 443 });
  assert.match(parseTarget("evil.example:443", DEFAULT_REGISTRIES), /not an allowed registry/);
  assert.match(parseTarget("registry.npmjs.org:22", DEFAULT_REGISTRIES), /443/);
  assert.match(parseTarget("registry.npmjs.org.evil.example:443", DEFAULT_REGISTRIES), /not an allowed/);
  assert.match(parseTarget("169.254.169.254:443", DEFAULT_REGISTRIES), /not an allowed/);
});

/** Send a CONNECT through the proxy and return the status line. */
function viaProxy(port, target) {
  return new Promise((resolve) => {
    const s = connect(port, "127.0.0.1", () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    s.once("data", (d) => {
      resolve(String(d).split("\r\n")[0]);
      s.destroy();
    });
    s.on("error", () => resolve("error"));
  });
}

test("a non-registry host is unreachable through the proxy; a registry resolving to a private address too", async () => {
  const logs = [];
  const server = startProxy({ port: 0, allow: ["registry.npmjs.org"], resolve: async () => [{ address: "10.0.0.5", family: 4 }], log: (l) => logs.push(l) });
  await new Promise((r) => server.once("listening", r));
  const { port } = server.address();
  assert.match(await viaProxy(port, "evil.example:443"), / 403 /);
  assert.match(await viaProxy(port, "registry.npmjs.org:443"), / 403 /, "DNS answer in RFC1918 is refused");
  assert.ok(logs.some((l) => l.includes("proxy_refused")));
  server.close();
});

/** A minimal TLS 1.2/1.3-style ClientHello record with an optional SNI and optional ECH extension. */
function clientHello(sni, { ech = false } = {}) {
  const exts = [];
  if (sni) {
    const name = Buffer.from(sni, "latin1");
    const entry = Buffer.concat([Buffer.from([0x00]), u16(name.length), name]);
    exts.push(Buffer.concat([u16(0x0000), u16(entry.length + 2), u16(entry.length), entry]));
  }
  if (ech) exts.push(Buffer.concat([u16(0xfe0d), u16(4), Buffer.from([0, 1, 2, 3])]));
  const extBlock = Buffer.concat(exts);
  const body = Buffer.concat([Buffer.from([3, 3]), Buffer.alloc(32), Buffer.from([0]), u16(2), Buffer.from([0x13, 0x01]), Buffer.from([1, 0]), u16(extBlock.length), extBlock]);
  const hs = Buffer.concat([Buffer.from([0x01, 0, (body.length >> 8) & 255, body.length & 255]), body]);
  return Buffer.concat([Buffer.from([0x16, 3, 1]), u16(hs.length), hs]);
}
function u16(n) {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(n);
  return b;
}

/** CONNECT, then send a ClientHello; resolves with whether the proxy dialled upstream. */
async function sniCase(sni, opts) {
  const dialled = [];
  const dial = (o, cb) => {
    dialled.push(o);
    const fake = new PassThrough();
    setImmediate(cb);
    return fake;
  };
  const logs = [];
  const server = startProxy({ port: 0, allow: ["registry.npmjs.org"], resolve: async () => [{ address: "104.16.0.1", family: 4 }], dial, log: (l) => logs.push(l) });
  await new Promise((r) => server.once("listening", r));
  const { port } = server.address();
  const closed = await new Promise((resolve) => {
    const s = connect(port, "127.0.0.1", () => s.write("CONNECT registry.npmjs.org:443 HTTP/1.1\r\nHost: registry.npmjs.org:443\r\n\r\n"));
    s.once("data", () => s.write(clientHello(sni, opts)));
    s.on("close", () => resolve(true));
    s.on("error", () => resolve(true));
    setTimeout(() => {
      s.destroy();
      resolve(false);
    }, 300);
  });
  server.close();
  return { dialled: dialled.length, closed, logs };
}

test("SEC-F-3: a CONNECT to a registry with a different TLS SNI is refused before dialling", async () => {
  const r = await sniCase("evil-tenant.example");
  assert.equal(r.dialled, 0);
  assert.ok(r.logs.some((l) => l.includes("does not match")));
});
test("SEC-F-3: an encrypted ClientHello (ECH) is refused", async () => {
  const r = await sniCase("registry.npmjs.org", { ech: true });
  assert.equal(r.dialled, 0);
  assert.ok(r.logs.some((l) => l.includes("ECH")));
});
test("SEC-F-3: no SNI is refused; a matching SNI is relayed", async () => {
  assert.equal((await sniCase(null)).dialled, 0);
  assert.equal((await sniCase("registry.npmjs.org")).dialled, 1);
});
test("CODE-4: IPv4-mapped and NAT64 forms in any notation are private when the IPv4 is", () => {
  for (const ip of ["::ffff:7f00:1", "::ffff:a00:1", "0:0:0:0:0:ffff:7f00:0001", "::ffff:127.0.0.1", "::7f00:1", "64:ff9b::a00:1", "::", "fe80::1%en0"]) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ["::ffff:6810:1", "2606:4700::1", "64:ff9b::6810:1"]) assert.equal(isPrivateAddress(ip), false, ip);
});
