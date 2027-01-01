/* ============================================================
   A window with the extension, for looking at it before a release.

     node scripts/preview.mjs          the store's id, so "Sign in with HProxy" works
     node scripts/preview.mjs --dev    the repo's own development id (sign-in answers 403)

   Chrome for Testing with a profile of its own, never the Chrome the
   person uses (tests/e2e/cdp.mjs). A fresh install: the welcome tab, then
   "Your proxies"; the HProxy button is pinned to the toolbar, so the popup
   is one click away. The window stays until it is closed (at most three
   hours); then the profile and the copy are deleted.

   Why a copy with the store's key: the backend lets only the store's id
   sign in (EXTENSION_IDS), and an unpacked folder gets its id from the
   manifest's `key`. The repo's manifest carries the development key
   (id fjdcblfe...). The store's public key is read from the package the
   store publishes, on Google's update server: no key is kept anywhere.
   ============================================================ */

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { extensionIdFromKey, findChromeForTesting, launchWithExtension } from "../tests/e2e/cdp.mjs";

const STORE_ID = "mnbaebpfkhopgljijkaoogbadedkffjo";
const EXT = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");
const dev = process.argv.includes("--dev");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The length-delimited fields with this number in one protobuf message. */
function* fields(buf, wanted) {
  let i = 0;
  const varint = () => {
    let n = 0;
    let shift = 0;
    let b;
    do {
      b = buf[i++];
      n += (b & 0x7f) * 2 ** shift;
      shift += 7;
    } while (b & 0x80);
    return n;
  };
  while (i < buf.length) {
    const tag = varint();
    const wire = tag & 7;
    if (wire === 2) {
      const len = varint();
      if (Math.floor(tag / 8) === wanted) yield buf.subarray(i, i + len);
      i += len;
    } else if (wire === 0) varint();
    else if (wire === 1) i += 8;
    else if (wire === 5) i += 4;
    else throw new Error(`unexpected protobuf wire type ${wire}`);
  }
}

/** The store's public key, out of the CRX3 header of the published package. */
async function storeKey() {
  const chrome = findChromeForTesting().match(/-(\d+(?:\.\d+){3})[\\/]/)?.[1] || "131.0";
  const url =
    "https://clients2.google.com/service/update2/crx?response=redirect&acceptformat=crx2,crx3" +
    `&prodversion=${chrome}&x=id%3D${STORE_ID}%26installsource%3Dondemand%26uc`;
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`Google's update server answered ${res.status}`);
  const crx = Buffer.from(await res.arrayBuffer());
  if (crx.toString("latin1", 0, 4) !== "Cr24" || crx.readUInt32LE(4) !== 3) {
    throw new Error("the store's package is not a CRX3 file");
  }
  const header = crx.subarray(12, 12 + crx.readUInt32LE(8));
  // CrxFileHeader: field 2 = each RSA proof; in a proof, field 1 = the public key.
  // A store package carries two: the extension's own and the store's signing key.
  for (const proof of fields(header, 2)) {
    for (const key of fields(proof, 1)) {
      const b64 = key.toString("base64");
      if (extensionIdFromKey(b64) === STORE_ID) return b64;
    }
  }
  throw new Error("no key in the store's package gives the store's id");
}

let extensionDir = EXT;
let copy = null;
if (!dev) {
  copy = mkdtempSync(join(tmpdir(), "hproxy-ext-preview-"));
  const skip = new Set(["dist", "store", "research", "tests", "scripts", "node_modules"]);
  cpSync(EXT, copy, { recursive: true, filter: (p) => p === EXT || !skip.has(basename(p)) });
  const manifest = JSON.parse(readFileSync(join(copy, "manifest.json"), "utf8"));
  manifest.key = await storeKey();
  writeFileSync(join(copy, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  extensionDir = copy;
}
const manifest = JSON.parse(readFileSync(join(extensionDir, "manifest.json"), "utf8"));
const id = extensionIdFromKey(manifest.key);

// The toolbar button pinned from the start: Chrome reads the pinned list from the profile.
const profile = mkdtempSync(join(tmpdir(), "hproxy-ext-preview-profile-"));
mkdirSync(join(profile, "Default"), { recursive: true });
writeFileSync(join(profile, "Default", "Preferences"), JSON.stringify({ extensions: { pinned_extensions: [id] } }));

const { cdp, close } = await launchWithExtension({
  extensionDir,
  profileDir: profile,
  headless: false,
  keepWelcome: true,
  extraArgs: ["--start-maximized", "--lang=en-US"],
});
console.log(`open: HProxy ${manifest.version}, id ${id}${dev ? " (development id: sign-in answers 403)" : " (the store's id)"}`);
await sleep(1500);
await cdp.send("Target.createTarget", { url: `chrome-extension://${id}/proxies.html` });

await sleep(4000);
try {
  const prefs = JSON.parse(readFileSync(join(profile, "Default", "Preferences"), "utf8"));
  const pinned = prefs?.extensions?.pinned_extensions || [];
  console.log(pinned.includes(id) ? "toolbar: HProxy pinned" : "toolbar: not pinned (the puzzle piece holds it)");
} catch {
  console.log("toolbar: unknown (Preferences not readable yet)");
}
console.log("waiting for the window to close");

const until = Date.now() + 3 * 3600_000;
while (Date.now() < until) {
  try {
    await cdp.send("Target.getTargets", {}, undefined, 5000);
  } catch {
    break;
  }
  await sleep(5000);
}
await close().catch(() => {});
// Windows can hold a profile file for a moment after the browser exits.
for (const dir of [profile, copy].filter(Boolean)) {
  for (let i = 0; i < 20; i++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      break;
    } catch {
      await sleep(250);
    }
  }
}
console.log("closed; the profile and the copy are deleted");
