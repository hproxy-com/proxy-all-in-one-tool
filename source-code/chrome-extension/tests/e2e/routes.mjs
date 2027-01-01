/* ============================================================
   RULES, in a real Chrome (1.2.0): each site the way its rule says.

     node tests/e2e/routes.mjs

   A rule sends a
   site through the connected proxy, through no proxy, or always through
   one of the saved proxies (routes.js). Checked with Chrome's own proxy
   engine, nothing faked:

     a  two proxies of this machine, each knowing a site name only it can
        reach: the connected proxy carries its own, a rule sends the other's
        through the second proxy, with that proxy's own login
     b  a rule without a proxy: the site never reaches either proxy
     c  two logins at one address are refused when the rule is written
     d  a rule's proxy that is no longer saved: its site goes through the
        connected proxy, never straight out, and the rules say so
     e  a rule's proxy that refuses its login: asked a few times at most,
        never the connected proxy's password
     f  the sites rule of 1.1.0 (all except) is carried over once

   Chrome for Testing, a throwaway profile; nothing leaves this machine.
   Exit code 0 when every check passed.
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

/* A site of this machine that says its own name. Listens on every local address, so 127.0.0.2
   reaches it straight, without a proxy. */
const site = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end(`hello from ${req.headers.host}`);
});
await new Promise((r) => site.listen(0, "0.0.0.0", r));
const SITE_PORT = site.address().port;

// Two proxies with logins; each knows one name the other does not.
const A = await startTestProxy({ user: "alice", pass: "a-pass", hosts: { "only-a.test": "127.0.0.1" } });
const B = await startTestProxy({ user: "bob", pass: "b-pass", hosts: { "only-b.test": "127.0.0.1" } });
const proxyA = { scheme: "http", host: "127.0.0.1", port: A.port, username: "alice", password: "a-pass" };
const proxyB = { scheme: "http", host: "127.0.0.1", port: B.port, username: "bob", password: "b-pass" };
const keyB = `bob@127.0.0.1:${B.port}`;

