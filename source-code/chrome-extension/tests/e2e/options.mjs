/* ============================================================
   ROUND 5, THE OPTIONS (1.0.7), in a real Chrome.

     node tests/e2e/options.mjs

   Against proxies of our own on 127.0.0.1 (test-proxy.mjs): one gateway
   with three sessions (one paste) and one open proxy saved on its own.
   - Keyboard shortcuts: Chrome has them (chrome.commands), and what they do
     (background.js, onShortcut): the switch connects your proxy used last and
     disconnects; New IP moves to the next session of the paste, round, and
     the gateway itself sees only that session afterwards.
   - Change IP every N minutes: the alarm follows the connection, and a timed
     change moves on as New IP does.
   - Reconnect when Chrome starts, off: Chrome starts disconnected.
   - Save data: while on your own proxy, a page's picture is never asked for;
     off, it is.
   - "This site" in the popup: one click skips the proxy for the site of the
     tab, one more brings it back.
   - The quiet rating ask: when it shows, Not now, twice at most.

   No network but this machine's own. Exit code 0 when every check passed.
   ============================================================ */

import http from "node:http";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { attachServiceWorker, extensionIdFromKey, launchWithExtension, navigate, newPage } from "./cdp.mjs";
import { startTestProxy } from "./test-proxy.mjs";

