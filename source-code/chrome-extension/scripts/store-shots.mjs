/* ============================================================
   store-shots.mjs: the Chrome Web Store pictures, from the real popup.

     node scripts/store-shots.mjs <output folder> --through=socks5://127.0.0.1:1090
     node scripts/store-shots.mjs <output folder> --only=promo   (the promo tile alone)

   Opens the popup of THIS folder's extension in Chrome for Testing (never
   the installed Chrome: tests/e2e/cdp.mjs) with a few example proxies
   saved. --through names a working proxy of ours in the United States, no
   login (a tunnel to our own server does: ssh -N -D 127.0.0.1:1090 ...):
   the connected pictures are of it, under the name a person would give it.
   Until 2026-12-31 a public proxy stood in, and which one answered was
   luck: Venezuela, twice, with an American time zone beside it. Without
   --through the two connected pictures are left out. Three screens at 2x;
   every IP address on screen is swapped for an example one (RFC 5737)
   before a capture. Then each screen is placed on a 1280 x 800 canvas with
   one line saying what it shows, the size the store asks for, plus the
   440 x 280 promo tile. The list and the plans are pictured in "Where to",
   the popup's second view (1.2.1, behind Change).

   Writes: store-1-connected.png, store-2-checks.png, store-3-list.png,
   store-4-plans.png (1.2.0), promo-440x280.png, and the raw popup captures
   (popup-*.png). --only=plans draws the plans picture alone: it needs no
   public proxy (hproxy.com's API is stood in for inside the popup, with
   example values, and nothing is connected).
   ============================================================ */

import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { extensionIdFromKey, launchWithExtension, navigate, newPage } from "../tests/e2e/cdp.mjs";
import { deadPort, startTestProxy } from "../tests/e2e/test-proxy.mjs";

const EXT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ARGS = process.argv.slice(2);
const ONLY = ARGS.find((a) => a.startsWith("--only="))?.slice("--only=".length) ?? null;
const THROUGH = ARGS.find((a) => a.startsWith("--through="))?.slice("--through=".length).match(/^(https?|socks[45]):\/\/([^:/]+):(\d+)$/) ?? null;
const OUT = resolve(ARGS.find((a) => !a.startsWith("--")) || join(EXT, "dist", "store"));
mkdirSync(OUT, { recursive: true });
const manifest = JSON.parse(readFileSync(join(EXT, "manifest.json"), "utf8"));
const ID = extensionIdFromKey(manifest.key);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* Every IP address on the page becomes an example address, the same one each time: IPv4 from
   RFC 5737, IPv6 from RFC 3849. IPv6 was left out until 2026-10-14, and a free exit that answered
   over IPv6 put its real address on the connected picture. An IPv6 address here is four groups or
   more, or has "::", so a time such as 1:02:03 is never taken for one. The form with "::" is tried
   FIRST: tried second (until 2026-11-12), "2604:a880:400:d0::1b5c:f001" matched as its first four
   groups and then "::1b5c:f001" apart, and the picture read "2001:db8::242001:db8::7". */