const { cdp, close } = await launchWithExtension({ extensionDir: EXT, headless: true });
try {
  const sw = await attachServiceWorker(cdp, ID);
  const w = (expr, ms = 60_000) => cdp.evaluate(sw.sessionId, expr, ms);
  const control = await newPage(cdp);
  await navigate(cdp, control.sessionId, `${ORIGIN}/tests/e2e/blank.html`);
  const ask = (msg) => cdp.evaluate(control.sessionId, `chrome.runtime.sendMessage(${JSON.stringify(msg)})`, 60_000);
  const tab = await newPage(cdp);
  /** Load a page and read what it says, or the error it ended in. */
  const load = async (url) => {
    const nav = await navigate(cdp, tab.sessionId, url, 15_000);
    if (!nav.ok) return `failed: ${nav.error}`;
    return cdp.evaluate(tab.sessionId, "document.body ? document.body.innerText.trim() : ''");
  };
  const saved = (list) => w(`chrome.storage.local.set({ hproxy_byo: ${JSON.stringify(list)} }).then(() => true)`);

  await saved([proxyA, proxyB]);
  const conn = await ask({ type: "pinConnect", proxy: proxyA, label: "A" });
  record("connected to the first proxy", !!conn?.ok, JSON.stringify(conn?.error || ""));

  /* ── a. a rule sends a site through the second proxy, with its own login ── */
  let r = await ask({ type: "routesSet", rest: "proxy", rules: [{ site: "only-b.test", via: keyB }] });
  record("a rule is taken", r?.ok === true, JSON.stringify(r));
  const viaA = await load(`http://only-a.test:${SITE_PORT}/`);
  record("a  the connected proxy carries its own site", viaA === `hello from only-a.test:${SITE_PORT}`, viaA);
  const viaB = await load(`http://only-b.test:${SITE_PORT}/`);
  record("a  the rule's site goes through the second proxy", viaB === `hello from only-b.test:${SITE_PORT}`, viaB);
  record("a  …with the second proxy's own login", B.stats.users.includes("bob") && !B.stats.users.includes("alice"), JSON.stringify(B.stats.users));
  record("a  the first proxy never saw the rule's site", !A.stats.targets.includes("only-b.test"), JSON.stringify(A.stats.targets));

  /* ── b. a site without a proxy reaches neither ── */
  r = await ask({ type: "routesSet", rest: "proxy", rules: [{ site: "only-b.test", via: keyB }, { site: "127.0.0.2", via: "direct" }] });
  const seenA = A.stats.targets.length;
  const seenB = B.stats.targets.length;
  const straight = await load(`http://127.0.0.2:${SITE_PORT}/`);
  record("b  a site without a proxy loads straight", straight === `hello from 127.0.0.2:${SITE_PORT}`, straight);
  /* Only this step's site counts: Chrome asks for the previous page's favicon a moment after that page
     loaded (part a's only-b.test, through the second proxy), and that late request can land in this
     window (seen once on 2026-11-12). */
  const sinceB = [...A.stats.targets.slice(seenA), ...B.stats.targets.slice(seenB)];
  record("b  …and neither proxy carried it", !sinceB.some((t) => t.startsWith("127.0.0.2")), sinceB.join(" | "));

  /* ── c. two logins at one address are refused ── */
  const otherLogin = { ...proxyA, username: "carol", password: "c-pass" };
  await saved([proxyA, proxyB, otherLogin]);
  r = await ask({ type: "routesSet", rest: "proxy", rules: [{ site: "carol.test", via: `carol@127.0.0.1:${A.port}` }] });
  record("c  a rule at the connected proxy's address with another login is refused", r?.ok === false && /another login/.test(r.error || ""), JSON.stringify(r));

  /* ── d. a rule's proxy that is no longer saved ── */
  await ask({ type: "routesSet", rest: "proxy", rules: [{ site: "only-b.test", via: keyB }] });
  await ask({ type: "savedEdit", op: "remove", keys: [keyB] });
  await sleep(400);
  const gone = await ask({ type: "routesGet" });
  record("d  the rules say its proxy is gone", JSON.stringify(gone?.missing) === JSON.stringify(["only-b.test"]), JSON.stringify(gone));
  const before = A.stats.targets.length;
  const fallback = await load(`http://only-b.test:${SITE_PORT}/`);
  // The first proxy cannot reach only-b.test: the page fails, and that proves where it went.
  record("d  its site goes through the connected proxy, never straight", A.stats.targets.slice(before).includes("only-b.test"), `${fallback} | ${A.stats.targets.slice(before)}`);

  /* ── e. a rule's proxy that refuses its login ──
     A proxy that never saw a login: Chrome resends a login an address once accepted (measured
     2026-11-10), so B, which accepted bob's in a, would never ask again. */
  const C = await startTestProxy({ user: "carl", pass: "right", hosts: { "only-c.test": "127.0.0.1" } });
  try {
    const wrongC = { scheme: "http", host: "127.0.0.1", port: C.port, username: "carl", password: "WRONG" };
    await saved([proxyA, wrongC]);
    r = await ask({ type: "routesSet", rest: "proxy", rules: [{ site: "only-c.test", via: `carl@127.0.0.1:${C.port}` }] });
    const refusedPage = await load(`http://only-c.test:${SITE_PORT}/`);
    await load(`http://only-c.test:${SITE_PORT}/again`);
    const after = await ask({ type: "routesGet" });
    const sent = C.stats.tried.filter((u) => u === "carl").length;
    record("e  a refused login is sent once, not again and again", sent >= 1 && sent <= 2, `sent ${sent} times, asked ${C.stats.challenges} times; ${refusedPage}`);
    record("e  …the worker marks that proxy", (after?.refused || []).includes(`127.0.0.1:${C.port}`), JSON.stringify(after?.refused));
    record("e  …and never sends it the connected proxy's login", !C.stats.tried.includes("alice"), JSON.stringify(C.stats.tried));
    record("e  …nor did the other rule's proxy ever get it", !B.stats.tried.includes("alice"), JSON.stringify(B.stats.tried));
  } finally {
    await C.close();
  }

  /* ── f. the sites rule of 1.1.0 is carried over once ── */
  await ask({ type: "disconnect" });
  await w(
    `chrome.storage.local.remove("hproxy_routes").then(() => chrome.storage.local.set({ hproxy_sites: { mode: "except", text: "bank.example\\nmail.example" } })).then(() => true)`,
  );
  // A new worker reads it: stop this one; the next message wakes a fresh one.
  await cdp.send("ServiceWorker.enable", {}, control.sessionId).catch(() => {});
  await cdp.send("ServiceWorker.stopAllWorkers", {}, control.sessionId).catch(() => {});
  await sleep(800);
  const carried = await ask({ type: "routesGet" });
  record(
    "f  All except these, carried over as rules without a proxy",
    carried?.rest === "proxy" && JSON.stringify(carried?.rules) === JSON.stringify([{ site: "bank.example", via: "direct" }, { site: "mail.example", via: "direct" }]),
    JSON.stringify(carried),
  );
} finally {
  await close();
  await A.close();
  await B.close();
  site.close();
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length} of ${results.length} passed`);
process.exit(failed.length ? 1 : 0);
