/* ============================================================
   THE NEXT MORNING: your proxy died while nobody looked (1.0.7, 1.1.0).

     node tests/e2e/next-morning.mjs [--only=a,b,c]

   Measured 2026-11-09:
   after a night the session and Chrome's setting survive the restart, and a
   page the person opens finds the proxy gone. Until 1.0.9 this test drove a
   free exit that died; free proxies left with 1.1.0, and
   what stays is what happens to the person's own proxy and their pages:

     a  what is never reloaded once the proxy is back: a form (POST), a frame
        inside a page, a request of no tab, a tab the person took elsewhere
        meanwhile; a page asked with GET is kept
     b  kill switch off: a proxy that stopped leaves pages on the person's own
        address meanwhile, so nothing is kept to reload, and it is asked again
        on an alarm (WATCH_ALARM)
     c  kill switch on (the default): pages wait, the proxy is asked again on
        the same alarm, and the popup says it stopped

   Nothing here goes out on the internet: the dead proxy is a port on this
   machine that nothing listens on. Exit code 0 when every check passed.
   ============================================================ */

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { attachServiceWorker, extensionIdFromKey, launchWithExtension, navigate, newPage } from "./cdp.mjs";
import { deadPort } from "./test-proxy.mjs";

const EXT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ID = extensionIdFromKey(JSON.parse(readFileSync(join(EXT, "manifest.json"), "utf8")).key);
const ORIGIN = `chrome-extension://${ID}`;
const argv = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, "").split("=");
    return [k, v ?? true];
  }),
);
const ONLY = argv.only ? new Set(String(argv.only).split(",")) : null;
const want = (k) => !ONLY || ONLY.has(k);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function record(name, pass, detail = "") {
  results.push({ name, pass });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
}

const { cdp, close } = await launchWithExtension({ extensionDir: EXT, headless: true });
try {
  const sw = await attachServiceWorker(cdp, ID);
  const inWorker = (expr, ms = 120_000) => cdp.evaluate(sw.sessionId, expr, ms);
  const control = await newPage(cdp);
  await navigate(cdp, control.sessionId, `${ORIGIN}/tests/e2e/blank.html`);
  const send = (msg) => cdp.evaluate(control.sessionId, `chrome.runtime.sendMessage(${JSON.stringify(msg)})`, 180_000);
  const status = async () => (await send({ type: "status" }))?.active || null;
  const freshStart = () => inWorker(`(() => { failedTabs.clear(); reloadedAt.clear(); return true; })()`);
  /* Yesterday's proxy, dead now: a session of your own on a port nothing listens on. */
  const yesterday = async () => {
    const port = await deadPort();
    await inWorker(
      `connectProxy({ scheme: "http", host: "127.0.0.1", port: ${port} }, { mode: "pin", label: "127.0.0.1:${port}", exitIp: "127.0.0.1", country: "", verified: true }).then(() => true)`,
    );
  };
  const watchAlarm = () => inWorker(`chrome.alarms.get(WATCH_ALARM).then((a) => !!a)`);

  if (want("a")) {
    await freshStart();
    const tab = await newPage(cdp);
    await navigate(cdp, tab.sessionId, `${ORIGIN}/tests/e2e/blank.html`);
    const tabId = await cdp.evaluate(tab.sessionId, `chrome.tabs.getCurrent().then((t) => t.id)`);
    const noted = await inWorker(
      `(() => { const base = { type: "main_frame", method: "GET", tabId: ${tabId}, url: "https://example.com/a" };
        notePageLost({ ...base, method: "POST" }); const post = failedTabs.size;
        notePageLost({ ...base, type: "sub_frame" }); const frame = failedTabs.size;
        notePageLost({ ...base, tabId: -1 }); const notab = failedTabs.size;
        notePageLost(base); const get = failedTabs.size;
        return { post, frame, notab, get }; })()`,
    );
    record("a  a form (POST) is never kept to reload", noted.post === 0);
    record("a  a frame inside a page is never kept to reload", noted.frame === 0);
    record("a  a request of no tab is never kept to reload", noted.notab === 0);
    record("a  a page asked with GET is kept", noted.get === 1);
    // The person took the tab elsewhere meanwhile: it stays where it is.
    await cdp.evaluate(tab.sessionId, `window.__stillHere = 1; true`);
    await inWorker(`reloadFailedTabs().then(() => true)`);
    await sleep(800);
    const untouched = await cdp.evaluate(tab.sessionId, `window.__stillHere === 1`).catch(() => false);
    record("a  a tab taken elsewhere is not reloaded", untouched === true);
  }

  if (want("b")) {
    await freshStart();
    await send({ type: "killSwitchSet", on: false });
    await send({ type: "moveOnSet", on: false });
    await yesterday();
    await inWorker(`notePageLost({ type: "main_frame", method: "GET", tabId: 1, url: "https://example.com/" }); true`);
    await inWorker(`loadSession().then((s) => stoppedAnswering(s)).then(() => true)`);
    const b = await status();
    const kept = await inWorker(`failedTabs.size`);
    record("b  kill switch off: pages on the own address, nothing kept to reload", !!b?.ownAddress && kept === 0, `kept ${kept}`);
    record("b  …and the proxy is asked again on an alarm", await watchAlarm());
    await send({ type: "disconnect" });
    record("b  a disconnect ends the asking", !(await watchAlarm()));
    await send({ type: "killSwitchSet", on: true });
  }

  if (want("c")) {
    await freshStart();
    await send({ type: "moveOnSet", on: false });
    await yesterday();
    await inWorker(`loadSession().then((s) => stoppedAnswering(s)).then(() => true)`);
    const c = await status();
    record("c  kill switch on: pages wait on the proxy", !!c && !c.ownAddress && !!c.failing, `failing=${c?.failing} ownAddress=${c?.ownAddress}`);
    record("c  …and it is asked again on an alarm", await watchAlarm());
    const popup = await newPage(cdp, { width: 384, height: 600 });
    await navigate(cdp, popup.sessionId, `${ORIGIN}/popup.html`);
    await sleep(800);
    const words = await cdp.evaluate(popup.sessionId, `document.getElementById("statusTitle")?.textContent + " | " + document.getElementById("subWords")?.textContent`);
    record("c  the popup says it stopped", /stopp|answer/i.test(words), JSON.stringify(words));
    await send({ type: "disconnect" });
  }
} finally {
  await close();
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length} of ${results.length} passed`);
process.exit(failed.length ? 1 : 0);
