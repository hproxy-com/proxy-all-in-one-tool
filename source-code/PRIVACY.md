# What leaves your machine

This is a tool for privacy-sensitive work, so this page is exact. Everything
below is in the code; nothing is inferred from a policy.

**There is no account, no telemetry, no analytics, no crash reporting and no
tracking inside the app.** The app contacts HProxy, and for fraud scores
FFraud and each service whose key you give it. Every one of them is in the table
below, and each can be switched off or pointed elsewhere. Three of them leave a
record on our side, and only when you use the feature that sends them: all
three are under "What our servers keep", with what they hold and for how long.

## Every server the app talks to

| When | Where | What is sent | Switch |
| --- | --- | --- | --- |
| Checking, "This computer" (the default, and always in the command-line tool) | Each proxy in your list, from your machine | The request the proxy has to relay: a probe to our judge. The proxy sees your address, as it would with any client. | Always on; it is the check |
| Checking, any mode | `hproxy.com/api/free-proxy/echo`, `echo.hproxy.com`, `hproxy.com/cdn-cgi/trace` (the judges) | A request THROUGH the proxy. The judge sees the proxy's address and the headers the proxy added, never your list. The certificate that comes back through an HTTPS tunnel is checked on your machine against the public root list; nothing is sent for that. | Settings, judge URLs |
| Checking, "Both" or "HProxy's servers" | `hproxy.com/api/free-proxy/check` | The proxies handed to our side, **credentials included**, because the checker needs the login to test the proxy. The proxies, their logins and your results are not stored server-side; a record of the request is (below, "What our servers keep"). | Settings, "This computer" |
| Location lookup | `hproxy.com/api/ip` | The IP addresses you check, in batches of 100. Not ports, not credentials, not results. | Settings, "Look up country, city and ISP" |
| Speed measurement (off by default) | `hproxy.com/api/free-proxy/speedtest` | A request THROUGH the proxy for a 64 KB payload. | Settings, "Measure download speed" |
| Connect, while connected | The server chosen under Settings, "Connect check": our judge by default, or Google, Cloudflare or any address you type | One request THROUGH the relay every twenty seconds: the round trip, and, from our judge or a Cloudflare trace page, the address you appear as. | Settings, "Connect check" |
| Connect, "Free proxy" | `hproxy.com/api/vpn/next`, `/api/vpn/report` | The country and protocol you asked for, the last exits you were given (so you get a different one), and a report when an exit stops answering. The report is kept (below, "What our servers keep"). | Only when you choose a free proxy |
| Fraud score, Connect on a phone (on by default) | `api.ffraud.com` (free, no key), and each service you ticked and gave a key: IPQualityScore, Scamalytics, proxycheck.io or AbuseIPDB | The address you appear as, once for each new exit, to every service ticked. Each key goes to its own service only. Nothing passes through HProxy, and nothing a service answers is kept past the session or sent anywhere. | Settings, "Fraud score" |
| Fraud score, Checker (only when you ask) | The same | The exit address of each working proxy you ask about ("Fraud scores", or "Look it up" on a row). | Nothing is sent until you ask |
| Updates, the download for Windows, macOS or Linux (AppImage) | `hproxy.com/downloads/desktop/` | At start and every six hours: one list, the same for everyone, and the installer when there is a newer version. Downloads are signed and verified before they are installed. | Nothing is sent about you |
| Version check, every copy | `hproxy.com/downloads/versions.json` | At start and every six hours: one list, the same for everyone. The request names this copy's version and where it came from, for example `hproxy-checker/0.2.4 (windows)`, and nothing else. It is how a copy from a store or a downloaded package learns of a fix, and how we count how many copies run each version (kept 30 days, with the address shortened: "What our servers keep"). | Always on: it is how a fix reaches every copy |
| Updates, a copy from the Microsoft Store or Google Play | The store | The store's own update check, at start, under the store's own policy. | The store's settings |
| Help, the support chat (only once you open it) | `chat.hproxy.com`, HProxy support | A connection that stays open while the app runs: which app this is, where this copy came from and its version (for example `hproxy-app://windows?store=website&v=0.3.9`), the token the chat gave this copy so your own conversation comes back, and what you write. Nothing about your proxies. | Do not open Help |

