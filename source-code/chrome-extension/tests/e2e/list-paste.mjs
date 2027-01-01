/* ============================================================
   A LIST PASTED INTO THE POPUP, in a real Chrome (1.1.0).

     node tests/e2e/list-paste.mjs [--shots=<folder>] [--white]

   A list is pasted right in the popup, no new tab. Since 1.1.0 a list pasted into the
   popup's field stays there (popup.js, pasteList): every line is kept at once,
   the worker tests them four at a time and writes each answer onto its saved
   proxy (testList with save), the line under the field counts them and says
   what was kept without a test, and the ones that did not answer go with one
   press. Checked here:

     a  a list of three (two proxies of this machine, one dead port, one line
        that is no proxy): kept at once, the field empties, tested, "2 of 3
        work", the dead one named and removed with one press
     b  the popup closed while the test runs: the answers are kept all the same
     c  a gateway list (six sessions of one address): three tested, the line
        says the other three were kept without a test
     d  one line pasted stays in the field for Connect, as before

   Chrome for Testing, a throwaway profile; the proxies are small ones on
   127.0.0.1 (test-proxy.mjs), so the only request out is the probe through
   them to probe.hproxy.com, as any test does. Exit code 0 when every check
   passed.
   ============================================================ */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { attachServiceWorker, extensionIdFromKey, launchWithExtension, navigate, newPage } from "./cdp.mjs";
import { deadPort, startTestProxy } from "./test-proxy.mjs";

const EXT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ID = extensionIdFromKey(JSON.parse(readFileSync(join(EXT, "manifest.json"), "utf8")).key);
const ORIGIN = `chrome-extension://${ID}`;
const argv = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, "").split("=");
    return [k, v ?? true];
  }),
);
const SHOTS = argv.shots ? resolve(String(argv.shots)) : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function record(name, pass, detail = "") {
  results.push({ name, pass });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
}

const { cdp, close } = await launchWithExtension({ extensionDir: EXT, headless: true });
const errors = [];
cdp.on((m) => {
  if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
});

