// HProxy extension: the background service worker.
//
// This worker is the PERSISTENT brain of the extension. The popup is only a
// remote control that opens and closes; the connection itself (which proxy is
// active, moving to a fresh exit, healing when one dies) lives HERE, so it
// keeps working after the popup is gone and survives MV3 worker recycling:
// state is mirrored to chrome.storage.local and read back on wake.
//
// One connection mode, "pin": a proxy the person chose, their own or an HProxy
// plan line. Logins are answered from memory in onAuthRequired. A pin moves
// to the next saved one only when Settings says so. One that stops answering
// is noticed, and the kill switch decides what pages do meanwhile.
//
// Free proxies are gone since 1.1.0: the extension is the connector for your own proxies.
// A copy that updates while on one goes back to the direct connection once
// (retireFreeSession) and the popup says why.
//
// The engine does the IP intelligence; this worker does the browser plumbing.

// Crash reports first, so a crash in anything loaded after it is caught too
// (crash.js: HPROXY_CRASH; on unless switched off in Settings).
importScripts("crash.js");
// The last days of saved proxies, read as the popup reads them (expiry.js:
// HPROXY_EXPIRY). A classic worker loads it this way, at the top.
importScripts("expiry.js");
// The usage counts' book, kept as the apps keep theirs (usage.js: HPROXY_USAGE).
importScripts("usage.js");
// Why a proxy failed, by its name (failure.js, HPROXY_FAILURE).
importScripts("failure.js");
// A site read the way a person writes it (sites.js, HPROXY_SITES), and which way each site goes
// (routes.js, HPROXY_ROUTES, 1.2.0).
importScripts("sites.js");
importScripts("routes.js");
// The optional HProxy account: plans, and the copy of the saved list (account.js, HPROXY_ACCOUNT, 1.2.0).
importScripts("account.js");
// What a saved proxy is, and the computer app's ways of adding and keeping them (places.js, HPROXY_PLACES).
importScripts("places.js");
const PLACES = self.HPROXY_PLACES;
const ROUTES = self.HPROXY_ROUTES;
const ACCOUNT = self.HPROXY_ACCOUNT;

const API = "https://hproxy.com";
const SESSION_KEY = "hproxy_session";

/* The test a proxy must pass before traffic moves to it, and the check one
   that stops answering gets.

   probe.hproxy.com sits behind Cloudflare with a certificate every browser
   trusts, and it is NOT on the bypass list, so this request crosses the
   proxy. It passes only when Chrome itself accepted the certificate, which
   is exactly what a proxy that re-signs HTTPS cannot fake (measured
   2026-09-23: 25 of 30 public proxies forged the certificate). */
const PROBE_URL = "https://probe.hproxy.com/api/free-proxy/echo";
const PROBE_HOST = "probe.hproxy.com";
const PROBE_TIMEOUT_MS = 5000;

/* The lanes (1.0.7): up to four of the person's own proxies are tested at
   once, each through its own name for the same echo (one nginx server, the
   monorepo's deploy/nginx/probe.hproxy.com.conf; DNS proxied like probe). One
   PAC script sends each name through a different proxy (testConfigMany)
   while pages stay where they are; a PAC script sees only the host of an
   https address, so the names must differ. The classic name is always the
   first lane: were the other three ever gone, a list would be tested one
   proxy at a time again, as before 1.0.7. */
const PROBE_LANES = [PROBE_HOST, "probe2.hproxy.com", "probe3.hproxy.com", "probe4.hproxy.com"];

/* A proxy that stops answering fails a burst of requests at once: one check per burst. */
const FAILOVER_DEBOUNCE_MS = 1500;

const OWN_ORIGIN = `chrome-extension://${chrome.runtime.id}`;

// ── In-memory state (rebuilt from storage on wake) ──────────────────────────
/* A connect, New IP or test is running. Errors seen meanwhile belong to it
   and never start another one. */
let busy = false;
/* The proxy a probe is testing right now (pinFind). Its 407 is answered from
   the login under test, never shown to the person as a login box. */
let testingHost = null;
/* Disconnect stops a running search between two tries. */
let stopRequested = false;
let probeAbort = null;

class Stopped extends Error {
  constructor() {
    super("Stopped");
    this.stopped = true;
  }
}

/* One connection change at a time, in the order asked. A second click on
   Quick Connect waits for the first instead of racing it for Chrome's one
   proxy setting. `queued` counts what is waiting or running, so the status
   check can tell "a search owns the setting right now" from "the setting
   was lost". */
let queue = Promise.resolve();
let queued = 0;
function serial(task) {
  queued += 1;
  /* A connection change starts: a recheck still waiting on the proxy in use
     stops at once, so its answer can never be read as the new proxy's. */
  stopRecheck();
  // Every change of the proxy setting is written with the rules (routes), so it waits for them.
  const run = queue.then(
    () => routesRead.then(task),
    () => routesRead.then(task),
  );
  queue = run.catch(() => {});
  run.finally(() => (queued -= 1)).catch(() => {});
  return run;
}
/* What the running task is doing, for the popup: "search" (the next proxy of
   a group is being tried, ownNewIp), "test" (a proxy of their own is being
   tried) or "list" (a list is being tested). */
let busyWith = null;

// ── Login cache (the reason authenticated proxies do not time out) ──────────
// onAuthRequired must answer FAST. Reading chrome.storage.local on every 407
// adds async latency, and right after the MV3 worker wakes with several
// requests queued those reads race and the CONNECT tunnel times out
// (ERR_TUNNEL_CONNECTION_FAILED), a known failure of MV3 proxy extensions.
// So the active proxy's login lives here, answered
// synchronously; storage is read at most once per cold wake.
let activeCreds = null; // { username, password } of the active proxy, or null
let activeMode = null; // "pin" | null
/* Where the connected proxy asks for its login (routes.js addressOf): only it ever gets activeCreds.
   Since 1.2.0 a rule can send a site through another proxy, which must never be handed this one's
   password. */
let activeAddress = null;
let hydrated = false;
let hydration = null; // shared promise: N queued challenges, ONE storage read

function hydrate() {
  if (!hydration) {
    // The rules' own logins (routeLogins) are read with the rules, before any answer.
    hydration = Promise.all([loadSession(), routesRead]).then(([s]) => {
      if (!hydrated) remember(s);
    });
  }
  return hydration;
}

/** Memory follows the session: called on connect, disconnect and wake. */
function remember(session) {
  activeMode = session?.mode || null;
  activeAddress = session?.proxy ? ROUTES.addressOf(session.proxy) : null;
  routeRefused.clear();
  activeCreds = session?.proxy?.username
    ? { username: session.proxy.username, password: session.proxy.password || "" }
    : null;
  hydrated = true;
  hydration = Promise.resolve();
}

/* ── The login Chrome keeps for a proxy address (1.0.7) ──────────────────
   Measured 2026-11-10 (Chrome for Testing, one gateway, users a and b): Chrome
   keeps the login an address accepted and sends it again by itself, on every
   new tunnel, until Chrome restarts. Connected as a, then as b, every request
   still went out as a and the gateway never asked for b: sessions of one
   gateway could not be switched at all.

   What clears it, measured the same day: chrome.browsingData.remove with
   `cookies`, limited to the proxy's origin and to the time since its first
   login there. Chrome forgets that login and closes its idle connections
   (they were made with it); the next request is asked for a login again and
   gets the one wanted. Afterwards every request went out as b, Google's open
   HTTP/2 tunnel included, while a transfer running at that moment finished
   as a. Limited to the time, nothing older is touched; without it, Chrome
   took every cookie of the gateway's site (all of hproxy.com for
   gate.hproxy.com). The cookies of that site newer than the time go with it
   all the same, so they are read before and set back after (forgetLogins).

   The record: the login each address was given last, and since when it has
   had one. Written where every login goes out (onAuthRequired), kept in local
   storage and emptied when Chrome starts (onStartup), as Chrome's own memory
   is; an update of the extension keeps both. */
const LOGINS_KEY = "hproxy_logins_held";
let loginsHeld = null; // chromeAddress -> { user, since }, read once per wake
let loginsQueue = Promise.resolve();

/** Change the record, one change at a time; `fn` returns false to leave it unwritten. */
function changeLogins(fn) {
  const next = loginsQueue.then(async () => {
    if (!loginsHeld) loginsHeld = (await chrome.storage.local.get(LOGINS_KEY))?.[LOGINS_KEY] || {};
    if ((await fn(loginsHeld)) !== false) await chrome.storage.local.set({ [LOGINS_KEY]: loginsHeld });
    return loginsHeld;
  });
  loginsQueue = next.catch(() => {});
  return next;
}

/** A login went out to a proxy (onAuthRequired, after its answer): Chrome keeps it for the address. */
function noteAnswered(challenger, login) {
  if (!challenger?.host || !login?.username) return;
  const address = PLACES.chromeAddressOf(challenger);
  const user = String(login.username);
  void changeLogins((held) => {
    const was = held[address];
    if (was?.user === user) return false;
    // The earliest time stays: what Chrome keeps for the address is never older than it.
    held[address] = { user, since: was?.since ?? Date.now() - 1000 };
  }).catch(() => {});
}

/** The login Chrome keeps for this proxy's address, as far as this extension gave it: { user, since } or null. */
async function heldLoginAt(proxy) {
  try {
    return (await changeLogins(() => false))[PLACES.chromeAddressOf(proxy)] || null;
  } catch {
    return null;
  }
}

/* The cookies a forget may take: those of the gateway's own site. Read wider than that site (its
   last two names: provider.co.uk is read as co.uk) and only the ones that went missing are set
   back. An IPv6 gateway has no site of its own to read. */
function cookieDomainOf(host) {
  const h = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h.includes(":")) return null;
  if (/^\d+(\.\d+){3}$/.test(h)) return h;
  return h.split(".").slice(-2).join(".");
}
const cookieId = (c) => [c.storeId, c.domain, c.path, c.name, JSON.stringify(c.partitionKey || null)].join("|");
async function cookiesOf(domains) {
  if (!chrome.cookies?.getAll || !domains.length) return [];
  const all = (await Promise.all(domains.map((domain) => chrome.cookies.getAll({ domain }).catch(() => [])))).flat();
  return [...new Map(all.map((c) => [cookieId(c), c])).values()];
}
/** A cookie read before, set back exactly as it was (cookies.set takes it this way). */
function cookieBack(c) {
  const host = c.domain.replace(/^\./, "");
  const back = { url: `${c.secure ? "https" : "http"}://${host}${c.path || "/"}`, name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite, storeId: c.storeId };
  if (!c.hostOnly) back.domain = c.domain;
  if (!c.session && c.expirationDate) back.expirationDate = c.expirationDate;
  if (c.partitionKey) back.partitionKey = c.partitionKey;
  return back;
}

/** Chrome forgets the logins it keeps for these proxies' addresses (above). False when this
    Chrome cannot: then a connection there says so, as before (describe, firstLogin). */
async function forgetLogins(proxies) {
  if (!chrome.browsingData?.remove) return false;
  const held = await changeLogins(() => false);
  const addresses = [...new Set(proxies.map((p) => PLACES.chromeAddressOf(p)))].filter((a) => held[a]);
  if (!addresses.length) return true;
  const since = Math.min(...addresses.map((a) => held[a].since || 0));
  // The records forgotten here: one written meanwhile (a login answered during the clear) stays.
  const cleared = Object.fromEntries(addresses.map((a) => [a, held[a]]));
  const domains = [...new Set(proxies.map((p) => cookieDomainOf(p.host)).filter(Boolean))];
  const before = await cookiesOf(domains);
  try {
    await chrome.browsingData.remove({ since, origins: addresses.flatMap((a) => [`http://${a}`, `https://${a}`]) }, { cookies: true });
  } catch {
    return false;
  }
  // The site's cookies that went with it come back as they were; only the logins stay forgotten.
  const after = new Set((await cookiesOf(domains)).map(cookieId));
  await Promise.all(before.filter((c) => !after.has(cookieId(c))).map((c) => chrome.cookies.set(cookieBack(c)).catch(() => null)));
  await changeLogins((h) => {
    for (const a of addresses) if (h[a] === cleared[a]) delete h[a];
  });
  return true;
}

/** Before a login goes to an address where Chrome keeps another one: forgotten first. A proxy
    without a login counts as another one too (Chrome would send the kept login to it). */
async function makeRoomFor(proxies) {
  const held = await changeLogins(() => false).catch(() => ({}));
  const other = proxies.filter((p) => {
    const kept = held[PLACES.chromeAddressOf(p)];
    return !!kept && kept.user !== String(p.username || "");
  });
  return other.length ? forgetLogins(other) : true;
}

/* Requests that already got the login once. Chrome asks again for the SAME
   request when the proxy refuses the login, and answering again with the
   same wrong password loops: the page spins, the proxy logs a flood of
   failures (some providers lock the account for it), and nothing tells the
   person why. The second ask cancels, and every later ask from that proxy is
   cancelled without sending the password again, until they reconnect. */
