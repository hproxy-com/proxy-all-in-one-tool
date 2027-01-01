// routes.js: which way each site goes (1.2.0), and the one script Chrome runs for it.
import { test } from "node:test";
import assert from "node:assert/strict";

await import("../sites.js");
await import("../routes.js");
const R = globalThis.HPROXY_ROUTES;

/* Chrome's own helpers in a PAC script, as Chrome defines them. */
const dnsDomainIs = (host, domain) => host.length >= domain.length && host.slice(-domain.length) === domain;
const toInt = (ip) => ip.split(".").reduce((acc, part) => ((acc << 8) | Number(part)) >>> 0, 0);
const isInNet = (ip, pattern, mask) => (toInt(ip) & toInt(mask)) >>> 0 === (toInt(pattern) & toInt(mask)) >>> 0;
/** Run a script the way Chrome would, for one host. */
function way(script, host) {
  const find = new Function("dnsDomainIs", "isInNet", `${script}\nreturn FindProxyForURL;`)(dnsDomainIs, isInNet);
  return find(`https://${host}/`, host);
}

const MAIN = { scheme: "http", host: "198.51.100.7", port: 8080, username: "user", password: "pass" };
const OFFICE = { scheme: "socks5", host: "203.0.113.24", port: 1080, username: "", password: "" };
const SHOP = { scheme: "http", host: "192.0.2.44", port: 3128, username: "shop", password: "s3cret" };
const SAVED = new Map([
  ["203.0.113.24:1080", OFFICE],
  ["shop@192.0.2.44:3128", SHOP],
]);
const find = (key) => SAVED.get(key) || null;

test("rules are read the way a site is read, the last for a site wins", () => {
  const r = R.normalize({
    rest: "nonsense",
    rules: [
      { site: "https://www.Example.com/a", via: "direct" },
      { site: "banana", via: "proxy" },
      { site: "example.com", via: "proxy" },
      { site: "shop.example.com" },
      { site: "198.51.100.0/24", via: "203.0.113.24:1080" },
    ],
  });
  assert.equal(r.rest, "proxy");
  assert.deepEqual(r.rules, [
    { site: "www.example.com", via: "direct" },
    { site: "example.com", via: "proxy" },
    { site: "198.51.100.0/24", via: "203.0.113.24:1080" },
  ]);
});

test("the sites rule of 1.1.0 carries over exactly", () => {
  assert.deepEqual(R.fromSites({ mode: "all", text: "" }), { rest: "proxy", rules: [] });
  assert.deepEqual(R.fromSites({ mode: "except", text: "bank.com\nmail.example.org" }), {
    rest: "proxy",
    rules: [
      { site: "bank.com", via: "direct" },
      { site: "mail.example.org", via: "direct" },
    ],
  });
  assert.deepEqual(R.fromSites({ mode: "only", text: "netflix.com" }), { rest: "direct", rules: [{ site: "netflix.com", via: "proxy" }] });
  assert.deepEqual(R.fromSites(undefined), { rest: "proxy", rules: [] });
});

test("the most specific site wins, a name covers everything under it, a range its addresses", () => {
  const r = R.normalize({
    rules: [
      { site: "example.com", via: "direct" },
      { site: "shop.example.com", via: "shop@192.0.2.44:3128" },
      { site: "198.51.100.0/24", via: "203.0.113.24:1080" },
    ],
  });
  assert.equal(R.viaFor(r, "example.com"), "direct");
  assert.equal(R.viaFor(r, "m.example.com"), "direct");
  assert.equal(R.viaFor(r, "cart.shop.example.com"), "shop@192.0.2.44:3128");
  assert.equal(R.viaFor(r, "notexample.com"), "proxy");
  assert.equal(R.viaFor(r, "198.51.100.77"), "203.0.113.24:1080");
  assert.equal(R.viaFor(r, "198.51.101.1"), "proxy");
  // HProxy itself and this machine always go straight out, whatever a rule says.
  assert.equal(R.viaFor(R.normalize({ rules: [{ site: "hproxy.com", via: "proxy" }] }), "hproxy.com"), "direct");
  assert.equal(R.viaFor(r, "localhost"), "direct");
});

test("a rule whose saved proxy is gone goes through the connected proxy, never straight out", () => {
  const r = R.normalize({ rules: [{ site: "gone.example", via: "nobody@192.0.2.9:9999" }] });
  const res = R.resolve(r, find);
  assert.deepEqual(res.missing, ["gone.example"]);
  assert.equal(res.ways[0].via, "proxy");
  const s = R.script({ mark: "m", main: MAIN, resolved: res, through: "probe.hproxy.com" });
  assert.equal(way(s, "gone.example"), "PROXY 198.51.100.7:8080");
});

test("the script sends each site its way, the test through the connected proxy, HProxy straight", () => {
  const r = R.normalize({
    rest: "proxy",
    rules: [
      { site: "bank.com", via: "direct" },
      { site: "office.example", via: "203.0.113.24:1080" },
      { site: "shop.office.example", via: "shop@192.0.2.44:3128" },
      { site: "192.0.2.0/24", via: "direct" },
    ],
  });
  const s = R.script({ mark: "HProxy routes, through 198.51.100.7:8080", main: MAIN, resolved: R.resolve(r, find), through: "probe.hproxy.com" });
  assert.ok(s.startsWith("// HProxy routes, through 198.51.100.7:8080\n"));
  assert.equal(way(s, "bank.com"), "DIRECT");
  assert.equal(way(s, "online.bank.com"), "DIRECT");
  assert.equal(way(s, "office.example"), "SOCKS5 203.0.113.24:1080");
  assert.equal(way(s, "shop.office.example"), "PROXY 192.0.2.44:3128");
  assert.equal(way(s, "192.0.2.80"), "DIRECT");
  assert.equal(way(s, "example.org"), "PROXY 198.51.100.7:8080");
  assert.equal(way(s, "probe.hproxy.com"), "PROXY 198.51.100.7:8080");
  assert.equal(way(s, "hproxy.com"), "DIRECT");
  assert.equal(way(s, "127.0.0.1"), "DIRECT");
  // Chrome may hand a host in capitals.
  assert.equal(way(s, "BANK.COM"), "DIRECT");
});