const EXT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ID = extensionIdFromKey(JSON.parse(readFileSync(join(EXT, "manifest.json"), "utf8")).key);
const ORIGIN = `chrome-extension://${ID}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function record(name, pass, detail = "") {
  results.push({ name, pass });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
}

/* A site of our own behind the proxies, by a name only the test proxies know (their `hosts`): a
   page with one picture. Every path asked for is noted. */
const asked = [];
const site = http.createServer((req, res) => {
  asked.push(req.url);
  if (req.url.startsWith("/pic.png")) {
    res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" });
    return res.end(Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex"));
  }
  res.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" });
  res.end(`<!doctype html><title>page</title><p id="t">hello</p><img src="/pic.png?${Date.now()}">`);
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const SITE = `shop.test:${site.address().port}`;
const hosts = { "shop.test": "127.0.0.1" };

const gate = await startTestProxy({ logins: { s1: "p1", s2: "p2", s3: "p3" }, hosts });
const lone = await startTestProxy({ hosts });
const H = "127.0.0.1";
const PASTE = 1_800_000_000_000;
const SAVED = [
  ...["s1", "s2", "s3"].map((u) => ({ host: H, port: gate.port, username: u, password: `p${u.slice(1)}`, scheme: "http", label: `${u}@${H}:${gate.port}`, addedAt: PASTE, name: `Gate ${u.slice(1)}` })),
  { host: H, port: lone.port, scheme: "http", label: `${H}:${lone.port}`, addedAt: PASTE - 1000, name: "Lone" },
];
const key = (u) => `${u}@${H}:${gate.port}`;

// English: Chrome names the keys in its own language (Alt+Umschalttaste+H in German).
const { cdp, close } = await launchWithExtension({ extensionDir: EXT, headless: true, extraArgs: ["--lang=en-US"] });
const errors = [];
cdp.on((m) => {
  if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
});

try {
  const sw = await attachServiceWorker(cdp, ID);
  const w = (e, ms = 60_000) => cdp.evaluate(sw.sessionId, e, ms);
  const session = () => w(`loadSession().then((s) => s && { key: PLACES.keyOf(s.proxy), mode: s.mode, verified: s.verified })`);
  const until = async (fn, ms = 20_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await fn().catch(() => false)) return true;
      await sleep(250);
    }
    return false;
  };
  await w(`chrome.storage.local.set({ hproxy_byo: ${JSON.stringify(SAVED)}, hproxy_last_own: { kind: "pin", key: ${JSON.stringify(key("s2"))} } }).then(() => true)`);

  /* ── 1. Keyboard shortcuts ── */
  const page = await newPage(cdp, { width: 400, height: 600 });
  const js = (e, ms) => cdp.evaluate(page.sessionId, e, ms);
  await navigate(cdp, page.sessionId, `${ORIGIN}/popup.html`);
  await sleep(600);
  const keys = await js(`chrome.commands.getAll().then((all) => all.map((c) => c.name + "=" + (c.shortcut || "none")).sort().join(" | "))`);
  record("Chrome has the three shortcuts", /_execute_action=Alt\+Shift\+H/.test(keys) && /toggle-proxy=Alt\+P/.test(keys) && /new-ip=Alt\+N/.test(keys), keys);

  await w(`onShortcut("toggle-proxy").then(() => true)`);
  const on2 = await until(async () => (await session())?.key === key("s2"));
  record("the on/off shortcut connects your proxy used last", on2, JSON.stringify(await session()));

  let mark = gate.stats.users.length;
  await w(`onShortcut("new-ip").then(() => true)`);
  const on3 = await until(async () => (await session())?.key === key("s3"));
  await sleep(300);
  let seen = gate.stats.users.slice(mark);
  record("New IP on your own proxies: the next session of the paste", on3 && seen.length > 0 && seen.every((u) => u === "s3"), seen.join(","));
  const last = await w(`chrome.storage.local.get("hproxy_last_own").then((o) => o.hproxy_last_own && o.hproxy_last_own.key)`);
  record("the switch goes back to it next time", last === key("s3"), last);

  mark = gate.stats.users.length;
  await w(`onShortcut("new-ip").then(() => true)`);
  const round = await until(async () => (await session())?.key === key("s1"));
  record("New IP goes round the paste", round, JSON.stringify(await session()));

  await w(`onShortcut("toggle-proxy").then(() => true)`);
  record("the on/off shortcut disconnects", await until(async () => (await session()) === null));

  /* ── 2. A proxy alone in its group has no next one ── */
  await w(`pinConnect({ proxy: ${JSON.stringify({ scheme: "http", host: H, port: lone.port })}, label: "lone" }).then(() => true)`);
  const note = await w(`ownNewIp().then((s) => s && s.note)`);
  record("New IP with no other proxy in its group says so, and stays", /no other/i.test(note || "") && (await session())?.key === `${H}:${lone.port}`, note);
  await w(`disconnect().then(() => true)`);

  /* ── 3. Change IP every N minutes ── */
  const set = await w(`optionSet("rotateMin", 5).then(() => true)`);
  await w(`pinConnect({ proxy: ${JSON.stringify({ scheme: "http", host: H, port: gate.port, username: "s1", password: "p1" })}, label: "s1" }).then(() => true)`);
  const alarm = await w(`chrome.alarms.get("hproxy-rotate").then((a) => a ? a.periodInMinutes : 0)`);
  record("connected, the timed change is planned every 5 minutes", set && alarm === 5, String(alarm));
  mark = gate.stats.users.length;
  await w(`rotateNow().then(() => true)`);
  const rotated = await until(async () => (await session())?.key === key("s2"));
  seen = gate.stats.users.slice(mark);
  record("a timed change moves to the next session, as New IP", rotated && seen.every((u) => u === "s2"), seen.join(","));
  await w(`disconnect().then(() => true)`);
  const gone = await w(`chrome.alarms.get("hproxy-rotate").then((a) => !a)`);
  record("disconnected, nothing is planned", gone);
  await w(`optionSet("rotateMin", 0).then(() => true)`);

  /* ── 4. Reconnect when Chrome starts ── */
  await w(`pinConnect({ proxy: ${JSON.stringify({ scheme: "http", host: H, port: lone.port })}, label: "lone" }).then(() => true)`);
  await w(`chromeStarted().then(() => true)`);
  record("on (as before): Chrome starts connected", (await session())?.key === `${H}:${lone.port}`);
  await w(`optionSet("reconnect", false).then(() => true)`);
  await w(`chromeStarted().then(() => true)`);
  record("off: Chrome starts on your own address", await until(async () => (await session()) === null));
  await w(`optionSet("reconnect", true).then(() => true)`);

  /* ── 5. Save data ── */
  const tab = await newPage(cdp, { width: 800, height: 600 });
  const visit = async () => {
    const from = asked.length;
    await navigate(cdp, tab.sessionId, `http://${SITE}/page.html?${Date.now()}`, 15_000);
    await sleep(500);
    return asked.slice(from);
  };
  await w(`pinConnect({ proxy: ${JSON.stringify({ scheme: "http", host: H, port: lone.port })}, label: "lone" }).then(() => true)`);
  let got = await visit();
  record("Save data off: the page and its picture load through the proxy", got.some((p) => p.startsWith("/page")) && got.some((p) => p.startsWith("/pic")), got.join(" "));
  await w(`optionSet("saveData", true).then(() => true)`);
  const rules = await w(`chrome.declarativeNetRequest.getSessionRules().then((r) => r.map((x) => x.condition.resourceTypes.join("+")).join(" | "))`);
  got = await visit();
  record("Save data on: the page loads, its picture is never asked for", /image/.test(rules) && got.some((p) => p.startsWith("/page")) && !got.some((p) => p.startsWith("/pic")), `${rules} · ${got.join(" ")}`);
  await w(`disconnect().then(() => true)`);
  const after = await w(`chrome.declarativeNetRequest.getSessionRules().then((r) => r.length)`);
  record("disconnected, pictures load again (no rule left)", after === 0, String(after));
  await w(`optionSet("saveData", false).then(() => true)`);

  /* ── 6. "This site" in the popup ── */
  await w(`pinConnect({ proxy: ${JSON.stringify({ scheme: "http", host: H, port: lone.port })}, label: "lone" }).then(() => true)`);
  // The popup opened as a tab sees itself as the active tab: the site's tab is given to it.
  await js(`chrome.tabs.query = async () => [{ id: 424242, url: "https://www.youtube.com/watch?v=1" }]; true`);
  await w(`notifyStatus(), true`);
  // The line: the site's name, and the way chosen in its select (routes.js, 1.2.0).
  const line = () =>
    js(`document.getElementById("siteNow").hidden ? "" : document.getElementById("siteHost").textContent + " | " + document.getElementById("siteVia").value`);
  const choose = (via) =>
    js(`(() => { const s = document.getElementById("siteVia"); s.value = ${JSON.stringify(via)}; s.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
  record("connected, the popup says this site goes through your proxy", await until(async () => (await line()) === "youtube.com | proxy"), await line());
  // The rules as kept, in the detail: a failure says what was written.
  const routesKept = () => w(`chrome.storage.local.get("hproxy_routes").then((o) => JSON.stringify(o.hproxy_routes || null))`);
  await choose("direct");
  const skipped = await until(async () => (await routesKept()) === JSON.stringify({ rest: "proxy", rules: [{ site: "youtube.com", via: "direct" }] }) && (await line()) === "youtube.com | direct");
  record("one choice: youtube.com goes without a proxy", skipped, `${await line()} · ${await routesKept()}`);
  const lonely = `${H}:${lone.port}`;
  await choose(lonely);
  const through = await until(async () => JSON.parse(await routesKept())?.rules?.[0]?.via === lonely && (await line()) === `youtube.com | ${lonely}`);
  record("another: always through one saved proxy", through, `${await line()} · ${await routesKept()}`);
  await choose("proxy");
  const back = await until(async () => JSON.parse(await routesKept())?.rules?.length === 0 && (await line()) === "youtube.com | proxy");
  record("back to your proxy: the rule goes, the list holds only what differs", back, `${await line()} · ${await routesKept()}`);
  await w(`disconnect().then(() => true)`);

  /* ── 7. The quiet rating ask ── */
  const day = 86_400_000;
  const rate = (r) => w(`chrome.storage.local.set({ hproxy_rate: ${JSON.stringify(r)} }).then(() => true)`);
  const asks = async () => {
    await navigate(cdp, page.sessionId, `${ORIGIN}/popup.html`);
    await sleep(700);
    return js(`!document.getElementById("rateAsk").hidden`);
  };
  await rate({ since: Date.now() - 2 * day, good: 5 });
  record("not in the first week", !(await asks()));
  await rate({ since: Date.now() - 8 * day, good: 2 });
  record("not before three good days", !(await asks()));
  await rate({ since: Date.now() - 8 * day, good: 3 });
  record("after a week and three good days it asks, quietly", await asks());
  /* "Not now" writes its answer after the click returns: read it once it landed, or the test copies
     the old count back (2026-11-11, one more read at the popup's start made that race visible). */
  const rateOnce = async (asked) => {
    for (let i = 0; i < 30; i++) {
      const r = await w(`chrome.storage.local.get("hproxy_rate").then((o) => o.hproxy_rate)`);
      if (r?.asked === asked) return r;
      await sleep(100);
    }
    return w(`chrome.storage.local.get("hproxy_rate").then((o) => o.hproxy_rate)`);
  };
  await js(`document.getElementById("rateLater").click(); true`);
  const later = await rateOnce(1);
  record("Not now: asked once, quiet for a month", later.asked === 1 && later.until > Date.now() + 29 * day && !(await asks()));
  await rate({ ...later, until: Date.now() - 1 });
  record("a month later it asks once more", await asks());
  await js(`document.getElementById("rateLater").click(); true`);
  const twice = await rateOnce(2);
  await rate({ ...twice, until: Date.now() - 1 });
  record("asked twice: never again", !(await asks()));
  await rate({ since: Date.now() - 8 * day, good: 3 });
  await asks();
  await js(`document.getElementById("rateGo").click(); true`);
  await sleep(600);
  const { targetInfos } = await cdp.send("Target.getTargets");
  const store = targetInfos.find((t) => t.url.includes("chromewebstore.google.com/detail/"));
  const done = await w(`chrome.storage.local.get("hproxy_rate").then((o) => o.hproxy_rate.done === true)`);
  record("Rate it opens the store's review page, and it never asks again", !!store && done && !(await asks()), store?.url || "no tab");

  /* ── 8. The removal question waits for its page (round 6) ── */
  // The worker's own requests swapped for a moment, so the answer does not depend on the website's release.
  const looks = () => w(`globalThis.__looks || 0`);
  const answerWith = (ok) => w(`(globalThis.__realFetch ||= fetch, globalThis.fetch = async () => { globalThis.__looks = (globalThis.__looks || 0) + 1; return { ok: ${ok}, status: ${ok ? 200 : 404} }; }, true)`);
  const kept = () => w(`chrome.storage.local.get("hproxy_removed_page").then((o) => JSON.stringify(o.hproxy_removed_page || {}))`);
  await w(`chrome.storage.local.remove("hproxy_removed_page").then(() => true)`);
  await answerWith(false);
  await w(`pointRemovalPage().then(() => true)`);
  const notYet = JSON.parse(await kept());
  await w(`pointRemovalPage().then(() => true)`);
  record("the page not live: nothing is set, and it is not asked again for hours", !notYet.live && notYet.lookedAt > 0 && (await looks()) === 1, `${JSON.stringify(notYet)}, ${await looks()} look(s)`);
  await w(`chrome.storage.local.set({ hproxy_removed_page: { lookedAt: Date.now() - 13 * 3600000 } }).then(() => true)`);
  await answerWith(true);
  await w(`pointRemovalPage().then(() => true)`);
  await w(`pointRemovalPage().then(() => true)`);
  const live = JSON.parse(await kept());
  record("the page live: set, and never asked again", live.live === true && (await looks()) === 2, `${JSON.stringify(live)}, ${await looks()} look(s)`);
  await w(`(globalThis.fetch = globalThis.__realFetch, true)`);

  record("no script error on any page", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await close();
  for (const p of [gate, lone]) await p.close();
  site.close();
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length} of ${results.length} passed`);
process.exit(failed.length ? 1 : 0);
