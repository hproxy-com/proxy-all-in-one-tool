/* ============================================================
   CRASH REPORTS: what broke and where, sent to hproxy.com unless
   switched off in Settings (1.0.9).

   They say which part broke, so it can be fixed. On by default; Settings, "Send crash reports", turns it off
   (hproxy_crash_off = true in local storage).

   A report holds the part that broke (worker, popup, proxies, welcome), the
   error's name, its words with every address, login and port taken out
   (scrub), where in our own files it happened (frames), the version, the
   system and whether this copy came from the Chrome Web Store. Never: a
   number for this copy (there is none), a proxy, a login, a site, anything
   typed. The server keeps no IP address and checks and scrubs every field
   again (hproxy-backend src/routes/app_usage.rs, POST /v1/app/crash). One
   report per kind of crash a day, 10 a day at most, so a crash in a loop
   sends one report. A report goes to hproxy.com, which the proxy setting
   always bypasses, so it never travels through the person's proxy.

   The worker loads it first (importScripts) and every page as its first
   script; each catches its own crashes (the part is read from where it
   runs).
   ============================================================ */
(function () {
  "use strict";

  const CRASH_URL = "https://hproxy.com/v1/app/crash";
  const OFF_KEY = "hproxy_crash_off";
  const SENT_KEY = "hproxy_crash_sent";
  const MOST_A_DAY = 10;
  const MESSAGE_MAX = 500;
  const FRAMES_MAX = 12;

  /* A dotted word ending in one of these is one of our files: "popup.js:12". */
  const FILE_ENDINGS = new Set(["js", "mjs", "html", "css", "json", "png", "svg", "webp", "woff2"]);
  /* The endings of hosts and sites. A dotted word ending in anything else is
     code ("Object.keys", "chrome.storage.local.get") and stays: words that are
     both an ending and a common name in code (host, site, id, app, link,
     store, page, network) are left off on purpose. */
  const HOST_ENDINGS = new Set(
    (
      "com net org io co info biz xyz top online club pro me us uk de ru cn jp fr nl br in it es pl ca au " +
      "eu ch se no fi dk cz ua kr tw hk sg vn th tr ir za mx ar cl pe dev cloud tech space ai gg tv cc ws " +
      "to ly sh ac la su by kz ro hu gr pt be at il ae sa pk bd ng ke eg ma nz ie lt lv ee sk si hr rs bg " +
      "md ge am az uz my ph ve ec bo py uy cr pa do gt hn sv ni cu is lu mt cy al ba mk me im je gi li mc"
    ).split(" "),
  );

  /* Edge punctuation around a word: "(203.0.113.9)," is the address inside. */
  const EDGE = /^([("'`[{<]*)(.*?)([)"'`\]}>,.;:!?]*)$/s;

  /** Is this word (edge punctuation already off) an address, a login or a port? */
  function addressy(core) {
    if (!core) return null;
    if (/^net::ERR_[A-Z0-9_]+$/.test(core)) return null; // Chrome's own error code
    if (/^[\w.-]+\.(?:js|mjs|html):\d+(?::\d+)?$/.test(core)) return null; // one of our files, line and column
    if (core.includes("://") || core.includes("@")) return "<address>";
    if (/\d{1,3}(?:\.\d{1,3}){3}/.test(core)) return "<address>";
    const colons = core.split(":").length - 1;
    if (colons >= 2) return "<address>"; // IPv6, host:port:user:pass
    if (colons === 1) {
      const [left, right] = core.split(":");
      const leftIsFile = FILE_ENDINGS.has(left.split(".").pop().toLowerCase()) && left.includes(".");
      if (/^[a-z0-9._-]+$/i.test(left) && /^\d{1,5}$/.test(right)) return leftIsFile ? null : "<address>";
      if (left && right) return "<login>";
    }
    for (const name of core.match(/(?:[a-z0-9-]+\.)+[a-z]{2,24}(?![a-z0-9-])/gi) || []) {
      if (HOST_ENDINGS.has(name.split(".").pop().toLowerCase())) return "<address>";
    }
    return null;
  }

  /** The words of an error with every address, login and port taken out. */
  function scrub(text) {
    return String(text ?? "")
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .split(/(\s+)/)
      .map((word) => {
        if (!word || /^\s+$/.test(word)) return word;
        const [, before, core, after] = EDGE.exec(word);
        const instead = addressy(core);
        return instead ? `${before}${instead}${after}` : word;
      })
      .join("")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MESSAGE_MAX);
  }

  /** Where in our own files: "name@file.js:line:col", one a line; other places are left out. */
  function frames(stack) {
    const out = [];
    for (const line of String(stack ?? "").split("\n")) {
      // V8: "    at name (chrome-extension://<id>/file.js:1:2)" or "    at chrome-extension://<id>/file.js:1:2"
      const m = /^\s*at (?:(.*?) \()?chrome-extension:\/\/[a-p]{32}\/([^\s?#)]+?):(\d{1,7}):(\d{1,7})\)?\s*$/.exec(line);
      if (!m) continue;
      const file = m[2];
      if (!/^[A-Za-z0-9_.-]{1,80}(?:\/[A-Za-z0-9_.-]{1,80}){0,3}$/.test(file) || !/\.(?:js|mjs|html)$/.test(file)) continue;
      const name = (m[1] || "")
        .replace(/^(?:async|new) /, "")
        .replace(/ \[as [^\]]*\]$/, "")
        .replace(/[^A-Za-z0-9_$.<>]/g, "")
        .slice(0, 80);
      out.push(`${name ? `${name}@` : ""}${file}:${m[3]}:${m[4]}`);
      if (out.length >= FRAMES_MAX) break;
    }
    return out.join("\n");
  }

  /** The part that runs this script, from where it runs. */
  function partHere() {
    if (typeof document === "undefined") return "worker";
    const page = (globalThis.location?.pathname || "").replace(/^\//, "").replace(/\.html$/, "");
    return ["popup", "proxies", "welcome"].includes(page) ? page : "other";
  }

  /** The report the server keeps, built from an error or anything thrown. */
  function reportOf(part, thrown, about) {
    const isError = thrown && typeof thrown === "object";
    const name = String((isError && thrown.name) || (isError ? "Error" : "Rejection")).replace(/[^A-Za-z0-9_$.]/g, "").slice(0, 60) || "Error";
    return {
      app: "extension",
      part,
      os: about.os,
      version: about.version,
      channel: about.channel,
      name,
      message: scrub(isError ? thrown.message : thrown) || "(no words)",
      stack: isError ? frames(thrown.stack) : "",
    };
  }

  const SYSTEM_WORDS = { win: "windows", mac: "macos", linux: "linux", cros: "chromeos", android: "android" };

  async function aboutThisCopy() {
    let os = "other";
    try {
      os = SYSTEM_WORDS[(await chrome.runtime.getPlatformInfo()).os] || "other";
    } catch {
      /* a browser that does not say */
    }
    const manifest = chrome.runtime.getManifest();
    // The store adds update_url when it installs a copy; a folder loaded by hand has none.
    return { os, version: manifest.version, channel: manifest.update_url ? "store" : "unpacked" };
  }

  const today = () => new Date().toISOString().slice(0, 10);

  /* One report at a time in this worker or page: a crash firing in a loop finds the first one
     already written down and sends nothing more. */
  let queue = Promise.resolve(false);

  /** Send one crash, unless switched off, already sent today, or 10 went today. Never throws. */
  function report(part, thrown) {
    queue = queue.then(() => sendOne(part, thrown));
    return queue;
  }

  async function sendOne(part, thrown) {
    try {
      const store = chrome.storage.local;
      const o = await store.get([OFF_KEY, SENT_KEY]);
      if (o[OFF_KEY] === true) return false;
      const body = reportOf(part, thrown, await aboutThisCopy());
      const kind = `${body.part}|${body.name}|${body.message.slice(0, 120)}`;
      const day = today();
      const sent = o[SENT_KEY]?.day === day && Array.isArray(o[SENT_KEY].kinds) ? o[SENT_KEY] : { day, kinds: [] };
      if (sent.kinds.includes(kind) || sent.kinds.length >= MOST_A_DAY) return false;
      sent.kinds.push(kind);
      await store.set({ [SENT_KEY]: sent });
      await fetch(CRASH_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        credentials: "omit",
        cache: "no-store",
        keepalive: true,
      });
      return true;
    } catch {
      return false; // a report that cannot go never makes a second crash
    }
  }

  /** Catch what nothing else caught, in this worker or page. */
  function watch(part) {
    globalThis.addEventListener("error", (ev) => {
      void report(part, ev.error ?? { name: "Error", message: ev.message, stack: "" });
    });
    globalThis.addEventListener("unhandledrejection", (ev) => {
      void report(part, ev.reason);
    });
  }

  globalThis.HPROXY_CRASH = { scrub, frames, reportOf, report, watch, OFF_KEY, SENT_KEY, CRASH_URL };
  if (typeof chrome !== "undefined" && chrome.runtime?.id) watch(partHere());
})();