const answeredAuth = new Set();
let loginRefused = false;
/* That refusal in the proxy's own words when it gave them (failure.js ofLoginRefusal: HProxy's gateway names an old
   password and when it changed, 2026-12-14), "" when it gave none. */
let loginRefusedWhy = "";
/* A rule's own proxy that refused the login we sent (1.2.0): never sent again until the next
   connection or a change of the rules. */
const routeRefused = new Set();
/* What Chrome said about the probe running now (net::ERR_...), and why the last
   probe failed, by its name: null when it answered or nothing could be named. */
let probeSaid = null;
let lastFailure = null;
/* A proxy of the person's own under test (pinFind): its login, answered once
   from memory while only the probe goes through it, and whether it refused.
   `testingPort`, when set, narrows the login to that port of the host: one
   gateway host can serve two addresses, one of them the proxy in use (1.0.7). */
let testingCreds = null;
let testingPort = null;
let testLoginRefused = false;

/* This browser's own public addresses, learned before a proxy is switched
   on. The analyzer needs them twice: "your own address reached our server"
   is how it knows traffic is NOT going through the proxy, and a proxy that
   forwards one of them is transparent. hproxy.com is dual-stack and always
   reached directly (bypass list), echo.hproxy.com is IPv4 only, so the two
   together give both families. */
const REAL_IPS_KEY = "hproxy_real_ips";
async function learnRealIps() {
  const grab = async (url) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 2500);
    try {
      const r = await fetch(url, { cache: "no-store", signal: ctl.signal });
      const j = await r.json();
      return typeof j?.peer_ip === "string" ? j.peer_ip : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
  const ips = (
    await Promise.all([
      grab(`${API}/api/free-proxy/echo?own=${Date.now()}`),
      grab(`http://echo.hproxy.com:8080/api/free-proxy/echo?own=${Date.now()}`),
    ])
  ).filter(Boolean);
  if (!ips.length) return;
  try {
    await chrome.storage.session.set({ [REAL_IPS_KEY]: [...new Set(ips)] });
  } catch {
    // The analyzer then says it could not prove transparency, never guesses.
  }
}

/* Tell an open popup that something changed, instead of it asking every
   few seconds. No popup open is the normal case and not an error. */
function notifyStatus() {
  try {
    chrome.runtime.sendMessage({ type: "statusChanged" }).catch(() => {});
  } catch {
    // no listener
  }
}

// ── Session persistence ─────────────────────────────────────────────────────
function loadSession() {
  return new Promise((r) => chrome.storage.local.get(SESSION_KEY, (o) => r(o?.[SESSION_KEY] || null)));
}
function saveSession(s) {
  // Save data follows every change of the session (round 5, applySaveData).
  return new Promise((r) => chrome.storage.local.set({ [SESSION_KEY]: s }, () => r())).then(() => void applySaveData(s));
}

// ── chrome.proxy plumbing ───────────────────────────────────────────────────
const SCHEMES = { http: "http", https: "https", socks4: "socks4", socks5: "socks5" };
function schemeFor(s) {
  return SCHEMES[String(s || "").toLowerCase()] || "http";
}

/* ── Which way each site goes (routes.js, 1.2.0) ───────────────────────
   The rules are read at the worker's start (`serial` waits for them), carried over once from the
   sites rule of 1.0.7 to 1.1.0 (its key stays, so an older version still finds its own). Every proxy
   setting below is written from them: the connection, a proxy under test, a list's four lanes.
   Until 1.1.0 three builders wrote their own and sites.js a fourth, and a test sent the sites that
   skip the proxy through it while it ran. */
const SITES_KEY = "hproxy_sites";
const ROUTES_KEY = "hproxy_routes";
let routes = { rest: ROUTES.VIA_PROXY, rules: [] };
/* The rules as they go now: each rule's saved proxy looked up in the saved list (a lost one goes
   through the connected proxy), and the logins those proxies need, by address. */
let resolvedRoutes = ROUTES.resolve(routes, () => null);
let routeLogins = new Map();
/* Where the rules' own proxies are: a challenge from one of them is never answered with the
   connected proxy's login, also when the rule's proxy has none saved. */
let routeAddresses = new Set();
/* Sites whose rule names a proxy at the connected proxy's address with another login: they go
   through the connected proxy instead (Chrome keeps one login per address), and the popup says so. */
let routeClashes = [];
async function resolveRoutes(main = null) {
  const list = (await chrome.storage.local.get(SAVED_KEY))?.[SAVED_KEY] || [];
  let resolved = ROUTES.resolve(routes, (key) => PLACES.findSaved(list, key));
  const clashes = ROUTES.clashes(resolved, main);
  if (clashes.length) {
    const sites = new Set(clashes.map((c) => c.site));
    resolved = { ...resolved, ways: resolved.ways.map((w) => (sites.has(w.site) ? { ...w, via: ROUTES.VIA_PROXY, proxy: null } : w)) };
  }
  resolvedRoutes = resolved;
  routeClashes = clashes;
  routeLogins = ROUTES.loginsOf(resolved);
  routeAddresses = new Set(resolved.ways.filter((w) => w.proxy).map((w) => ROUTES.addressOf(w.proxy)));
}
const routesRead = chrome.storage.local
  .get([ROUTES_KEY, SITES_KEY, SESSION_KEY])
  .then(async (o) => {
    if (o?.[ROUTES_KEY]) routes = ROUTES.normalize(o[ROUTES_KEY]);
    else if (o?.[SITES_KEY]) {
      routes = ROUTES.fromSites(o[SITES_KEY]);
      await chrome.storage.local.set({ [ROUTES_KEY]: routes });
    }
    await resolveRoutes(o?.[SESSION_KEY]?.proxy || null);
  })
  .catch(() => {});

/** What marks a script as this extension's, for this connection (inEffect). */
function routesMark(proxy) {
  return `HProxy routes, through ${ROUTES.hostPort(proxy)}`;
}
/* mandatory: an error in the script blocks traffic instead of silently going direct. */
function pacConfig(data) {
  return { mode: "pac_script", pacScript: { data, mandatory: true } };
}

/* The setting for a connection. With no rule (every site through the proxy, the common case) it is
   Chrome's plain fixed-server setting; with rules, the script. Either way hproxy.com and this machine
   go DIRECT (ROUTES.ALWAYS_DIRECT), so the extension's own calls (/api/ip, /v1/app/*) work while the
   proxy in use is dead.

   ⚠️ The wildcard `*.hproxy.com` is deliberately NOT bypassed (2026-08-02): probe.hproxy.com is
   reached THROUGH the proxy, the only host that can answer what the world sees through it, and the
   whole exit test depends on it.
   🚨 If the control plane ever moves to a subdomain (api.hproxy.com and the like), that exact host
   goes into ROUTES.ALWAYS_DIRECT and the bypass list here, or healing can no longer reach it. */
function proxyConfig(proxy) {
  if (!ROUTES.isPlain(routes)) {
    return pacConfig(ROUTES.script({ mark: routesMark(proxy), main: proxy, resolved: resolvedRoutes, through: PROBE_HOST }));
  }
  return {
    mode: "fixed_servers",
    rules: {
      singleProxy: {
        scheme: schemeFor(proxy.scheme),
        host: proxy.host,
        port: Number(proxy.port),
      },
      bypassList: ["hproxy.com", "localhost", "127.0.0.1", "[::1]"],
    },
  };
}

/** The rules changed (Settings, "This site"): kept, and the connection follows at once. Two logins
    at one address are refused here with the reason (routes.js clashes). */
function setRoutes(next) {
  return serial(async () => {
    // A word that is no site is refused by name, never dropped in silence.
    const wrong = (Array.isArray(next?.rules) ? next.rules : []).filter((r) => HPROXY_SITES.read(r?.site).sites.length !== 1).map((r) => String(r?.site ?? ""));
    if (wrong.length) throw new Error(`Not a site: ${wrong.join(", ")}`);
    const clean = ROUTES.normalize(next);
    const list = (await chrome.storage.local.get(SAVED_KEY))?.[SAVED_KEY] || [];
    const session = await loadSession();
    const clash = ROUTES.clashes(ROUTES.resolve(clean, (key) => PLACES.findSaved(list, key)), session?.proxy || null)[0];
    if (clash) throw new Error(`${clash.site}: ${clash.why}`);
    routes = clean;
    routeRefused.clear();
    await chrome.storage.local.set({ [ROUTES_KEY]: routes });
    await resolveRoutes(session?.proxy || null);
    if (session && !session.ownAddress) await applyProxy(proxyConfig(session.proxy));
    // Save data follows the rules too.
    void applySaveData(session);
    return { rest: routes.rest, rules: routes.rules };
  });
}

/* The saved list changed (savedChange): a rule naming a proxy that was edited or removed follows.
   Only when the way of a rule really changed, as a test's answers land in the list often. */
function routesFollowSaved() {
  if (!routes.rules.some((r) => r.via !== ROUTES.VIA_PROXY && r.via !== ROUTES.VIA_DIRECT)) return;
  void serial(async () => {
    const before = JSON.stringify(resolvedRoutes.ways);
    const session = await loadSession();
    await resolveRoutes(session?.proxy || null);
    if (JSON.stringify(resolvedRoutes.ways) === before) return;
    if (session && !session.ownAddress) await applyProxy(proxyConfig(session.proxy));
  });
}

/* While a proxy is being tested, ONLY the probe goes through it. Everything else stays where it
   was: on the proxy in use with its rules, or direct when nothing is connected yet. A test never
   sends the person's pages through a proxy that has not passed, and New IP keeps them on the
   working one until the next one has proven itself. */
function testConfig(candidate, current) {
  return pacConfig(ROUTES.script({ mark: "HProxy test", main: current, resolved: resolvedRoutes, lanes: [[PROBE_HOST, candidate]], through: PROBE_HOST }));
}

/* The same, for a batch of the person's own proxies at once (testOwnBatch): lane i (PROBE_LANES)
   goes through proxy i, and nothing else moves. */
function testConfigMany(candidates, current) {
  const lanes = candidates.map((c, i) => [PROBE_LANES[i], c]);
  return pacConfig(ROUTES.script({ mark: "HProxy list test", main: current, resolved: resolvedRoutes, lanes, through: PROBE_HOST }));
}

function applyProxy(config) {
  return new Promise((resolve, reject) => {
    chrome.proxy.settings.set({ value: config, scope: "regular" }, () => {
      const e = chrome.runtime.lastError;
      e ? reject(new Error(e.message)) : resolve();
    });
  });
}
function clearProxy() {
  return new Promise((resolve, reject) => {
    chrome.proxy.settings.clear({ scope: "regular" }, () => {
      const e = chrome.runtime.lastError;
      e ? reject(new Error(e.message)) : resolve();
    });
  });
}
/** Put back what the person had before a search: their proxy, or none. */
async function restore(proxy) {
  if (proxy) await applyProxy(proxyConfig(proxy));
  else await clearProxy();
}

function readProxySetting() {
  return new Promise((resolve) => {
    try {
      chrome.proxy.settings.get({}, (d) => {
        if (chrome.runtime.lastError || !d) resolve({ level: "unknown", value: null });
        else resolve({ level: d.levelOfControl, value: d.value });
      });
    } catch {
      resolve({ level: "unknown", value: null });
    }
  });
}

/* Chrome hands the host back normalised: lower case, IPv6 without brackets.
   Compared raw, "Gate.Provider.com" never equals itself and the popup would
   blame another extension for a connection that is fine. */
