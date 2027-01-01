// places.js: what a saved proxy is, and the computer app's ways of adding and keeping them.
import { test } from "node:test";
import assert from "node:assert/strict";

await import("../places.js");
const P = globalThis.HPROXY_PLACES;

const gate = (user, port = 8000) => ({ host: "gate.example.com", port, username: user, password: "pw" });

test("a saved proxy is its address with its login's user: sessions on one gateway stay apart", () => {
  assert.equal(P.keyOf({ host: "203.0.113.9", port: 3128 }), "203.0.113.9:3128");
  assert.equal(P.keyOf(gate("user-session-a")), "user-session-a@gate.example.com:8000");
  assert.notEqual(P.keyOf(gate("user-session-a")), P.keyOf(gate("user-session-b")));
  assert.equal(P.keyOf({ host: "2001:db8::1", port: 1080 }), "[2001:db8::1]:1080");
  assert.equal(P.keyOf({ host: "[2001:db8::1]", port: 1080 }), "[2001:db8::1]:1080");
  assert.equal(P.addressOfKey("user-session-a@gate.example.com:8000"), "gate.example.com:8000");
  assert.equal(P.addressOfKey("203.0.113.9:3128"), "203.0.113.9:3128");
});

test("a key written before 1.0.7 (host:port) still finds its proxy; a new key finds only its own", () => {
  const list = [gate("a"), gate("b"), { host: "203.0.113.9", port: 3128 }];
  assert.equal(P.findSaved(list, "gate.example.com:8000"), list[0]);
  assert.equal(P.findSaved(list, "b@gate.example.com:8000"), list[1]);
  assert.equal(P.findSaved(list, "c@gate.example.com:8000"), null);
  assert.equal(P.findSaved(list, "203.0.113.9:3128"), list[2]);
  assert.equal(P.findSaved(list, ""), null);
});

test("a list is tested line by line, but for another login at the address in use", () => {
  const items = [gate("a"), gate("b"), gate("c", 9000), { host: "203.0.113.9", port: 3128 }].map((x) => ({ ...x, key: P.keyOf(x) }));
  // Nothing connected: every line.
  assert.deepEqual(P.testPlan(items).tested.length, 4);
  assert.equal(P.testPlan(items).notTested.size, 0);
  // Connected as a on gate.example.com:8000 (the host in any case): b is left out, and why; a itself is tested.
  const plan = P.testPlan(items, { host: "GATE.Example.com", port: 8000, username: "a" });
  assert.deepEqual(
    plan.tested.map((x) => x.key),
    ["a@gate.example.com:8000", "c@gate.example.com:9000", "203.0.113.9:3128"],
  );
  assert.equal(plan.notTested.get("b@gate.example.com:8000"), P.ON_YOUR_CONNECTION);
  assert.equal(plan.notTested.size, 1);
});

test("a list tests three sessions of one gateway at most: each switch cuts the browser's HTTP/2 transfers", () => {
  const items = ["a", "b", "c", "d", "e"].map((u) => ({ ...gate(u), key: P.keyOf(gate(u)) }));
  items.push({ ...gate("x", 9000), key: P.keyOf(gate("x", 9000)) });
  const plan = P.testPlan(items);
  assert.deepEqual(plan.tested.map((x) => x.username), ["a", "b", "c", "x"]);
  assert.equal(plan.notTested.get("d@gate.example.com:8000"), P.MORE_OF_THE_GATEWAY);
  assert.equal(plan.notTested.get("e@gate.example.com:8000"), P.MORE_OF_THE_GATEWAY);
  // Connected as b: every other session of that gateway is left out for the connection's sake.
  const inUse = P.testPlan(items, gate("b"));
  assert.deepEqual(inUse.tested.map((x) => x.username), ["b", "x"]);
  assert.equal(inUse.notTested.get("a@gate.example.com:8000"), P.ON_YOUR_CONNECTION);
  assert.equal(P.SESSIONS_PER_GATEWAY, 3);
});

test("a batch never holds two lines of one address; they wait for the next batch, in order", () => {
  const q = [gate("a"), gate("b"), gate("c"), gate("d", 9000), { host: "203.0.113.9", port: 3128 }, { host: "Gate.example.com", port: 8000, username: "e" }].map((item) => ({ item }));
  const names = (b) => b.map((e) => e.item.username || e.item.host);
  assert.deepEqual(names(P.takeBatch(q, 4)), ["a", "d", "203.0.113.9"]);
  assert.deepEqual(names(P.takeBatch(q, 4)), ["b"]);
  assert.deepEqual(names(P.takeBatch(q, 4)), ["c"]);
  assert.deepEqual(names(P.takeBatch(q, 4)), ["e"]);
  assert.equal(q.length, 0);
  // Different addresses fill a batch to its size.
  const many = Array.from({ length: 6 }, (_, i) => ({ item: { host: "198.51.100." + i, port: 80 } }));
  assert.equal(P.takeBatch(many, 4).length, 4);
  assert.equal(many.length, 2);
  assert.equal(P.chromeAddressOf({ host: "[2001:DB8::1]", port: 1080 }), "[2001:db8::1]:1080");
});

