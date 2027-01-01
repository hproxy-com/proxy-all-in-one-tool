/* ============================================================
   THE HPROXY ACCOUNT, in a real Chrome (1.2.0): signing in, plans,
   New IP from a plan, the copy of your list in the account.

     node tests/e2e/account.mjs

   Signing in is a choice, for example to keep the list in the account.
   hproxy.com is stood in for by a stand-in of its
   API inside the extension (its fetch, for /api/v1/ only), never anyone's
   account; Chrome's sign-in window by a stand-in that comes back with a
   key, the way /extension/connect sends it. The proxy of the plan is a
   gateway of this machine with a login per session (test-proxy.mjs), and
   Chrome's own proxy engine carries the traffic, nothing faked there:

     a  signed out: no plans card, the empty list offers the sign-in,
        nothing asked of hproxy.com
     b  "Your proxies" at #account: the dialog; Sign in asks
        /extension/connect with this extension's id and keeps the key
     c  signed in, the popup's card: the plan, what is left, its countries,
        a country's cities (one of each), rotating and the sticky lengths;
        Connect asks the plan for one HTTP line with the choices, Chrome
        goes through that session, the line is not saved in the list
     d  New IP on a sticky line: the plan's next session, carried
     e  New IP on a rotating line: the same line, Chrome logs in again
        (its open tunnels closed, so the gateway gives another address)
     f  the switch from the keyboard: the plan again, with its choices
     g  the copy: on sends the list (logins in, test results out); a test's
        answers send nothing; a rename goes up seconds later; "Bring my
        account's list here" adds only what is missing; off deletes it
     h  a key hproxy.com refuses: signed out, the popup's card goes

   Chrome for Testing, a throwaway profile. Exit code 0 when every check passed.
   ============================================================ */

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
async function waitFor(check, ms = 20_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await check()) return true;
    await sleep(250);
  }
  return false;
}

/* hproxy.com's API, stood in for in a page or the worker (installed into each): the doors the
   extension calls, answered the way hproxy-backend answers them (routes/api_v1/keyed.rs,
   routes/extension.rs), and every call noted. Everything else goes out as before (the exit probe). */
function installApi(cfg) {
  if (self.__api) return true;
  const real = self.fetch.bind(self);
  const api = (self.__api = { calls: [], library: null, made: 0 });
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  self.fetch = async (input, opts = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith("https://hproxy.com/api/v1/")) return real(input, opts);
    const path = url.slice("https://hproxy.com".length);
    const method = String(opts.method || "GET").toUpperCase();
    const key = opts.headers?.["X-API-Key"] || "";
    const body = opts.body ? JSON.parse(opts.body) : null;
    api.calls.push({ method, path, key, body });
    if (key !== cfg.key) return json(401, { error: "Unauthorized. Provide a valid API key in the X-API-Key header.", code: "unauthorized" });
    if (path === "/api/v1/plans") return json(200, { plans: cfg.plans });
    if (/^\/api\/v1\/plans\/[^/]+\/generate$/.test(path) && method === "POST") {
      api.made += 1;
      // A sticky line names its session; a rotating line is the same every time.
      const user = body.stickyMinutes ? `cust-session-${api.made}` : "cust-rotating";
      return json(200, { lines: [`127.0.0.1:${cfg.port}:${user}:${cfg.pass}`], productId: "residential-premium" });
    }
    if (/\/geo\/countries/.test(path)) return json(200, { countries: [{ code: "us", name: "United States" }, { code: "de", name: "Germany" }, { code: "xxx", name: "Not a country" }] });
    // The three shapes the networks answer cities in, one named twice.
    if (/\/geo\/cities/.test(path)) return json(200, { cities: [{ name: "Berlin" }, { name: "Munich", value: "munich" }, { name: "Berlin" }] });
    if (path === "/api/v1/extension/library") {
      if (method === "GET") return json(200, { proxies: api.library || [], count: (api.library || []).length, updatedAt: null });
      if (method === "PUT") {
        api.library = body.proxies;
        return json(200, { ok: true, count: api.library.length, updatedAt: new Date().toISOString() });
      }
      if (method === "DELETE") {
        api.library = null;
        return json(200, { ok: true });
      }
    }
    return json(404, { error: "Not found.", code: "not_found" });
  };
  return true;
}