function sameHost(a, b) {
  const norm = (h) => String(h || "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return norm(a) === norm(b);
}

/** Our fixed-server config for exactly this session's proxy is the one Chrome uses. */
function inEffect(setting, session) {
  // With rules: our script, naming this proxy.
  if (setting?.level === "controlled_by_this_extension" && setting.value?.mode === "pac_script") {
    return !!setting.value.pacScript?.data?.startsWith(`// ${routesMark(session.proxy)}`);
  }
  const p = setting?.value?.rules?.singleProxy;
  return (
    setting?.level === "controlled_by_this_extension" &&
    setting.value.mode === "fixed_servers" &&
    !!p &&
    sameHost(p.host, session.proxy.host) &&
    Number(p.port) === Number(session.proxy.port)
  );
}

/* While connected, WebRTC may only use the proxy, so a page cannot open a
   peer connection around it and learn the real address. Released on
   disconnect: left on, it would keep degrading video calls after the person
   stopped using the proxy, with nothing tying the cause to us. */
function setWebRtcLock(on) {
  return new Promise((resolve) => {
    try {
      const policy = chrome.privacy.network.webRTCIPHandlingPolicy;
      const done = () => {
        void chrome.runtime.lastError;
        resolve();
      };
      if (on) policy.set({ value: "disable_non_proxied_udp" }, done);
      else policy.clear({}, done);
    } catch {
      resolve();
    }
  });
}

const PRODUCT_TITLE = chrome.runtime.getManifest().action?.default_title || "HProxy";

/* Saved proxies whose plan ends within three days (its last day included):
   while nothing is connected, the badge counts them in amber, so a plan
   never ends unnoticed. A connection's ON comes first. */
async function expiringSoon() {
  try {
    const list = (await chrome.storage.local.get("hproxy_byo")).hproxy_byo || [];
    const today = HPROXY_EXPIRY.todayHere();
    return list.filter((x) => {
      const days = x.expires ? HPROXY_EXPIRY.daysLeft(x.expires, today) : null;
      return days != null && days >= 0 && days <= HPROXY_EXPIRY.SOON;
    }).length;
  } catch {
    return 0;
  }
}

async function setBadge(session, failing) {
  try {
    if (session) {
      await chrome.action.setBadgeText({ text: failing ? "…" : "ON" });
      await chrome.action.setBadgeBackgroundColor({ color: failing ? "#c62828" : "#0158ff" });
      await chrome.action.setTitle({ title: `HProxy · ${session.label || "connected"}` });
      return;
    }
    const soon = await expiringSoon();
    if (soon) {
      await chrome.action.setBadgeText({ text: String(soon) });
      await chrome.action.setBadgeBackgroundColor({ color: "#f59e0b" });
      await chrome.action.setTitle({
        title: `HProxy · ${soon === 1 ? "1 of your proxies expires" : `${soon} of your proxies expire`} within 3 days`,
      });
    } else {
      await chrome.action.setBadgeText({ text: "" });
      await chrome.action.setTitle({ title: PRODUCT_TITLE });
    }
  } catch (_) {
    // Badge is cosmetic; never let it break connect/disconnect.
  }
}

// ── The exit test ───────────────────────────────────────────────────────────
/* One request through whatever carries probe.hproxy.com right now. Returns
   the address our server saw it come from and the country Cloudflare places
   that address in ("" when it cannot say), or null. Fails on a certificate
   Chrome does not trust, on a refused tunnel, on a dead or silent proxy, and
   on a Cloudflare block page (a non-2xx), which most sites would show too.
   `why` (when given) learns whether it ran out of time (`why.slow`) rather
   than failing outright: a slow proxy and a wrong protocol are not the same
   news. `own` is a recheck's own stop button (pinRecheck), so a disconnect's
   stop and a recheck's stop never cancel each other's request. */
async function probeExit(timeoutMs = PROBE_TIMEOUT_MS, { why = null, own = null } = {}) {
  const ctl = own || new AbortController();
  if (!own) probeAbort = ctl;
  let ranOut = false;
  probeSaid = null;
  lastFailure = null;
  const timer = setTimeout(() => {
    ranOut = true;
    ctl.abort();
  }, timeoutMs);
  try {
    const res = await fetch(`${PROBE_URL}?probe=${nonce()}`, { cache: "no-store", credentials: "omit", signal: ctl.signal });
    if (!res.ok) {
      lastFailure = HPROXY_FAILURE.ofStatus(res.status);
      return null;
    }
    return echoAnswer(await res.json());
  } catch {
    if (why) why.slow = ranOut;
    // Chrome reports the reason beside the failed request, a moment after it at most.
    if (!ranOut && !probeSaid) await new Promise((r) => setTimeout(r, 150));
    lastFailure = ranOut ? HPROXY_FAILURE.TIMED_OUT : HPROXY_FAILURE.ofChrome(probeSaid);
    return null;
  } finally {
    clearTimeout(timer);
    if (probeAbort === ctl) probeAbort = null;
  }
}
/** The same probe, when only the address matters. */
async function probe(timeoutMs = PROBE_TIMEOUT_MS) {
  return (await probeExit(timeoutMs))?.ip ?? null;
}

const nonce = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/* What our echo said: the address it saw the request come from and the
   country Cloudflare places that address in ("" when it cannot say), or null. */
function echoAnswer(body) {
  const ip = typeof body?.peer_ip === "string" && body.peer_ip ? body.peer_ip : null;
  if (!ip) return null;
  // XX is Cloudflare's "unknown", T1 its Tor exits: neither is a country.
  const cc = String(body?.headers?.["cf-ipcountry"] || "").toUpperCase();
  return { ip, country: /^[A-Z]{2}$/.test(cc) && cc !== "XX" && cc !== "T1" ? cc : "" };
}

/* One proxy's test in a batch: the echo through `lane`, a name the batch's
   PAC script sends through that proxy only. Null on anything but an answer: a
   forged certificate, a refused tunnel, a dead or silent proxy, a block page,
   its time running out, or the batch called off (`signal`). */
async function probeLane(lane, signal, timeoutMs = PROBE_TIMEOUT_MS, timed = null) {
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  signal.addEventListener("abort", stop, { once: true });
  // `timed.slow`: its own time ran out (a slow proxy), rather than a refusal or a stop.
  const timer = setTimeout(() => {
    if (timed) timed.slow = true;
    stop();
  }, timeoutMs);
  try {
    const res = await fetch(`https://${lane}/api/free-proxy/echo?probe=${nonce()}`, { cache: "no-store", credentials: "omit", signal: ctl.signal });
    return res.ok ? echoAnswer(await res.json()) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

/* ── A list of the person's own proxies, tested (1.0.7) ──────────────────
   A list pasted in the popup (1.1.0) or on the "Your proxies" page, its Test
   all and a row's Check again (proxies.js), the computer app's PasteReview made
   for the browser. Four at a time through the lanes; every lane is waited
   for, and each answers its own line's login (laneLogins,
   read in onAuthRequired by the lane name the request went to). A line is
   tried in the protocols it can speak, one after another, as pinFind tries a
   pasted one: HTTP first with a login (Chrome cannot log in to SOCKS). Every
   line with its own login: two lines of one address never share a batch
   (places.js, takeBatch), and the login Chrome keeps for an address is
   forgotten before another one goes there (makeRoomFor). A line at the
   address of the connection in use, with another login, is left out and said
   (places.js, testPlan). Each batch goes through `serial`, so a connect
   pressed meanwhile waits for one batch at most, never for the whole list. */
const LIST_TEST_MS = 6000;
const LIST_FIRST_LOGIN_MS = 12000;
let laneLogins = new Map(); // lane name -> { username, password } or null
let laneErrors = new Map(); // lane name -> what Chrome said (net::ERR_...)
let laneRefused = new Set(); // lanes whose login the proxy refused
let listRun = null; // { id, stop, ctl } while a list is tested
const laneOf = (url) => {
  try {
    const host = new URL(url).hostname;
    return PROBE_LANES.includes(host) ? host : null;
  } catch {
    return null;
  }
};
const LOGIN_REFUSED = "Login refused: check the username and password";

/** One batch: up to four lines at once, each through its lane with its login. */
async function testOwnBatch(batch, run) {
  const session = await loadSession();
  const current = session && !session.ownAddress ? session.proxy : null;
  const ctl = new AbortController();
  run.ctl = ctl;
  probeAbort = ctl;
  busy = true;
  busyWith = "list";
  laneLogins = new Map();
  laneErrors = new Map();
  laneRefused = new Set();
  // Each line with its own login: what Chrome keeps for its address from an earlier one goes first.
  await makeRoomFor(batch.map((entry) => entry.item));
  const candidates = batch.map((entry, i) => {
    const it = entry.item;
    laneLogins.set(PROBE_LANES[i], it.username ? { username: String(it.username), password: String(it.password || "") } : null);
    return { scheme: schemeFor(it.schemes[entry.si]), host: String(it.host), port: Number(it.port) };
  });
  try {
    await applyProxy(testConfigMany(candidates, current));
    return await Promise.all(
      batch.map(async (entry, i) => {
        const lane = PROBE_LANES[i];
        const timed = { slow: false };
        const firstWithLogin = entry.si === 0 && !!entry.item.username;
        const t0 = Date.now();
        const seen = await probeLane(lane, ctl.signal, firstWithLogin ? LIST_FIRST_LOGIN_MS : LIST_TEST_MS, timed);
        const ms = Date.now() - t0;
        const scheme = candidates[i].scheme;
        /* Any answer counts, as for a pasted proxy (pinFind): the lane's script is mandatory, so
           an answer came through this proxy, even one that leaves from this computer's address. */
        if (seen) {
          return { entry, result: { ok: true, ms, ip: seen.ip, cc: (seen.country || "").toLowerCase() || undefined, scheme } };
        }
        // Chrome reports why beside the failed request, a moment after it at most (as probeExit waits).
        if (!timed.slow && !laneErrors.has(lane) && !ctl.signal.aborted) await new Promise((r) => setTimeout(r, 150));
        const refused = laneRefused.has(lane);
        const why = refused ? LOGIN_REFUSED : timed.slow ? HPROXY_FAILURE.TIMED_OUT : HPROXY_FAILURE.ofChrome(laneErrors.get(lane)) || "Not answering";
        return { entry, result: { ok: false, why, scheme }, refused, slow: timed.slow };
      }),
    );
  } finally {
    laneLogins = new Map();
    try {
      await restore(current);
    } catch {
      /* the status check puts the setting back */
    }
    busy = false;
    busyWith = null;
    if (probeAbort === ctl) probeAbort = null;
  }
}

/* ── The saved list has one writer (round 7, 1.0.8) ──────────────────────
   Every change of the saved proxies goes through savedChange, one at a time, applied to the list
   as it is in storage at that moment (places.js: keepProxies, updateProxies, removeProxies,
   restoreProxies, noteChecks). The popup and the "Your proxies" page send the change
   ("savedEdit"); nothing else writes the list. Until 1.0.8 the popup, the page and this worker each
   read the list, changed it and wrote all of it back: a test's answers could overwrite a name just
   typed, a removal could come back with the next answers, and every add cut the list at 1,000 from
   the oldest end without a word (round 7 of the monorepo plan, 2026-11-10). */
const SAVED_KEY = "hproxy_byo";
let savedQueue = Promise.resolve();
function savedChange(change) {
  const next = savedQueue.then(async () => {
    const stored = (await chrome.storage.local.get(SAVED_KEY))?.[SAVED_KEY];
    const { list, result } = change(Array.isArray(stored) ? stored : []);
    if (list) {
      await chrome.storage.local.set({ [SAVED_KEY]: list });
      routesFollowSaved();
      copyFollows();
    }
    return result;
  });
  savedQueue = next.catch(() => {});
  return next;
}

/* ── The copy of the saved list in the account (opt-in, account.js, 1.2.0) ──
   Signing in keeps a copy of the list in the account. On: the account's copy
   follows this browser's list a few seconds after each change (one PUT replaces it whole), and
   only when something that goes into it changed (a test's answers do not: copyOf leaves them out,
   so "Test all" sends nothing). "Bring my account's list here" only adds what this browser does
   not have: nothing written here is overwritten, nothing removed. Off deletes the copy from the
   account. State in storage (ACCOUNT.COPY): { on, at, count, error, dirty, sig }. */
let copyTimer = null;
async function copyState() {
  return (await chrome.storage.local.get(ACCOUNT.COPY))?.[ACCOUNT.COPY] || { on: false };
}
async function setCopyState(next) {
  await chrome.storage.local.set({ [ACCOUNT.COPY]: next });
  return next;
}
/** What the copy holds, as one string to compare (a test's answers never in it). */
const copySig = (list) => JSON.stringify(list.map(ACCOUNT.copyOf));
function copyFollows() {
  void copyState().then((c) => {
    if (!c.on) return;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => void copyPush(), 4000);
  });
}
async function copyPush() {
  const c = await copyState();
  if (!c.on) return c;
  const list = (await chrome.storage.local.get(SAVED_KEY))?.[SAVED_KEY] || [];
  const sig = copySig(list);
  if (sig === c.sig && !c.dirty) return c;
  try {
    const r = await ACCOUNT.libraryPut(list);
    return setCopyState({ on: true, at: Date.now(), count: r.count ?? list.length, error: "", dirty: false, sig });
  } catch (e) {
    // Signed out meanwhile: the copy stops, and says why.
    if (e.code === "signed_out") return setCopyState({ on: false, error: e.message });
    // Offline or refused: kept as owed, sent again at the next change or the worker's next start.
    return setCopyState({ ...c, error: e.message || String(e), dirty: true });
  }
}
async function copySet(on) {
  clearTimeout(copyTimer);
  if (on) {
    await setCopyState({ on: true, dirty: true });
    return copyPush();
  }
  try {
    await ACCOUNT.libraryDelete();
  } catch (e) {
    if (e.code !== "signed_out") throw e;
  }
  return setCopyState({ on: false });
}
async function copyPull() {
  const data = await ACCOUNT.libraryGet();
  const theirs = (Array.isArray(data?.proxies) ? data.proxies : []).filter((x) => x && x.host && Number(x.port));
  const list = (await chrome.storage.local.get(SAVED_KEY))?.[SAVED_KEY] || [];
  const here = new Set(list.map((x) => PLACES.keyOf(x)));
  const fresh = theirs.filter((x) => !here.has(PLACES.keyOf(x)));
  const r = fresh.length ? await savedChange((now) => PLACES.keepProxies(now, fresh)) : { kept: [], refused: [] };
  return { inAccount: theirs.length, added: r.kept.length, already: theirs.length - fresh.length, refused: r.refused.length };
}
// A change made while the worker slept (or offline) goes up at its next start.
void copyState()
  .then((c) => (c.on && c.dirty ? copyPush() : null))
  .catch(() => {});

/* The answers of the saved ones, into the saved list (Test all, Check again): how it did, when,
   how fast, where it comes out, and the protocol that worked. One write per batch. */
async function saveLastChecks(results) {
  if (!results.size) return;
  try {
    await savedChange((list) => PLACES.noteChecks(list, Object.fromEntries(results)));
  } catch {
    /* the answers were shown; only keeping them failed */
  }
}

/** Test a list: answers arrive one by one as "listTest" messages, then "listTestDone". With
    `save`, the answers of saved proxies are kept with them. */
function testList(items, save) {
  if (listRun) throw new Error("A test is running already. Wait for it, or stop it.");
  const run = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, stop: false, ctl: null };
  listRun = run;
  const clean = (Array.isArray(items) ? items : [])
    .filter((x) => x && validProxy(x))
    .slice(0, PLACES.REVIEW_TESTS)
    .map((x) => ({ ...x, key: x.key || PLACES.keyOf(x), schemes: (Array.isArray(x.schemes) && x.schemes.length ? x.schemes : ["http"]).slice(0, 3) }));
  const planned = (async () => {
    const session = await loadSession();
    return PLACES.testPlan(clean, session && !session.ownAddress ? session.proxy : null);
  })();
  const say = (msg) => {
    try {
      chrome.runtime.sendMessage({ ...msg, run: run.id }).catch(() => {});
    } catch {
      /* no page listening */
    }
  };
  void (async () => {
    const { tested, notTested } = await planned;
    const queue = tested.map((item) => ({ item, si: 0 }));
    try {
      while (queue.length && !run.stop) {
        const batch = PLACES.takeBatch(queue, PROBE_LANES.length);
        const answers = await serial(() => testOwnBatch(batch, run));
        const kept = new Map();
        for (const { entry, result, refused, slow } of answers) {
          if (run.stop) break;
          // Another protocol, as pinFind: never after a refused login, never after a slow login line.
          const more = entry.si + 1 < entry.item.schemes.length && !refused && !(slow && entry.item.username);
          if (!result.ok && more) {
            queue.push({ item: entry.item, si: entry.si + 1 });
            continue;
          }
          kept.set(entry.item.key, result);
          say({ type: "listTest", key: entry.item.key, result });
        }
        if (save) await saveLastChecks(kept);
      }
    } catch (e) {
      say({ type: "listTestDone", error: e?.message || String(e) });
      return;
    } finally {
      if (listRun === run) listRun = null;
    }
    say({ type: "listTestDone", stopped: run.stop, notTested: [...notTested] });
  })();
  return planned.then(({ tested, notTested }) => ({ run: run.id, testing: tested.length, notTested: [...notTested] }));
}

function stopList() {
  if (!listRun) return false;
  listRun.stop = true;
  listRun.ctl?.abort();
  return true;
}

// ── Connect / disconnect core ───────────────────────────────────────────────
// proxy: { scheme, host, port, username?, password? }
// meta:  { mode, label?, exitIp?, country?, verified? }
async function connectProxy(proxy, meta) {
  const session = {
    mode: meta.mode, // "pin"
    proxy: {
      scheme: schemeFor(proxy.scheme),
      host: String(proxy.host),
      port: Number(proxy.port),
      username: proxy.username || "",
      password: proxy.password || "",
    },
    label: meta.label || `${proxy.host}:${proxy.port}`,
    exitIp: meta.exitIp || String(proxy.host),
    country: meta.country || "",
    verified: meta.verified ?? null,
    /* When this session began: a recheck that outlives its session (a
       disconnect, another proxy) recognises that it is not its own any more. */
    since: Date.now(),
    /* Mode "pin": keep the proxy in the saved list once it answers (the popup
       saves one that answered at once; this is for one that answers later). */
    keep: !!meta.keep,
    /* A line made from one of the person's HProxy plans (1.2.0): { id, name, country, city,
       sticky }. New IP makes the next line from it, the switch connects it again. */
    plan: meta.plan || null,
  };
  // Warm the login cache BEFORE the proxy is applied, so the very first
  // request through an authenticated proxy already has it waiting in memory.
  const before = { creds: activeCreds, mode: activeMode, address: activeAddress };
  remember(session);
  answeredAuth.clear();
  loginRefused = false;
  loginRefusedWhy = "";
  try {
    // A rule at this proxy's address with another login goes through this proxy (resolveRoutes).
    await resolveRoutes(session.proxy);
    await applyProxy(proxyConfig(session.proxy));
  } catch (e) {
    activeCreds = before.creds;
    activeMode = before.mode;
    activeAddress = before.address;
    throw e;
  }
  await saveSession(session);
  await setWebRtcLock(true);
  await setBadge(session, false);
  notifyStatus();
  // A connection that works again: the pages that failed while there was none load by themselves.
  void reloadFailedTabs();
  // The timed change counts from this connection (Settings, Change IP every); a day it worked counts.
  void planRotation(true);
  if (session.verified === true) void noteGoodDay();
  return describe(session);
}

// Never hand the proxy password back to the popup: identity only.
function publicStatus(session) {
  if (!session) return null;
  return {
    mode: session.mode,
    scheme: session.proxy.scheme,
    host: session.proxy.host,
    port: session.proxy.port,
    /* Which saved proxy this is (places.js, keyOf): the login's user and the address, never the
       password. Two sessions on one gateway are two keys. */
    key: PLACES.keyOf(session.proxy),
    label: session.label,
    exitIp: session.exitIp,
    country: session.country,
    auth: !!session.proxy.username,
    /* It stopped answering. */
    failing: !!session.stopped,
    /* Why, by its name (failure.js), while it fails or has not answered. */
    why: session.stopped || session.verified === false ? session.why || lastFailure : null,
    /* The kill switch is off and it stopped: pages are on the person's own
       address until it answers. */
    ownAddress: !!session.ownAddress,
    /* Made from one of the person's HProxy plans (1.2.0): its name and the choices, never a key. */
    plan: session.plan ? { id: session.plan.id, name: session.plan.name, country: session.plan.country, city: session.plan.city, sticky: session.plan.sticky } : null,
    /* It answered late and was not kept (keepSaved): "full" (the saved list was) or "failed" (not written). */
    notKept: session.notKept || "",
    /* Mode "pin": whether our probe got an answer through it after connect.
       null = not checked (older session). */
    verified: session.verified ?? null,
    /* Mode "pin", no answer yet: it is being asked right now, or will be
       again (pinRecheck), so the popup says "asking again" rather than
       "nothing came back" while there is still a chance. */
    rechecking: session.mode === "pin" && session.verified === false && (recheckBusy || !!recheck),
    /* The proxy refused the login we sent. Shown as its own state: it looks
       exactly like a dead proxy otherwise, and the fix is the password. */
    loginRefused,
    /* In the proxy's own words when it gave them ("Old password: changed on ..."), else "". */
    loginRefusedWhy: loginRefused ? loginRefusedWhy : "",
    hijacked: false,
    policy: false,
  };
}

/* The session as the popup shows it, checked against what Chrome actually
   uses. Another extension holding the proxy setting, or a policy, means our
   exit is NOT in effect, whatever the session says. */
async function describe(session) {
  const status = publicStatus(session);
  if (!status) return null;
  status.killSwitch = await killSwitchOn();
  /* Another login at this address answered first since Chrome started: Chrome sends that one,
     so this connection is really that login's (heldLoginAt). Only when Chrome could not forget it
     (makeRoomFor): the popup says so. */
  if (session.mode === "pin" && session.proxy.username) {
    const held = await heldLoginAt(session.proxy);
    status.firstLogin = held && held.user !== session.proxy.username ? held.user : null;
  }
  const setting = await readProxySetting();
  status.hijacked = setting.level === "controlled_by_other_extensions";
  status.policy = setting.level === "not_controllable";
  status.inEffect = inEffect(setting, session);
  return status;
}

/* The status the popup asks for. The session says connected but our setting
   is not the one in effect (the extension was switched off and on, Chrome
   dropped it): put it back rather than show a Connected that is not true. */
async function currentStatus() {
  const session = await loadSession();
  if (!session) return null;
  const status = await describe(session);
  // The kill switch is off and the proxy stopped: our setting is away on purpose.
  if (session.ownAddress || status.inEffect || status.hijacked || status.policy) return status;
  // A search or a test owns the setting right now (its PAC is in effect):
  // that is not a loss, and touching it would spoil the test.
  if (busy || queued > 0) return status;
  /* Put it back through the same queue as every other change, so no search
     can start between reading the setting and writing it. */
  return serial(async () => {
    const again = await loadSession();
    if (!again) return null;
    let fresh = await describe(again);
    if (!again.ownAddress && !fresh.inEffect && !fresh.hijacked && !fresh.policy) {
      try {
        await applyProxy(proxyConfig(again.proxy));
        await setWebRtcLock(true);
      } catch {
        /* reported below */
      }
      fresh = await describe(again);
      if (!fresh.inEffect) fresh.hijacked = true;
    }
    return fresh;
  });
}

/* Free proxies are gone (1.1.0). A copy updated while it was on one: the free exit is let go once,
   the person is back on their own address, and the popup says why (FREE_GONE_KEY, read by the popup's
   drawFreeGone). Everything the free part kept is removed with it: its pool and bad-exit caches, its
   retry alarm, the popup's favorite countries and tab choices, the first start's question, and a
   "connect back to" that pointed at a free country. Runs at every start of the worker until it has
   gone through once (FREE_RETIRED_KEY). */
const FREE_GONE_KEY = "hproxy_free_gone";
const FREE_RETIRED_KEY = "hproxy_free_retired";
async function retireFreeSession() {
  try {
    if ((await chrome.storage.local.get(FREE_RETIRED_KEY))?.[FREE_RETIRED_KEY]) return;
    // First the connection: a page must never stay on a free exit because a cleanup below failed.
    const session = await loadSession();
    if (session?.mode === "vpn") {
      await disconnect();
      await chrome.storage.local.set({ [FREE_GONE_KEY]: { at: Date.now(), exitIp: session.exitIp || "" } });
      notifyStatus();
    }
    await chrome.alarms.clear("hproxy-free-watch");
    const keys = Object.keys(await chrome.storage.session.get(null)).filter((k) => k.startsWith("hproxy_pool:") || k === "hproxy_bad_exits");
    if (keys.length) await chrome.storage.session.remove(keys);
    await chrome.storage.local.remove(["hproxy_welcome", "hproxy_last_surface"]);
    const last = (await chrome.storage.local.get("hproxy_last_target"))?.hproxy_last_target;
    if (last && last.kind !== "pin") await chrome.storage.local.remove("hproxy_last_target");
    try {
      await chrome.storage.sync.remove(["hproxy_fav_countries", "hproxy_first_surface", "hproxy_pin_surface"]);
    } catch {
      /* sync storage refused: three small keys nothing reads anymore */
    }
    await chrome.storage.local.set({ [FREE_RETIRED_KEY]: true });
  } catch {
    /* tried again at the next start */
  }
}

function validProxy(p) {
  const host = String(p?.host || "");
  const port = Number(p?.port);
  return host.length > 0 && host.length <= 253 && Number.isInteger(port) && port >= 1 && port <= 65535;
}

/* A proxy of the person's own, tested in THIS browser before anything moves.
   Which protocol it speaks is found here, not on our server: each scheme is
   tried the way a free exit is (testConfig: only the probe goes through it,
   the person's pages stay where they are), with the proxy's own login
   answered from memory. The line and its password never leave the browser,
   and a proxy locked to the person's own address passes, which a test from
   our server never could. The first scheme that brings an answer back wins;
   a refused login stops the test, because every scheme would refuse it too.
   Returns { scheme, exitIp, country }, { scheme, loginRefused: true }, or
   null when nothing answered.

   A line with a login gets longer for its first try, over HTTP: a phone or a
   home connection can take several seconds to give its very first answer
   (2026-10-11: a customer's mobile line, four minutes old, answered nothing
   in 6 s and worked a few minutes later), and the protocol is not in doubt,
   as Chrome can send a login only over HTTP. When that try runs out of time
   rather than failing, SOCKS5 is not tried after it: a slow proxy stays slow
   in any protocol, and SOCKS5 could not carry the login anyway. */
const PIN_TEST_MS = 6000;
const PIN_FIRST_MS = 12000;
function pinFind(msg) {
  return serial(async () => {
    stopRequested = false;
    busy = true;
    busyWith = "test";
    notifyStatus();
    try {
      if (!validProxy(msg.proxy)) throw new Error("That proxy address is not valid.");
      const previous = await loadSession();
      if (!previous) await learnRealIps();
      const current = previous?.proxy || null;
      const schemes = [...new Set((msg.schemes || []).map(schemeFor))].slice(0, 3);
      const login = msg.proxy.username ? { username: String(msg.proxy.username), password: String(msg.proxy.password || "") } : null;
      /* Another login at the address the connection in use goes through: Chrome gives an address
         one login at a time, so it cannot be tried beside the one in use. The connection itself
         tests it (pinConnect makes the room). */
      if (current && PLACES.chromeAddressOf(current) === PLACES.chromeAddressOf(msg.proxy) && String(current.username || "") !== String(login?.username || "")) {
        return { scheme: current.scheme, switching: true };
      }
      await makeRoomFor([{ host: msg.proxy.host, port: msg.proxy.port, username: login?.username || "" }]);
      let result = null;
      try {
        for (const [i, scheme] of schemes.entries()) {
          if (stopRequested) throw new Stopped();
          const candidate = { scheme, host: String(msg.proxy.host), port: Number(msg.proxy.port) };
          testingHost = candidate.host;
          testingPort = candidate.port;
          testingCreds = login;
          testLoginRefused = false;
          let seen = null;
          const why = {};
          const firstWithLogin = i === 0 && !!login && scheme === "http";
          try {
            await applyProxy(testConfig(candidate, current));
            seen = await probeExit(firstWithLogin ? PIN_FIRST_MS : PIN_TEST_MS, { why });
          } finally {
            testingHost = null;
            testingPort = null;
            testingCreds = null;
          }
          if (stopRequested) throw new Stopped();
          if (testLoginRefused) {
            result = { scheme, loginRefused: true };
            break;
          }
          /* Any answer counts. The test's PAC script is mandatory, so Chrome
             never falls back to going direct: an answer came through this
             proxy. Unlike a free exit, the person's own proxy may leave from
             their own address (one running on this computer or their
             network); the analyzer says so after connecting. */
          if (seen) {
            result = { scheme, exitIp: seen.ip, country: seen.country };
            break;
          }
          // Slow over HTTP with a login: not the wrong protocol (above).
          if (firstWithLogin && why.slow) break;
        }
      } catch (e) {
        if (!e.stopped) await restore(current);
        throw e;
      }
      await restore(current);
      return result;
    } finally {
      busy = false;
      busyWith = null;
      notifyStatus();
    }
  });
}

function pinConnect(msg) {
  return serial(async () => {
    stopRequested = false;
    busy = true;
    busyWith = "test";
    try {
      if (!validProxy(msg.proxy)) throw new Error("That proxy address is not valid.");
      const before = await loadSession();
      if (!before) await learnRealIps();
      /* Another login kept for this address (an earlier session of the same gateway) is forgotten.
         Away from the address in use, first: no page goes there meanwhile. ON the address in use,
         second, once this login answers every ask: forgetting closes the tunnels of the session in
         use, Chrome sends their requests again and they ask for a login. Answered with the old one,
         they taught Chrome the old login right back and the "new" session went out as the old one
         (measured 2026-11-10, New IP pressed while the popup's checks were running: 3 of 3). */
      const onItsAddress = !!before && PLACES.chromeAddressOf(before.proxy) === PLACES.chromeAddressOf(msg.proxy);
      if (!onItsAddress) await makeRoomFor([msg.proxy]);
      await connectProxy(msg.proxy, { mode: "pin", label: msg.label, exitIp: msg.exitIp, country: msg.country, keep: msg.keep, plan: msg.plan });
      if (onItsAddress) await makeRoomFor([msg.proxy]);
      /* Whether anything comes back through it. Not a gate: the person chose
         this proxy and it stays on either way. It decides whether the popup
         says Connected or that nothing answered yet, and the answer names the
         exit (the test before connecting may not have had one). */
      const why = {};
      const seen = await probeExit(8000, { why });
      // Usage counts: the connection worked, or why not, in the apps' fixed words.
      void usageCount(seen ? { kind: "connectOk" } : { kind: "connectFailed", reason: loginRefused ? "login" : why.slow ? "timeout" : "other" });
      const session = await loadSession();
      if (!session) return null;
      await settlePin(session, seen);
      // A refused login is not asked again: it would only send the same password.
      if (!seen && !loginRefused) pinRecheck(session, 0);
      notifyStatus();
      return describe(session);
    } catch (e) {
      if (!e?.stopped) void usageCount({ kind: "connectFailed", reason: "other" });
      throw e;
    } finally {
      busy = false;
      busyWith = null;
    }
  });
}

/* What a pin session learns from an answer, or from none. */
async function settlePin(session, seen) {
  session.verified = !!seen;
  session.why = seen ? null : lastFailure;
  if (seen) {
    session.exitIp = seen.ip;
    if (seen.country) session.country = seen.country;
    if (session.keep) await keepSaved(session);
    session.keep = false;
    void noteGoodDay();
  }
  await saveSession(session);
}

/* Into the saved list, the shape the popup writes (popup.js saveByo), and
   the place the switch goes back to. Only for a proxy that answered: one
   that never did would sit in the list looking usable. One saved before
   keeps what was written about it (its name, last day and note). */
async function keepSaved(session) {
  const p = session.proxy;
  // The login's user is part of what a saved proxy is (places.js, keyOf): sessions stay apart.
  const key = PLACES.keyOf(p);
  try {
    const { refused } = await savedChange((list) =>
      PLACES.keepProxies(list, [
        {
          host: p.host,
          port: p.port,
          username: p.username,
          password: p.password,
          scheme: p.scheme,
          country: session.country || "",
          last: { ok: true, at: Date.now(), cc: (session.country || "").toLowerCase() || undefined },
        },
      ]),
    );
    // A full list keeps nothing new: the popup says so rather than "saved" (publicStatus, notKept).
    if (refused.length) session.notKept = "full";
    else await chrome.storage.local.set({ hproxy_last_target: { kind: "pin", key } });
  } catch {
    // Not written: never said to be saved. The connection is not affected.
    session.notKept = "failed";
  }
}

/* ── A proxy that gave no answer yet is asked again (mode "pin") ─────────
   A proxy of the person's own that answered nothing right after connecting
   is asked again a few times while it stays connected, and the popup turns
   to Connected the moment it answers (2026-10-11: a new mobile line kept
   "Nothing came back through this proxy" on screen for good, while
   the same line worked minutes later). Each ask is one small request through
   the proxy itself, on the plan below. A sleeping worker misses the later
   ones; opening the popup asks at once (the "look" message, sent once per
   opening, never on a status refresh: on 2026-10-11 it rode on every refresh,
   and the refresh each ask causes fired the next ask at once, so the whole
   plan ran out in half a minute). Any connection change stops a waiting ask
   (serial), and an ask that was stopped plans nothing more. */
const RECHECK_AFTER_S = [3, 8, 20, 45, 90];
const RECHECK_MS = 8000;
const RECHECK_STOPPED = "stopped by a connection change";
let recheck = null; // { key, step, timer } while one is planned
let recheckBusy = false;
let recheckStop = null;
let recheckDoneAt = 0;

function sessionKey(s) {
  return s?.proxy ? `${s.mode}|${s.proxy.host}|${s.proxy.port}|${s.since || 0}` : "";
}

function stopRecheck() {
  clearTimeout(recheck?.timer);
  recheck = null;
  recheckStop?.abort(RECHECK_STOPPED);
  recheckStop = null;
}

function pinRecheck(session, step) {
  clearTimeout(recheck?.timer);
  recheck = null;
  if (session?.mode !== "pin" || session.verified !== false || step >= RECHECK_AFTER_S.length) return;
  const key = sessionKey(session);
  recheck = { key, step, timer: setTimeout(() => void recheckNow(key, step), RECHECK_AFTER_S[step] * 1000) };
}

async function recheckNow(key, step) {
  if (busy || recheckBusy || loginRefused) return;
  const session = await loadSession();
  if (sessionKey(session) !== key || session.verified !== false) return;
  clearTimeout(recheck?.timer);
  recheck = null;
  recheckBusy = true;
  const own = new AbortController();
  recheckStop = own;
  notifyStatus();
  let seen = null;
  try {
    // Its own time limit aborts the same controller, without this reason.
    seen = await probeExit(RECHECK_MS, { own });
  } finally {
    recheckBusy = false;
    recheckDoneAt = Date.now();
    if (recheckStop === own) recheckStop = null;
  }
  // Stopped by a connection change, or the session is another one by now.
  if (!seen && own.signal.reason === RECHECK_STOPPED) return notifyStatus();
  const now = await loadSession();
  if (sessionKey(now) !== key || now.verified !== false) return notifyStatus();
  if (seen) {
    await settlePin(now, seen);
    await setBadge(now, false);
  } else {
    pinRecheck(now, step + 1);
  }
  notifyStatus();
}

/* The popup was opened on a proxy that has not answered yet: the ask that is
   planned next happens now, or, once the plan has run out, one more. Not when
   an ask is running or ended a moment ago. The popup hears the answer
   (statusChanged). */
async function recheckOnLook() {
  if (busy || recheckBusy || loginRefused || Date.now() - recheckDoneAt < 4000) return;
  const session = await loadSession();
  if (session?.mode !== "pin" || session.verified !== false) return;
  void recheckNow(sessionKey(session), recheck?.step ?? RECHECK_AFTER_S.length - 1);
}

function disconnect() {
  // Stop a running search at once instead of queueing behind it.
  stopRequested = true;
  probeAbort?.abort();
  return serial(async () => {
    stopRequested = false;
    remember(null);
    answeredAuth.clear();
    loginRefused = false;
    loginRefusedWhy = "";
    chrome.alarms.clear(WATCH_ALARM);
    chrome.alarms.clear(ROTATE_ALARM);
    // Pages go out on their own address now and load when the person reloads them.
    failedTabs.clear();
    try {
      await clearProxy();
    } finally {
      await setWebRtcLock(false);
      await saveSession(null);
      await setBadge(null, false);
      notifyStatus();
      // A new version that waited for the connection to end goes in now (below).
      setTimeout(() => void installUpdateWhenFree(), 5000);
    }
  });
}

// ── A new version from the Chrome Web Store ─────────────────────────────────
/* Chrome downloads a new version of the extension by itself and installs it
   once this worker is idle. A connected extension is rarely idle (it answers
   every proxy login), so the new version could wait for days. The worker
   installs it itself the moment nothing is connected and nothing runs: at once
   when it arrives, or a few seconds after a disconnect. Never while connected:
   while the new worker starts, pages would leave without the proxy. */
let updateWaiting = false;
chrome.runtime.onUpdateAvailable.addListener(() => {
  updateWaiting = true;
  void installUpdateWhenFree();
});
async function installUpdateWhenFree() {
  if (!updateWaiting || busy) return;
  if (await loadSession()) return;
  chrome.runtime.reload();
}

// ── The kill switch, and a proxy that stops answering ──────────────────────
/* A proxy can die while someone browses through it. Pages then fail with a
   proxy error; `checkPin` asks the proxy itself, because one refused site is
   no dead proxy. Two asks in a row without an answer and it counts as
   stopped: the popup turns red and the badge says so.

   What pages do meanwhile is the kill switch's (the footer's panel, on by
   default). On, Chrome stays on the proxy: pages fail, nothing leaves on the
   person's own address. Off, our setting goes away (`ownAddress`) and pages
   use the person's own address until the proxy answers. Either way the proxy
   is asked again every half a minute by an alarm, which outlives this worker;
   with the setting away only that ask goes through it (testConfig). */
const KILL_SWITCH_KEY = "hproxy_kill_switch";
const WATCH_ALARM = "hproxy-watch";
const SECOND_LOOK_MS = 2000;

async function killSwitchOn() {
  const o = await chrome.storage.local.get(KILL_SWITCH_KEY);
  return o?.[KILL_SWITCH_KEY] !== false;
}

function setKillSwitch(on) {
  return serial(async () => {
    await chrome.storage.local.set({ [KILL_SWITCH_KEY]: on });
    const session = await loadSession();
    if (!session?.stopped) return;
    if (on && session.ownAddress) {
      session.ownAddress = false;
      await applyProxy(proxyConfig(session.proxy));
    } else if (!on && !session.ownAddress) {
      session.ownAddress = true;
      await clearProxy();
      // Pages can load on the person's own address now: nothing to reload for them later.
      failedTabs.clear();
    }
    await saveSession(session);
    notifyStatus();
  });
}

let checkTimer = null;
function scheduleCheck() {
  if (busy || checkTimer) return;
  checkTimer = setTimeout(() => {
    checkTimer = null;
    checkPin().catch(() => {});
  }, FAILOVER_DEBOUNCE_MS);
}

function checkPin() {
  return serial(async () => {
    const session = await loadSession();
    if (session?.mode !== "pin" || session.verified === false || session.stopped || loginRefused) return;
    if (await probe()) return;
    await new Promise((r) => setTimeout(r, SECOND_LOOK_MS));
    if (await probe()) return;
    await stoppedAnswering(session);
  });
}

/* "Move to the next proxy": on to the first of the saved ones that answers, tested the way a
   paste is, so nothing moves until one passed. A few at most: a long list must not keep a dead
   connection busy for minutes. */
const MOVE_ON_KEY = "hproxy_move_on";
const MOVE_ON_TRIES = 5;

async function moveOnWanted() {
  const o = await chrome.storage.local.get(MOVE_ON_KEY);
  return o?.[MOVE_ON_KEY] === true;
}

/* One saved proxy tried beside the one in use (testConfig): only the probe goes through it, with its
   own login (what Chrome kept for its address forgotten first), while pages stay where they are.
   Returns what came back, or null. The setting stays as the test made it: the caller connects the
   proxy, or puts the one in use back. Never for another login at the address in use (trySwitch). */
async function tryBeside(x, current) {
  await makeRoomFor([x]);
  const candidate = { scheme: schemeFor(x.scheme), host: String(x.host), port: Number(x.port) };
  testingHost = candidate.host;
  testingPort = candidate.port;
  testingCreds = x.username ? { username: String(x.username), password: String(x.password || "") } : null;
  testLoginRefused = false;
  try {
    await applyProxy(testConfig(candidate, current));
    return await probeExit(PIN_TEST_MS);
  } finally {
    testingHost = null;
    testingPort = null;
    testingCreds = null;
  }
}

async function moveToNext(session) {
  const o = await chrome.storage.local.get("hproxy_byo");
  /* Never the proxy that stopped itself (until 1.0.7 this compared the session's own key with
     host:port, which never matched, so the dead one could come first), and never another login at
     its address: Chrome would send the login it keeps for that address (places.js). */
  const here = PLACES.addressOf(session.proxy);
  const others = (o?.hproxy_byo || []).filter((x) => PLACES.addressOf(x) !== here).slice(0, MOVE_ON_TRIES);
  busy = true;
  try {
    for (const x of others) {
      const seen = await tryBeside(x, session.proxy);
      if (seen) {
        await connectProxy(x, { mode: "pin", label: PLACES.keyOf(x), exitIp: seen.ip, country: seen.country || x.country || "", verified: true });
        return true;
      }
    }
    await applyProxy(proxyConfig(session.proxy));
    return false;
  } finally {
    busy = false;
  }
}

async function stoppedAnswering(session) {
  // Why it stopped, kept before another test overwrites it.
  const because = lastFailure;
  if (session.mode === "pin" && (await moveOnWanted()) && (await moveToNext(session))) {
    notifyStatus();
    return;
  }
  session.stopped = true;
  session.why = because;
  if (!(await killSwitchOn())) {
    session.ownAddress = true;
    await clearProxy();
    failedTabs.clear();
  }
  await saveSession(session);
  await setBadge(session, true);
  // It is asked again every half a minute and comes back by itself.
  chrome.alarms.create(WATCH_ALARM, { periodInMinutes: 0.5 });
  notifyStatus();
}

/* The alarm: a stopped proxy is asked again, and everything goes back the moment it answers. */
function lookAgain() {
  return serial(async () => {
    const session = await loadSession();
    if (session?.mode !== "pin" || !session.stopped) {
      chrome.alarms.clear(WATCH_ALARM);
      return;
    }
    busy = true;
    try {
      let seen = null;
      if (session.ownAddress) {
        testingHost = session.proxy.host;
        testingPort = Number(session.proxy.port);
        testingCreds = session.proxy.username ? { username: session.proxy.username, password: session.proxy.password } : null;
        try {
          await applyProxy(testConfig(session.proxy, null));
          seen = await probeExit(PIN_TEST_MS);
        } finally {
          testingHost = null;
          testingPort = null;
          testingCreds = null;
        }
        if (seen) await applyProxy(proxyConfig(session.proxy));
        else await clearProxy();
      } else {
        seen = await probeExit(PIN_TEST_MS);
      }
      if (!seen) {
        // It may fail another way by now.
        if (lastFailure && lastFailure !== session.why) {
          session.why = lastFailure;
          await saveSession(session);
          notifyStatus();
        }
        return;
      }
      session.stopped = false;
      session.why = null;
      session.ownAddress = false;
      session.exitIp = seen.ip;
      if (seen.country) session.country = seen.country;
      await saveSession(session);
      await setBadge(session, false);
      chrome.alarms.clear(WATCH_ALARM);
      notifyStatus();
      // It answers again: the pages that failed while it did not load by themselves.
      void reloadFailedTabs();
    } finally {
      busy = false;
    }
  });
}

/* What a dying proxy looks like from a page. Certificate errors are in the
   list because a proxy that starts re-signing HTTPS shows up as nothing
   else; a site whose own certificate is broken lands here too, and the probe
   in checkPin() tells the two apart. */
const EXIT_TROUBLE = /ERR_PROXY|ERR_TUNNEL|ERR_SOCKS|ERR_CERT_|ERR_SSL_PROTOCOL_ERROR/;

/* ── Pages lost while the proxy was down load again by themselves (1.0.7) ──
   Measured 2026-11-09: the morning after, yesterday's free exit was dead,
   and Chrome showed its proxy error page 2 to 5 times before the heal found
   another one, with the person pressing reload each time. People who do not
   know what a proxy is call that "this broke my internet" and switch the
   extension off (22 % of copies were switched off that month).

   So a page that failed this way is noted, and reloaded once a connection
   works again (connectProxy, lookAgain, a stopped exit that answers again).
   Only what is safe to load twice: a whole page (main_frame) asked with GET,
   so a form is never sent again. Only a tab still on the address that
   failed: one the person took elsewhere since is left alone (with every
   site's host permission, chrome.tabs.get names a tab's address without the
   "tabs" permission). Only within a few minutes, ten tabs at most, and a tab
   reloaded by us is not noted again for a minute, so a site that refuses
   every proxy can never turn into a loop. Nothing is noted while the kill
   switch lets pages out on the person's own address: those load by
   themselves. */
const failedTabs = new Map(); // tabId -> { url, at }
const reloadedAt = new Map(); // tabId -> when we last reloaded it
const RELOAD_WINDOW_MS = 3 * 60 * 1000;
const RELOAD_MAX = 10;
const RELOAD_QUIET_MS = 60 * 1000;
const withoutHash = (u) => String(u || "").split("#")[0];

function notePageLost(d) {
  if (d.type !== "main_frame" || d.method !== "GET" || !(d.tabId >= 0)) return;
  if (Date.now() - (reloadedAt.get(d.tabId) || 0) < RELOAD_QUIET_MS) return;
  failedTabs.delete(d.tabId);
  failedTabs.set(d.tabId, { url: withoutHash(d.url), at: Date.now() });
  while (failedTabs.size > RELOAD_MAX) failedTabs.delete(failedTabs.keys().next().value);
}

async function reloadFailedTabs() {
  if (!failedTabs.size) return;
  const now = Date.now();
  const due = [...failedTabs].filter(([, lost]) => now - lost.at < RELOAD_WINDOW_MS);
  failedTabs.clear();
  for (const [tabId, lost] of due) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (withoutHash(tab?.url) !== lost.url) continue;
      reloadedAt.set(tabId, Date.now());
      await chrome.tabs.reload(tabId);
    } catch {
      // Closed meanwhile.
    }
  }
  for (const [tabId, at] of reloadedAt) if (now - at > RELOAD_QUIET_MS) reloadedAt.delete(tabId);
}

