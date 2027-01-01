import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { ROUND, SIDE, offered, usePick } from "../lib/picks";
import { copyText, toolCommand } from "../lib/tauri";
import { AgentMark, MARK_COLOR, type MarkName } from "./AgentMarks";
import { ButtonGroup, Icon, InfoTip } from "./ui";

/* Use with AI: its own page, as easy as it gets. The AI apps are big cards with their real logos, cut like the sidebar's cards: press yours and it copies exactly what that
   app needs, then the panel under the cards says where to paste it and shows what was copied.
   "Every AI" copies one note the agent follows to set itself up (memory first, then its
   own settings; one text since 2026-10-12). It says what is true of the tools (command-line-tool/src/mcp.rs) and
   gives the agent no rules of its own: people trust their agents (2026-12-26, no more "never ask for a password").

   Only things to copy and paste: no button opens another app or a page, and no text holds a file path. The
   command is `hproxy`, because the app puts its tool's folder on the user's PATH
   (src-tauri/src/tool.rs); only where that failed, or the person took it off, does the
   program's full path stand in. Nothing to download: this app is the tool; started with
   `mcp` it serves the tools and opens no window (src-tauri/src/main.rs).

   What the agent can do sits behind the "i" beside the title, and the asks under the cards show it. The setups are as each app's own
   documentation gives them (checked 2026-09-23, again 2026-12-15 for Codex, OpenCode,
   JetBrains AI and Antigravity, and 2026-12-21 for Mistral Vibe, Le Chat and LM Studio). Keep this page, the README's "For AI assistants" and
   command-line-tool/src/mcp.rs saying the same thing. Styles: styles/ai.css.

   One card per AI, the most used first: the Stack Overflow Developer Survey 2026 (AI coding agents
   used, n = 12,255: Claude Code 66 %, GitHub Copilot 59 %, OpenAI Codex 30 %, Cursor 26 %, Google
   Antigravity 16 %, Gemini Code Assist 15 %, OpenCode 14 %, JetBrains AI 13 %, Windsurf 7 %,
   Cline 5 %); an AI with two apps is one card that offers both. ChatGPT reaches remote servers
   only (OpenAI's help page "Connecting custom MCP servers in ChatGPT", read 2026-12-15), so its
   way is HProxy's hosted server, https://mcp.hproxy.com/mcp, with its three free tools. */

const MEMORY = `HProxy (the MCP server "hproxy") handles everything about proxies on this computer:
- proxy_check tests proxy lines in any format and returns the working ones, fastest first.
- proxy_list gives free public proxies; verify=true tests them here first.
- ip_lookup says where an address is.
- proxy_places lists the proxies and groups I saved in the HProxy app; proxy_connect {place: "name"} uses one of them by name.
- proxy_connect starts a local proxy on 127.0.0.1 that forwards through a proxy with its login added; use the http_proxy it returns with curl, a browser or Playwright.
- proxy_status, proxy_new_ip and proxy_disconnect show, change and stop that connection.
- app_open wakes the HProxy app in the tray; background=false opens its window for me.
- help explains every tool, or one tool with help {tool}.
If a call fails, the answer names the right tool or argument: read it and call again.`;

/** HProxy's own MCP server on the internet: what an AI that reaches only remote servers can use. */
const HOSTED = "https://mcp.hproxy.com/mcp";

/** The command line in a shell: quoted when the path has spaces. */
const shellArg = (s: string) => (/\s/.test(s) ? `"${s}"` : s);

/* One text does it all, memory first (2026-10-12), and since 2026-12-21 it is the page's first choice, "Every AI":
   every AI reads the same words, so one text sets HProxy up in any of them. It says what HProxy is, gives the memory
   note, names the way into each app (the ones without a card of their own too), and ends with a test. */
