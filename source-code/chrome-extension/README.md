# HProxy: Proxy Connector and Checker (Chrome extension)

A Manifest V3 browser extension, a proxy connector (2026-10-12, and only that
since 1.1.0): it connects your own proxies and shows what each one does. Its popup is the
computer app's Connect page made small (1.0.6), dark by default as the app is,
white in Settings: the dot map with the H switch on it, the state in words over
the switch and where you appear under it. On, blue floods the top from where
the knob lands and the camera flies to the country; a proxy that stopped turns
it solid red. That stays on top while the rest scrolls under it: the checks of
a connection as one line that opens, then My proxies, a list of rows you
connect with one click. Settings is a page of its own behind the gear: Help and
ideas (the chat on hproxy.com, 1.1.0), the kill switch, the look, the usage
counts.

**The kill switch** (on by default, in Settings): when a proxy stops answering,
pages wait for it, so nothing goes out on your own address. Off, Chrome goes
back to your own address until the proxy answers again. Either way the top
turns red and names what went wrong: Timed out, Connection refused, Login
refused and so on, the words every app of ours uses.

**Rules and moving on** (in Settings, 1.2.0): a rule sends one site its own way,
through the connected proxy, through no proxy, or always through one of the
saved proxies, without writing patterns. The most exact site wins; every other site goes through the
connected proxy, or straight out ("Only the rules below"). The popup's "This
site" sets the rule for the tab in front in one choice. `routes.js` holds the
rules and writes the ONE script every proxy setting is made of (the connection,
a proxy under test, a list's four lanes); with no rule Chrome keeps its plain
fixed-server setting. Each rule's proxy is answered with its own login, by
address, and never gets the connected proxy's; two logins at one address are
refused when the rule is written (Chrome keeps one login per address), a rule
whose proxy is no longer saved goes through the connected proxy, never straight
out. Until 1.1.0 this was all / all except / only these, carried over once.
Also in Settings: whether a proxy that stops moves to the next saved one that
works. The connection's own test always goes through the connected proxy.

1. **My proxies**: paste any proxy line (every shape the desktop app reads,
   login included), and it is tested **in this browser** (only the test goes
   through it, your pages stay put), connected, checked by the analyzer, and
   saved for one-click reuse. The line and its login never leave the browser.
2. **A whole list, in the popup (1.1.0)**: a list pasted into the same field
   is kept at once and tested by the worker four at a time (`testList` with
   `save`), each answer written onto its saved proxy, so closing the popup
   loses nothing; the line under the field counts them, says which were kept
   without a test and why, and the ones that did not answer go with one press.
   Until 1.0.9 a pasted list opened the "Your proxies" tab instead.

**Free proxies left with 1.1.0**: the extension is the connector for your own proxies. Until 1.0.9 a second
tab, Free, connected tested public proxies by country (`/api/vpn/pool`,
`/countries`, `/report`). A copy that updates while on one goes back to its
own address once and the popup says why (`retireFreeSession` in
`background.js`, `drawFreeGone` in `popup.js`), and everything the free part
kept is removed with it. The computer app and the command-line tool keep theirs.

"Your HProxy plans" (an HProxy account's paid proxies) is built but hidden
until "Sign in with HProxy" has its server route (`PLANS_LIVE` in `popup.js`).

The name has no "VPN" in it: it sets Chrome's proxy, which is not a VPN, and
the stores review VPN products on a stricter lane.

It lives in `chrome-extension/` beside the rest of HProxy's software (the app,
the engine, the command-line tool), since 2026-09-23. The backend it talks to
(the echo, `/api/ip`, `/v1/app/*`) and the website are hproxy.com's own and
are not part of this source.

## Architecture

The **background service worker (`background.js`) is the brain.** It owns the
live session (which proxy is active, the failover counter, rotation history)
and mirrors it to `chrome.storage.local`, so the connection survives both the
popup closing and MV3 recycling the worker. The **popup (`popup.*`) is a thin
remote control** that reads status and sends connect/rotate/disconnect
messages. Never move session state into the popup.

One connection mode inside the worker since 1.1.0, `pin`; until 1.0.9 there were two:

- `vpn` (until 1.0.9) — free exits from `/api/vpn/pool` (the same ranking `/api/vpn/next`
  walks, 50 per request). **Every exit is tested before any page goes through
  it**: a PAC script sends only the probe through the candidate while
  everything else stays where it was (on the current exit, or direct), and the
  candidate passes only when Chrome accepted the real certificate. Since 1.0.7
  up to **four candidates are tested at once**, one per probe name
  (`probe.hproxy.com`, `probe2` to `probe4`: the same echo, `PROBE_LANES`);
  the first that passes wins. A search tries 12 at most, so it ends within
  15 s. Exits that fail are skipped for 30 minutes. When a connected exit
  throws proxy or certificate errors, the worker first probes it (one blocked
  site is not a dead exit), then searches again; a country with nothing
  working falls back to the fastest free exit anywhere and the popup names the
  country it left. After 3 empty searches in a row the badge turns red, and
  the worker keeps looking after a pause that doubles (1, 2, 4, 8, then every
  15 minutes; `FREE_WATCH_ALARM`).
- `pin` — a fixed proxy (a saved BYO proxy or a generated paid line), probed
  once after connecting so the popup can say whether anything answers. Moved
  to the next saved one that works only when Settings says so ("Move to the
  next proxy"); New IP and the timed change walk the proxies of its group. Authenticated proxies answer the 407 challenge from
  memory in `webRequest.onAuthRequired`; a refused login is never resent. A refusal is shown in the proxy's own words
  when it gives them (1.2.1, 2026-12-14, `failure.js` `ofLoginRefusal`, read off the 407's `statusLine`): HProxy's
  gateway answers a password the plan had before with `407 Old password, changed <date> UTC`, and the popup says
  "Old password · Changed on <date>", with "Connect the plan again" for a plan from the account (that brings its new
  password) and "Paste the current password from your dashboard" for a pasted line. Tested in `real-browser.mjs`
  `login-old-password` (`test-proxy.mjs` `oldPass` answers like the gateway).

Why the test exists (free exits, measured 2026-09-23, 30 in Quick Connect order, in
Chrome for Testing): 2 worked, 25 re-signed HTTPS with a forged certificate,
3 refused HTTPS. The engine calls all of them alive because its own check
accepts any certificate.

**The first minute (1.0.7).** Measured 2026-11-09: most people find HProxy
in the Web Store's search and own no proxy, a popup that opened on a paste box
was a dead end for them, Chrome hides a new extension in its puzzle menu, and
a dead free exit left pages on Chrome's error page. So:

- **Install** opens `welcome.html` once (`onInstalled`, reason "install"): how
  to pin HProxy, drawn as Chrome's own corner, following the real setting
  (`chrome.action.getUserSettings`), and "Open HProxy".
- **The first opening** shows My proxies and its paste box, with "No proxies
  yet? Get some on hproxy.com" under an empty list. From 1.0.7 to 1.0.9 it
  asked once how the person wanted to start (their proxies, or a free one).
- **Pages that failed while the proxy was down load again by themselves**
  once a connection works (`reloadFailedTabs`): whole pages asked with GET
  only, only a tab still on the address that failed, within 3 minutes, 10 at
  most, never one we reloaded in the last minute, never while the kill switch
  lets pages out on the person's own address.
- **Removal** opens `https://hproxy.com/extension/removed` (`setUninstallURL`):
  one question, why, answered with one click (each answer is a page of its
  own, counted by GoatCounter as any page). `build.ps1` refuses to pack for
  the store while that page does not answer.

**Your own proxies, the computer app's way (1.0.7)**: the options the app gives
its own proxies. The popup's big **Add proxies** (1.2.1: one blue button in place
of the small "Add from a file" and "All your proxies", which were small and
unclear) opens **`proxies.html`**
on its box, the app's My proxies in a tab (a tab, since Chrome closes a popup the
moment a file picker opens); "Manage your proxies", under a list, opens it too,
and so does a list pasted into the popup's field:

- **Add**: one box for one proxy or a whole list, a .txt or .csv file chosen
  or dropped beside it, "Add and test N" or Ctrl+Enter.
- **The review**: every line read by `line.js`, the unreadable ones named and
  left out; the rest tested in this browser four at a time (`testList` in
  `background.js`: the probe lanes, each lane answering its own line's login,
  each line tried in the protocols it can speak); "Add working (7)" or "Add all
  anyway (9)"; one end date and one note for all; "Name them?", one name
  numbered. The lines not added stay in the box to be fixed.
- **The list**: every paste its own section (its shared name or "Pasted today
  at 14:05"; ⋯: name them, end date and note, test them, delete all); each
  proxy's ⋯: Connect, name / end date / note, Check again, Copy address,
  Remove; a click connects; search; Recently used, Fastest first, By name,
  Expires soonest; Test all; Select + Delete; Restore for 5 seconds;
  "N don't work right now · Remove them". Each row says how its last check went.
- The words are the app's (`places.js` holds them, from `desktop-app/src/lib/`
  `review.ts`, `pastes.ts`, `connect.ts`).
- **The log** (1.2.0): under the list, folded. The pages loaded in this browser
  while the page is open (a tab's page and its frames), newest first, each with
  the way its rule sent it (`routes.js` `viaFor`) and how it ended (the code, or
  Chrome's reason by name). The page listens (`webRequest` `onCompleted`,
  `onErrorOccurred`), never the worker; the extension's own requests (no tab)
  stay out; 200 rows at most, held in the page only.
- **Account** (1.2.0, optional; the button at the top, or `proxies.html#account`):
  "Sign in with HProxy" opens Chrome's own sign-in window
  (`chrome.identity.launchWebAuthFlow`) at `hproxy.com/extension/connect`; the
  key comes back in the fragment (`account.js` `keyFromRedirect`). Here and not
  in the popup: a popup closes the moment that window takes the focus, so it
  could never receive the key. Signed in: "Keep a copy of my proxies in my
  account" (off until switched on; the worker sends the list 4 s after a change
  and only when what goes into it changed, `copyPush`), "Bring my account's
  list here" (only adds, `copyPull`), Sign out (the copy stays in the account;
  switching the copy off deletes it).

