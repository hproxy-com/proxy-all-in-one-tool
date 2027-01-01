/* ============================================================
   account.js: the HProxy account, optional (1.2.0).

   Signing in is never needed: every part of the extension works
   without it: signing in is a choice, never a gate. Signed in, two things
   come with it:
     · your HProxy plans in the popup, connected by country and city,
       rotating or sticky, with New IP (what the big providers'
       extensions are built around);
     · if you switch it on, a copy of your saved proxies in your
       account, back on any computer where you sign in.

   Sign in: Chrome's own window opens hproxy.com/extension/connect
   (chrome.identity.launchWebAuthFlow) and the backend hands back a
   key that can read plans and make proxy lines from them, and
   cannot buy anything (scope "proxies", enforced server-side,
   hproxy-backend routes/extension.rs). The key comes back in the
   address's fragment, never sent to a server, kept in this
   browser's local storage and sent only to hproxy.com.

   A plain script that sets one global, not a module: the worker is
   a classic one and cannot import (the popup and "Your proxies"
   load it too).
   ============================================================ */

(() => {
  const API = "https://hproxy.com";
  const KEY = "hproxy_apikey";
  /** The copy in the account: { on, at, count, error } (the worker keeps it). */
  const COPY = "hproxy_account_copy";

  async function key() {
    try {
      return String((await chrome.storage.local.get(KEY))?.[KEY] || "");
    } catch {
      return "";
    }
  }
  const signedIn = async () => !!(await key());

  /** One call to the account's doors. A refused key signs out (it was revoked or replaced). */
  async function call(path, { method = "GET", body } = {}) {
    const k = await key();
    if (!k) throw Object.assign(new Error("Sign in with HProxy first."), { code: "signed_out" });
    let res;
    try {
      res = await fetch(`${API}${path}`, {
        method,
        headers: { "X-API-Key": k, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        credentials: "omit",
        cache: "no-store",
      });
    } catch {
      throw Object.assign(new Error("HProxy could not be reached. Check your connection and try again."), { code: "offline" });
    }
    if (res.status === 401) {
      await chrome.storage.local.remove(KEY);
      throw Object.assign(new Error("Your sign-in ended. Sign in again."), { code: "signed_out" });
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `HProxy answered ${res.status}.`), { code: data.code || String(res.status) });
    return data;
  }

  /** Your plans, the ones that work now first. */
  async function plans() {
    const data = await call("/api/v1/plans");
    const list = Array.isArray(data?.plans) ? data.plans : [];
    return list.filter((p) => p && p.id && p.generate);
  }

  /** A plan's countries, states or cities, as { value, name } sorted by name (geoOptions). */
  async function geo(planId, kind, { country = "", state = "" } = {}) {
    const q = new URLSearchParams();
    if (country) q.set("country", country);
    if (state) q.set("state", state);
    const data = await call(`/api/v1/plans/${encodeURIComponent(planId)}/geo/${kind}${q.size ? `?${q}` : ""}`);
    return geoOptions(kind, data?.[kind]);
  }

  /** One list of the geo doors in one shape. The networks answer in their own: a country is
      { code, name } everywhere, a state { code, name } or { name, value }, a city { code, name },
      { name, value } or only { name } (hproxy-backend product_core/suppliers/<network>/geo.rs).
      `value` is the token the gateway takes, the one generate is sent; `name` the label. The
      website reads them the same way (hproxy-website lib/dashboard/live.ts, geoList). A city
      named twice (Springfield, once per state) is offered once: the gateway knows it by its name. */
  function geoOptions(kind, rows) {
    const out = [];
    const seen = new Set();
    for (const o of Array.isArray(rows) ? rows : []) {
      let value = String(o?.value ?? o?.code ?? o?.name ?? "").trim();
      if (kind === "countries") {
        if (!/^[A-Za-z]{2}$/.test(value)) continue;
        value = value.toUpperCase();
      }
      if (!value || seen.has(value)) continue;
      seen.add(value);
      out.push({ value, name: String(o?.name || "").trim() || value });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** One proxy line from a plan: HTTP (Chrome sends no login to a SOCKS proxy), the targeting
      chosen, sticky for that many minutes or rotating (0). */
  async function generate(planId, { country = "", city = "", sticky = 0 } = {}) {
    const body = { protocol: "http", count: 1 };
    if (country) body.country = country;
    if (city) body.city = city;
    if (sticky > 0) body.stickyMinutes = sticky;
    const data = await call(`/api/v1/plans/${encodeURIComponent(planId)}/generate`, { method: "POST", body });
    const line = Array.isArray(data?.lines) ? data.lines[0] : null;
    const proxy = lineToProxy(line);
    if (!proxy) throw new Error("HProxy sent no proxy line. Try again.");
    return proxy;
  }

  /** A line of our own API, host:port:username:password (the password may hold a colon). */
  function lineToProxy(line) {
    const parts = String(line || "").trim().split(":");
    if (parts.length < 4) return null;
    const [host, port, username, ...rest] = parts;
    const n = Number(port);
    if (!host || !Number.isInteger(n) || n < 1 || n > 65535 || !username) return null;
    return { scheme: "http", host, port: n, username, password: rest.join(":") };
  }

  /** What a plan lets a line carry (its `generate`, the backend's GenerationCaps,
      hproxy-backend product_core/plans/generate.rs): which targeting, and the sticky lengths to
      offer (10, 30, 60 minutes and the longest, within the plan's range).
      Sticky exists when the plan has a longest session (maxStickyMinutes above 0, the backend's own
      test in product_core/commands.rs). `stickyTakesDuration: false` with one: the gateway takes no
      length, any value turns sticky on and the IP holds while the line is used, so there is no
      length to choose and `longest` is what is sent. A plan without sticky sends
      `stickyTakesDuration: false` too (the backend ANDs it with a longest above 0). */
  function choicesOf(plan) {
    const g = plan?.generate || {};
    const t = g.targeting || {};
    const min = Math.max(1, Number(g.minStickyMinutes) || 1);
    const max = Math.max(0, Number(g.maxStickyMinutes) || 0);
    const sticky = max > 0;
    const lengths = sticky && g.stickyTakesDuration !== false ? [...new Set([10, 30, 60, max].filter((m) => m >= min && m <= max))].sort((a, b) => a - b) : [];
    return {
      country: !!t.country,
      city: !!t.city,
      sticky,
      lengths,
      longest: max,
      http: Array.isArray(g.protocols) ? g.protocols.includes("http") : true,
    };
  }

  /* ── The copy of the saved list in the account ──────────────────────── */

  /** What of a saved proxy goes into the account: the proxy and what you wrote about it, never
      its test results. */
  const copyOf = (x) => {
    const out = { host: x.host, port: Number(x.port), scheme: x.scheme || "http" };
    for (const k of ["username", "password", "name", "note", "expires", "country", "addedAt"]) if (x[k]) out[k] = x[k];
    return out;
  };
  const libraryGet = () => call("/api/v1/extension/library");
  const libraryPut = (list) => call("/api/v1/extension/library", { method: "PUT", body: { proxies: list.map(copyOf) } });
  const libraryDelete = () => call("/api/v1/extension/library", { method: "DELETE" });

  /** Where Chrome's sign-in window goes, and the key in the address it comes back to. */
  const signInUrl = (extensionId) => `${API}/extension/connect?ext=${encodeURIComponent(extensionId)}`;
  function keyFromRedirect(url) {
    try {
      return new URLSearchParams(new URL(url).hash.slice(1)).get("key") || "";
    } catch {
      return "";
    }
  }
  async function keepKey(k) {
    await chrome.storage.local.set({ [KEY]: k });
  }
  async function signOut() {
    await chrome.storage.local.remove([KEY, COPY]);
  }

  globalThis.HPROXY_ACCOUNT = Object.freeze({
    API,
    KEY,
    COPY,
    key,
    signedIn,
    plans,
    geo,
    geoOptions,
    generate,
    lineToProxy,
    choicesOf,
    copyOf,
    libraryGet,
    libraryPut,
    libraryDelete,
    signInUrl,
    keyFromRedirect,
    keepKey,
    signOut,
  });
})();