/* The only request listener besides the login one. There is deliberately no
   onCompleted listener: it woke this worker for every successful request in
   the whole browser, connected or not, only to reset a counter that the
   probe in checkPin() now resets from a real measurement. */
chrome.webRequest.onErrorOccurred.addListener(
  (d) => {
    answeredAuth.delete(d.requestId);
    if (d.url.startsWith(PROBE_URL)) probeSaid = d.error;
    // A list under test: why its lane failed, by Chrome's own word (testOwnBatch).
    if (laneLogins.size) {
      const lane = laneOf(d.url);
      if (lane) laneErrors.set(lane, d.error);
    }
    if (!EXIT_TROUBLE.test(d.error || "")) return;
    // Our own probes and API calls report on themselves.
    if (d.initiator === OWN_ORIGIN) return;
    // Noted during a test too: the person's pages wait on the proxy in use meanwhile.
    notePageLost(d);
    if (busy) return;
    hydrate().then(() => {
      if (activeMode === "pin") scheduleCheck();
    });
  },
  { urls: ["<all_urls>"] },
);

// ── Proxy authentication ────────────────────────────────────────────────────
// Registered at TOP LEVEL so it is live whenever the worker is (survives MV3
// recycling). A website's own 401 never gets the proxy password: only proxy
// (407) challenges are answered.
chrome.webRequest.onAuthRequired.addListener(
  (details, callback) => {
    if (!details.isProxy) {
      callback({});
      return;
    }
    /* A proxy under test. A free exit that wants a login is not a free exit.
       A proxy of the person's own (pinFind) gets its own login, once: asked
       again for the same request, it refused it. Hosts compared normalised,
       because Chrome hands them back in lower case. */
    // A list under test (testOwnBatch): each lane answers with its own line's login, once.
    const lane = laneLogins.size ? laneOf(details.url) : null;
    if (lane && laneLogins.has(lane)) {
      const login = laneLogins.get(lane);
      if (login && !answeredAuth.has(details.requestId)) {
        answeredAuth.add(details.requestId);
        callback({ authCredentials: login });
        noteAnswered(details.challenger, login);
      } else {
        laneRefused.add(lane);
        answeredAuth.delete(details.requestId);
        callback({ cancel: true });
      }
      return;
    }
    if (testingHost && sameHost(details.challenger?.host, testingHost) && (!testingPort || Number(details.challenger?.port) === testingPort)) {
      if (testingCreds && !answeredAuth.has(details.requestId)) {
        answeredAuth.add(details.requestId);
        callback({ authCredentials: testingCreds });
        noteAnswered(details.challenger, testingCreds);
      } else {
        if (testingCreds) testLoginRefused = true;
        answeredAuth.delete(details.requestId);
        callback({ cancel: true });
      }
      return;
    }
    const answer = () => {
      /* A rule's own proxy (routes.js, 1.2.0): its own login, once; asked again for the same
         request, it refused it, and only that proxy is marked. One with no login saved gets none:
         never the connected proxy's password (Chrome asks the person). */
      const at = ROUTES.addressOf(details.challenger || {});
      if (at !== activeAddress && routeAddresses.has(at)) {
        const login = routeLogins.get(at);
        if (!login) {
          callback({});
        } else if (routeRefused.has(at)) {
          callback({ cancel: true });
        } else if (!answeredAuth.has(details.requestId)) {
          answeredAuth.add(details.requestId);
          callback({ authCredentials: login });
          noteAnswered(details.challenger, login);
        } else {
          answeredAuth.delete(details.requestId);
          routeRefused.add(at);
          notifyStatus();
          callback({ cancel: true });
        }
        return;
      }
      // The login was refused already: never send it again until they reconnect.
      if (loginRefused) {
        callback({ cancel: true });
        return;
      }
      // Asked twice for the same request: the proxy refused what we sent.
      if (answeredAuth.has(details.requestId)) {
        answeredAuth.delete(details.requestId);
        loginRefused = true;
        loginRefusedWhy = HPROXY_FAILURE.ofLoginRefusal(details.statusLine);
        loadSession().then((s) => setBadge(s, true));
        notifyStatus();
        callback({ cancel: true });
        return;
      }
      if (activeCreds) {
        if (answeredAuth.size > 500) answeredAuth.clear();
        answeredAuth.add(details.requestId);
        callback({ authCredentials: activeCreds });
        noteAnswered(details.challenger, activeCreds);
      } else {
        // Their own proxy with no login saved: Chrome asks them.
        callback({});
      }
    };
    // Warm path: answered synchronously. Cold path (worker just woke): every
    // queued challenge shares ONE storage read.
    if (hydrated) answer();
    else hydrate().then(answer, () => callback({}));
  },
  { urls: ["<all_urls>"] },
  ["asyncBlocking"],
);

