/* ============================================================
   CRASH REPORTS: ON BY DEFAULT, ONCE A KIND A DAY, OFF IN SETTINGS.

     node tests/e2e/crash-reports.mjs

   The popup and the worker in Chrome for Testing (a throwaway profile,
   never anyone's Chrome):
     1. a normal opening crashes nothing and sends nothing;
     2. a crash in the popup goes to hproxy.com/v1/app/crash with every
        address and login taken out, the part, the version, the system
        and no number for the copy (every request is answered here by the
        test: nothing reaches the real server);
     3. the same crash again the same day sends nothing;
     4. a crash in the worker and an unhandled rejection go too;
     5. Settings says on; switched off, a new crash sends nothing.

   Exit code 0 when every check passed, 1 otherwise.
   ============================================================ */

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { attachServiceWorker, extensionIdFromKey, launchWithExtension, navigate, newPage } from "./cdp.mjs";

const EXT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const manifest = JSON.parse(readFileSync(join(EXT, "manifest.json"), "utf8"));
const ID = extensionIdFromKey(manifest.key);
const POPUP = `chrome-extension://${ID}/${manifest.action?.default_popup || "popup.html"}`;
const CRASH = "https://hproxy.com/v1/app/crash";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failed = 0;
const check = (ok, what, got) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`);
  if (!ok) failed++;
};

const { cdp, close } = await launchWithExtension({ extensionDir: EXT, headless: true });
try {
  const page = await newPage(cdp, { width: 380, height: 640 });
  const s = page.sessionId;
  const js = (e) => cdp.evaluate(s, e);
  const sw = await attachServiceWorker(cdp, ID);

  // Every crash report, from the popup or the worker, is answered here and kept.
  const posted = [];
  for (const session of [s, sw.sessionId]) {
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: `${CRASH}*` }] }, session);
  }
  cdp.on((m) => {
    if (m.method !== "Fetch.requestPaused" || ![s, sw.sessionId].includes(m.sessionId)) return;
    posted.push({
      from: m.sessionId === s ? "popup" : "worker",
      url: m.params.request.url,
      method: m.params.request.method,
      body: JSON.parse(m.params.request.postData || "null"),
    });
    void cdp.send("Fetch.fulfillRequest", { requestId: m.params.requestId, responseCode: 204, responseHeaders: [] }, m.sessionId).catch(() => {});
  });

  // 1. A new copy, opened normally.
  await navigate(cdp, s, POPUP);
  await js(`chrome.storage.local.clear().then(() => true)`);
  await navigate(cdp, s, POPUP);
  await sleep(2500);
  check(posted.length === 0, "a normal opening crashes nothing and sends nothing", posted);

  // 2. A crash in the popup.
  await js(`setTimeout(() => { throw new TypeError("boom at 203.0.113.9:8080 with user:pw on proxy.example.com"); }, 0); true`);
  await sleep(1500);
  const first = posted[0];
  check(posted.length === 1 && first.from === "popup" && first.method === "POST" && first.url === CRASH, "the popup's crash went, once", posted);
  check(
    JSON.stringify(Object.keys(first?.body ?? {}).sort()) === JSON.stringify(["app", "channel", "message", "name", "os", "part", "stack", "version"]),
    "with these fields and no others: no number for the copy",
    first?.body,
  );
  check(first?.body?.message === "boom at <address> with <login> on <address>", "every address and login taken out", first?.body?.message);
  check(
    first?.body?.app === "extension" && first?.body?.part === "popup" && first?.body?.name === "TypeError" && first?.body?.version === manifest.version,
    "the app, the part, the error's name and the version",
    first?.body,
  );
  check(first?.body?.channel === "unpacked", "a folder loaded by hand says so (the store's copies say store)", first?.body?.channel);
  check(["windows", "macos", "linux", "chromeos", "android", "other"].includes(first?.body?.os), "the system in the server's words", first?.body?.os);
  check(!JSON.stringify(first?.body ?? {}).match(/203\.0\.113\.9|user:pw|example\.com|8080/), "nothing of the address anywhere in the report", first?.body);

  // 3. The same crash again today.
  await js(`setTimeout(() => { throw new TypeError("boom at 203.0.113.9:8080 with user:pw on proxy.example.com"); }, 0); true`);
  await sleep(1200);
  check(posted.length === 1, "the same crash again the same day sends nothing", posted.length);

  // 4. The worker, and a promise nobody caught.
  await cdp.evaluate(sw.sessionId, `setTimeout(() => { throw new RangeError("worker fell over at gate.example.com:8000"); }, 0); true`);
  await sleep(1500);
  const fromWorker = posted.find((p) => p.from === "worker");
  check(fromWorker?.body?.part === "worker" && fromWorker?.body?.name === "RangeError", "a crash in the worker goes, as the worker's", fromWorker?.body);
  check(fromWorker?.body?.message === "worker fell over at <address>", "with its address taken out", fromWorker?.body?.message);
  await js(`Promise.reject(new Error("lost 198.51.100.7")); true`);
  await sleep(1500);
  const rejected = posted.find((p) => p.body?.message === "lost <address>");
  check(rejected?.from === "popup" && rejected?.body?.name === "Error", "a promise nobody caught goes too", posted.map((p) => p.body?.message));

  // 5. Settings, and off.
  await js(`document.getElementById("settingsBtn").click(); true`);
  await sleep(400);
  check((await js(`document.getElementById("crashOn").checked`)) === true, "Settings says on", null);
  await js(`document.getElementById("crashOn").click(); true`);
  await sleep(400);
  check((await js(`chrome.storage.local.get("hproxy_crash_off").then((o) => o.hproxy_crash_off === true)`)) === true, "off is kept", null);
  const before = posted.length;
  await js(`setTimeout(() => { throw new Error("a new kind while off"); }, 0); true`);
  await cdp.evaluate(sw.sessionId, `setTimeout(() => { throw new Error("a new kind in the worker while off"); }, 0); true`);
  await sleep(1500);
  check(posted.length === before, "switched off: nothing goes, from the popup or the worker", posted.slice(before));
  await navigate(cdp, s, POPUP);
  await js(`document.getElementById("settingsBtn").click(); true`);
  await sleep(400);
  check((await js(`document.getElementById("crashOn").checked`)) === false, "and Settings still says off at the next opening", null);
  await js(`document.getElementById("crashOn").click(); true`);
  await sleep(400);
  check((await js(`chrome.storage.local.get("hproxy_crash_off").then((o) => !("hproxy_crash_off" in o))`)) === true, "on again forgets the off", null);
} finally {
  await close();
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall crash report checks passed");
process.exit(failed ? 1 : 0);