const proxies = [];
try {
  const sw = await attachServiceWorker(cdp, ID);
  const inWorker = (expr, ms = 60_000) => cdp.evaluate(sw.sessionId, expr, ms);
  const saved = () => inWorker(`chrome.storage.local.get("hproxy_byo").then((o) => o.hproxy_byo || [])`);
  const clear = () => inWorker(`chrome.storage.local.set({ hproxy_byo: [] }).then(() => true)`);

  const openPopup = async () => {
    const page = await newPage(cdp, { width: 384, height: 640 });
    if (SHOTS) await cdp.send("Emulation.setDeviceMetricsOverride", { width: 384, height: 640, deviceScaleFactor: 2, mobile: false }, page.sessionId);
    if (argv.white) {
      await navigate(cdp, page.sessionId, `${ORIGIN}/popup.html`);
      await cdp.evaluate(page.sessionId, `localStorage.setItem("hproxy_look", "white"); true`);
    }
    await navigate(cdp, page.sessionId, `${ORIGIN}/popup.html`);
    await sleep(600);
    return page;
  };
  const paste = (page, text) =>
    cdp.evaluate(
      page.sessionId,
      `(() => { const input = document.getElementById("byoInput"); input.focus();
        const data = new DataTransfer(); data.setData("text/plain", ${JSON.stringify(text)});
        const e = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
        input.dispatchEvent(e); return e.defaultPrevented; })()`,
    );
  const said = (page) => cdp.evaluate(page.sessionId, `document.getElementById("byoMsg").hidden ? "" : document.getElementById("byoMsg").textContent`);
  const until = async (page, expression, seconds) => {
    for (let i = 0; i < seconds * 4; i++) {
      if (await cdp.evaluate(page.sessionId, expression).catch(() => false)) return true;
      await sleep(250);
    }
    return false;
  };
  const shot = async (page, file) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }, page.sessionId);
    writeFileSync(join(SHOTS, file), Buffer.from(data, "base64"));
    console.log(`      picture: ${join(SHOTS, file)}`);
  };
  const close_ = (page) => cdp.send("Target.closeTarget", { targetId: page.targetId }).catch(() => {});

  /* ── a. three lines and one that is no proxy ── */
  {
    await clear();
    const a = await startTestProxy();
    const b = await startTestProxy({ user: "list-user", pass: "list-pass" });
    proxies.push(a, b);
    const dead = await deadPort();
    const lines = [`127.0.0.1:${a.port}`, `127.0.0.1:${b.port}:list-user:list-pass`, `127.0.0.1:${dead}`, "not a proxy at all"].join("\n");
    const page = await openPopup();
    const taken = await paste(page, lines);
    await sleep(500);
    const right = await saved();
    const field = await cdp.evaluate(page.sessionId, `document.getElementById("byoInput").value`);
    record("a  the popup takes the list (no new tab)", taken === true);
    record("a  every proxy line is kept at once", right.length === 3, `${right.length} kept`);
    record("a  the field empties for the next one", field === "", JSON.stringify(field));
    const first = await said(page);
    record("a  the line under the field says it is testing", /^Testing \d of 3/.test(first) && /1 line is no proxy/.test(first), JSON.stringify(first));
    await shot(page, "list-1-testing.png");
    const done = await until(page, `!document.getElementById("byoRemoveDead").hidden`, 60);
    const end = await said(page);
    record("a  the test ends with how many work", done && /^2 of 3 work, 1 did not answer\./.test(end), JSON.stringify(end));
    const after = await saved();
    const answered = after.filter((x) => x.last && typeof x.last.ok === "boolean");
    record("a  every answer is written onto its saved proxy", answered.length === 3 && after.filter((x) => x.last?.ok).length === 2, `${answered.length} answered, ${after.filter((x) => x.last?.ok).length} ok`);
    const button = await cdp.evaluate(page.sessionId, `document.getElementById("byoRemoveDead").textContent`);
    record("a  the dead ones go with one press: the button names them", button === "Remove the 1 that did not answer", JSON.stringify(button));
    await shot(page, "list-2-tested.png");
    await cdp.evaluate(page.sessionId, `document.getElementById("byoRemoveDead").click(); true`);
    await sleep(700);
    const left = await saved();
    const removed = await said(page);
    record("a  …and pressed, only the dead one is gone", left.length === 2 && !left.some((x) => Number(x.port) === dead), `${left.length} left`);
    record("a  …and the line says so", /^Removed 1\. 2 kept\./.test(removed), JSON.stringify(removed));
    await shot(page, "list-3-removed.png");
    await close_(page);
  }

  /* ── b. the popup closed while the test runs ── */
  {
    await clear();
    const c = await startTestProxy();
    const d = await startTestProxy();
    proxies.push(c, d);
    const page = await openPopup();
    await paste(page, `127.0.0.1:${c.port}\n127.0.0.1:${d.port}`);
    // Closed the moment it says it is testing ("You can close this meanwhile").
    await until(page, `/^Testing/.test(document.getElementById("byoMsg").textContent)`, 10);
    await close_(page);
    let after = [];
    for (let i = 0; i < 80; i++) {
      after = await saved();
      if (after.length === 2 && after.every((x) => x.last && typeof x.last.ok === "boolean")) break;
      await sleep(250);
    }
    record("b  closed mid-test: both kept and both answers written", after.length === 2 && after.every((x) => x.last?.ok === true), JSON.stringify(after.map((x) => x.last?.ok)));
  }

  /* ── c. a gateway list: six sessions of one address ── */
  {
    await clear();
    const logins = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`user-session-${n}`, "pass"]));
    const gw = await startTestProxy({ logins });
    proxies.push(gw);
    const page = await openPopup();
    await paste(page, Object.keys(logins).map((u) => `127.0.0.1:${gw.port}:${u}:pass`).join("\n"));
    await sleep(500);
    const first = await said(page);
    record("c  six sessions kept, three tested", (await saved()).length === 6 && /^Testing \d of 3/.test(first), JSON.stringify(first));
    record("c  …and the line says the other three were kept without a test", /3 more sessions of a gateway kept without a test: 3 of each are tested\./.test(first), JSON.stringify(first));
    await until(page, `/^\\d+ of 3 work/.test(document.getElementById("byoMsg").textContent)`, 60);
    const end = await said(page);
    record("c  the end says it again", /^3 of 3 work\./.test(end) && /3 more sessions of a gateway/.test(end), JSON.stringify(end));
    await shot(page, "list-4-gateway.png");
    await close_(page);
  }

  /* ── d. one line stays in the field ── */
  {
    await clear();
    const page = await openPopup();
    const taken = await paste(page, "127.0.0.1:3128");
    record("d  one line is left to the field (Connect, as before)", taken === false && (await saved()).length === 0);
    await close_(page);
  }

  record("no script error on any page", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  for (const p of proxies) await p.close().catch(() => {});
  await close();
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length} of ${results.length} passed`);
process.exit(failed.length ? 1 : 0);