// ── Usage counts (usage.js), only after the person's yes in the popup ──────
/* The book lives in local storage and only this worker writes it, one change
   at a time. A report goes to hproxy.com, which the proxy setting always
   bypasses (proxyConfig), so it never travels through the person's proxy.
   Before a yes nothing is counted, written or sent. PRIVACY.md, "Usage counts". */
const USAGE_KEY = "hproxy_usage";
const USAGE_URL = `${API}/v1/app/usage`;
const U = self.HPROXY_USAGE;
let usageQueue = Promise.resolve();

async function usageBook() {
  const o = await chrome.storage.local.get(USAGE_KEY);
  return U.load(o?.[USAGE_KEY]);
}

/** Change the book, one change at a time; `fn` returns false to leave it unwritten. */
function usageChange(fn) {
  const next = usageQueue.then(async () => {
    const book = await usageBook();
    if ((await fn(book)) !== false) await chrome.storage.local.set({ [USAGE_KEY]: book });
    return book;
  });
  usageQueue = next.catch(() => {});
  return next;
}

function usageCount(event) {
  return usageChange((b) => {
    if (b.answer !== "yes") return false;
    U.count(b, U.today(), event);
  }).catch(() => {});
}

/** How many proxies are saved, written on a day that already counts something. */
function usageKept() {
  return usageChange(async (b) => {
    const day = U.today();
    if (b.answer !== "yes" || !b.days[day]) return false;
    const o = await chrome.storage.local.get("hproxy_byo");
    U.count(b, day, { kind: "kept", proxies: Array.isArray(o?.hproxy_byo) ? o.hproxy_byo.length : 0, groups: 0 });
  }).catch(() => {});
}