**Your HProxy plans** (1.2.0, the popup, signed in): a card over My proxies
with each plan that makes lines here (active, with `generate`), what it has
left, its countries, a country's cities, and rotating or the sticky lengths the
plan declares (`account.js` `choicesOf`, from the backend's `GenerationCaps`:
sticky exists when `maxStickyMinutes` is above 0; `stickyTakesDuration: false`
beside it is sticky without a length). Connect: the worker asks the plan for
one HTTP line (`planConnect`) and connects it like a proxy of your own; the line
is never saved in the list. New IP on a plan (`planNewIp`): a sticky line moves
to the plan's next session, back if it does not answer; a rotating line comes
back the same, so its address is forgotten (`forgetLogins`): Chrome closes its
tunnels and the gateway gives the next connection another address. The switch
and the shortcut go back to the plan connected last. The popup reads plans and
places from hproxy.com itself (`account.js`, the account's key); geo lists are
kept for the browser session, an hour each.

**One identity per saved proxy** (`places.js`, `keyOf`): its address with its
login's user. Until 1.0.7 it was `host:port`, so ten sticky sessions on one
gateway (how HProxy's own lines look) were kept as one, deleting one deleted
all of them, and two rows lit up as connected. A key written before (in
`hproxy_last_target`) still finds its proxy (`findSaved`). Up to 1,000 saved
proxies (50 before).

**Chrome keeps one login per proxy address, and the worker makes it forget**
(measured 2026-11-10 with a test gateway that notes the login of every
request). Once an address accepted session A's login, Chrome sends it again by
itself, new tunnels included, until Chrome restarts, and the proxy never asks
for session B's. Until round 5 that made sessions of one gateway impossible to
switch. What clears it: `chrome.browsingData.remove({ since, origins: [the
proxy's origin] }, { cookies: true })`. Chrome forgets that login and closes
its idle connections, so Google's open HTTP/2 tunnel moved to b too, while a
transfer running at that moment finished. `since` matters: without it Chrome
also took every cookie of the gateway's site (all of hproxy.com for
gate.hproxy.com); with `since` = the first login at that address, only cookies
newer than that went, and the worker reads that site's cookies before and sets
back the ones that went (`forgetLogins`). With `since` = now, nothing was
forgotten.
- The record: `noteAnswered` in `onAuthRequired` (every login that goes out),
  `hproxy_logins_held` in local storage, emptied in `onStartup`.
- `makeRoomFor` runs before a login goes to an address that keeps another one:
  `pinConnect`, `pinFind`, `moveToNext` and the list test.
- The list test tests every line with its own login, never two of one address
  in one batch (`places.js`, `takeBatch`). Left out, and said, is only another
  login at the address the connection in use goes through ("Not tested while
  you're connected through this address"): testing it would move the person's
  pages to that login meanwhile. A pasted line in that case switches
  (`pinFind` answers `switching`).
- "Still on u3: Chrome keeps one login per address until it restarts" stays as
  the fallback for a Chrome that cannot forget.

- 🪤 **On the address in use, connect FIRST, forget SECOND** (`pinConnect`,
  `trySwitch`). Forgetting closes the tunnels of the session in use, Chrome
  sends their requests again, and they ask for a login. Answered while the
  worker still held the old login, they taught Chrome the old login right
  back: measured 3 of 3 with New IP pressed while the popup's checks ran (the
  checks use probe.hproxy.com too), the "new" session went out as the old one.
  Connected first, every ask gets the new login. Away from the address in use
  no page goes there, so forgetting first is right. `forgetLogins` deletes
  only the records it cleared, never one written meanwhile.

Fixed on the way: "Move to the next proxy" compared the session's own key with
`host:port`, which never matched, so the proxy that had just stopped could be
the next one tried; it now skips that address.

**Round 7, saved proxies kept right (1.0.8):**
- ⚠️ **ONE writer for the saved list** (`background.js savedChange`, the changes
  in `places.js`: `keepProxies`, `updateProxies`, `removeProxies`,
  `restoreProxies`, `noteChecks`). The popup and the "Your proxies" page send
  `savedEdit` messages; nothing else writes `hproxy_byo`. Until 1.0.8 seven
  places read the whole list, changed it and wrote it back: a test's answers
  could overwrite a name just typed, a removal could come back with the next
  batch, and the page wrote from its own copy. `saving.mjs` fires ten renames,
  five removals and five adds while Test all writes batch after batch: all of
  them stick, nothing comes back.
- ⚠️ **A full list refuses, never drops.** Every add used to cut the list at
  1,000 from the oldest end ("the oldest ones make way", a round 4 rule that
  contradicted the computer app, which says "N proxies were not saved: 10,000
  is the most"). Now new ones beyond the room are refused and said
  (`LIST_FULL`): their lines stay in the box, the popup says "Not saved".
- The popup draws 100 rows at most (`POPUP_ROWS`): measured, 1,000 rows built
  31,348 elements and opened 0.3 s later than 300; search still finds every one,
  "N more saved · All your proxies".
- Test all on more than 300 takes the 300 checked longest ago
  (`oldestChecksFirst`) and says so; pressing it again goes on.
- Export (page bar, and each paste's ⋯): a .txt of `lineOf` lines, logins
  included, which the box reads back exactly (line.js splits at the last "@"
  and keeps "%" as written; `urlOf`, for curl, stays percent-encoded: curl
  through a test proxy with the login `p@ss:w/rd#1 x` answered 200).
- The page's own notice line (`sayList`): the "don't work right now" line
  redraws itself, so messages put there vanished at once.

**Round 6, hardening before the release (1.0.7):**
- ⚠️ **The login clear cuts every HTTP/2 transfer in flight, browser-wide**
  (MEASURED 2026-11-10: a 147 MB download from dl.google.com over `h2` stopped
  with "network error" at the clear, and finished in 1.8 s without one; an
  HTTP/1.1 transfer finishes). For a switch the person asks for (another
  session, New IP, the timed change) that is what changing IP means, and the
  timed change's Settings words say a download may stop. A list test may not
  do it twenty times in a row: it takes three sessions of one gateway at most
  (`places.js SESSIONS_PER_GATEWAY`), the rest "Not tested: 3 sessions of this
  gateway were, one login at a time".
- The record of kept logins: Chrome's start drops only records from before
  this run (`since` older than this worker's start); a login answered for a
  restored tab before the start event arrived stays.
- The removal question (`pointRemovalPage`): Chrome is pointed at
  `/extension/removed` only once the page answers (a HEAD, twice a day at most,
  never again once live), so a release of the extension no longer waits for the
  website's release and nobody meets a 404. `build.ps1` no longer gates on it.

**Round 5, the options (1.0.7):**
- Keyboard shortcuts (manifest `commands`, `onShortcut`): Alt+P on/off (the
  popup switch's rule, `places.js switchTargetOf`: your proxy used last,
  never a free one), Alt+N New IP, Alt+Shift+H opens HProxy; on a Mac
  Control+Shift+P/N/H (Option+letter types characters there). MEASURED
  2026-11-10: Chrome hands `Alt+Shift+<letter>` only to `_execute_action`;
  for other commands it left them unset. Settings lists them
  (`chrome.commands.getAll`) and opens chrome://extensions/shortcuts.
- New IP on your own proxies (`ownNewIp`, the popup's New IP and Alt+N): the
  next proxy of the group in use (`places.js pasteRing`: a paste, or the ones
  added one at a time), round, the ones whose last check failed last. Another
  address is tried beside the one in use first (`tryBeside`, as moveToNext);
  another session of the same gateway is switched to and switched back when it
  does not answer (`trySwitch`). Five tries at most.
- Change IP every 5/10/15/30/60 minutes (`OPTIONS.rotateMin`,
  `hproxy-rotate` alarm, `rotateNow`): counted from the last connection,
  never pushed back by a worker waking; a stopped proxy is left to its own
  looking.
- Reconnect when Chrome starts (`OPTIONS.reconnect`, `chromeStarted`): off,
  the session ends at Chrome's start.
- Save data (`OPTIONS.saveData`, `applySaveData`): one declarativeNetRequest
  session rule blocking `image` and `media` while on your own proxy, following
  the sites rule; hproxy.com and this computer never touched. Follows every
  `saveSession` and `setSites`, put back at the worker's start (session rules
  end with Chrome).
- "This site" (popup `drawSiteNow`, `sites.js siteChoice`): while connected,
  the tab in front's site and one click that flips it in the sites rule, the
  fewest changes (from "All sites" it becomes "All except" with that site).
- Copy as URL in a proxy's ⋯ on the "Your proxies" page (`places.js urlOf`).
- The quiet rating ask (popup `drawRate`, worker `noteGoodDay`): a week after
  the install or this update and three days a connection worked; shown on one
  day per ask (a day left alone counts as Not now), twice at most, never
  anything in return; "Rate it" opens the Store listing
  (mnbaebpfkhopgljijkaoogbadedkffjo, whatever this copy's ID).

While connected, WebRTC is locked to the proxy (`privacy` permission) and
released on disconnect. On every worker start the stored session and Chrome's
actual proxy setting are made to agree, so the popup never says Connected
while traffic goes direct.

The worker bypasses `hproxy.com` in the proxy config so its own calls there
(`/api/ip`, `/v1/app/*`) always go direct, even while the current proxy is dead.

## Testing

```bash
node --test tests/*.test.mjs                 # parser + analyzer grading (build.ps1 runs these)
node tests/e2e/real-browser.mjs --shots=<dir> # the real extension in Chrome for Testing, end to end
node tests/e2e/first-start.mjs --shots=<dir>  # the welcome tab, the first opening on the paste box, Help
node tests/e2e/next-morning.mjs               # your proxy died overnight: what is never reloaded, the
                                              # kill switch off and on, asked again on an alarm
node tests/e2e/list-paste.mjs                 # 1.1.0: a list pasted into the popup, kept, tested there,
                                              # the dead ones removed in one press
node tests/e2e/own-proxies.mjs --shots=<dir> [--white]  # "Your proxies": a list pasted, tested, named,
                                              # kept as a paste, selected, restored, sessions kept apart,
                                              # each session tested and switched with its own login
node tests/e2e/saving.mjs                     # 1.0.8: saved proxies kept right under every race, a full
                                              # list refuses, the popup's 100 rows, Test all on 1,000, Export
node tests/e2e/options.mjs                    # round 5: shortcuts, New IP on your own, the timed change,
                                              # reconnect at start, Save data, "This site", the rating ask
node tests/e2e/permission-warnings.mjs [--try=perm1,perm2]  # Chrome's own install warnings: fails on
                                              # any the people never accepted
node tests/e2e/routes.mjs                     # 1.2.0: the rules, two proxies of this machine + direct
node tests/e2e/account.mjs                    # 1.2.0: sign in, the plans card, a plan connected, New IP
                                              # sticky and rotating, the copy in the account (the API
                                              # stood in for inside the extension, no real account)

node tests/e2e/log.mjs                        # 1.2.0: the log, each page's way checked against the proxy
                                              # that really carried it
```

A fresh test profile is a fresh install, so the welcome tab opens in it; the
launcher (`tests/e2e/cdp.mjs`) closes it as a person would, because a tab in
the back stops animating and froze the popup's colours mid-transition
(`keepWelcome: true` keeps it, for `first-start.mjs`).

The e2e run starts Chrome for Testing (from the puppeteer cache, or
`CHROME_PATH`) with a throwaway profile, never the installed Chrome. It drives
the worker through its real message router and runs small proxies of its own
on 127.0.0.1 for the logins, the dead ports and the lists. (Until 1.0.9 it
also drove the live free pool.)

## Files

| File | Purpose |
|------|---------|
| `manifest.json` | MV3 manifest, permissions, action/popup wiring |
| `background.js` | Service worker: session, proxy plumbing, failover, auth |
| `popup.html/css/js` | Popup UI, the computer app's Connect page made small; dark by default, white in Settings |
| `theme.js` | Puts the white look on before anything paints |
| `world.js` | **GENERATED.** The dot map, from the computer app's data. Never edit |
| `map.js` | Draws `world.js`'s cells as dots, for the popup and the welcome tab |
| `places.js` | What a saved proxy is (`keyOf`), and the app's ways of adding and keeping them: the review's words, pastes, orders (worker, popup, page, unit tests) |
| `proxies.html/css/js` | "Your proxies", the computer app's My proxies in a tab (1.0.7) |
| `welcome.html/css/js` | The welcome tab, opened once at install: pin it, open it (1.0.7) |
| `failure.js` | Why a proxy failed, by its name, from Chrome's error codes (the worker and the popup) |
| `sites.js` | A site read the way a person writes it (a name, a link, an address, a range) |
| `routes.js` | The rules (1.2.0): which way each site goes, and the ONE script every proxy setting is written from |
| `account.js` | The optional HProxy account (1.2.0): plans, a plan's geo lists and lines, the copy of the list, the sign-in's address and key (worker, popup, page) |
| `controls.css` | The buttons and fields of every page, in the website's language (1.2.0) |
| `tokens.css` | **GENERATED.** Every colour, copied from the website. Never edit |
| `scripts/sync-tokens.mjs` | Writes `tokens.css` from the website's `app/globals.css` and the computer app's styles |
| `scripts/sync-world.mjs` | Writes `world.js`, the dot map, from the computer app's `worldDots.ts` |
| `scripts/verify-design.mjs` | Fails the build on any off-system colour, dead token, off-ruler size or see-through fill |
| `flags/` | 271 country flags: the SVGs (flag-icons 7.5.0, MIT, `flags/LICENSE`) are the source, the 66x48 PNGs are what ships (259 KB instead of 2.0 MB) |
| `scripts/rasterize-flags.mjs` | Draws `flags/*.png` from `flags/*.svg`; `--check` fails the build on a stale PNG |
| `tests/e2e/` | The real-browser run, the CDP client and the test proxy |
| `fonts/` | Inter variable font, latin (the computer app's font; `Inter-OFL.txt` is its licence) |
| `scripts/popup-states.mjs` | Draws every state of the popup in Chrome for Testing, for a look before a release |
| `scripts/store-shots.mjs` | The Chrome Web Store pictures, from the real popup |
| `icons/` | Toolbar icons (16/48/128) |

## Backend endpoints it depends on (all on hproxy.com's backend)

| Extension call | Served by |
|----------------|-----------|
| `GET https://probe.hproxy.com/api/free-proxy/echo` (through the tunnel: a proxy's test) | the free-proxy service's echo, behind Cloudflare (its name is older than the extension's use of it) |
| `GET https://probe2.hproxy.com` to `probe4` (the same echo: the other lanes of a list's test, 1.0.7) | the same nginx server (monorepo `deploy/nginx/probe.hproxy.com.conf`) |
| `https://hproxy.com/extension/removed` (opened by Chrome on removal, 1.0.7) | a page of the website (monorepo `hproxy-website/components/extension/RemovedPage.tsx`) |
| `GET /extension/connect?ext=<id>` (Chrome's sign-in window, 1.2.0) | `hproxy-backend/src/routes/extension.rs`: mints a key with scope `proxies` (reads plans, makes lines, cannot buy), 302/303 to `https://<id>.chromiumapp.org/#key=…`; never cached (`no-store`, and out of Cloudflare's HTML rule) |
| `GET /api/v1/plans`, `GET /api/v1/plans/:id/geo/{countries,cities}` | the API (keyed, `EXTENSION_SCOPES`, `routes/api_v1/keyed.rs`) |
| `POST /api/v1/plans/:id/generate` | the API (keyed, `EXTENSION_SCOPES`) |
| `GET/PUT/DELETE /api/v1/extension/library` (the copy of the list, 1.2.0) | `routes/extension.rs`: one row per account in `"ExtensionLibrary"`, sealed with AES-256-GCM, 1,000 proxies and 900 KB at most |

> **Auth doors, don't mix them up.** `/v1/*` authenticates via the website's
> session cookie and ignores
> `X-API-Key` — it's the website dashboard's door. `/api/v1/*` authenticates via
> `X-API-Key: hpx_…` through `require_v1` — it's the programmatic/reseller door.
> The extension holds a key, so it MUST use `/api/v1/*`. (An earlier version
> called `/v1/plans` with a key header, which could never authenticate.)

`API` base is `https://hproxy.com` (see the `API` const in `background.js` and
`popup.js`). Since 1.1.0 the extension calls no `/api/vpn/*` route.

## ⚠️ Deploy requirement: `EXTENSION_IDS`

Sign-in **fails closed**. `GET /extension/connect` mints an API key and redirects
it to `https://<ext>.chromiumapp.org/`, so it refuses any extension id that is
not on an explicit allowlist. Without the allowlist, a malicious extension could
send a signed-in customer to `/extension/connect?ext=<its own id>` and receive a
working key for that account.

So the backend `.env` needs, before sign-in works at all:

```
EXTENSION_IDS=<the 32-char extension id>,<second id if any>
```

Find the id at `chrome://extensions` with Developer mode on. An **unpacked**
extension's id is derived from its folder path, so it differs per machine and
changes if the folder moves. Pin it by adding a `key` field to `manifest.json`
before publishing, or the store id will differ from every dev id.

If `EXTENSION_IDS` is unset the endpoint answers 403 to everyone, which is the
correct behaviour for a misconfigured credential minter and is asserted by
`routes::extension::tests::an_unusable_allowlist_authorises_nobody`.

Set on the box since 2026-11-12 to the store id `mnbaebpfkhopgljijkaoogbadedkffjo`
alone. 🪤 The `key` in `manifest.json` pins the DEVELOPMENT id
`fjdcblfemnepfghjndleecmiekfoagho` (what an unpacked copy of this folder runs
as, and what the tests derive), which the backend refuses since that day; the
store id comes from the store's own key (dashboard, Package, "Öffentlichen
Schlüssel anzeigen"). To try the real sign-in unpacked, run a copy of this folder
whose manifest carries that store key (an id is the first 32 hex digits of the
SHA-256 of the key's bytes, each digit 0-f read as a-p). The route went live that
day: until then it was written but never mounted, its login redirect used a
parameter the login page never reads (`callbackUrl`, now `next`), and
Cloudflare's HTML cache rule covered its path.

## Permissions (and why)

- `proxy` — set Chrome's proxy settings.
- `storage` — persist the session, saved proxies, rules, links and, signed in,
  the account's key.
- `webRequest` + `webRequestAuthProvider` — detect proxy failures for failover
  and answer proxy (407) auth challenges. The worker listens to `onErrorOccurred`
  and `onAuthRequired` only; there is no `onCompleted` in it, so it is not woken
  for every successful request in the browser. The log (1.2.0) listens to
  `onCompleted` too, in the "Your proxies" page, only while that page is open.
- `identity` (1.2.0) — "Sign in with HProxy": Chrome's own sign-in window
  (`launchWebAuthFlow`). Proven to add no install warning
  (`permission-warnings.mjs`).
- `privacy` — lock WebRTC to the proxy while connected, release it on
  disconnect.
- `alarms` — one look an hour at the last days a person gave their saved
  proxies, so the toolbar's count of plans ending within three days stays true
  while nothing is connected (a day passes with nobody opening the popup).
  Nothing is sent anywhere; the days never leave the browser. (The Chrome Web
  Store asks for this reason at the next upload.)
- `browsingData` (1.0.7) — make Chrome forget the proxy login it keeps for
  one address, from the time of its first login there, when another login of
  that address is wanted (`forgetLogins`, above).
- `cookies` (1.0.7) — that removal takes the gateway site's cookies newer than
  that time with it; the worker reads that site's cookies just before and sets
  back exactly the ones removed. No other use.
- `declarativeNetRequestWithHostAccess` (1.0.7, again) — Save data's one
  session rule (pictures and videos while on your own proxy, only when switched
  on). It left in v0.2.1 with the Origin rewrite (below) and comes back for this.
- All three proven to add no install warning (`tests/e2e/permission-warnings.mjs`,
  which fails on any warning the people never accepted: an update that adds
  one switches the extension off for everyone until they accept it).

- `host_permissions: <all_urls>` — required for the webRequest listeners to see
  traffic on every site and to proxy every site. Inherent to a proxy/VPN
  extension; expect the "read and change all your data" install warning.

## Design

The popup is a faithful small-screen sibling of the website, built to the
website's design rules:

- **Tokens are GENERATED, not copied** (2026-08-02). `popup.css` declares no
  colours at all. `tokens.css` is written by `scripts/sync-tokens.mjs` from the
  website's `app/globals.css`, and `build.ps1` regenerates and verifies it
  before packaging, so a zip cannot be built with a stale palette.

  This replaced a hand-typed copy of the palette, and the reason is a bug that
  actually shipped: on 2026-07-31 the website retuned its three status colours
  for WCAG AA, the copy here kept the old ones, and the popup went out with
  `--ok` at **3.37:1**, `--warn` at **2.35:1** and `--bad` at **3.91:1** on
  white. The text floor is 4.5:1, and all three were values the website's own
  audit had already condemned. Nobody was careless. The value simply had to be
  retyped to be corrected, and retyping is not a mechanism.

  Practical rules that fall out of it:
  - **No hex literals in `popup.css`.** Pure white is the only exception, since
    white is the absence of a brand decision and the popup cannot theme.
  - **No hand-typed `rgba()` triples.** `rgba(1, 88, 255, 0.45)` is the same
    copy in disguise. Use `rgba(var(--digi-night-rgb), 0.45)`; every brand and
    status token ships an `-rgb` companion for exactly this. Only lines and
    shadows take one: a fill is never see-through (the house rule since
    2026-09-26, enforced by `verify-design.mjs`).
  - **Need a new colour? Add it to the website's globals.css.** That is the
    only door, deliberately.
  - Off-ruler font sizes need `ruler-exempt: <why>` on the line. Three exist
    today, all logotype or glyph sizing, and the verifier reports them.

- **The computer app's look** (2026-10-12): words and hairlines instead of
  cards, one solid blue for what is chosen or on, the H's corners on what you
  press. A row (a saved proxy) is its name and a second line at rest; pointed
  at, it shows Connect, its pencil and its ×; the one in use has the H's crossbar on its left and
  says Connected in green. Amber is the warning colour (a login refused, no
  answer yet), green and red status only, never a surface.
- **Two looks, chosen by hand.** Dark, the computer app's Graphite, is the
  default and stands in the markup (`data-theme="midnight"`); white is the
  website's Electric theme, chosen in Settings. `theme.js` applies a white
  choice from localStorage before anything paints: chrome.storage answers too
  late, and the popup would open dark and turn white. The look never follows
  the system's: no `prefers-color-scheme` block exists; do not add one.
- **The type ruler.** Sizes come from the ruler (10, 11, 12, 13, 13.5 and
  15 px; `verify-design.mjs` holds the list). Inter only, the computer app's
  font (`fonts/Inter-Variable-latin.woff2`; DM Sans until 1.0.3). The address
  you appear on is plain text with kerning off: when it changes its digits
  roll over and land exactly where the plain text puts them, then it is plain
  text again (`motion.js` rollDigits, the app's Roll.tsx).
- **Grammars borrowed from the computer app.** The tabs are its menu, the
  current one solid blue, sliding to the next; inputs and buttons have the H's
  corners. No emoji, no icon tiles: an icon stands alone.
- **The top stays, the list scrolls** (`.page`, `.scroller`). The switch is
  always in view, the blue reaches the popup's edge, and the popup still sizes
  itself to its content, up to Chrome's 600 px.
- **The switch's moves are all CSS** (`popup.css`, "THE TOP"), driven by
  `data-phase` and `data-failing` on `#conn`, which `popup.js` sets. The flood
  is solid at every moment, uncovered by a circle growing out of where the
  knob lands, and carries its own copy of the map, so the dots change colour
  exactly where it reaches them; only the pin's ring, a line, fades. The moves
  are recorded with `scripts/switch-video.mjs`.
- **The map** is one path of dots for the land and one for the country lit
  (`popup.js`, "the map"), used under the flood and on it, three times side by
  side so the camera never reaches an edge. A camera moves it (`--cam`).
  Many countries fall between the cells of a map this coarse (the Netherlands,
  Singapore, Hong Kong): those are one dot, where they are.

Every state of the popup, drawn in Chrome for Testing (never the browser in
use): `node scripts/popup-states.mjs <folder>` (not connected, a hover, your
own proxy connected with its checks open, a list pasted and tested, a login
refused, a proxy that does not answer, a first-time user, Settings; `--white`
draws the white look). The store's
three pictures: `node scripts/store-shots.mjs <folder>`. Both swap every
address on screen for an example one.

## Develop / load unpacked

1. `chrome://extensions` → enable **Developer mode**.
2. **Load unpacked** → select this folder.
3. Edit files, then hit the reload icon on the extension card. Changes to the
   popup show on reopen; changes to `background.js` need the reload.

To look at it before a release, `node scripts/preview.mjs`
opens a window of its own (Chrome for Testing, a throwaway profile) with this
folder freshly installed under the store's id, so Sign in with HProxy works
there; the store's key is read from the published package. `--dev` keeps the
development id (sign-in then answers 403). Closing the window deletes it all.

## Package for the Chrome Web Store

```powershell
pwsh ./build.ps1
```

Produces `dist/hproxy-extension-v<version>.zip` with `manifest.json` at the zip
root, containing only runtime assets. Upload it in the Chrome Web Store
developer console.

## Removed bandaid (2026-07-22)

(History: since 1.0 the extension does not call `/api/free-proxy/check` at all.
A pasted proxy is tested in the browser, background.js `pinFind`.)


`rules.json` used to rewrite the request `Origin` to `https://hproxy.com` so
the BYO "Test" call could pass `/api/free-proxy/check`'s origin check. The
backend now serves open CORS on that route (verified live against production:
preflight and POST both answer `access-control-allow-origin: *`), so the rule
file and the `declarativeNetRequestWithHostAccess` permission were deleted in
v0.2.1. One less permission in the install warning.
(Note: `<all_urls>` stays regardless — the proxy failover/auth listeners need it.)

**"Your HProxy plans": CORS is live, sign-in is not.** `/api/v1/plans` answers
the extension's preflight with `204` and `access-control-allow-origin: *`
(verified 2026-09-23; it was a 405 on 2026-07-22). What still blocks the
section is the sign-in route: `GET https://hproxy.com/extension/connect`
answers 404 because the backend does not mount that route yet. Until it does
(a backend auth change, not decided yet), the "Sign in with HProxy" button
opens a 404 page.

## Roadmap

- [x] One home with the rest of HProxy's software
- [x] Light-only popup, locked to the site's white Electric theme (v0.3.1)
- [x] The computer app's look, dark by default, white in Settings (1.0.6)
- [x] Kill switch (1.0.6)
- [x] Drop the Origin-rewrite bandaid (backend went CORS-open; removed in v0.2.1)
- [ ] ~~Website → extension bridge: one-click Connect from the free-proxy-list pages~~ (dropped with the free proxies, 1.1.0)
- [ ] CORS on `/api/v1/*` for extension origins ("My proxies" is blocked on this)
- [ ] Account login (OAuth) so "My proxies" uses the session instead of an API key
- [x] Per-site rules, moving to the next proxy by itself (1.0.6)
- [x] The first minute: welcome tab, first-start question, pages back by themselves, four exits tested at once, the removal question (1.0.7)
- [x] Free proxies out, a list pasted stays in the popup, Help and ideas in Settings (1.1.0)
- [x] Your own proxies the app's way: a list pasted, tested, named, kept as a paste; every proxy's options; sessions on one gateway kept apart (1.0.7)
- [x] Sessions of one gateway really switch: Chrome made to forget the login it keeps (1.0.7)
- [x] Options: shortcuts, New IP on your own proxies, change IP every N minutes, reconnect at start, Save data, "This site", Copy as URL, the rating ask (1.0.7)
- [ ] Per-tab proxy rules, WebRTC leak-protection toggle

## Marketing

The site's `/extension` page is a "Coming Soon" placeholder for now. A fuller
landing page waits for the account sign-in: it promises a "sign in once" flow,
which the popup gets with the planned OAuth work.
