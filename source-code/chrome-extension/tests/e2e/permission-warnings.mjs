/* ============================================================
   The install warnings guard.

   When an update asks for a permission that adds a warning, Chrome turns
   the extension OFF for every person who has it, until they open the
   extensions page and accept. Most never do: an update like that loses the
   users it already has. So the warnings the people accepted are pinned
   here, and this run fails when the manifest would show any other.

   Chrome itself is asked (chrome.management.getPermissionWarningsByManifest,
   allowed without the "management" permission), in Chrome for Testing, so
   the answer is Chrome's, never a guess from a table.

     node tests/e2e/permission-warnings.mjs
     node tests/e2e/permission-warnings.mjs --try=declarativeNetRequestWithHostAccess
         also asks what the manifest would show with these permissions added

   Pinned 2026-11-10 from the 1.0.4 to 1.0.7 manifest (the same permissions
   since 1.0.4: proxy, storage, webRequest, webRequestAuthProvider, privacy,
   alarms, <all_urls>).
   ============================================================ */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { attachServiceWorker, extensionIdFromKey, launchWithExtension } from "./cdp.mjs";

const EXT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const manifest = JSON.parse(readFileSync(join(EXT, "manifest.json"), "utf8"));
const extensionId = extensionIdFromKey(manifest.key);

/* What the people who have HProxy accepted: the permissions of 1.0.4 to 1.0.7.
   Their warnings are asked from the same Chrome as the manifest's, so the
   comparison holds in any language (Chrome for Testing follows Windows'). */
const ACCEPTED = {
  permissions: ["proxy", "storage", "webRequest", "webRequestAuthProvider", "privacy", "alarms"],
  host_permissions: ["<all_urls>"],
};

const tryArg = process.argv.find((a) => a.startsWith("--try="));
const extra = tryArg ? tryArg.slice(6).split(",").map((s) => s.trim()).filter(Boolean) : [];

const { cdp, close } = await launchWithExtension({ extensionDir: EXT, extraArgs: ["--lang=en-US"] });
let failed = false;
try {
  const { sessionId } = await attachServiceWorker(cdp, extensionId);
  const warningsOf = (m) =>
    cdp.evaluate(sessionId, `chrome.management.getPermissionWarningsByManifest(${JSON.stringify(JSON.stringify(m))})`);

  const accepted = await warningsOf({ ...manifest, ...ACCEPTED });
  const now = await warningsOf(manifest);
  console.log("This manifest shows:");
  for (const w of now) console.log("  - " + w);
  const added = now.filter((w) => !accepted.includes(w));
  if (added.length) {
    failed = true;
    console.log("FAIL  warnings the people never accepted (Chrome would switch HProxy off for all of them):");
    for (const w of added) console.log("  + " + w);
  } else {
    console.log("PASS  nothing beyond what the people accepted");
  }

  if (extra.length) {
    const candidate = { ...manifest, permissions: [...new Set([...(manifest.permissions || []), ...extra])] };
    const would = await warningsOf(candidate);
    const more = would.filter((w) => !now.includes(w));
    console.log(`\nWith ${extra.join(", ")} added it would show:`);
    for (const w of would) console.log("  - " + w);
    console.log(more.length ? `TRY   adds ${more.length} warning(s): ${more.join(" | ")}` : "TRY   adds no warning");
  }
} catch (e) {
  failed = true;
  console.log("FAIL  " + e.message);
} finally {
  await close();
}
process.exit(failed ? 1 : 0);