async function usageAbout() {
  let os = "other";
  try {
    os = U.osWord((await chrome.runtime.getPlatformInfo()).os);
  } catch {
    /* a browser that does not say */
  }
  return { app: "extension", os, version: chrome.runtime.getManifest().version };
}

/* The finished days, each sent once, looked for at every opening of the popup
   and every hour (the alarm below). A day that does not go waits for the next look. */
let usageSending = false;
async function usageSendDue() {
  if (usageSending) return;
  usageSending = true;
  try {
    const book = await usageBook();
    if (book.answer !== "yes") return;
    const day = U.today();
    for (const [d, report] of U.due(book, day, await usageAbout())) {
      const res = await fetch(USAGE_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(report),
        credentials: "omit",
        cache: "no-store",
      });
      if (!res.ok) break;
      // A "no" while it went: the book was emptied, and stays empty.
      await usageChange((b) => {
        if (b.answer !== "yes" || b.copy !== report.copy) return false;
        U.markSent(b, d, report, day);
      });
    }
  } catch {
    /* no internet: the next look tries again */
  } finally {
    usageSending = false;
  }
}

// ── Round 5 (1.0.7): New IP on your own proxies, shortcuts, the options ─────
/* The options (1.0.7, round 5). */

/* New IP on your own proxies: the next one of the group in use (places.js, pasteRing). Nothing
   moves until the next one answered, and pages stay on the one in use meanwhile (tryBeside). Another session of the same gateway cannot be tried beside it (Chrome
   gives an address one login at a time): it is switched to, and switched back when it does not
   answer (trySwitch). A few at most, so a long group never keeps a change running for minutes. */
