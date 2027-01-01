/* ============================================================
   routes.js: which way each site goes, and the one script that
   tells Chrome (1.2.0).

   Rules, the way proxy switchers made people expect, without
   writing patterns: a
   site, and the way it goes: through the proxy you are connected
   to, through no proxy, or always through one of your saved
   proxies. Every other site goes through the connected proxy, or
   straight out when you chose so. The most specific site wins
   (shop.example.com over example.com).

   Until 1.1.0 this was sites.js's "all / except / only these": one
   proxy for every site, with a list that skipped it or used it.
   Those three are rules too and are carried over once (fromSites).

   ONE builder writes every proxy setting the worker hands Chrome
   (script): the connection, a proxy under test, the four lanes of
   a list test. Before, three builders each wrote their own and a
   fourth lived in sites.js, so a test could route sites
   differently from the connection it ran beside.

   A plain script that sets one global, not a module: the worker is
   a classic one and cannot import (the popup and "Your proxies"
   load it too).
   ============================================================ */

(() => {
  const SITES = globalThis.HPROXY_SITES;

  /** The ways a rule can name besides a saved proxy's key. */
  const VIA_PROXY = "proxy"; // the proxy you are connected to
  const VIA_DIRECT = "direct"; // no proxy: the site sees your own address
  const RESTS = [VIA_PROXY, VIA_DIRECT];

  /** At most this many rules: a script Chrome reads on every request stays small. */
  const MAX_RULES = 500;

  /** What every page of HProxy itself and this machine does: straight out, whatever the rules
      say. The extension's own calls (hproxy.com) keep working while a proxy is dead, and a proxy
      on this machine is never sent through another proxy. */
  const ALWAYS_DIRECT = ["hproxy.com", "localhost", "127.0.0.1", "::1", "[::1]"];

  const isVia = (v) => typeof v === "string" && v.length > 0 && v.length <= 400;

  /** Rules as kept: a clean copy, every site read the way sites.js reads one, the last rule for a
      site winning, at most MAX_RULES. Anything unreadable is left out. */
  function normalize(saved) {
    const rest = RESTS.includes(saved?.rest) ? saved.rest : VIA_PROXY;
    const bySite = new Map();
    for (const r of Array.isArray(saved?.rules) ? saved.rules : []) {
      const { sites } = SITES.read(r?.site);
      if (sites.length !== 1 || !isVia(r?.via)) continue;
      bySite.delete(sites[0]);
      bySite.set(sites[0], String(r.via));
    }
    const rules = [...bySite].slice(-MAX_RULES).map(([site, via]) => ({ site, via }));
    return { rest, rules };
  }

  /** The sites rule of 1.0.7 to 1.1.0 ({ mode, text }) as rules. All: nothing. All except: those
      sites without a proxy. Only these: every other site straight out, those through the proxy. */
  function fromSites(old) {
    const { sites } = SITES.read(old?.text);
    if (old?.mode === "except") return normalize({ rest: VIA_PROXY, rules: sites.map((site) => ({ site, via: VIA_DIRECT })) });
    if (old?.mode === "only") return normalize({ rest: VIA_DIRECT, rules: sites.map((site) => ({ site, via: VIA_PROXY })) });
    return { rest: VIA_PROXY, rules: [] };
  }

  /** Nothing but "every site through the connected proxy": Chrome's plain setting does that. */
  const isPlain = (routes) => routes.rest === VIA_PROXY && routes.rules.length === 0;

  const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/;
  const RANGE = /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/;

  function inRange(host, range) {
    const [base, bitsWord] = range.split("/");
    const bits = bitsWord === undefined ? 32 : Number(bitsWord);
    const n = (ip) => ip.split(".").reduce((acc, part) => acc * 256 + Number(part), 0);
    if (!IPV4.test(host)) return false;
    const size = 2 ** (32 - bits);
    return Math.floor(n(host) / size) === Math.floor(n(base) / size);
  }

  /** The rule for a host: its own name, or the most specific site above it (or an address range
      that holds it). Null when no rule names it. */
  function ruleFor(routes, host) {
    const h = String(host || "").toLowerCase().replace(/\.$/, "");
    let best = null;
    for (const r of routes.rules) {
      const fits = RANGE.test(r.site) ? inRange(h, r.site) : SITES.covers(r.site, h);
      if (fits && (!best || r.site.length > best.site.length)) best = r;
    }
    return best;
  }

  /** The way a host goes: "proxy", "direct" or a saved proxy's key. */
  function viaFor(routes, host) {
    const h = String(host || "").toLowerCase();
    if (ALWAYS_DIRECT.includes(h)) return VIA_DIRECT;
    return ruleFor(routes, h)?.via ?? routes.rest;
  }

  /** Chrome's word for a proxy in a script. An "https" proxy is an HTTP proxy that takes
      CONNECT, so it is PROXY too: HTTPS would make Chrome speak TLS to the proxy itself. */
  function pacWord(scheme) {
    const s = String(scheme || "").toLowerCase();
    return s === "socks5" ? "SOCKS5" : s === "socks4" ? "SOCKS" : "PROXY";
  }
  /** host:port, an IPv6 host in brackets. */
  function hostPort(p) {
    const h = String(p.host).replace(/^\[|\]$/g, "");
    return h.includes(":") ? `[${h}]:${Number(p.port)}` : `${h}:${Number(p.port)}`;
  }
  /** A proxy as a script's answer: "PROXY 198.51.100.7:8080". */
  const wayOf = (p) => `${pacWord(p.scheme)} ${hostPort(p)}`;

  /** Where Chrome will ask for a proxy's login: its host and port, as Chrome hands them back
      (lower case, IPv6 without brackets). */
  const addressOf = (p) => `${String(p.host).toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "")}:${Number(p.port)}`;

  /** Each rule as the way it really goes now, against the saved list (`findSaved(key)`): a saved
      proxy that is gone goes through the connected proxy instead, never straight out (a lost
      proxy must not show the site your own address). Returns { rest, ways: [{ site, via, proxy }],
      missing: [site] }; `proxy` is null for the connected proxy and for no proxy. */
  function resolve(routes, findSaved) {
    const ways = [];
    const missing = [];
    for (const r of routes.rules) {
      if (r.via === VIA_PROXY || r.via === VIA_DIRECT) {
        ways.push({ site: r.site, via: r.via, proxy: null });
        continue;
      }
      const p = findSaved(r.via);
      if (p) ways.push({ site: r.site, via: r.via, proxy: { scheme: p.scheme || "http", host: p.host, port: p.port, username: p.username || "", password: p.password || "" } });
      else {
        missing.push(r.site);
        ways.push({ site: r.site, via: VIA_PROXY, proxy: null });
      }
    }
    return { rest: routes.rest, ways, missing };
  }

  /** What stops a set of rules: two logins at one address. Chrome keeps the login an address
      accepted and sends it to that address again (measured 2026-11-10), so two sessions of one
      gateway cannot be used side by side: the second would quietly go out as the first. `main`
      is the connected proxy (or null). Returns the sites that clash, with why. */
  function clashes(resolved, main) {
    const loginAt = new Map();
    const out = [];
    const note = (p, site) => {
      const at = addressOf(p);
      const user = String(p.username || "");
      if (!loginAt.has(at)) loginAt.set(at, { user, site });
      else if (loginAt.get(at).user !== user) out.push({ site, why: `${hostPort(p)} is in use with another login${loginAt.get(at).site ? ` (${loginAt.get(at).site})` : " (your connected proxy)"}: Chrome can use one login per address at a time` });
    };
    if (main) note(main, "");
    for (const w of resolved.ways) if (w.proxy) note(w.proxy, w.site);
    return out;
  }

  /** The script Chrome runs for every request (FindProxyForURL), written for a connection or a
      test. `main` is the connected proxy, or null when nothing is connected (then every site that
      is no test goes straight out). `lanes` are [host, proxy] pairs that win over everything (a
      test: only the probe goes through the proxy under test). `through` is the host of the
      connection's own test, which always goes through the connected proxy. `mark` opens the
      script, so the worker can tell its own setting (inEffect). */
  function script({ mark, main, resolved, lanes = [], through }) {
    const rest = main ? (resolved.rest === VIA_DIRECT ? "DIRECT" : wayOf(main)) : "DIRECT";
    const wayOfRule = (w) => (!main ? "DIRECT" : w.via === VIA_DIRECT ? "DIRECT" : w.proxy ? wayOf(w.proxy) : wayOf(main));
    const named = main ? resolved.ways.filter((w) => !RANGE.test(w.site)).map((w) => [w.site, wayOfRule(w)]) : [];
    const ranges = main ? resolved.ways.filter((w) => RANGE.test(w.site)).map((w) => [w.site, wayOfRule(w)]) : [];
    // The most specific name first, so the first that fits is the one that wins.
    named.sort((a, b) => b[0].length - a[0].length);
    const lines = [
      `// ${mark}`,
      "function FindProxyForURL(url, host) {",
      "  host = host.toLowerCase();",
      ...lanes.map(([h, p]) => `  if (host === ${JSON.stringify(h)}) return ${JSON.stringify(wayOf(p))};`),
    ];
    if (main && through) lines.push(`  if (host === ${JSON.stringify(through)}) return ${JSON.stringify(wayOf(main))};`);
    lines.push(`  var direct = ${JSON.stringify(ALWAYS_DIRECT)};`, "  for (var d = 0; d < direct.length; d++) if (host === direct[d]) return \"DIRECT\";");
    if (named.length) {
      lines.push(
        `  var names = ${JSON.stringify(named)};`,
        '  for (var i = 0; i < names.length; i++) if (host === names[i][0] || dnsDomainIs(host, "." + names[i][0])) return names[i][1];',
      );
    }
    if (ranges.length) {
      lines.push(
        `  var ranges = ${JSON.stringify(ranges)};`,
        "  if (/^[0-9.]+$/.test(host)) {",
        "    for (var j = 0; j < ranges.length; j++) {",
        '      var parts = ranges[j][0].split("/");',
        "      var bits = parts.length > 1 ? Number(parts[1]) : 32;",
        '      var mask = bits === 0 ? "0.0.0.0" : [24, 16, 8, 0].map(function (s) { return ((0xffffffff << (32 - bits)) >>> s) & 255; }).join(".");',
        "      if (isInNet(host, parts[0], mask)) return ranges[j][1];",
        "    }",
        "  }",
      );
    }
    lines.push(`  return ${JSON.stringify(rest)};`, "}");
    return lines.join("\n");
  }

  /** The logins the rules' own proxies need, by address (onAuthRequired answers from these). */
  function loginsOf(resolved) {
    const at = new Map();
    for (const w of resolved.ways) {
      if (w.proxy?.username) at.set(addressOf(w.proxy), { username: w.proxy.username, password: w.proxy.password || "" });
    }
    return at;
  }

  /** "This site" in the popup: the site a rule for this tab's host is written for (its name
      without "www.", so youtube.com covers m.youtube.com too). */
  const siteOfHost = (host) => String(host || "").toLowerCase().replace(/^www\./, "");

  /** The rules after one choice for a site: `via` the way it should go. A choice the site already
      gets without its own rule (from every other site, or from a rule above it) drops its rule, so
      the list holds only what differs; otherwise its rule is written. */
  function choose(routes, site, via) {
    const without = normalize({ rest: routes.rest, rules: routes.rules.filter((r) => r.site !== site) });
    if (viaFor(without, site) === via) return without;
    return normalize({ rest: routes.rest, rules: [...without.rules, { site, via }] });
  }

  globalThis.HPROXY_ROUTES = Object.freeze({
    VIA_PROXY,
    VIA_DIRECT,
    MAX_RULES,
    ALWAYS_DIRECT,
    normalize,
    fromSites,
    isPlain,
    ruleFor,
    viaFor,
    pacWord,
    hostPort,
    wayOf,
    addressOf,
    resolve,
    clashes,
    script,
    loginsOf,
    siteOfHost,
    choose,
  });
})();
