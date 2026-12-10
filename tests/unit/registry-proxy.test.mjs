// SEC-F-3: the install-phase proxy relays only HTTPS to allowlisted registries with public addresses.
import assert from "node:assert/strict";
import { connect } from "node:net";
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