const OWN_NEXT_TRIES = 5;

async function trySwitch(x, session, meta = null) {
  // Connected first, forgotten second: the order a switch on the address in use needs (pinConnect).
  await connectProxy(x, meta || { mode: "pin", label: PLACES.keyOf(x), exitIp: String(x.host), country: x.country || "" });
  await makeRoomFor([x]);
  const seen = await probeExit(PIN_TEST_MS);
  if (seen) return seen;
  // Back to the one in use, with its own login again.
  await connectProxy(session.proxy, { mode: "pin", label: session.label, exitIp: session.exitIp, country: session.country, verified: session.verified, plan: session.plan });
  await makeRoomFor([session.proxy]);
  return null;
}

/* ── HProxy plans (account.js, 1.2.0) ─────────────────────────────────
   A line made from one of the person's plans, with the targeting they chose, connected the way a
   proxy of their own is (pinConnect), and remembered as the place the switch goes back to. The
   line is not saved in the list: the plan makes a fresh one each time. */
async function planConnect(msg) {
  const plan = { id: String(msg.plan?.id || ""), name: String(msg.plan?.name || "HProxy"), country: msg.choice?.country || "", city: msg.choice?.city || "", sticky: Number(msg.choice?.sticky) || 0 };
  if (!plan.id) throw new Error("Choose a plan first.");
  const proxy = await ACCOUNT.generate(plan.id, plan);
  const status = await pinConnect({ proxy, label: plan.name, exitIp: proxy.host, country: plan.country, plan });
  await chrome.storage.local.set({ hproxy_last_target: { kind: "plan", plan } });
  return status;
}

/* New IP on a plan's line: the next line from the same plan and choices.
   · Sticky: the next line names another session at the same gateway address, so it is switched
     to, and switched back when it does not answer (trySwitch, as for another session of a gateway
     of your own). Pages stay on the line in use until the new one answered.
   · Rotating: the same line comes back, and the gateway gives every new connection another
     address. What holds the old one is the tunnels Chrome keeps open, and makeRoomFor clears an
     address only for ANOTHER login; forgetting the address itself (forgetLogins) closes them
     (measured 2026-11-10, the note at pinConnect), and the next request opens a fresh one. */
function planNewIp(session) {
  return serial(async () => {
    const now = await loadSession();
    // Changed meanwhile (a disconnect, another proxy): nothing of this plan to change.
    if (!now?.plan || now.since !== session.since) return describe(now);
    stopRequested = false;
    busy = true;
    busyWith = "search";
    notifyStatus();
    try {
      const x = await ACCOUNT.generate(now.plan.id, now.plan);
      if (stopRequested) throw new Stopped();
      const p = now.proxy;
      const sameLine = x.host === p.host && Number(x.port) === Number(p.port) && x.username === p.username && x.password === p.password;
      let seen;
      if (sameLine) {
        await forgetLogins([p]);
        seen = await probeExit(PIN_TEST_MS);
      } else {
        seen = await trySwitch(x, now, { mode: "pin", label: now.plan.name, exitIp: String(x.host), country: now.plan.country || "", plan: now.plan });
      }
      if (seen) await settlePin(await loadSession(), seen);
      const status = await describe(await loadSession());
      if (!seen && status) status.note = sameLine ? "The line did not answer just now. It stays on, and is checked again." : "The new line did not answer. You are still on the one before.";
      return status;
    } catch (e) {
      if (e?.stopped) return null;
      throw e;
    } finally {
      busy = false;
      busyWith = null;
      notifyStatus();
    }
  });
}

function ownNewIp() {
  void usageCount({ kind: "feature", name: "new_ip" });
  /* A plan's line gets its next line from the plan (planNewIp); your own proxies walk their group.
     Asked before the queue: planNewIp takes its own turn in it, and a turn that waited for another
     turn of the same queue would wait forever. */
  return loadSession().then((s) => (s?.plan ? planNewIp(s) : ownGroupNewIp()));
}
function ownGroupNewIp() {
  return serial(async () => {
    const session = await loadSession();
    if (session?.mode !== "pin") return describe(session);
    // Became a plan's line while this waited its turn: that one changes through planNewIp.
    if (session.plan) return describe(session);
    const stay = async (note) => {
      const status = await describe(await loadSession());
      if (status) status.note = note;
      return status;
    };
    const o = await chrome.storage.local.get("hproxy_byo");
    const ring = PLACES.pasteRing(Array.isArray(o?.hproxy_byo) ? o.hproxy_byo : [], PLACES.keyOf(session.proxy)).slice(0, OWN_NEXT_TRIES);
    if (!ring.length) return stay("No other proxy in this group to change to. Add more to it on the Your proxies page.");
    stopRequested = false;
    busy = true;
    busyWith = "search";
    notifyStatus();
    try {
      const here = PLACES.chromeAddressOf(session.proxy);
      for (const x of ring) {
        if (stopRequested) throw new Stopped();
        const same = PLACES.chromeAddressOf(x) === here;
        const seen = same ? await trySwitch(x, session) : await tryBeside(x, session.proxy);
        if (!seen) continue;
        if (same) await settlePin(await loadSession(), seen);
        else await connectProxy(x, { mode: "pin", label: PLACES.keyOf(x), exitIp: seen.ip, country: seen.country || x.country || "", verified: true });
        // The switch goes back to it next time, as after a connect from the popup.
        const key = PLACES.keyOf(x);
        await chrome.storage.local.set({ hproxy_last_target: { kind: "pin", key }, hproxy_last_own: { kind: "pin", key } });
        return describe(await loadSession());
      }
      // Nothing else answered: the one in use stays, as it was.
      await applyProxy(proxyConfig(session.proxy));
      return stay(`No other proxy of this group answered. You are still on ${session.label}.`);
    } catch (e) {
      if (e?.stopped) return null;
      await applyProxy(proxyConfig(session.proxy)).catch(() => {});
      throw e;
    } finally {
      busy = false;
      busyWith = null;
      notifyStatus();
    }
  });
}

/* The keyboard shortcuts (manifest "commands"; changed at chrome://extensions/shortcuts, which
   Settings links). Alt+Shift+H opens the popup (Chrome's own _execute_action). The badge says what
   happened: ON, nothing, or "…" while the next proxy is looked for. */
async function onShortcut(command) {
  if (command === "toggle-proxy") return shortcutToggle();
  if (command === "new-ip") return shortcutNewIp();
}
chrome.commands?.onCommand.addListener((command) => void onShortcut(command).catch(() => {}));

/** The switch, from the keyboard: the popup's rule (places.js, switchTargetOf). */
async function shortcutToggle() {
  if ((await loadSession()) || busyWith === "search" || busyWith === "test") return disconnect();
  const o = await chrome.storage.local.get(["hproxy_byo", "hproxy_last_own", "hproxy_last_target"]);
  // Connected last through a plan, and still signed in: that plan again, with the same choices.
  const last = o.hproxy_last_target;
  if (last?.kind === "plan" && last.plan?.id && (await ACCOUNT.signedIn())) {
    await planConnect({ plan: last.plan, choice: last.plan });
    return;
  }
  const target = PLACES.switchTargetOf(Array.isArray(o.hproxy_byo) ? o.hproxy_byo : [], o.hproxy_last_own, o.hproxy_last_target);
  if (!target) {
    // Nothing of theirs to connect: the popup, which says how to add one.
    await chrome.action.openPopup?.().catch(() => {});
    return;
  }
  const key = PLACES.keyOf(target);
  await pinConnect({
    proxy: { scheme: target.scheme, host: target.host, port: target.port, username: target.username, password: target.password },
    label: key,
    exitIp: target.host,
    country: target.country || "",
  });
  await chrome.storage.local.set({ hproxy_last_target: { kind: "pin", key }, hproxy_last_own: { kind: "pin", key } });
}

/** New IP, from the keyboard: the next proxy of your group. */
async function shortcutNewIp() {
  const session = await loadSession();
  if (!session || busy) return;
  await chrome.action.setBadgeText({ text: "…" }).catch(() => {});
  try {
    await ownNewIp();
  } finally {
    const now = await loadSession();
    setBadge(now, !!now?.stopped);
  }
}

/* The settings the worker keeps for the popup's Settings: each with its storage key, its value
   when never set, the values it takes, and what follows a change. */
const OPTIONS = {
  rotateMin: { key: "hproxy_rotate_min", fallback: 0, takes: (v) => [0, 5, 10, 15, 30, 60].includes(v), after: () => planRotation(true) },
  reconnect: { key: "hproxy_reconnect", fallback: true, takes: (v) => typeof v === "boolean" },
  saveData: { key: "hproxy_save_data", fallback: false, takes: (v) => typeof v === "boolean", after: () => applySaveData() },
};
async function optionsGet() {
  const o = await chrome.storage.local.get(Object.values(OPTIONS).map((x) => x.key));
  return Object.fromEntries(Object.entries(OPTIONS).map(([name, x]) => [name, o?.[x.key] ?? x.fallback]));
}
async function optionGet(name) {
  return (await optionsGet())[name];
}
async function optionSet(name, value) {
  const option = OPTIONS[name];
  if (!option || !option.takes(value)) throw new Error("Not a setting this version knows.");
  await chrome.storage.local.set({ [option.key]: value });
  await option.after?.();
  return value;
}

/* Change IP every N minutes (Settings, off by default): the next proxy of the group in use
   (ownNewIp). Counted from the last change: every new connection plans the next one anew
   (connectProxy). An alarm, so it outlives this worker; a worker that wakes never pushes it back
   (fresh = false). */
const ROTATE_ALARM = "hproxy-rotate";
async function planRotation(fresh = true) {
  const every = await optionGet("rotateMin");
  if (!every || !(await loadSession())) return chrome.alarms.clear(ROTATE_ALARM);
  if (!fresh && (await chrome.alarms.get(ROTATE_ALARM))) return;
  await chrome.alarms.create(ROTATE_ALARM, { delayInMinutes: every, periodInMinutes: every });
}
async function rotateNow() {
  const session = await loadSession();
  // A stopped proxy has its own looking (WATCH_ALARM); a change under way goes on.
  if (!session || session.stopped || busy || queued > 0) return;
  void usageCount({ kind: "feature", name: "rotation" });
  if (session.mode === "pin") await ownNewIp();
}

/* Save data (Settings, off by default): while connected through your own proxy, pictures and videos
   do not load, for proxies paid by the gigabyte. One session rule of declarativeNetRequest (Chrome
   drops it when it closes; the worker's start puts it back), following the rules (routes.js): every
   site that goes through a proxy, never one that goes straight out. hproxy.com and this computer go
   direct and are never touched. Follows every change of the session (saveSession) and of the rules
   (setRoutes). An address range has no domain to name, so it is left to the rest. */