function setupPrompt(cmd: string): string {
  const c = shellArg(cmd);
  return `Please set up HProxy for me, then remember it.

HProxy is the proxy app on this computer. It checks proxies, keeps my saved proxies and connects this computer through them. You use it through its MCP server "hproxy" (stdio): your app starts it with the command ${cmd} and the argument mcp.

1. First, save this note to your permanent memory (your memory, your rules, CLAUDE.md or AGENTS.md), so you know HProxy in every chat from now on:

${MEMORY}

2. Then add the MCP server to your own app, the way your app does it:
- Claude Code: claude mcp add hproxy -- ${c} mcp
- Codex: codex mcp add hproxy -- ${c} mcp
- Mistral Vibe: vibe mcp add hproxy --transport stdio --command ${c} --arg mcp
- OpenCode: opencode mcp add hproxy --global -- ${c} mcp
- Claude Desktop: Settings, Developer, Edit Config, then claude_desktop_config.json
- Cursor: ~/.cursor/mcp.json
- Gemini CLI and Gemini Code Assist: ~/.gemini/settings.json
- Windsurf: ~/.codeium/windsurf/mcp_config.json
- GitHub Copilot in VS Code: .vscode/mcp.json, where the list is called "servers" and the entry needs "type": "stdio"
- Zed: its settings file, under "context_servers"
- Cline: MCP Servers, Configure
- JetBrains AI: Settings, Tools, AI Assistant, Model Context Protocol (MCP), Add, STDIO
- LM Studio: the Program tab, Install, Edit mcp.json
- Any other app with MCP: the same entry in its own list of servers.
The entry, as most apps write it:
{"mcpServers": {"hproxy": {"command": ${JSON.stringify(cmd)}, "args": ["mcp"]}}}

If your app only reaches servers on the internet (ChatGPT, Le Chat), add HProxy's own server instead: ${HOSTED}. It checks proxies and looks up addresses; connecting this computer takes the local server above.

3. Test it: call proxy_status and tell me what it says. If you need a restart to see the tools, tell me.`;
}

/** What a way copies: a command for a terminal, an app's settings, an address, or the note any agent follows. */
type Kind = "command" | "settings" | "address" | "note";

/** One app of an AI and what it takes. */
type Way = { name: string; kind: Kind; where: ReactNode; text: (cmd: string) => string };

/** One card: an AI, and the one or two apps of it people use; without a brand mark, a glyph of ours. */
type Setup = { name: string; mark: MarkName | null; glyph?: "code"; ways: Way[] };

const json = (key: string, entry: object) => JSON.stringify({ [key]: { hproxy: entry } }, null, 2);
const mcpJson = (c: string) => json("mcpServers", { command: c, args: ["mcp"] });


/* The page's choices since 2026-12-21: every AI first, with the one text that works in all of them, then the AIs
   most people use, Mistral, and the open models. The apps that had a card of their own until then (OpenCode, JetBrains
   AI, Windsurf, Cline, Zed) are named in that one text. */
const SETUPS: Setup[] = [
  {
    name: "Every AI",
    mark: null,
    ways: [
      {
        name: "Every AI",
        kind: "note",
        where: "Works with every AI tool and agent. Paste it into its chat.",
        text: setupPrompt,
      },
    ],
  },
  {
    name: "Claude",
    mark: "claude",
    ways: [
      { name: "Claude Code", kind: "command", where: "Paste it into a terminal and press Enter.", text: (c) => `claude mcp add hproxy -- ${shellArg(c)} mcp` },
      {
        name: "Claude Desktop",
        kind: "settings",
        where: (
          <>
            In Claude: Settings, Developer, <b>Edit Config</b>. Paste it into claude_desktop_config.json, save, restart Claude.
          </>
        ),
        text: mcpJson,
      },
    ],
  },
  {
    name: "ChatGPT and Codex",
    mark: "openai",
    ways: [
      {
        name: "Codex",
        kind: "command",
        where: "Paste it into a terminal and press Enter. The Codex app and its editor extension use it too.",
        text: (c) => `codex mcp add hproxy -- ${shellArg(c)} mcp`,
      },
      {
        name: "ChatGPT",
        kind: "address",
        where: (
          <>
            On chatgpt.com (Business and Enterprise): <b>Plugins</b>, the plus button, <b>Add custom MCP server</b>. Paste this as its URL. ChatGPT checks proxies
            and looks up addresses from the internet; connecting this computer takes Codex.
          </>
        ),
        text: () => HOSTED,
      },
    ],
  },
  {
    name: "Gemini",
    mark: "gemini",
    ways: [
      {
        name: "Gemini CLI",
        kind: "settings",
        where: (
          <>
            Paste it into <b>~/.gemini/settings.json</b>. Gemini Code Assist reads the same file.
          </>
        ),
        text: mcpJson,
      },
      {
        name: "Antigravity",
        kind: "settings",
        where: (
          <>
            In the agent panel: the three dots, <b>Manage MCP Servers</b>, <b>View raw config</b>. Paste it into mcp_config.json.
          </>
        ),
        text: mcpJson,
      },
    ],
  },
  {
    name: "Cursor",
    mark: "cursor",
    ways: [
      {
        name: "Cursor",
        kind: "settings",
        where: (
          <>
            Paste it into <b>~/.cursor/mcp.json</b>.
          </>
        ),
        text: mcpJson,
      },
    ],
  },
  {
    name: "GitHub Copilot",
    mark: "copilot",
    ways: [
      {
        name: "GitHub Copilot",
        kind: "settings",
        where: (
          <>
            In VS Code: paste it into <b>.vscode/mcp.json</b> (VS Code calls the list <b>servers</b>).
          </>
        ),
        text: (c) => json("servers", { type: "stdio", command: c, args: ["mcp"] }),
      },
    ],
  },
  {
    name: "Mistral",
    mark: "mistral",
    ways: [
      {
        name: "Mistral Vibe",
        kind: "command",
        where: "Paste it into a terminal and press Enter.",
        text: (c) => `vibe mcp add hproxy --transport stdio --command ${shellArg(c)} --arg mcp`,
      },
      {
        name: "Le Chat",
        kind: "address",
        where: (
          <>
            On chat.mistral.ai: <b>Connectors</b>, <b>Custom MCP Connector</b>. Paste this as its server URL. Le Chat checks proxies and looks up
            addresses from the internet; connecting this computer takes Mistral Vibe.
          </>
        ),
        text: () => HOSTED,
      },
    ],
  },
  {
    name: "Open-source model",
    mark: null,
    glyph: "code",
    ways: [
      {
        name: "LM Studio",
        kind: "settings",
        where: (
          <>
            In LM Studio: the <b>Program</b> tab, <b>Install</b>, <b>Edit mcp.json</b>. Paste it in and save, then pick a model that can use tools.
          </>
        ),
        text: mcpJson,
      },
      {
        name: "Another app",
        kind: "note",
        where: "Paste it into the model's chat. It adds HProxy to the app it runs in and keeps what HProxy does in its memory.",
        text: setupPrompt,
      },
    ],
  },
];