const MASK = `(() => {
  const examples = ["203.0.113.24", "198.51.100.7", "192.0.2.61", "203.0.113.130"];
  const examples6 = ["2001:db8::24", "2001:db8::7", "2001:db8::61", "2001:db8::130"];
  const seen = new Map();
  const seen6 = new Map();
  const v6 = /(?:\\b[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*\\b)?|(?:\\b[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}\\b/gi;
  const swap = (s) => s.replace(/\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b/g, (ip) => {
    if (!seen.has(ip)) seen.set(ip, examples[seen.size % examples.length]);
    return seen.get(ip);
  }).replace(v6, (ip) => {
    if (ip === "::") return ip;
    const key = ip.toLowerCase();
    if (!seen6.has(key)) seen6.set(key, examples6[seen6.size % examples6.length]);
    return seen6.get(key);
  });
  /* An address caught while it turns is a wheel per digit, which no text search matches (1.0.3's
     rested as wheels, and a capture of it kept the real address): it becomes its plain text first. */
  document.querySelectorAll(".digits").forEach((n) => {
    n.textContent = n.dataset.text || n.getAttribute("aria-label") || n.textContent;
    n.classList.remove("digits");
  });
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) n.nodeValue = swap(n.nodeValue);
  document.querySelectorAll("[title]").forEach((e) => (e.title = swap(e.title)));
  // The exit's network in plain words, as on the phone's pictures: a store page names no hosting
  // company (the first 1.0.2 picture named the free exit's host, which is also ours).
  document.querySelectorAll(".arow").forEach((row) => {
    const label = row.querySelector(".arow-label")?.textContent.trim();
    const d = row.querySelector(".arow-detail");
    if (label === "Exit address" && d) {
      // Double backslashes: this is a template string, and a single one would reach the page as
      // "(.?)", which ate the last letter of a network's name ("a hosting networkC" for "… LLC").
      d.textContent = d.textContent.replace(/^(.+?) · (.+?)(\\.?)(?= Leaves by another address|$)/, "$1 · a hosting network$3");
    }
    // The resolver's network likewise: "Some Host GmbH, DE" becomes "A network in DE".
    const v = row.querySelector(".arow-value");
    if (label === "DNS resolver" && v && row.dataset.status === "ok") {
      v.textContent = v.textContent.replace(/^.+?, ([A-Z]{2})$/, "A network in $1");
    }
  });
  // This run loads the folder unpacked, and such a copy says so; the store's copy never does.
  const hand = document.getElementById("handLoaded");
  if (hand) hand.hidden = true;
  return seen.size + seen6.size;
})()`;

/* A US visitor's browser (English, New York time), connected to a US exit below: the checks then
   judge a setup a reader recognises, instead of this computer's own language and time zone. */
const { cdp, close } = await launchWithExtension({
  extensionDir: EXT,
  headless: true,
  extraArgs: ["--lang=en-US", "--accept-lang=en-US"],
});
const shots = {};

/* hproxy.com's API, stood in for inside the popup for the plans picture (1.2.0): one plan and its
   country and city lists, example values; the same answers the backend gives
   (routes/api_v1/keyed.rs). No account is used. */
function plansApi() {
  const real = self.fetch.bind(self);
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  self.fetch = async (input, opts = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith("https://hproxy.com/api/v1/")) return real(input, opts);
    if (url.endsWith("/api/v1/plans")) {
      return json({
        plans: [
          {
            id: "plan-example",
            name: "Residential Premium",
            status: "active",
            dataGbRemaining: 12.4,
            generate: { protocols: ["http", "socks5"], maxStickyMinutes: 120, minStickyMinutes: 1, stickyTakesDuration: true, targeting: { country: true, city: true } },
          },
        ],
      });
    }
    if (/geo\/countries/.test(url)) return json({ countries: [["us", "United States"], ["gb", "United Kingdom"], ["de", "Germany"], ["fr", "France"], ["nl", "Netherlands"], ["jp", "Japan"]].map(([code, name]) => ({ code, name })) });
    if (/geo\/cities/.test(url)) return json({ cities: ["New York", "Los Angeles", "Chicago", "Miami"].map((name) => ({ name })) });
    return json({});
  };
}
/* "Where to", the view behind Change, where plans and proxies are chosen. */
const WHERE_TO = `(() => { document.getElementById("throughRow").click(); return true; })()`;
const PLAN_EXAMPLES = [
  { host: "198.51.100.7", port: 8080, scheme: "http", username: "user", password: "pass", country: "NL", name: "Shop account" },
  { host: "192.0.2.44", port: 1080, scheme: "socks5", username: "", password: "", country: "DE" },
];