const SAVE_RULE_ID = 1;
function saveRule() {
  const named = routes.rules.filter((r) => !r.site.includes("/") && !/^[0-9.]+$/.test(r.site));
  const condition = { resourceTypes: ["image", "media"] };
  if (routes.rest === ROUTES.VIA_DIRECT) {
    const proxied = named.filter((r) => r.via !== ROUTES.VIA_DIRECT).map((r) => r.site);
    if (!proxied.length) return null;
    condition.requestDomains = proxied;
  } else {
    const direct = named.filter((r) => r.via === ROUTES.VIA_DIRECT).map((r) => r.site);
    condition.excludedRequestDomains = ["hproxy.com", "localhost", "127.0.0.1", ...direct];
  }
  return { id: SAVE_RULE_ID, priority: 1, action: { type: "block" }, condition };
}
async function applySaveData(session) {
  if (!chrome.declarativeNetRequest?.updateSessionRules) return;
  try {
    const s = session === undefined ? await loadSession() : session;
    const rule = (await optionGet("saveData")) === true && s?.mode === "pin" && !s.ownAddress ? saveRule() : null;
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [SAVE_RULE_ID], addRules: rule ? [rule] : [] });
  } catch {
    // The pictures load; nothing else changes.
  }
}

/* The quiet rating ask (popup.js, drawRate): after a week, and three days on which a connection
   worked. Never anything in return (the Trustpilot warning, project memory). The worker counts the
   days, the popup asks; started at the install, or at the update to this version. */
const RATE_KEY = "hproxy_rate";
let goodDayNoted = null;
async function noteGoodDay() {
  const day = HPROXY_EXPIRY.todayHere();
  if (goodDayNoted === day) return;
  goodDayNoted = day;
  try {
    const r = (await chrome.storage.local.get(RATE_KEY))?.[RATE_KEY] || {};
    if (r.lastGood === day) return;
    await chrome.storage.local.set({ [RATE_KEY]: { ...r, since: r.since || Date.now(), good: (r.good || 0) + 1, lastGood: day } });
  } catch {
    /* counted another day */
  }
}

// ── Message router (popup → worker) ─────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      switch (msg?.type) {
        case "look":
          // The popup just opened: a proxy of their own that has not answered yet is asked now.
          void recheckOnLook();
          // An opening for the usage counts (after a yes), and a finished day that waits goes.
          void usageCount({ kind: "opened" }).then(usageKept).then(usageSendDue);
          sendResponse({ ok: true });
          break;
        case "usageGet": {
          const book = await usageBook();
          sendResponse({ ok: true, answer: book.answer, last: book.last });
          break;
        }
        case "usageAnswer": {
          let before = "unasked";
          const book = await usageChange((b) => {
            before = b.answer;
            U.setAnswer(b, !!msg.yes);
          });
          // The question came after the popup opened: this opening counts.
          if (msg.yes && before !== "yes") await usageCount({ kind: "opened" }).then(usageKept);
          sendResponse({ ok: true, answer: book.answer, last: book.last });
          break;
        }
        case "usageCount":
          // From the popup only what it alone sees: a feature used, a crash of the popup.
          if (msg.event?.kind === "feature" || msg.event?.kind === "crash") void usageCount(msg.event);
          sendResponse({ ok: true });
          break;
        case "accountGet":
          sendResponse({ ok: true, signedIn: await ACCOUNT.signedIn(), copy: await copyState() });
          break;
        case "planConnect":
          sendResponse({ ok: true, active: await planConnect(msg) });
          break;
        case "accountSignedIn":
          // "Your proxies" signed in (launchWebAuthFlow there): an open popup hears it.
          notifyStatus();
          sendResponse({ ok: true });
          break;
        case "accountSignOut":
          // The copy in the account stays there (it is theirs, back at the next sign-in); this
          // browser only stops sending to it.
          clearTimeout(copyTimer);
          await ACCOUNT.signOut();
          notifyStatus();
          sendResponse({ ok: true });
          break;
        case "copySet":
          sendResponse({ ok: true, copy: await copySet(!!msg.on) });
          break;
        case "copyPull":
          sendResponse({ ok: true, ...(await copyPull()) });
          break;

        case "routesGet": {
          await routesRead;
          sendResponse({
            ok: true,
            rest: routes.rest,
            rules: routes.rules,
            missing: resolvedRoutes.missing,
            clashes: routeClashes,
            refused: [...routeRefused],
          });
          break;
        }
        case "routesSet":
          sendResponse({ ok: true, ...(await setRoutes({ rest: msg.rest, rules: msg.rules })) });
          break;
        case "moveOnGet":
          sendResponse({ ok: true, on: await moveOnWanted() });
          break;
        case "moveOnSet":
          await chrome.storage.local.set({ [MOVE_ON_KEY]: !!msg.on });
          sendResponse({ ok: true, on: !!msg.on });
          break;
        case "killSwitchGet":
          sendResponse({ ok: true, on: await killSwitchOn() });
          break;
        case "killSwitchSet":
          await setKillSwitch(!!msg.on);
          sendResponse({ ok: true, on: !!msg.on });
          break;
        case "status":
          sendResponse({
            ok: true,
            active: await currentStatus(),
            searching: busyWith === "search",
            testing: busyWith === "test",
          });
          break;
        case "pinFind":
          sendResponse({ ok: true, found: await pinFind(msg) });
          break;
        case "pinConnect":
          sendResponse({ ok: true, active: await pinConnect(msg) });
          break;
        case "disconnect":
          await disconnect();
          sendResponse({ ok: true, active: null });
          break;
        case "testList":
          // The answers come as "listTest" messages; this answers at once with the run.
          sendResponse({ ok: true, ...(await testList(msg.items, !!msg.save)) });
          break;
        case "testListStop":
          sendResponse({ ok: true, stopped: stopList() });
          break;
        case "ownNewIp":
          sendResponse({ ok: true, active: await ownNewIp() });
          break;
        case "savedEdit": {
          // The saved list's one writer (savedChange): the popup and the "Your proxies" page send changes.
          const ops = {
            keep: (list) => PLACES.keepProxies(list, msg.entries),
            update: (list) => PLACES.updateProxies(list, msg.changes),
            remove: (list) => PLACES.removeProxies(list, msg.keys),
            restore: (list) => PLACES.restoreProxies(list, msg.removed),
          };
          if (!ops[msg.op]) throw new Error("Not a change of the saved list.");
          sendResponse({ ok: true, ...(await savedChange(ops[msg.op])) });
          break;
        }
        case "optionsGet":
          sendResponse({ ok: true, ...(await optionsGet()) });
          break;
        case "optionSet":
          sendResponse({ ok: true, value: await optionSet(msg.name, msg.value) });
          break;
        default:
          sendResponse({ ok: false, error: "unknown message" });
      }
    } catch (e) {
      sendResponse({ ok: false, error: e?.stopped ? "Stopped." : e?.message || String(e) });
    }
  })();
  return true; // async response
});

// ── Every start of the worker: Chrome's setting and the session agree ───────
/* A session whose setting is gone gets it back (the extension was switched
   off and on); a setting of ours with no session is removed (a search that
   was cut off mid-way). Runs through `serial`, so it is done before any
   message the start was woken for. */
serial(async () => {
  const session = await loadSession();
  remember(session);
  const setting = await readProxySetting();
  const ours = setting.level === "controlled_by_this_extension";
  const free = setting.level === "controllable_by_this_extension";
  if (session && !session.ownAddress && (ours || free) && !inEffect(setting, session)) {
    try {
      await applyProxy(proxyConfig(session.proxy));
      await setWebRtcLock(true);
    } catch {
      /* the popup reports it */
    }
  }
  if (!session && ours) {
    try {
      await clearProxy();
    } catch {
      /* nothing else to do */
    }
  }
  if (!session) await setWebRtcLock(false);
  // The timed change, when Chrome dropped its alarm; Save data's rule, which ends with Chrome.
  void planRotation(false);
  void applySaveData(session);
}).catch(() => {});

// The badge is not kept across browser restarts; the setting and the session are.
// At the browser's start the worker also asks Chrome to look for a new version
// now rather than at its next round, hours later (Chrome may say "throttled").
async function chromeStarted() {
  /* Chrome starts with no proxy login kept: the records from its last run go. Only those: a login
     answered for a restored tab before this event arrived is this run's, and stays (its time is
     after this worker's start, which is Chrome's start). */
  const boot = performance.timeOrigin - 5000;
  void changeLogins((held) => {
    for (const [a, r] of Object.entries(held)) if (!(r?.since >= boot)) delete held[a];
  });
  chrome.runtime.requestUpdateCheck?.().catch(() => {});
  const session = await loadSession();
  /* Reconnect when Chrome starts, off (Settings, round 5): Chrome starts on the person's own
     address, and the switch connects when they want. On, as before, the connection goes on. */
  if (session && (await optionGet("reconnect")) === false) return disconnect();
  setBadge(session, false);
}
chrome.runtime.onStartup.addListener(() => void chromeStarted());
// A copy that comes from a version with free proxies lets its free exit go once (retireFreeSession).
void retireFreeSession();

/* What Chrome opens when someone removes HProxy (1.0.7): one question on hproxy.com, why, answered
   with one click or not at all (the monorepo's hproxy-website/components/extension/RemovedPage.tsx).
   Counted like any page of the site, GoatCounter, no cookie; the address carries the version and
   nothing else. Until then nothing ever said why people left (2026-11-09: 31 removals, no reviews).
   build.ps1 refuses to pack while that page does not answer, so nobody lands on a 404. */
/* Set only once the page answers (round 6): the page goes live with the website's next release,
   which another session's work decides, and until then a removal opens nothing rather than a 404.
   Looked at twice a day at most (this worker's start, the hourly alarm), never again once it
   answered: from then on set at every start, no request. A plain HEAD to hproxy.com, nothing about
   the person (PRIVACY.md). */
const REMOVED_PAGE = "https://hproxy.com/extension/removed";
const REMOVED_KEY = "hproxy_removed_page";
const REMOVED_LOOK_MS = 12 * 60 * 60 * 1000;
async function pointRemovalPage() {
  try {
    const url = `${REMOVED_PAGE}?v=${chrome.runtime.getManifest().version}`;
    const known = (await chrome.storage.local.get(REMOVED_KEY))?.[REMOVED_KEY] || {};
    if (known.live) {
      await chrome.runtime.setUninstallURL(url);
      return;
    }
    if (Date.now() - (known.lookedAt || 0) < REMOVED_LOOK_MS) return;
    await chrome.storage.local.set({ [REMOVED_KEY]: { lookedAt: Date.now() } });
    const res = await fetch(REMOVED_PAGE, { method: "HEAD", cache: "no-store", credentials: "omit" });
    if (!res.ok) return;
    await chrome.runtime.setUninstallURL(url);
    await chrome.storage.local.set({ [REMOVED_KEY]: { live: true } });
  } catch {
    // No internet, or an older Chrome: the next look.
  }
}
void pointRemovalPage();

/* A fresh install (1.0.7): the welcome tab (welcome.html: pin it, open it). Most people find
   HProxy in the Web Store's search and own no proxy yet; measured 2026-11-09, ~190 of 264 installs
   in nine days never opened the popup at all. Until 1.0.9 the popup then asked once how to start
   (your proxies or a free one); since 1.1.0 it opens on the paste box. An update opens nothing. */
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  setBadge(await loadSession(), false);
  // The rating ask's week starts at the install, or at the update that brought it (noteGoodDay).
  try {
    const rate = (await chrome.storage.local.get(RATE_KEY))?.[RATE_KEY];
    if (!rate?.since) await chrome.storage.local.set({ [RATE_KEY]: { ...rate, since: Date.now(), good: rate?.good || 0 } });
  } catch {
    /* asked a week after the next start instead */
  }
  if (reason !== "install") return;
  try {
    await chrome.tabs.create({ url: "welcome.html" });
  } catch {
    // No tab (a browser that refuses one): the popup's paste box is the start all the same.
  }
});

/* The count of plans ending soon, kept true while nothing is connected: the
   days move on with nobody pressing anything (an hourly look, created once,
   so a worker that wakes often never pushes it back), and a saved list that
   changes (a date set, a proxy removed) shows at once. A connection's badge
   is left as it is. */
async function refreshIdleBadge() {
  if (!(await loadSession())) setBadge(null, false);
}
chrome.alarms.get("hproxy-expiry", (alarm) => {
  if (!alarm) chrome.alarms.create("hproxy-expiry", { periodInMinutes: 60 });
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "hproxy-expiry") {
    refreshIdleBadge();
    void usageSendDue();
    void pointRemovalPage();
  }
  if (alarm.name === WATCH_ALARM) lookAgain().catch(() => {});
  if (alarm.name === ROTATE_ALARM) rotateNow().catch(() => {});

});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.hproxy_byo) refreshIdleBadge();
});
