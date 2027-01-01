// sites.js: which sites use the proxy, read the way the other apps read it.
import { test } from "node:test";
import assert from "node:assert/strict";

await import("../sites.js");
const { read, covers } = globalThis.HPROXY_SITES;

test("people write names, links, wildcards and addresses", () => {
  const { sites, wrong } = read("example.com, https://www.example.org/a?b=1\n*.example.net:8443 user@example.io 192.0.2.7 198.51.100.0/24");
  assert.deepEqual(sites, ["example.com", "www.example.org", "example.net", "example.io", "192.0.2.7", "198.51.100.0/24"]);
  assert.deepEqual(wrong, []);
});

test("what is not a site is said, nothing is dropped silently", () => {
  assert.deepEqual(read("example.com banana").wrong, ["banana"]);
  assert.deepEqual(read("").sites, []);
});

test("a name covers everything under it, at a dot", () => {
  assert.ok(covers("hproxy.com", "probe.hproxy.com"));
  assert.ok(covers("hproxy.com", "hproxy.com"));
  assert.ok(!covers("proxy.com", "hproxy.com"));
});