test("the lines of a box: merged without repeats, and the kept ones taken out", () => {
  assert.deepEqual(P.listLines("  1.2.3.4:80 \n\n\r\n5.6.7.8:81\n"), ["1.2.3.4:80", "5.6.7.8:81"]);
  assert.equal(P.mergeLines("1.2.3.4:80\n", "1.2.3.4:80\n5.6.7.8:81"), "1.2.3.4:80\n5.6.7.8:81");
  assert.equal(P.mergeLines("", "5.6.7.8:81"), "5.6.7.8:81");
  assert.equal(P.withoutLines("\n1.2.3.4:80\nbad line\n5.6.7.8:81\n", ["1.2.3.4:80", "5.6.7.8:81"]), "bad line");
});

test("the review's words are the computer app's", () => {
  const keys = ["a", "b", "c"];
  const tests = new Map([
    ["a", { ok: true }],
    ["b", { ok: false }],
  ]);
  const waiting = P.countReview(keys, new Map(), false);
  assert.equal(P.reviewStatus(waiting), "Waiting for the first answers");
  const mid = P.countReview(keys, tests, false);
  assert.equal(mid.settled, false);
  assert.equal(P.reviewStatus(mid), "1 works · 1 failed");
  const skipped = P.countReview(keys, tests, true);
  assert.equal(P.reviewStatus(skipped), "1 works · 1 failed · 1 not tested");
  assert.deepEqual(P.addLabels(skipped), { main: "Add all but the failed (2)", mainTakesFailed: false, anyway: "Add all anyway (3)" });
  const done = P.countReview(["a", "b"], tests, false);
  assert.equal(done.settled, true);
  assert.deepEqual(P.addLabels(done), { main: "Add working (1)", mainTakesFailed: false, anyway: "Add all anyway (2)" });
  assert.deepEqual(P.linesToAdd(["a", "b"], tests, false), ["a"]);
  const allOk = P.countReview(["a"], tests, false);
  assert.equal(P.reviewStatus(allOk), "It works");
  assert.equal(P.addLabels(allOk).main, "Add it");
  assert.equal(P.boxWords(12), "12 ready to test");
  assert.equal(P.notProxyWords(2), "2 lines aren't proxies");
  // Only the lines with a test of their own are waited for (the planned count).
  assert.equal(P.countReview(["a", "b", "c"], new Map([["a", { ok: true }]]), false, 1).settled, true);
});

test("one name for all, numbered; the preview shows the first three and the last", () => {
  assert.deepEqual(P.numberedNames("Shop", 3), ["Shop 1", "Shop 2", "Shop 3"]);
  assert.deepEqual(P.numberedNames("Shop", 1), ["Shop"]);
  assert.deepEqual(P.numberedNames("  ", 3), []);
  assert.equal(P.namesPreview("Shop", 12), "Shop 1, Shop 2, Shop 3 … Shop 12");
});

test("every paste its own group, titled by its shared name or when it came in", () => {
  const at = new Date(2026, 10, 10, 14, 5).getTime();
  const list = [
    { host: "a", port: 1, name: "Shop 1", addedAt: at },
    { host: "b", port: 1, addedAt: 5 },
    { host: "c", port: 1, name: "Shop 2", addedAt: at },
    { host: "d", port: 1 },
  ];
  const pastes = P.pastesOf(list);
  assert.deepEqual(
    pastes.map((x) => [x.key, x.proxies.length, x.name]),
    [
      [`paste-${at}`, 2, "Shop"],
      [P.ONE_AT_A_TIME, 2, ""],
    ],
  );
  assert.equal(P.pasteTitle(pastes[0], at), "Shop");
  assert.equal(P.pasteTitle({ ...pastes[0], name: "" }, at), "Pasted today at 14:05");
  assert.equal(P.pasteTitle(pastes[1], at), "Added one at a time");
  assert.equal(P.pastedWhen(new Date(2025, 9, 19, 3, 12).getTime(), at), "19 Oct 2025 at 03:12");
});