const PLAN = {
  id: "plan-1",
  name: "Residential Premium",
  label: null,
  status: "active",
  product: "RESIDENTIAL_PREMIUM",
  productId: "residential-premium",
  productState: "active",
  dataGbRemaining: 12.43,
  dataGbTotal: 25,
  expiresAt: null,
  createdAt: "2026-11-01T00:00:00.000Z",
  topUpExtends: true,
  generate: {
    protocols: ["http", "socks5"],
    maxCount: 1000,
    maxStickyMinutes: 120,
    minStickyMinutes: 1,
    stickyTakesDuration: true,
    udp: false,
    targeting: { country: true, state: true, city: true, isp: false, asn: false, advanced: false },
  },
};
const PASS = "secret-pass";
const logins = { "cust-rotating": PASS };
for (let i = 1; i <= 30; i++) logins[`cust-session-${i}`] = PASS;
const gate = await startTestProxy({ logins });
const cfg = { key: "hpx_test_key", port: gate.port, pass: PASS, plans: [PLAN] };
const INSTALL = `(${installApi})(${JSON.stringify(cfg)})`;

const { cdp, close } = await launchWithExtension({ extensionDir: EXT, headless: true });
try {
  const sw = await attachServiceWorker(cdp, ID);
  const w = (expr, ms = 60_000) => cdp.evaluate(sw.sessionId, expr, ms);
  await w(INSTALL);
  const control = await newPage(cdp);
  await navigate(cdp, control.sessionId, `${ORIGIN}/tests/e2e/blank.html`);
  const ask = (msg) => cdp.evaluate(control.sessionId, `chrome.runtime.sendMessage(${JSON.stringify(msg)})`, 60_000);
  const session = () => w(`loadSession().then((s) => s ? { user: s.proxy.username, verified: s.verified, plan: s.plan, label: s.label } : null)`);
  const made = () => w(`self.__api.calls.filter((c) => c.path.endsWith("/generate")).map((c) => c.body)`);

  /** The popup, with the stand-in API in it before its scripts run. */
  const popup = await newPage(cdp, { width: 384, height: 600 });
  const ps = popup.sessionId;
  await cdp.send("Page.enable", {}, ps);
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: INSTALL }, ps);
  const inPopup = (expr) => cdp.evaluate(ps, expr);
  const openPopup = async () => {
    await navigate(cdp, ps, `${ORIGIN}/popup.html`);
    await sleep(1200);
  };

  /* ── a. signed out ── */
  await openPopup();
  const out = await inPopup(`({ card: !document.getElementById("plansBlock").hidden, ask: !!document.getElementById("emptySignIn"), head: document.getElementById("accountBtn").classList.contains("is-signed"), title: document.getElementById("accountBtn").title, calls: self.__api.calls.length })`);
  record("a. signed out: no plans card, the empty list offers Sign in with HProxy, the head is empty", !out.card && out.ask && !out.head && out.title === "Sign in with HProxy", JSON.stringify(out));
  record("a. signed out: nothing asked of hproxy.com", out.calls === 0 && (await w("self.__api.calls.length")) === 0, JSON.stringify(out));

  /* ── b. sign in on "Your proxies" ── */
  const page = await newPage(cdp);
  const pg = page.sessionId;
  await navigate(cdp, pg, `${ORIGIN}/proxies.html#account`);
  await sleep(800);
  const dlg = await cdp.evaluate(pg, `({ open: !document.getElementById("accountDialog").hidden, title: document.getElementById("accountTitle").textContent, btn: document.getElementById("accountBtnWords").textContent })`);
  record("b. proxies.html#account opens the account dialog", dlg.open && dlg.title === "Sign in with HProxy" && dlg.btn === "Sign in", JSON.stringify(dlg));
  // Chrome's sign-in window, stood in for: back at this extension's address with the key in the fragment.
  await cdp.evaluate(
    pg,
    `Object.defineProperty(chrome.identity, "launchWebAuthFlow", { configurable: true, value: async (o) => { window.__asked = o; return "https://${ID}.chromiumapp.org/#key=${cfg.key}"; } }); true`,
  );
  await cdp.evaluate(pg, `document.getElementById("accountSignIn").click(); true`);
  await sleep(900);
  const signed = await cdp.evaluate(pg, `({ asked: window.__asked, title: document.getElementById("accountTitle").textContent, inside: !document.getElementById("accountIn").hidden, said: document.getElementById("accountMsg").textContent, btn: document.getElementById("accountBtnWords").textContent, copy: document.getElementById("copySaid").textContent })`);
  const kept = await w(`chrome.storage.local.get("hproxy_apikey").then((o) => o.hproxy_apikey || "")`);
  record(
    "b. Sign in opens /extension/connect with this extension's id, interactive, and keeps the key",
    signed.asked?.url === `https://hproxy.com/extension/connect?ext=${ID}` && signed.asked?.interactive === true && kept === cfg.key,
    JSON.stringify({ signed, kept }),
  );
  record("b. the dialog turns into the account, its copy off", signed.title === "Your HProxy account" && signed.inside && signed.btn === "Account" && /^Off/.test(signed.copy), JSON.stringify(signed));

  /* ── c. the popup's card, and Connect ── */
  await openPopup();
  const card = await inPopup(`(() => { const $ = (i) => document.getElementById(i); return { shown: !$("plansBlock").hidden, title: $("planTitle").textContent, left: $("planLeft").textContent, pick: $("planPick").hidden, countries: [...$("planCountry").options].map((o) => o.value), sessions: [...$("planSession").options].map((o) => o.textContent), city: !$("planCity").hidden, cityOff: $("planCity").disabled, head: $("accountBtn").classList.contains("is-signed"), ask: !!$("emptySignIn") }; })()`);
  record(
    "c. signed in: the card names the plan and what is left, the head is filled, the empty list stops asking",
    card.shown && card.title === "Residential Premium" && card.left === "12.4 GB left" && card.pick && card.head && !card.ask,
    JSON.stringify(card),
  );
  record("c. its countries (codes only, by name) and its sessions (rotating, then the sticky lengths)", card.countries.join() === ",DE,US" && card.sessions.join("|") === "Rotating IP|Sticky · 10 min|Sticky · 30 min|Sticky · 1 hour|Sticky · 2 hours" && card.city && card.cityOff, JSON.stringify(card));
  await inPopup(`(() => { const s = document.getElementById("planCountry"); s.value = "DE"; s.dispatchEvent(new Event("change")); return true; })()`);
  await sleep(700);
  const cities = await inPopup(`({ list: [...document.getElementById("planCity").options].map((o) => o.value), off: document.getElementById("planCity").disabled })`);
  record("c. a country chosen: its cities, one of each, the gateway's own names", cities.list.join() === ",Berlin,munich" && !cities.off, JSON.stringify(cities));
  await inPopup(`(() => { const c = document.getElementById("planCity"); c.value = "munich"; c.dispatchEvent(new Event("change")); const s = document.getElementById("planSession"); s.value = "10"; s.dispatchEvent(new Event("change")); document.getElementById("planGo").click(); return true; })()`);
  await waitFor(async () => (await session())?.verified === true);
  const first = await made();
  record("c. Connect asks the plan for one HTTP line with the country, the city and 10 minutes", JSON.stringify(first[0]) === JSON.stringify({ protocol: "http", count: 1, country: "DE", city: "munich", stickyMinutes: 10 }), JSON.stringify(first));
  const s1 = await session();
  record("c. Chrome goes through that session of the plan, and it answered", s1?.user === "cust-session-1" && s1.verified === true && s1.plan?.id === "plan-1" && gate.stats.users.includes("cust-session-1"), JSON.stringify({ s1, users: gate.stats.users.slice(-3) }));
  await sleep(600);
  const hero = await inPopup(`({ title: document.getElementById("statusTitle").textContent, through: document.getElementById("throughLabel").textContent + " " + document.getElementById("throughName").textContent, main: !document.getElementById("main").hidden, go: document.getElementById("planGoWords").textContent, goOff: document.getElementById("planGo").disabled, newIp: !document.getElementById("newIpBtn").hidden, newIpTitle: document.getElementById("newIpBtn").title })`);
  record(
    "c. back on the top: Connected, through the plan by its name, New IP from the plan, the card's button Connected",
    hero.title === "Connected" && hero.main && /^Connected through Residential Premium/.test(hero.through) && hero.go === "Connected" && hero.goOff && hero.newIp && hero.newIpTitle === "A new IP from your plan",
    JSON.stringify(hero),
  );
  const savedCount = await w(`chrome.storage.local.get("hproxy_byo").then((o) => (o.hproxy_byo || []).length)`);
  record("c. the plan's line is not saved in your list", savedCount === 0, `saved: ${savedCount}`);

  /* ── d. New IP on a sticky line ── */
  const usersBefore = gate.stats.users.length;
  const n1 = await ask({ type: "ownNewIp" });
  const s2 = await session();
  const second = (await made())[1];
  record(
    "d. New IP on a sticky line: the plan's next session, same choices, and it answered",
    n1?.ok && s2?.user === "cust-session-2" && s2.verified === true && JSON.stringify(second) === JSON.stringify(first[0]),
    JSON.stringify({ n1: n1?.error, s2, second }),
  );
  record("d. the gateway carried the next session", gate.stats.users.slice(usersBefore).includes("cust-session-2"), JSON.stringify(gate.stats.users.slice(usersBefore)));

  /* ── e. New IP on a rotating line ── */
  const rot = await ask({ type: "planConnect", plan: { id: "plan-1", name: "Residential Premium" }, choice: { country: "US", city: "", sticky: 0 } });
  const s3 = await session();
  record("e. a rotating line connects (no sticky length asked)", rot?.ok && s3?.user === "cust-rotating" && s3.verified === true && !("stickyMinutes" in (await made()).at(-1)), JSON.stringify({ rot: rot?.error, s3 }));
  const challenged = gate.stats.challenges;
  const n2 = await ask({ type: "ownNewIp" });
  const s4 = await session();
  record(
    "e. New IP on a rotating line: the same line, and Chrome had to log in again (its tunnels closed)",
    n2?.ok && s4?.user === "cust-rotating" && s4.verified === true && gate.stats.challenges > challenged,
    JSON.stringify({ n2: n2?.error, s4, challenges: [challenged, gate.stats.challenges] }),
  );

  /* ── f. the switch from the keyboard ── */
  await ask({ type: "disconnect" });
  const before = (await made()).length;
  await w("shortcutToggle().then(() => true)");
  await waitFor(async () => (await session())?.verified === true);
  const s5 = await session();
  const again = (await made()).slice(before);
  record("f. the switch from the keyboard connects the plan again, with its choices", s5?.plan?.country === "US" && again.length === 1 && again[0].country === "US", JSON.stringify({ s5, again }));
  await ask({ type: "disconnect" });

  /* ── g. the copy of your list in the account ── */
  const puts = async () => (await w(`self.__api.calls.filter((c) => c.path === "/api/v1/extension/library" && c.method === "PUT").length`));
  await ask({
    type: "savedEdit",
    op: "keep",
    entries: [
      { host: "198.51.100.7", port: 8080, scheme: "http", username: "u", password: "p", name: "Office" },
      { host: "192.0.2.44", port: 1080, scheme: "socks5" },
    ],
  });
  await sleep(300);
  const on = await ask({ type: "copySet", on: true });
  let library = await w("self.__api.library");
  record(
    "g. switched on: the list goes up at once, its logins in, nothing of its tests",
    on?.ok && on.copy?.on && library?.length === 2 && library.some((x) => x.username === "u" && x.password === "p" && x.name === "Office") && library.every((x) => !("last" in x) && !("label" in x)),
    JSON.stringify({ on, library }),
  );
  const putsOn = await puts();
  await w(`saveLastChecks(new Map([["u@198.51.100.7:8080", { ok: true, ms: 80 }]])).then(() => true)`);
  const tested = await w(`chrome.storage.local.get("hproxy_byo").then((o) => o.hproxy_byo.find((x) => x.host === "198.51.100.7").last?.ms)`);
  await sleep(5500);
  record("g. a test's answers (kept with the list) send nothing", tested === 80 && (await puts()) === putsOn, `tested ${tested}, puts ${putsOn} -> ${await puts()}`);
  await ask({ type: "savedEdit", op: "update", changes: { "u@198.51.100.7:8080": { name: "Office 2" } } });
  await sleep(5500);
  library = await w("self.__api.library");
  record("g. a rename goes up a few seconds later, once", (await puts()) === putsOn + 1 && library.some((x) => x.name === "Office 2"), JSON.stringify(library));
  const copyNow = await ask({ type: "accountGet" });
  record("g. the copy says when and how many", copyNow?.copy?.on && copyNow.copy.count === 2 && copyNow.copy.at > Date.now() - 60_000 && !copyNow.copy.error, JSON.stringify(copyNow?.copy));
  await w(`self.__api.library.push({ host: "203.0.113.9", port: 3128, scheme: "http", name: "From the other computer" }); true`);
  const pull = await ask({ type: "copyPull" });
  const here = await w(`chrome.storage.local.get("hproxy_byo").then((o) => o.hproxy_byo.map((x) => x.name || x.host))`);
  record("g. Bring my account's list here: adds only what was missing, changes nothing here", pull?.ok && pull.added === 1 && pull.already === 2 && here.includes("From the other computer") && here.includes("Office 2"), JSON.stringify({ pull, here }));
  const off = await ask({ type: "copySet", on: false });
  await sleep(5000);
  const lastCall = await w(`self.__api.calls.filter((c) => c.path === "/api/v1/extension/library").at(-1)`);
  record("g. switched off: the copy is deleted from the account, and nothing sends it again", off?.ok && !off.copy?.on && (await w("self.__api.library")) === null && lastCall?.method === "DELETE", JSON.stringify({ off, lastCall }));

  /* ── h. a key hproxy.com refuses ── */
  await w(`chrome.storage.local.set({ hproxy_apikey: "hpx_revoked" }).then(() => true)`);
  await openPopup();
  await sleep(600);
  const gone = await inPopup(`({ card: !document.getElementById("plansBlock").hidden, head: document.getElementById("accountBtn").classList.contains("is-signed") })`);
  const left = await w(`chrome.storage.local.get("hproxy_apikey").then((o) => o.hproxy_apikey || "")`);
  record("h. a refused key signs out: the key is gone, the card and the filled head with it", !gone.card && !gone.head && left === "", JSON.stringify({ gone, left }));
} catch (e) {
  record("the run itself", false, e?.stack || String(e));
} finally {
  await close();
  await gate.close();
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