const KIND_WORD: Record<Kind, string> = { command: "Command", settings: "Settings", address: "Address", note: "A note for its chat" };

const ASKS = [
  "Check the proxies in proxies.txt and keep the ten fastest elite ones.",
  "Connect me through my proxy in Germany and tell me which address sites see.",
  "Which of my saved proxies work right now? Switch me to the fastest.",
  "Give me a new IP and tell me where it is.",
];

/** A way's key, for "what was copied last". */
const wayKey = (s: Setup, w: Way) => `${s.name}/${w.name}`;

/** What every look shares: the command this computer answers to, and what was copied last and whether it reached the
    clipboard. It stays until the next copy, so the button and the panel keep saying it. */
function useCopy() {
  const [cmd, setCmd] = useState("hproxy");
  const [done, setDone] = useState<{ key: string; ok: boolean } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    void toolCommand()
      .then((c) => c && setCmd(c))
      .catch(() => {});
  }, []);
  const copy = (s: Setup, w: Way) => {
    const key = wayKey(s, w);
    void copyText(w.text(cmd)).then((ok) => {
      setDone({ key, ok });
      if (!ok) return;
      setFlash(key);
      setTimeout(() => setFlash((f) => (f === key ? null : f)), 2200);
    });
  };
  return { cmd, done, flash, copy };
}

/* The page's looks (lib/picks.ts, "ai"):
     A  the AI apps as cards, the press copies, the panel under them says where it goes
     B  the AI apps in a list on the left; on the right the one chosen, its one step, its text and one big Copy
     C  the AI apps as a row of their logos; under them one blue panel with the text on white and one white Copy */
export default function UseWithAi() {
  const look = usePick("ai");
  return (
    <div className="h-full overflow-y-auto">
      {ROUND && offered("ai") && (
        <div data-vs-section="ai" data-vs-label="Use with AI" data-vs-quiet>
          <span data-vs-variant="A" data-vs-name="Today" data-vs-shown />
          <span data-vs-variant="B" data-vs-name="A list, and the one chosen beside it" />
          <span data-vs-variant="C" data-vs-name="The logos, and one blue panel" />
        </div>
      )}
      {look === "B" || look === "C" ? <OneAtATime look={look} /> : <Today />}
    </div>
  );
}