test("the four orders", () => {
  const list = [
    { host: "a", port: 1, name: "Proxy 10", last: { ok: true, ms: 900 }, expires: "2026-12-01" },
    { host: "b", port: 1, name: "Proxy 2", last: { ok: false } },
    { host: "c", port: 1, name: "proxy 1", last: { ok: true, ms: 120 }, expires: "2026-11-20" },
    { host: "d", port: 1 },
  ];
  const names = (l) => l.map((x) => x.host).join("");
  assert.equal(names(P.sortSaved(list, "recent")), "abcd");
  assert.equal(names(P.sortSaved(list, "fastest")), "cadb");
  // An unnamed proxy is called by its address ("d:1"), as in the app.
  assert.equal(names(P.sortSaved(list, "name")), "dcba");
  assert.equal(names(P.sortSaved(list, "expiring")), "cabd");
  assert.equal(P.speedOf(120).word, "Fast");
  assert.equal(P.speedOf(1500).word, "Fine");
  assert.equal(P.speedOf(2600).word, "Slow");
});

test("a search finds names, addresses, users and notes, never a password", () => {
  const list = [
    { host: "gate.example.com", port: 8000, username: "user-session-a", password: "secret-pw", name: "Shop 1", note: "eBay" },
    { host: "203.0.113.9", port: 3128, country: "US" },
  ];
  assert.equal(P.matchSaved(list, "session-a").length, 1);
  assert.equal(P.matchSaved(list, "ebay").length, 1);
  assert.equal(P.matchSaved(list, "secret").length, 0);
  assert.equal(P.matchSaved(list, "united", () => "United States").length, 1);
});

test("the switch's target: your proxy used last, else the newest saved; never a free one", () => {
  const list = [gate("a"), gate("b"), { host: "203.0.113.9", port: 3128 }];
  assert.equal(P.switchTargetOf(list, { kind: "pin", key: "b@gate.example.com:8000" }, null), list[1]);
  assert.equal(P.switchTargetOf(list, null, { kind: "pin", key: "203.0.113.9:3128" }), list[2]);
  // The last place was a free country: the newest saved proxy.
  assert.equal(P.switchTargetOf(list, null, { kind: "vpn", country: "DE" }), list[0]);
  assert.equal(P.switchTargetOf([], null, null), null);
});

test("New IP on your own proxies goes round the paste, the failed ones last", () => {
  const paste = ["a", "b", "c", "d"].map((u) => ({ ...gate(u), addedAt: 1000 }));
  paste[2].last = { ok: false, why: "Timed out" };
  const alone = [{ host: "203.0.113.9", port: 3128, addedAt: 50 }, { host: "203.0.113.10", port: 3128, addedAt: 60 }];
  const list = [...paste, ...alone];
  const users = (r) => r.map((x) => x.username || x.host);
  assert.deepEqual(users(P.pasteRing(list, "b@gate.example.com:8000")), ["d", "a", "c"]);
  assert.deepEqual(users(P.pasteRing(list, "d@gate.example.com:8000")), ["a", "b", "c"]);
  // The ones added one at a time are a group of their own.
  assert.deepEqual(users(P.pasteRing(list, "203.0.113.9:3128")), ["203.0.113.10"]);
  assert.deepEqual(P.pasteRing([alone[0]], "203.0.113.9:3128"), []);
  assert.deepEqual(P.pasteRing(list, "nobody@nowhere:1"), []);
});

test("Copy as URL: one line for curl and code, any character of the login kept", () => {
  assert.equal(P.urlOf({ host: "gate.example.com", port: 8000, username: "user-session-1", password: "p@ss:w/rd", scheme: "http" }), "http://user-session-1:p%40ss%3Aw%2Frd@gate.example.com:8000");
  assert.equal(P.urlOf({ host: "203.0.113.9", port: 1080, scheme: "socks5" }), "socks5://203.0.113.9:1080");
  assert.equal(P.urlOf({ host: "2001:db8::1", port: 3128 }), "http://[2001:db8::1]:3128");
});

test("keeping proxies: new ones first, a kept one keeps its words and its paste, nothing older is ever dropped", () => {
  const list = [{ ...gate("a"), name: "Shop 1", note: "monthly", addedAt: 100, last: { ok: true, at: 5 } }, { ...gate("b"), addedAt: 100 }];
  const { list: next, result } = P.keepProxies(list, [{ ...gate("a"), password: "new" }, { ...gate("c"), addedAt: 300, schemeGuess: "socks5" }]);
  assert.deepEqual(next.map((x) => x.username), ["a", "c", "b"]);
  // The old name, note, paste and check stay; the new password is taken.
  assert.equal(next[0].name, "Shop 1");
  assert.equal(next[0].note, "monthly");
  assert.equal(next[0].addedAt, 100);
  assert.equal(next[0].password, "new");
  assert.equal(next[1].scheme, "socks5");
  assert.equal(next[1].addedAt, 300);
  assert.deepEqual(result, { kept: ["a@gate.example.com:8000", "c@gate.example.com:8000"], refused: [] });
  // A field sent as undefined never wipes what was kept.
  assert.equal(P.keepProxies(list, [{ ...gate("a"), name: undefined }]).list[0].name, "Shop 1");
});