To send **nothing at all**: keep checking on "This computer" ("This device" on
a phone), switch the location lookup off, do not use Connect, do not ask for
fraud scores, and do not open Help. Checking then works exactly the same, with
the location columns blank.

## What our servers keep

Everything in the table above is answered and forgotten, with three exceptions.
The location lookup keeps its answers in memory for a while, by the address
looked up, never by who asked; the judges keep nothing. These three leave a
row in our database:

| What | What the row holds | How long |
| --- | --- | --- |
| A check run on our servers ("Both" or "HProxy's servers") | The IP address the request came from, the app's user agent, how many proxies were sent and how long the check took. Never the proxies, their logins or the results. | 30 days, then deleted automatically |
| A report that a free exit stopped answering (Connect, "Free proxy") | The exit: its address, port and protocol, whether it answered and how fast. With it, the IP address the report came from, the country Cloudflare gives for that address, and the app's user agent. | No deletion date is set yet |
| A conversation with support (Help) | What you write and what support answers; where the chat was opened from (the app, where this copy came from, its version); the IP address the app first and last connected from, and the name the app gives its connection (`HProxy Windows`, `HProxy Android`). Never your proxies. | Kept so support can read the conversation back; no deletion date is set yet |

FFraud's free lookup (`api.ffraud.com/public/ip/`) counts how often each
looked-up address is asked about, never who asked; the address you ask from
is used only in memory, to limit how fast one address may ask. A service whose
key you gave keeps what its own policy says.