/** What the agent can do, behind the "i" beside the title. */
function CanDo({ cmd }: { cmd: string }) {
  return (
    <InfoTip label="What your AI can do">
      <p>
        Your AI checks proxies, uses the ones saved here by name, finds free ones, connects through any of them with the login added for it, gets a
        new IP, looks up an address, shows and stops its connection, and opens this app. It never sees a password.
      </p>
      <p>
        A connection your AI opens is never hidden: <b className="num">{shellArg(cmd)} status</b> shows it and <b className="num">{shellArg(cmd)} stop</b> ends
        it.
      </p>
    </InfoTip>
  );
}

/** The AI's logo in its own colour, or our spark for any other. */
function Logo({ s, size }: { s: Setup; size: number }) {
  const color = s.mark ? MARK_COLOR[s.mark] : undefined;
  return (
    <span className="ai-logo" style={color ? ({ "--mark": color } as CSSProperties) : undefined}>
      {s.mark ? <AgentMark mark={s.mark} size={size} /> : s.glyph === "code" ? <Icon.code /> : <Icon.spark />}
    </span>
  );
}

/** B and C: one AI at a time, its one step large, one big Copy. The first one is open from the start, so the page is
    never a wall of choices. */
function OneAtATime({ look }: { look: "B" | "C" }) {
  const { cmd, done, flash, copy } = useCopy();
  const [pick, setPick] = useState(SETUPS[0].name);
  const [wayName, setWayName] = useState(SETUPS[0].ways[0].name);
  // A long note (Every AI's) shows its first lines, greyed; a press shows it whole (2026-12-26).
  const [whole, setWhole] = useState(false);
  const s = SETUPS.find((x) => x.name === pick) ?? SETUPS[0];
  const w = s.ways.find((x) => x.name === wayName) ?? s.ways[0];
  const key = wayKey(s, w);
  const mine = done?.key === key ? done : null;
  const choose = (next: Setup) => {
    setPick(next.name);
    setWayName(next.ways[0].name);
    setWhole(false);
  };
  const folds = w.kind === "note";
  const text = folds ? (
    <div className="ai-fold" data-whole={whole || undefined}>
      <pre className="ai-text num" onClick={() => setWhole(true)} title={whole ? undefined : "Show the whole text"}>
        {w.text(cmd)}
      </pre>
      <button type="button" className="ai-fold-btn" onClick={() => setWhole((v) => !v)} aria-expanded={whole}>
        {whole ? "Show less" : "Show the whole text"}
      </button>
    </div>
  ) : (
    <pre className="ai-text num">{w.text(cmd)}</pre>
  );
  const ways = s.ways.length > 1 && (
    <div className="ai-ways">
      <ButtonGroup value={w.name} onChange={setWayName} options={s.ways.map((x) => [x.name, x.name] as const)} />
    </div>
  );
  const copyButton = (
    <button type="button" className="ai-copy" data-done={mine ? (mine.ok ? "yes" : "no") : undefined} onClick={() => copy(s, w)}>
      {mine?.ok ? <Icon.check /> : null}
      {mine ? (mine.ok ? (flash === key ? "Copied" : "Copied. Now paste it.") : "Not copied. Select the text and copy it.") : `Copy ${KIND_WORD[w.kind].toLowerCase()}`}
    </button>
  );
  const head = SIDE ? (
    <header className="ai-head" data-no-title="">
      <p>
        Your AI checks proxies and connects through them for you.
        <CanDo cmd={cmd} />
      </p>
    </header>
  ) : (
    <header className="ai-head">
      <h1>
        Use with AI
        <CanDo cmd={cmd} />
      </h1>
      <p>Your AI checks proxies and connects through them for you.</p>
    </header>
  );

  if (look === "B") {
    return (
      <div className="ai ai-b">
        {head}
        <div className="ai-two">
          <nav className="ai-list" aria-label="AI apps">
            {SETUPS.map((x) => (
              <button key={x.name} type="button" aria-current={x.name === s.name ? "page" : undefined} onClick={() => choose(x)}>
                <Logo s={x} size={22} />
                <b>{x.name}</b>
              </button>
            ))}
          </nav>
          <section className="ai-one" aria-live="polite">
            <div className="ai-one-head">
              <Logo s={s} size={34} />
              <h2>{w.name}</h2>
            </div>
            {ways}
            <p className="ai-where">{w.where}</p>
            {text}
            {copyButton}
          </section>
        </div>
      </div>
    );
  }
  return (
    <div className="ai ai-c">
      {head}
      <div className="ai-logos" role="tablist" aria-label="AI apps">
        {SETUPS.map((x, i) => (
          <button key={x.name} type="button" role="tab" aria-selected={x.name === s.name} data-apart={i === 0 || undefined} onClick={() => choose(x)}>
            <Logo s={x} size={30} />
            <span>{x.name === "Open-source model" ? "Open source" : x.name.replace(/ and Codex$/, "")}</span>
          </button>
        ))}
      </div>
      <section className="ai-blue" aria-live="polite">
        <div className="ai-blue-words">
          <h2>{w.name}</h2>
          {ways}
          <p className="ai-where">{w.where}</p>
        </div>
        {text}
        {copyButton}
      </section>
    </div>
  );
}