try {
  /* ── 4. Your HProxy plans (1.2.0): signed in, the card over your proxies, a country chosen and a
     sticky session. Nothing connected, so no address of anyone is on it. */
  if (ONLY === null || ONLY === "plans") {
    const page = await newPage(cdp, { width: 400, height: 600 });
    const s = page.sessionId;
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 384, height: 600, deviceScaleFactor: 2, mobile: false }, s);
    await cdp.send("Page.enable", {}, s);
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${plansApi})()` }, s);
    const js = (e) => cdp.evaluate(s, e, 120_000);
    const popup = `chrome-extension://${ID}/popup.html`;
    await navigate(cdp, s, popup, 30_000);
    const plan = { id: "plan-example", name: "Residential Premium", country: "US", city: "", sticky: 30 };
    await js(
      `chrome.storage.local.set({ hproxy_apikey: "hpx_example", hproxy_byo: ${JSON.stringify(PLAN_EXAMPLES)}, hproxy_plan_choice: { planId: "plan-example", country: "US", city: "", sticky: 30 }, hproxy_last_target: { kind: "plan", plan: ${JSON.stringify(plan)} } }).then(() => true)`,
    );
    await navigate(cdp, s, popup, 30_000);
    await sleep(2500);
    await js(WHERE_TO);
    await sleep(900);
    await js(MASK);
    await sleep(150);
    const shot = await cdp.send("Page.captureScreenshot", { format: "png" }, s);
    const file = join(OUT, "popup-plans.png");
    writeFileSync(file, Buffer.from(shot.data, "base64"));
    shots.plans = file;
    console.log("plans:", await js(`document.getElementById("planTitle").textContent + " · " + document.getElementById("planLeft").textContent + " · " + document.getElementById("heroHint").textContent`));
    await js(`chrome.storage.local.clear().then(() => true)`);
  }

  // The popup captures, which need live proxies to connect. The promo tile and the plans alone do not.
  if (ONLY === null) {
  const page = await newPage(cdp, { width: 400, height: 600 });
  const s = page.sessionId;
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 384, height: 600, deviceScaleFactor: 2, mobile: false }, s);
  await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "America/New_York" }, s);
  /* The popup stands in a tab of its own here, so the tab in front would be the popup. A person opens it over a website:
     "This site" shows that site. */
  await cdp.send("Page.enable", {}, s);
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => { const real = chrome.tabs?.query?.bind(chrome.tabs); if (!real) return; chrome.tabs.query = async (q) => (q?.active ? [{ id: 1, active: true, url: "https://www.wikipedia.org/", title: "Wikipedia" }] : real(q)); })()`,
  }, s);
  const js = (e) => cdp.evaluate(s, e, 120_000);
  const capture = async (name) => {
    await js(MASK);
    await sleep(150);
    const shot = await cdp.send("Page.captureScreenshot", { format: "png" }, s);
    const file = join(OUT, `popup-${name}.png`);
    writeFileSync(file, Buffer.from(shot.data, "base64"));
    shots[name] = file;
  };

  const popup = `chrome-extension://${ID}/popup.html`;
  await navigate(cdp, s, popup, 30_000);
  // A few proxies kept, as someone who has used it a while has them (example addresses).
  const EXAMPLES = [
    { host: "198.51.100.7", port: 8080, scheme: "http", username: "user", password: "pass", country: "NL" },
    { host: "192.0.2.44", port: 1080, scheme: "socks5", username: "", password: "", country: "DE" },
    { host: "198.51.100.23", port: 8000, scheme: "http", username: "user", password: "pass", country: "GB" },
  ];
  await js(`chrome.storage.local.set({ hproxy_byo: ${JSON.stringify(EXAMPLES)} })`);
  await navigate(cdp, s, popup, 30_000);
  await sleep(2500);

  /* ── 3. A list pasted into the popup and tested right there (1.1.0) ──
     Proxies of this machine stand in for a provider's list (tests/e2e/test-proxy.mjs): six that
     answer on ports in a row, as a port-based gateway hands them out, and two ports nothing
     listens on. The popup tests them for real; only their address is swapped, as every address
     here. */
  const local = [];
  for (let port = 10001; local.length < 6 && port < 10100; port++) {
    try {
      local.push(await startTestProxy({ port }));
    } catch {
      // That port is taken on this machine: the next one.
    }
  }
  const quiet = [await deadPort(), await deadPort()];
  const lines = [...local.map((p) => `127.0.0.1:${p.port}`), ...quiet.map((port) => `127.0.0.1:${port}`)].join("\n");
  await js(WHERE_TO);
  await sleep(700);
  await js(`(() => { const input = document.getElementById("byoInput"); input.focus();
    const data = new DataTransfer(); data.setData("text/plain", ${JSON.stringify(lines)});
    input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })); return true; })()`);
  // Done when the line under the box stops saying "Testing".
  const listDone = async () => {
    const said = await js(`document.getElementById("byoMsg").hidden ? "" : document.getElementById("byoMsg").textContent`);
    return !!said && !/^Testing/.test(said);
  };
  for (let i = 0; i < 120 && !(await listDone()); i++) await sleep(1000);
  await sleep(900);
  await capture("list");
  console.log("list:", await js(`document.getElementById("byoMsg").textContent`));
  // The local ones leave again: the pictures that follow show a list a person keeps.
  // The key a saved proxy goes by (places.js, keyOf): its user, then its address.
  const keyOf = (x) => `${x.username ? `${x.username}@` : ""}${x.host}:${x.port}`;
  const afterList = await js(`chrome.storage.local.get("hproxy_byo").then((o) => o.hproxy_byo || [])`);
  await js(`chrome.runtime.sendMessage({ type: "savedEdit", op: "remove", keys: ${JSON.stringify(afterList.filter((x) => x.host === "127.0.0.1").map(keyOf))} })`);
  for (const p of local) await p.close().catch(() => {});

  /* ── 1 and 2. Connected from its row, as a person connects their own ── through the proxy named by
     --through, with its checks run. */
  if (THROUGH) {
    const [, scheme, host, port] = THROUGH;
    const mine = { host, port: Number(port), scheme, username: "", password: "", country: "US", name: "Office line" };
    await js(`chrome.runtime.sendMessage({ type: "savedEdit", op: "keep", entries: [${JSON.stringify(mine)}] })`);
    await navigate(cdp, s, popup, 30_000);
    await sleep(1500);
    await js(`document.querySelector('#byoList .row[data-key="${host}:${port}"]').click()`);
    let on = false;
    for (let i = 0; i < 30 && !on; i++) {
      await sleep(1000);
      on = (await js(`document.getElementById("conn")?.dataset.phase`)) === "on";
    }
    if (!on) throw new Error("the proxy of --through did not connect");
    const okRows = () => js(`[...document.querySelectorAll(".arow")].filter((r) => r.dataset.status === "ok").length`);
    const analysed = async () => {
      for (let i = 0; i < 60; i++) {
        if (!(await js(`document.getElementById("analyze")?.hidden`)) && (await js(`document.getElementById("analyze")?.dataset.state`)) === "done") return;
        await sleep(500);
      }
    };
    await analysed();
    // The checks as one line, as they stand when all is well; then opened.
    if ((await js(`document.getElementById("checksToggle").getAttribute("aria-expanded")`)) === "true") await js(`document.getElementById("checksToggle").click()`);
    await sleep(900);
    await capture("connected");
    // The checks opened, over a tab that is no website (a new tab): "This site" is not there and all seven fit.
    await js(`(() => { document.getElementById("siteNow").hidden = true; document.getElementById("checksToggle").click(); return true; })()`);
    await sleep(900);
    await capture("checks");
    console.log(`connected: ${await okRows()} of 7 checks clear`);
    await js(`chrome.runtime.sendMessage({ type: "disconnect" })`);
  }
  }

  /* The canvases: one line of words on the left, the popup on the right. */
  /* The logo is the popup's own drawing (popup.html, "the logo: written by a script, never by hand"), in the colours it has on
     white: the blue H, the word in ink. Until 2026-12-31 the canvases drew the H and typed "HProxy" beside it. */
  const LOGO = readFileSync(join(EXT, "popup.html"), "utf8").match(/<svg class="logo"[\s\S]*?<\/svg>/)[0];
  const LOGO_CSS = `.logo { display: block; aspect-ratio: 3477.48 / 730; align-self: flex-start; overflow: visible; } .logo-1 { stop-color: #3d7bff; } .logo-2 { stop-color: #0158ff; } .logo-3 { stop-color: #013599; } .logo-mark { fill: url(#logo-h); } .logo-word { fill: #0a1020; }`;
  const scenes = [
    ["store-1-connected", "connected", "Your proxies, one click away.", "Paste a proxy once, in any format. It is tested in your browser, kept, and connected with one click."],
    ["store-2-checks", "checks", "See what your proxy really does.", "Exit address, header leaks, DNS, WebRTC, time zone and language, checked on every connect."],
    ["store-3-list", "list", "Paste a whole list.", "Every proxy is kept and tested right in the popup, four at a time. The dead ones go with one press."],
    ["store-4-plans", "plans", "Your HProxy plans, right here.", "Signing in is optional. Pick a country and a city, rotating or sticky, and connect. New IP gives you the next address."],
  ];
  // The popup's own font (Inter, since 2026-10-12; DM Sans until 1.0.3).
  const font = pathToFileURL(join(EXT, "fonts", "Inter-Variable-latin.woff2")).href;
  /* Plain white ground, the popup framed by a solid hairline and its shadow: nothing see-through
     (the house rule since 2026-09-26; until 2026-10-10 these canvases carried see-through blue glows,
     a pale blue gradient and a fading dot texture). */
  const canvas = (img, title, sub) => `<!doctype html><html><head><meta charset="utf-8"><style>
    @font-face { font-family: "Inter"; src: url("${font}") format("woff2"); font-weight: 100 900; }
    * { box-sizing: border-box; } html, body { margin: 0; width: 1280px; height: 800px; overflow: hidden; }
    body { position: relative; font-family: "Inter", system-ui, sans-serif; color: #0a1020; background: #ffffff; }
    .words { position: absolute; left: 96px; top: 0; bottom: 0; width: 560px; display: flex; flex-direction: column; justify-content: center; }
    ${LOGO_CSS} .logo { height: 38px; }
    h1 { margin: 34px 0 0; font-size: 54px; line-height: 1.05; font-weight: 750; letter-spacing: -0.035em; }
    p { margin: 22px 0 0; font-size: 22px; line-height: 1.45; font-weight: 500; color: #48536d; max-width: 500px; }
    .popup { position: absolute; right: 110px; top: 45px; width: 452px; height: 706px; border-radius: 18px; overflow: hidden;
      background: #fff; transform: perspective(2400px) rotateY(-9deg) rotateX(3deg);
      box-shadow: 0 60px 120px -30px rgba(10, 20, 50, 0.45), 0 24px 48px -18px rgba(10, 20, 50, 0.30), 0 0 0 1px #e7e7e4; }
    .popup img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: top; }
  </style></head><body>
    <div class="words">${LOGO}<h1>${title}</h1><p>${sub}</p></div>
    <div class="popup"><img src="${pathToFileURL(img).href}"></div>
  </body></html>`;
  /* The promo tile: the screenshots' white ground, the logo, dark words. Never a white H on a blue field (2026-09-25: the
     first tile was exactly that). */
  const promo = `<!doctype html><html><head><meta charset="utf-8"><style>
    @font-face { font-family: "Inter"; src: url("${font}") format("woff2"); font-weight: 100 900; }
    html, body { margin: 0; width: 440px; height: 280px; overflow: hidden; }
    body { position: relative; display: flex; flex-direction: column; justify-content: center; padding: 0 36px; box-sizing: border-box;
      color: #0a1020; font-family: "Inter", system-ui, sans-serif; background: #ffffff; }
    ${LOGO_CSS} .logo { height: 46px; }
    p { margin: 26px 0 0; font-size: 19px; line-height: 1.35; font-weight: 600; color: #48536d; }
  </style></head><body>${LOGO}
    <p>Your proxy in Chrome in one press, and what it really does.</p></body></html>`;

  const render = async (html, file, width, height) => {
    const htmlFile = join(OUT, `${file}.html`);
    writeFileSync(htmlFile, html);
    const p = await newPage(cdp, { width, height });
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }, p.sessionId);
    await navigate(cdp, p.sessionId, pathToFileURL(htmlFile).href, 30_000);
    await sleep(800);
    const shot = await cdp.send("Page.captureScreenshot", { format: "png" }, p.sessionId);
    writeFileSync(join(OUT, `${file}.png`), Buffer.from(shot.data, "base64"));
    console.log(join(OUT, `${file}.png`));
    // The canvas was only the way to the picture.
    try {
      unlinkSync(htmlFile);
    } catch {
      // Windows refuses while Chrome still holds it: the next run writes over it.
    }
  };
  // Each picture whose popup was drawn in this run (--only=plans draws one).
  for (const [file, shot, title, sub] of scenes) if (shots[shot]) await render(canvas(shots[shot], title, sub), file, 1280, 800);
  await render(promo, "promo-440x280", 440, 280);
} finally {
  await close();
}