The update files are served without any record of who asked. The version
check (`hproxy.com/downloads/versions.json`) is logged, so we can count how
many copies run each version: the time, the network it came from, the request,
the answer's status, and the app's own line (`hproxy-checker/0.2.4 (windows)`).
The network is the address with its end cut off, the same shortening Google
Analytics uses (an IPv4 address loses its last part, 203.0.113.7 becomes
203.0.113.0; an IPv6 address keeps only its first three groups). The whole
address is never written. The log is kept 30 days, then deleted
(hproxy.com's server configuration, 2026-09-27).

(Checked against the code of hproxy.com and api.ffraud.com on 2026-09-24, and
of the support chat on 2026-10-18.)

## The command-line tool and its MCP server

`hproxy` never uses our checking servers: every check runs on the machine it
runs on. What it sends, and when:

| Command | Where | What is sent |
| --- | --- | --- |
| `hproxy check` | The proxies and the judges above | The same as the app's "This computer" mode. Nothing else. |
| `hproxy check --geo` | `hproxy.com/api/ip` | The exit address of each working proxy, in batches. Not ports, not credentials, not results. |
| `hproxy list` | `hproxy.com/api/proxy-list` | The filters you gave (country, protocol, grade, how many). |
| `hproxy ip` | `hproxy.com/api/ip` | The addresses you asked about. |
| `hproxy connect`, `hproxy free` | As Connect in the app | As above. |
| `hproxy mcp`, `proxy_check` | The proxies, the judges, and `hproxy.com/api/ip` | Exit addresses for their locations, unless the call says `geo: false`. |
| `hproxy mcp`, `proxy_list`, `ip_lookup` | `hproxy.com/api/proxy-list`, `hproxy.com/api/ip` | As `hproxy list` and `hproxy ip`. |
| `hproxy mcp`, `proxy_connect` | As Connect in the app | As above; a probe through the new connection to our judge, to report the exit. |
| Any command run at a terminal, once a day | `hproxy.com/downloads/versions.json` | `hproxy/0.2.4 (cli)`: the version and nothing else, to say in one line when a newer one is out. Never in a pipe, with `--json` or `--fields`, or for the MCP server; `HPROXY_NO_UPDATE_CHECK=1` turns it off. |

The MCP server puts no secret into the assistant's conversation that the
assistant did not send itself: a proxy taken from its environment
(`HPROXY_PROXY`, `HPROXY_PROXY_FILE`) or from a file comes back with its password
masked, and the lines of a file are counted, never quoted.

## What never leaves

- Your results. Not uploaded, not saved server-side, in any mode.
- Your saved proxies. They live in the app's own storage on your computer or
  phone, with their passwords, the way a proxy list in a text file on your
  desktop would. On a computer, anyone who can read your files can read them;
  on a phone, only the app can. The Android app is left out of the phone's
  backups and of the move to a new phone, so they do not travel that way
  either.
- What you copied. While the computer app waits for your proxies (none saved yet,
  or "Add proxies" open with nothing in its box), it looks at the clipboard when
  you come back to its window, so a list you copied is in the box already. That
  happens on your computer alone: a text that holds no proxy is dropped at once,
  a list is saved only when you press Add, and nothing is sent to a proxy in it
  before you do. On a Mac, and everywhere else in the app, the clipboard is read
  only when you press Paste.
- Your settings, your run history, the per-network insights.
- Your API keys for fraud scores. They stay in the app's storage on your
  computer or phone, and each one goes only to its own service, with the
  lookup.
- Logs. The app writes a rotating log file in the operating system's log
  directory for bug reports. Proxy lines are never logged; addresses appear
  without their passwords.

## The relay

Connect runs a proxy on `127.0.0.1` with no password and forwards through the
proxy you chose, with the login attached. Only this machine can reach it: the
relay refuses to listen on any other address unless the command-line tool is
told to with `--allow-lan`, and the app never asks for that. The system proxy
setting, when you let the app set it, is put back exactly as found when you
disconnect, when the app exits any way at all, and on the next start after a
crash.

## The file that says a connection is running

A connection started with `--background`, and one an assistant opens through
`hproxy mcp`, writes a small file named after its own process in
`%LOCALAPPDATA%\hproxy\connections` (macOS: `~/Library/Application
Support/hproxy/connections`, elsewhere `$XDG_STATE_HOME/hproxy/connections` or
`~/.local/state/hproxy/connections`). It holds the local address, the source,
the masked upstream, the process number and when it started. **No password, no
list, no results.** It exists so `hproxy status` can show what is running on
this machine and `hproxy stop` can end it without killing processes, and it is
removed when the connection ends. Nothing in it is sent anywhere.

## The browser extension

The Chrome extension (`chrome-extension/`) sets Chrome's proxy to the one you
choose. It works without an account and has **no analytics and no tracking**.
Signing in with HProxy is optional (since 1.2.0), and a proxy's login reaches us
only if you switch on the copy of your list in your account, below. Two things
about the extension itself can reach us, both in the table below: a crash report
when it breaks (since 1.0.9, on until you switch it off in Settings), and a few
counts a day, only if you switch them on.

| When | Where | What is sent | Switch |
| --- | --- | --- | --- |
| Before a connection, while nothing is connected | `hproxy.com/api/free-proxy/echo`, `echo.hproxy.com` | A plain request, so the extension learns the address your browser has without a proxy. It is kept for this browser session only, to tell whether traffic really goes through the proxy. | Only when you connect |
| Testing a proxy | `probe.hproxy.com/api/free-proxy/echo`, THROUGH that proxy (and `probe2` to `probe4.hproxy.com`, the same echo, when a list of yours is tested up to four at once: on the "Your proxies" page since 1.0.7, and pasted in the popup since 1.1.0) | One request per try. Our side sees the proxy's address, never your list or a login: a proxy's login goes only to that proxy. Your own proxy is tested in your browser, so a proxy locked to your address passes. (Until version 1.0 the line of a proxy you pasted, login included, was sent to our checker to learn its protocols; that call is gone.) | Only when you connect |
| The checks under "This connection", after you connect | The judges above, THROUGH the proxy; `hproxy.com/api/ip/` | Requests through the proxy, so the judges see the proxy's address and the headers it adds; and the exit's address, to show its country and network. | Only while connected |
| Updates | The Chrome Web Store | Chrome's own update check for its extensions; the extension asks Chrome to look at the browser's start. It sends us nothing for it. | Chrome's settings |
| Removing the extension (since 1.0.7) | `hproxy.com/extension/removed`, opened by Chrome | Chrome opens this page of our website when you remove the extension; its address carries the extension's version and nothing else. It asks why in one click. Answering is up to you, and the page and the answer are counted like any page of the website (GoatCounter: no cookies, no personal data). Until that page exists, the extension looks whether it does, twice a day at most, with a plain request that carries nothing about you, and points Chrome at it only once it answers; from then on it never asks again. | Chrome opens it on removal |
| Rating it (since 1.0.7) | The Chrome Web Store's page of the extension, opened in a tab | Only when you press "Rate it" under "Is HProxy useful to you?". The extension sends nothing for it; the question shows after a week and three days on which a connection worked, twice at most, and nothing is ever given in return. | Your click |
| Help and ideas (since 1.1.0) | The chat on `hproxy.com/contact`, opened in a tab | Only when you press "Open the chat" in Settings. The extension sends nothing for it; what you write in the chat is a conversation with our support, as on any page of the website. | Your click |
| Signing in with HProxy (since 1.2.0, optional) | `hproxy.com/extension/connect`, in Chrome's own sign-in window | Only when you press "Sign in with HProxy" on the "Your proxies" page: the HProxy sign-in, as on the website. It answers with a key for this extension, which can read your plans and make proxy lines from them and cannot buy anything. The key comes back in the part of the address no server sees and is kept in this browser only; our side keeps it as an API key of your account named "Browser extension". Signing in again replaces it; signing out forgets it in this browser. | Your click |
| Your HProxy plans, while signed in (since 1.2.0) | `hproxy.com/api/v1/plans`, a plan's country and city lists, and `/generate` | The key, to list your plans and what they have left. When you connect a plan or press New IP on one: the plan, the country and city you chose, and rotating or the sticky length. Our side makes the proxy line, as the website's dashboard does, and your plan's traffic is counted as usual. | Only while signed in |
| The copy of your list in your account, **only if you switch it on** (since 1.2.0) | `hproxy.com/api/v1/extension/library` | Your saved proxies, **logins included**, with what you wrote about them (name, last day, note) and their country and protocol, never their test results: once when you switch it on, then a few seconds after a change. Our server keeps one copy per account, encrypted (AES-256-GCM), up to 1,000 proxies. "Bring my account's list here" reads it back into a browser where you sign in, and only adds. Switching it off deletes it from our server; signing out leaves it there for your next sign-in. | "Your proxies", Account, "Keep a copy of my proxies in my account" (off) |
| When it breaks (since 1.0.9) | `hproxy.com/v1/app/crash` | A crash report: which part broke (the background, the popup, the "Your proxies" page or the welcome tab), the error's name and words with every address, login and port taken out, the lines of the extension's own files where it happened, the version, the system, and whether this copy came from the Chrome Web Store. No number for this copy, no site, nothing you typed. One report per kind of crash a day, ten a day at most. Our server checks and scrubs each report again and keeps it with our other error reports for 120 days, without your IP address. | Settings, "Send crash reports" (on) |
| Usage counts, once a day, **only if you switch them on** | `hproxy.com/v1/app/usage` | One report about the day before: a random number this copy makes when you switch them on (tied to no account and no person), the version, the system, and counts: how often the popup opened, how many connections worked and why the others failed, how many proxies you keep (as a size group: 0, 1, 2-10, 11-100, 101-1000, over 1000), how many free proxies you used (always 0 since 1.1.0), and which features. Never a proxy, a login, an address, a site or anything you type. Kept 13 months, without your IP address; Settings shows the last report exactly as it went, and switching off deletes the number and every count. | Settings, "Send usage counts once a day" (off) |

**On your computer, in the browser:** your saved proxies with their logins
(Chrome's local extension storage, which Chrome does not sync), up to 1,000,
each with what you wrote about it (a name, a last day, a note), when it was
added, and how its last test went (when, how fast, where it came out, or why it
failed); a file of proxies you choose is read in the browser and goes nowhere
else. Export (since 1.0.8) writes your saved proxies, logins included, to a
file you save where you choose, so the list survives removing the extension;
it is made in the browser and sent nowhere. The connection in use, and the last place you connected to. Until Chrome
restarts, the extension also remembers which login it last gave each proxy
address, and since when (Chrome keeps sending that login to the address by
itself). When you switch to another login at the same address, the extension
makes Chrome forget the kept one for that address only, from that time on
(the `browsingData` permission). Chrome removes that proxy site's cookies set
since then along with it, so the extension reads that site's cookies just
before and puts back exactly the ones Chrome removed (the `cookies`
permission). It reads no other cookies, and none of it leaves the browser.
Uninstalling the extension deletes all of it. Until 1.0.9 your favorite
countries and which tab opened first were synced by Chrome to your other
browsers when you use Chrome sync (country codes and a tab name); 1.1.0 keeps
nothing in Chrome sync and removes those keys once.

**Free proxies, until 1.0.9:** the extension also offered free public proxies
by country. Opening the popup asked `hproxy.com/api/vpn/countries` for the
countries, connecting asked `/api/vpn/pool` for exits, and an exit that stopped
answering was reported to `/api/vpn/report`. Since 1.1.0 the extension connects
only the proxies you add, calls none of these, and a copy that was on a free
exit when it updated goes back to your own address once.

**While connected** the extension locks WebRTC to the proxy, so a page cannot
reach around it and learn your real address; it is released when you
disconnect.

**Since 1.0.7, also only in the browser:** while the popup is open and a
proxy is connected, it reads the address of the tab in front, to say whether
that site uses the proxy ("This site"); it keeps nothing of it. The settings
for changing the IP every few minutes, reconnecting when Chrome starts and
Save data (a rule in Chrome that stops pictures and videos while you are on
your own proxy, the `declarativeNetRequestWithHostAccess` permission), and
for the rating question, the day it was installed, how many days a
connection worked, and your answer. The keyboard shortcuts are Chrome's own
setting.

**Since 1.2.0, your rules stay in the browser too:** which site goes which way
(the site as you wrote it, and the saved proxy it goes through or none). They
are read only by the extension, to write Chrome's proxy setting, and sent
nowhere. Also in the browser since 1.2.0: the key of your HProxy sign-in, the
plan, places and session you chose last on the plans card, your plans' country
and city lists (until Chrome closes), and whether the copy in your account is
on and when it last went up. The log on the "Your proxies" page lists the
pages loaded while that page is open and the way each went; it lives in that
page only, is never stored, and is gone when you close it (the `webRequest`
permission the extension already holds).

## Free proxies

In the app and the command-line tool (the browser extension dropped them in
1.1.0, above). The free exits are public proxies run by strangers. They are fine for seeing a
site from another country and wrong for anything with a login. Every exit is
proven to relay before you get it, and a dead one is swapped for a fresh one on
its own. Traffic through them is visible to whoever runs them, as with any
public proxy.

## The code

All of it is in this repository, MIT licensed. The engine (`proxy-engine/hproxy-probe`),
the relay (`proxy-engine/hproxy-relay`) and the system glue (`proxy-engine/hproxy-system`) are
ordinary Rust crates you can read and build yourself; the desktop app and the
command-line tool are thin layers on them.