test("a full list refuses the new ones and says so; an update of one kept still goes through", () => {
  const full = Array.from({ length: P.MAX_SAVED }, (_, i) => ({ host: "198.51.100." + (i % 250), port: 1000 + i }));
  const r = P.keepProxies(full, [{ ...gate("new") }, { ...full[5], name: "Renamed" }]);
  assert.equal(r.result.refused.length, 1);
  assert.equal(r.result.kept.length, 1);
  assert.equal(r.list.length, P.MAX_SAVED);
  assert.equal(r.list[0].name, "Renamed");
  assert.ok(r.list.some((x) => x.port === full[P.MAX_SAVED - 1].port), "the oldest is still there");
  assert.match(P.LIST_FULL, /1,000 proxies at most/);
  // Room for two: two of three new ones are kept, in order.
  const r2 = P.keepProxies(full.slice(2), [gate("x"), gate("y"), gate("z")]);
  assert.deepEqual(r2.result.kept.map((k) => k.split("@")[0]), ["x", "y"]);
  assert.equal(r2.result.refused.length, 1);
});

test("names, end dates and notes change in place; an empty field takes its word away", () => {
  const list = [{ ...gate("a"), name: "Old", note: "keep me" }, gate("b")];
  const { list: next, result } = P.updateProxies(list, { "a@gate.example.com:8000": { name: "New", note: "" }, "gone@gate.example.com:8000": { name: "x" } });
  assert.equal(next[0].name, "New");
  assert.ok(!("note" in next[0]));
  assert.equal(next[1], list[1]);
  assert.deepEqual(result, { changed: 1, missing: ["gone@gate.example.com:8000"] });
  assert.equal(P.updateProxies(list, {}).list, null);
});

test("remove and restore: back where they were, never twice, never past the room", () => {
  const list = ["a", "b", "c", "d"].map((u) => gate(u));
  const { list: left, result } = P.removeProxies(list, ["b@gate.example.com:8000", "d@gate.example.com:8000"]);
  assert.deepEqual(left.map((x) => x.username), ["a", "c"]);
  assert.deepEqual(result.removed.map((r) => r.at), [1, 3]);
  const back = P.restoreProxies(left, result.removed);
  assert.deepEqual(back.list.map((x) => x.username), ["a", "b", "c", "d"]);
  // b was added again meanwhile: only d comes back.
  const again = P.restoreProxies([gate("b"), ...left], result.removed);
  assert.equal(again.result.back, 1);
  // No room: refused, said.
  const full = Array.from({ length: P.MAX_SAVED }, (_, i) => ({ host: "203.0.113.1", port: 2000 + i }));
  assert.equal(P.restoreProxies(full, result.removed).result.refused.length, 2);
});

test("a test's answers go to the saved ones still there; a proxy removed meanwhile stays out", () => {
  const list = [gate("a"), { ...gate("b"), scheme: "http", country: "DE" }];
  const { list: next } = P.noteChecks(list, { "b@gate.example.com:8000": { ok: true, ms: 420, cc: "nl", scheme: "http" }, "zz@gate.example.com:8000": { ok: true } }, 7);
  assert.equal(next.length, 2);
  assert.deepEqual(next[1].last, { ok: true, at: 7, ms: 420, cc: "nl", why: undefined });
  assert.equal(next[1].country, "NL");
  assert.equal(P.noteChecks(list, {}).list, null);
  // The ones never checked first, then the oldest checks.
  const order = P.oldestChecksFirst([{ ...gate("x"), last: { at: 50 } }, gate("y"), { ...gate("z"), last: { at: 10 } }]);
  assert.deepEqual(order.map((x) => x.username), ["y", "z", "x"]);
});

test("Export's line is read back exactly by the box's parser, any password", async () => {
  const { parseLine } = await import("../line.js");
  const tricky = ["p@ss:w/rd#1", "a:b", "x@y", "has space", "q?r&s=t", "100%real"];
  for (const password of tricky) {
    const p = { host: "gate.example.com", port: 8000, username: "user-session-1", password, scheme: "http" };
    const r = parseLine(P.lineOf(p));
    assert.equal(r.password, password, P.lineOf(p));
    assert.equal(r.username, "user-session-1");
    assert.equal(Number(r.port), 8000);
  }
  const socks = parseLine(P.lineOf({ host: "203.0.113.9", port: 1080, scheme: "socks5" }));
  assert.equal(socks.scheme, "socks5");
  const v6 = parseLine(P.lineOf({ host: "2001:db8::1", port: 3128, username: "u", password: "p" }));
  assert.equal(v6.host, "2001:db8::1");
});
