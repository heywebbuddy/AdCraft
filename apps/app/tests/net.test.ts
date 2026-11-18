import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { isPrivateAddress, publicUrl, safeFetch, BlockedUrlError } from "../src/server/net";

/**
 * Website and product import fetch URLs a user typed, so they are the one place an outsider
 * chooses our outbound destination. These pin the SSRF controls behind that.
 *
 * The CodeCanyon review finding was "the address check and the actual request resolve the
 * hostname separately": `publicUrl` validated a hostname and then `fetch(url)` resolved it a
 * second time inside the connection, so a short-TTL name could answer publicly for the check and
 * privately for the socket. The fix moves the check into the socket's own lookup.
 */

test("private, loopback, link-local and CGNAT space is never public", () => {
  for (const ip of [
    "127.0.0.1", "127.1.2.3", "10.0.0.1", "10.255.255.255",
    "172.16.0.1", "172.31.255.255", "192.168.1.1",
    "169.254.169.254", // AWS/GCP instance metadata, the classic SSRF target
    "100.64.0.1", "100.127.255.255", // CGNAT
    "0.0.0.0", "224.0.0.1", "255.255.255.255",
    "::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1",
    "not-an-ip", "",
  ]) {
    assert.equal(isPrivateAddress(ip), true, `${ip} must be treated as non-public`);
  }
});

test("ordinary public addresses still pass", () => {
  for (const ip of ["1.1.1.1", "8.8.8.8", "93.184.216.34", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "::ffff:8.8.8.8"]) {
    assert.equal(isPrivateAddress(ip), false, `${ip} should be reachable`);
  }
});

test("publicUrl refuses internal names, private literals and non-http schemes", async () => {
  for (const bad of [
    "http://localhost/", "http://localhost:3000/x", "http://foo.internal/", "http://db.local/",
    "http://metadata.google.internal/", "http://169.254.169.254/latest/meta-data/",
    "http://127.0.0.1:9110/api/health", "http://10.0.0.5/", "http://[::1]/",
    "file:///etc/passwd", "ftp://example.com/", "gopher://example.com/", "not a url",
    "http://nodots/", // a bare name can only be internal
  ]) {
    await assert.rejects(publicUrl(bad), BlockedUrlError, `${bad} must be refused`);
  }
});

test("a server listening on loopback cannot be reached, even though it answers", async () => {
  // Proves the refusal is ours and not just a connection failure: this server is up and would
  // reply 200 to anything.
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("internal secret");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  try {
    // Sanity check that the target really is live, using Node's own client.
    const reachable = await new Promise<string>((resolve, reject) => {
      http.get(`http://127.0.0.1:${port}/`, (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve(body));
      }).on("error", reject);
    });
    assert.equal(reachable, "internal secret", "the fixture server should be live for this test to mean anything");

    await assert.rejects(safeFetch(`http://127.0.0.1:${port}/`), BlockedUrlError, "loopback must be refused");
    await assert.rejects(safeFetch(`http://[::1]:${port}/`), BlockedUrlError, "IPv6 loopback must be refused");
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("the outbound agents resolve through the guarded lookup, not the default resolver", () => {
  // Structural guard: if someone swaps requestOnce back to a bare global fetch, the hostname gets
  // resolved a second time inside the connection and the rebind window reopens. That change would
  // not fail any behavioural test offline, so pin it here.
  const src = fs.readFileSync(fileURLToPath(new URL("../src/server/net.ts", import.meta.url)), "utf8");
  assert.match(src, /new http\.Agent\(\{\s*lookup:/, "the http agent must carry the guarded lookup");
  assert.match(src, /new https\.Agent\(\{\s*lookup:/, "the https agent must carry the guarded lookup");
  assert.ok(
    !/\bawait fetch\(/.test(src),
    "safeFetch must not use global fetch: it resolves DNS itself, separately from the address we validated",
  );
});

test("the screenshot browser is restricted to the one address we verified", () => {
  const src = fs.readFileSync(fileURLToPath(new URL("../src/server/brand-import.ts", import.meta.url)), "utf8");
  assert.match(src, /MAP \* ~NOTFOUND/, "a catch-all deny is required, or subresources on other hosts resolve normally");
});