test("every other site straight out: only the named ones use a proxy", () => {
  const r = R.normalize({ rest: "direct", rules: [{ site: "netflix.com", via: "proxy" }] });
  const s = R.script({ mark: "m", main: MAIN, resolved: R.resolve(r, find), through: "probe.hproxy.com" });
  assert.equal(way(s, "netflix.com"), "PROXY 198.51.100.7:8080");
  assert.equal(way(s, "example.org"), "DIRECT");
  // The connection's own test still goes through the proxy, or a dead proxy would pass.
  assert.equal(way(s, "probe.hproxy.com"), "PROXY 198.51.100.7:8080");
});

test("a test's lanes win over every rule, and nothing connected means straight out", () => {
  const r = R.normalize({ rules: [{ site: "probe2.hproxy.com", via: "direct" }, { site: "example.com", via: "203.0.113.24:1080" }] });
  const lanes = [["probe2.hproxy.com", { scheme: "http", host: "192.0.2.1", port: 3128 }]];
  const connected = R.script({ mark: "m", main: MAIN, resolved: R.resolve(r, find), lanes, through: "probe.hproxy.com" });
  assert.equal(way(connected, "probe2.hproxy.com"), "PROXY 192.0.2.1:3128");
  assert.equal(way(connected, "example.com"), "SOCKS5 203.0.113.24:1080");
  const off = R.script({ mark: "m", main: null, resolved: R.resolve(r, find), lanes, through: "probe.hproxy.com" });
  assert.equal(way(off, "probe2.hproxy.com"), "PROXY 192.0.2.1:3128");
  assert.equal(way(off, "example.com"), "DIRECT");
  assert.equal(way(off, "probe.hproxy.com"), "DIRECT");
});

test("two logins at one address clash: Chrome keeps one per address", () => {
  const gate = (username) => ({ scheme: "http", host: "gate.example.net", port: 7000, username, password: "p" });
  const saved = new Map([
    ["a@gate.example.net:7000", gate("a")],
    ["b@gate.example.net:7000", gate("b")],
  ]);
  const two = R.normalize({
    rules: [
      { site: "one.example", via: "a@gate.example.net:7000" },
      { site: "two.example", via: "b@gate.example.net:7000" },
    ],
  });
  const res = R.resolve(two, (k) => saved.get(k) || null);
  assert.equal(R.clashes(res, null).length, 1);
  assert.equal(R.clashes(res, null)[0].site, "two.example");
  // The same login twice is no clash, and a rule at the connected proxy's own address and login neither.
  const same = R.resolve(R.normalize({ rules: [{ site: "one.example", via: "a@gate.example.net:7000" }, { site: "two.example", via: "a@gate.example.net:7000" }] }), (k) => saved.get(k) || null);
  assert.equal(R.clashes(same, gate("a")).length, 0);
  assert.match(R.clashes(same, gate("b"))[0].why, /another login/);
});

test("choosing what every other site does drops the rule; anything else is kept", () => {
  let r = R.normalize({ rest: "proxy", rules: [] });
  r = R.choose(r, "youtube.com", "direct");
  assert.deepEqual(r.rules, [{ site: "youtube.com", via: "direct" }]);
  r = R.choose(r, "youtube.com", "203.0.113.24:1080");
  assert.deepEqual(r.rules, [{ site: "youtube.com", via: "203.0.113.24:1080" }]);
  r = R.choose(r, "youtube.com", "proxy");
  assert.deepEqual(r.rules, []);
  assert.equal(R.siteOfHost("WWW.YouTube.com"), "youtube.com");
});

test("a site under a broader rule keeps its own rule when it differs from that rule", () => {
  let r = R.normalize({ rest: "proxy", rules: [{ site: "example.com", via: "direct" }] });
  // Every other site goes through the proxy, example.com not: shop.example.com through it needs its own rule.
  r = R.choose(r, "shop.example.com", "proxy");
  assert.deepEqual(r.rules, [
    { site: "example.com", via: "direct" },
    { site: "shop.example.com", via: "proxy" },
  ]);
  assert.equal(R.viaFor(r, "shop.example.com"), "proxy");
  // Back to what the broader rule gives: its own rule goes.
  r = R.choose(r, "shop.example.com", "direct");
  assert.deepEqual(r.rules, [{ site: "example.com", via: "direct" }]);
});

test("the rules' own proxies are answered with their own login, by address", () => {
  const r = R.normalize({ rules: [{ site: "shop.example", via: "shop@192.0.2.44:3128" }, { site: "office.example", via: "203.0.113.24:1080" }] });
  const logins = R.loginsOf(R.resolve(r, find));
  assert.deepEqual([...logins], [["192.0.2.44:3128", { username: "shop", password: "s3cret" }]]);
  assert.equal(R.addressOf({ host: "[2001:DB8::1]", port: 80 }), "2001:db8::1:80");
  assert.equal(R.hostPort({ host: "2001:db8::1", port: 80 }), "[2001:db8::1]:80");
});