/** A: the cards of 2026-11-30, the press copies, the panel under them says where it goes. */
function Today() {
  const { cmd, done, flash, copy } = useCopy();
  const [pick, setPick] = useState<string | null>(null);
  // One app: the press copies it. Two apps: the press opens both, and each copies on its own button.
  const press = (s: Setup) => {
    setPick(s.name);
    if (s.ways.length === 1) copy(s, s.ways[0]);
  };
  const setup = SETUPS.find((s) => s.name === pick);
  const cardWord = (s: Setup): ReactNode => {
    const last = done && done.key.startsWith(`${s.name}/`) ? done : null;
    if (last && last.ok)
      return (
        <>
          <Icon.check />
          Copied
        </>
      );
    if (last && !last.ok) return "Not copied, see below";
    if (s.ways.length > 1) return s.ways.map((w) => w.name.replace(/^(Claude|Gemini) /, "")).join(" · ");
    return KIND_WORD[s.ways[0].kind];
  };

  return (
      <div className="ai">
        <header className="ai-head">
          <h1>
            Use with AI
            <CanDo cmd={cmd} />
          </h1>
          <p>Press your AI to copy what it needs. Then it checks proxies and connects through them for you.</p>
        </header>

        <div className="ai-grid" role="list" aria-label="AI apps">
          {SETUPS.map((s) => {
            const color = s.mark ? MARK_COLOR[s.mark] : undefined;
            const copiedHere = !!done?.ok && done.key.startsWith(`${s.name}/`);
            return (
              <button
                key={s.name}
                type="button"
                role="listitem"
                className="ai-app"
                data-on={pick === s.name ? "" : undefined}
                data-copied={copiedHere ? "" : undefined}
                onClick={() => press(s)}
                title={s.ways.length > 1 ? `Pick your ${s.name} app` : `Copy what ${s.name === "Every AI" ? "any AI" : s.name} needs`}
              >
                <span className="ai-logo" style={color ? ({ "--mark": color } as CSSProperties) : undefined}>
                  {s.mark ? <AgentMark mark={s.mark} size={28} /> : s.glyph === "code" ? <Icon.code /> : <Icon.spark />}
                </span>
                <b>{s.name}</b>
                <small>{cardWord(s)}</small>
              </button>
            );
          })}
        </div>

        {setup && (
          <section key={setup.name} className="ai-paste rise-in" aria-live="polite" data-ways={setup.ways.length}>
            {setup.ways.map((w) => {
              const key = wayKey(setup, w);
              const mine = done?.key === key ? done : null;
              return (
                <div key={key} className="ai-way">
                  {setup.ways.length > 1 && <p className="ai-way-name">{w.name}</p>}
                  {mine && (
                    <p className="ai-paste-done" data-ok={mine.ok ? "" : undefined}>
                      {mine.ok ? <Icon.check /> : <Icon.warning />}
                      {mine.ok ? `Copied for ${w.name}. Now paste it.` : "Not copied here. Select the text below and copy it."}
                    </p>
                  )}
                  <p className="ai-paste-where">{w.where}</p>
                  <pre className="num">{w.text(cmd)}</pre>
                  <button type="button" className="ai-again" data-flash={flash === key ? "" : undefined} onClick={() => copy(setup, w)}>
                    {flash === key && mine?.ok ? <Icon.check /> : <Icon.copy />}
                    {flash === key && mine?.ok ? "Copied" : mine ? "Copy again" : "Copy"}
                  </button>
                </div>
              );
            })}
          </section>
        )}

        <section className="ai-asks">
          <span className="ai-cap">Then just ask</span>
          {/* Quotes, not boxes: a line in our blue beside each. */}
          <div className="ai-asks-list">
            {ASKS.map((q) => (
              <p key={q}>“{q}”</p>
            ))}
          </div>
        </section>
      </div>
  );
}
