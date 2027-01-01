/* ============================================================
   THE LOG on "Your proxies", in a real Chrome (1.2.0).

     node tests/e2e/log.mjs

   Round 10, item 46: the pages loaded while the page is open, each
   with the way its rule sent it and how it ended. Two proxies of this
   machine, each knowing a site name only it can reach (test-proxy.mjs),
   so a row's way is checked against where Chrome really sent the page:

     a  a site through the connected proxy, by name, answered 200
     b  a site whose rule sends it through the second saved proxy
     c  localhost, never through a proxy
     d  a site no proxy can reach: Chrome's reason, by its name
     e  the extension's own requests stay out; folded it only counts;
        Clear empties it; nothing of it is stored

   Chrome for Testing, a throwaway profile. Exit code 0 when every check passed.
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
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${pass || !detail ? "" : `  ${detail}`}`);
}

// A site of this machine that says its own name.
const site = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end(`hello from ${req.headers.host}`);
});
await new Promise((r) => site.listen(0, "0.0.0.0", r));
const PORT = site.address().port;

const A = await startTestProxy({ user: "alice", pass: "a-pass", hosts: { "only-a.test": "127.0.0.1" } });
const B = await startTestProxy({ user: "bob", pass: "b-pass", hosts: { "only-b.test": "127.0.0.1" } });
const proxyA = { scheme: "http", host: "127.0.0.1", port: A.port, username: "alice", password: "a-pass", name: "Office line" };
const proxyB = { scheme: "http", host: "127.0.0.1", port: B.port, username: "bob", password: "b-pass", name: "Shop account" };
const keyA = `alice@127.0.0.1:${A.port}`;
const keyB = `bob@127.0.0.1:${B.port}`;

const { cdp, close } = await launchWithExtension({ extensionDir: EXT, headless: true });
try {
  const sw = await attachServiceWorker(cdp, ID);
  const w = (expr, ms = 60_000) => cdp.evaluate(sw.sessionId, expr, ms);
  await w(`chrome.storage.local.set({ hproxy_byo: ${JSON.stringify([proxyA, proxyB])} }).then(() => true)`);
  const conn = await w(`pinConnect({ proxy: ${JSON.stringify(proxyA)}, label: ${JSON.stringify(keyA)} }).then((s) => !!s)`);
  const ruled = await w(`setRoutes({ rest: "proxy", rules: [{ site: "only-b.test", via: ${JSON.stringify(keyB)} }] }).then(() => true)`);
  record("connected to the first proxy, the second one's site ruled through it", conn && ruled);

  const page = await newPage(cdp, { width: 1100, height: 900 });
  const js = (e, ms) => cdp.evaluate(page.sessionId, e, ms);
  await navigate(cdp, page.sessionId, `${ORIGIN}/proxies.html`);
  await sleep(700);
  const rows = () => js(`[...document.querySelectorAll("#logRows .log-row")].map((r) => [...r.children].map((c) => c.textContent))`);
  const folded = await js(`({ body: document.getElementById("logBody").hidden, meta: document.getElementById("logMeta").textContent })`);

  // The pages, in a tab of their own.
  const tab = await newPage(cdp);
  const load = (url) => navigate(cdp, tab.sessionId, url, 15_000);
  await load(`http://only-a.test:${PORT}/hello`);
  await load(`http://only-b.test:${PORT}/`);
  await load(`http://localhost:${PORT}/`);
  await load(`http://nowhere.test:${PORT}/`);
  // The extension's own request meanwhile: a probe through the proxy, from no tab.
  await w("probeExit(5000).then(() => true)");
  await sleep(800);

  const meta = await js(`document.getElementById("logMeta").textContent`);
  record("folded, it only counts: 4 pages since the page opened", folded.body && meta === "4 pages since this page opened", JSON.stringify({ folded, meta }));
  await js(`document.getElementById("logFold").click(); true`);
  await sleep(300);
  const r = await rows();
  const row = (re) => r.find((x) => re.test(x[1]));
  const a = row(/^only-a\.test\/hello$/);
  const b = row(/^only-b\.test$/);
  const c = row(/^localhost$/);
  const d = row(/^nowhere\.test$/);
  record("a. a site through the connected proxy, by its name, answered 200", a?.[2] === "Through Office line" && a?.[3] === "200", JSON.stringify(a));
  record("b. a site whose rule sends it through the second saved proxy", b?.[2] === "Through Shop account, by its rule" && b?.[3] === "200", JSON.stringify(b));
  record("c. localhost, never through a proxy", c?.[2] === "No proxy, always" && c?.[3] === "200", JSON.stringify(c));
  record("d. a site no proxy can reach: Chrome's reason by its name, or the proxy's answer", !!d && d[2] === "Through Office line" && d[3] !== "200", JSON.stringify(d));
  record("e. the extension's own requests stay out: four rows, newest first", r.length === 4 && r[0][1] === "nowhere.test", JSON.stringify(r.map((x) => x[1])));
  // Proof that the ways are Chrome's, not only words: each proxy carried its own site.
  record("the proxies really carried those sites", A.stats.targets.some((t) => t.startsWith("only-a.test")) && B.stats.targets.some((t) => t.startsWith("only-b.test")), JSON.stringify({ a: A.stats.targets, b: B.stats.targets }));
  await js(`document.getElementById("logClear").click(); true`);
  await sleep(200);
  const cleared = await js(`({ rows: document.querySelectorAll("#logRows .log-row").length, none: !document.getElementById("logNone").hidden, clear: document.getElementById("logClear").hidden })`);
  record("e. Clear empties it", cleared.rows === 0 && cleared.none && cleared.clear, JSON.stringify(cleared));
  const stored = await w(`chrome.storage.local.get(null).then((o) => JSON.stringify(o).includes("only-a.test/hello") || JSON.stringify(o).includes("nowhere.test"))`);
  record("e. nothing of it is stored", stored === false, String(stored));
} catch (e) {
  record("the run itself", false, e?.stack || String(e));
} finally {
  await close();
  site.close();
  await A.close();
  await B.close();
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
