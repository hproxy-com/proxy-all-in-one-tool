import { Children, Fragment, isValidElement, useEffect, useLayoutEffect, useRef, useState, type JSX, type ReactElement, type ReactNode } from "react";
import { askSignIn } from "./account/SignInAsk";
import {
  GENTLE_CONCURRENCY_CEILING,
  MAX_CONCURRENCY,
  MAX_WAIT_SECONDS,
  PROBE_PRESETS,
  newSharePassword,
  waitWords,
  type Protocols,
  type RouteMode,
  type Settings as SettingsType,
} from "../lib/settings";
import { FRAUD_SERVICES, fraudServicesOf, missingKey, testFraudService, type FraudKeys, type FraudService } from "../lib/fraud";
import {
  installChannel,
  isMobile,
  isStoreInstall,
  openExternal,
  setStartsWithComputer,
  startsWithComputer,
  thisDevice,
  zoneStatus,
  type Channel,
  type ZoneStatus,
} from "../lib/tauri";
import { DATE_TIME_SETTINGS } from "../lib/leaks";
import {
  checkForUpdate,
  currentVersion,
  GOOGLE_PLAY_URL,
  lastCheckedAt,
  MICROSOFT_STORE_URL,
  openManualDownload,
  openStorePage,
} from "../lib/updater";
import { firstSentence } from "../lib/sentence";
import { onSectionAsk, takeSectionAsk, type SectionAsk } from "../lib/settingsNav";
import { account, useAccount, ACCOUNT_LIVE } from "../lib/account";
import { updatesItself } from "../lib/versions";
import { slideIn } from "../lib/motion";
import { ROUND, SIDE, offered, usePick } from "../lib/picks";
import { USAGE_HOLDS, USAGE_NEVER, usageAnswer, usageGet, type UsageView } from "../lib/usage";
import BackgroundPicker from "./BackgroundPicker";
import { Choice, RowsPic, SitesEditor, ThemePic } from "./settings/Choice";
import ProfilesList from "./settings/ProfilesList";
import { KillSwitchWords } from "./connect/ConnectionParts";
import { useConnection } from "./connect/connection";
import { pushPage, usePhoneSub } from "./phone/PhoneShell";
import { Button, ButtonGroup, Card, Check, Icon, InfoTip, Input, PageHead, Range, TextArea, cx, useSlidingPill } from "./ui";

/* Settings: four sections in a nav of their own (2026-09-30), one shown at a
   time, each setting one line: its name, the "i", the control.

   Since 2026-10-02 the screen holds no long sentences, everything on it
   explains itself, and every explanation, the privacy statements included,
   sits behind an "i" beside the name instead of in a line under it, word for word where it states what leaves this computer.
   Stated where the choice is made, never in a help page; just not as a wall
   of text. A line under a name is left only for what is happening now (a
   warning, an update downloading).

   On a phone the four sections are a list, the way a phone's own settings
   are: a section opens a step deeper, sliding in, with its name and the way
   back in the top bar (phone/PhoneShell.tsx), and Back returns to the list. */

/* The privacy policy, reachable from inside the app: Google Play asks for it here as well as on
   the store page (2026-09-28). hproxy.com/privacy has the section "The HProxy app and browser
   extension", which says what PRIVACY.md at the root of this repository says. */
const PRIVACY_POLICY_URL = "https://hproxy.com/privacy";

const PROTOCOL_LABEL: Record<keyof Protocols, string> = {
  http: "HTTP",
  https: "HTTPS",
  socks4: "SOCKS4",
  socks5: "SOCKS5",
};

/* "While connected" was "Connect" until 2026-10-22: the same word as the page, for what only runs
   while connected. Its id stays, so a saved choice still opens
   it. The fraud score has a section of its own since that day. */
type SectionId = "checking" | "profiles" | "connect" | "advanced" | "fraud" | "look" | "app";
const SECTIONS: readonly { id: SectionId; name: string; icon: (p: { className?: string }) => JSX.Element }[] = [
  { id: "checking", name: "Checking", icon: Icon.listCheck },
  /* While the look shows profiles (2026-12-26, round 2): the list where each one is named, put in use or removed. */
  { id: "profiles", name: "Profiles", icon: Icon.layers },
  { id: "connect", name: "While connected", icon: Icon.connect },
  { id: "advanced", name: "Advanced", icon: Icon.route },
  { id: "fraud", name: "Fraud score", icon: Icon.shield },
  { id: "look", name: "Look", icon: Icon.sun },
  { id: "app", name: "App", icon: Icon.settings },
];
const SECTION_KEY = "hproxy-settings-section";

function loadSection(): SectionId {
  try {
    const s = localStorage.getItem(SECTION_KEY);
    if (SECTIONS.some((x) => x.id === s)) return s as SectionId;
  } catch {
    /* a private window: the first section */
  }
  return "checking";
}

/** One setting: its name, the "i" with the explanation, a reading, and the
    control on the right (under it with `stacked`). `note` is one short line
    for what is happening now, never an explanation. */
/** Which sites use the proxy: under Advanced, or with profiles under While connected (each profile keeps its own). */
function SitesRow({ settings, update }: { settings: SettingsType; update: (p: Partial<SettingsType>) => void }) {
  const { routingProblem } = useConnection();
  const big = useBig();
  return (
    <>
      <Row
        name="Sites"
        stacked
        info={
          <p>
            Which sites use the proxy. A site that skips it leaves on your own address, also with the kill switch on. Names,
            addresses and ranges all work, and a name counts for everything under it.
          </p>
        }
        note={routingProblem && <span className="text-danger">{routingProblem.replace(/^Error:\s*/, "")}</span>}
      >
        {big ? (
          <div className="flex w-full flex-col gap-3">
            <Choice
              label="Which sites use the proxy"
              value={settings.routeMode}
              onChange={(routeMode: RouteMode) => update({ routeMode })}
              options={[
                { id: "all", name: "All sites", says: "Every site uses the proxy", pic: <RowsPic kind="site" through={[true, true, true, true]} /> },
                { id: "except", name: "All except these", says: "The ones you add skip it", pic: <RowsPic kind="site" through={[true, false, true, true]} /> },
                { id: "only", name: "Only these", says: "Only the ones you add use it", pic: <RowsPic kind="site" through={[false, true, false, false]} /> },
              ]}
            />
            {settings.routeMode !== "all" && (
              <SitesEditor value={settings.routeSites} onChange={(routeSites) => update({ routeSites })} only={settings.routeMode === "only"} />
            )}
          </div>
        ) : (
        <div className="flex w-full flex-col gap-2">
          <ButtonGroup
            size="sm"
            value={settings.routeMode}
            onChange={(routeMode: RouteMode) => update({ routeMode })}
            options={[
              ["all", "All sites"],
              ["except", "All except these"],
              ["only", "Only these"],
            ]}
          />
          {settings.routeMode !== "all" && (
            <div className="relative h-24 w-full">
              <TextArea
                value={settings.routeSites}
                onChange={(routeSites) => update({ routeSites })}
                placeholder={"example.com\nexample.org"}
                label="Sites"
              />
            </div>
          )}
        </div>
        )}
      </Row>
    </>
  );
}

/** How connections travel: which sites use the proxy, two proxies in a row, moving on by itself,
    and letting the other devices on this network use the connection. */
function AdvancedSection({ settings, update }: { settings: SettingsType; update: (p: Partial<SettingsType>) => void }) {
  const { card, destinations, shareProblem, profiles: pf } = useConnection();
  // With profiles, which sites use the proxy is each profile's own, under While connected.
  const profilesOn = pf.on;
  const network = card.status?.network;
  const others = destinations.proxies;
  const share = (on: boolean) => update({ shareOn: on, sharePassword: settings.sharePassword || newSharePassword() });
  return (
    <>
      {!profilesOn && <SitesRow settings={settings} update={update} />}

      {!isMobile() && (
        <Row
          name="Local address"
          says="Where the apps you set by hand find the connection. Empty: 127.0.0.1:8080."
          info={
            <p>
              The address and port HProxy listens on, on this computer only. Pick another port when a program needs one of its own. A change
              counts from the next connect.
            </p>
          }
        >
          <Input value={settings.listen} onChange={(listen) => update({ listen })} placeholder="127.0.0.1:8080" mono label="Local address" />
        </Row>
      )}

      <Row
        name="If a proxy stops"
        info={<p>Your connection moves to the fastest of your other proxies that answered. Your current one is only given up once the next one works.</p>}
      >
        <Check on={settings.moveOn} onChange={(moveOn) => update({ moveOn })} label="Move to the next one that works" />
      </Row>

      <Row
        name="Two proxies in a row"
        says="Your connection goes through this proxy first."
        info={
          <p>
            Your connection goes through this proxy first, then through the one you connect to. That second proxy only sees the
            first one&apos;s address. Useful for a proxy that only accepts one allowed address.
          </p>
        }
      >
        <select
          className="ux-setselect"
          value={settings.firstHop}
          aria-label="The proxy to go through first"
          onChange={(e) => update({ firstHop: e.target.value })}
        >
          <option value="">Off</option>
          {others.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name || p.address}
            </option>
          ))}
        </select>
      </Row>

      <Row
        name="Share with my network"
        says="A TV, a console or another computer uses this connection."
        info={
          <p>
            A TV, a console or another computer on your network uses this connection, with this address and login. It only
            answers devices on your own network. Windows may ask you to allow it the first time.
          </p>
        }
        note={
          shareProblem ? (
            <span className="text-danger">{shareProblem.replace(/^Error:\s*/, "")}</span>
          ) : settings.shareOn ? (
            network ? (
              <>
                Address <b className="num">{network}</b>, user <b>hproxy</b>, password <b className="num">{settings.sharePassword}</b>
              </>
            ) : (
              "It starts when you connect."
            )
          ) : undefined
        }
      >
        <div className="flex flex-wrap items-center justify-end gap-3">
          <Check on={settings.shareOn} onChange={share} label="Let other devices use it" />
          {settings.shareOn && (
            <Input
              value={String(settings.sharePort)}
              onChange={(v) => {
                const port = Number(v);
                if (Number.isInteger(port) && port >= 1024 && port <= 65535) update({ sharePort: port });
              }}
              width="short"
              mono
              label="Port"
            />
          )}
        </div>
      </Row>
    </>
  );
}

/** Which apps go through a connection: every app that follows this computer's proxy setting, or only the apps given
    the address by hand. It was a switch named "Whole computer" in the sidebar until 2026-12-20, which said nothing
    about the apps. A desktop whose setting no program can switch (some Linux ones) has only the second, and says why. */
function WhichApps({ listen }: { listen: string }) {
  const { card } = useConnection();
  const big = useBig();
  const byHand = card.manualWhy;
  const every = card.useSystem && !byHand;
  const address = listen.trim() || "127.0.0.1:8080";
  return (
    <Row
      name="Which apps"
      stacked={big}
      says={every ? "Your browser and most apps go through it." : `Only the apps you give ${address}.`}
      note={byHand ? `Every app is not possible here: ${byHand}.` : undefined}
      info={
        <>
          <p>Every app: HProxy sets this computer&rsquo;s proxy setting, which browsers and most apps follow.</p>
          <p>Only apps I set: nothing on this computer changes. An app goes through when you put {address} into its own proxy settings.</p>
        </>
      }
    >
      {big ? (
        <Choice
          label="Which apps go through it"
          value={every ? "every" : "mine"}
          onChange={(v) => card.setUseSystem(v === "every")}
          disabled={!!byHand}
          options={[
            { id: "every", name: "Every app", says: "Your browser and most apps", pic: <RowsPic kind="app" through={[true, true, true, true]} /> },
            { id: "mine", name: "Only apps I set", says: `The ones you give ${address}`, pic: <RowsPic kind="app" through={[false, true, false, false]} /> },
          ]}
        />
      ) : (
        <ButtonGroup
          size="sm"
          value={every ? "every" : "mine"}
          onChange={(v) => !byHand && card.setUseSystem(v === "every")}
          options={
            [
              ["every", "Every app"],
              ["mine", "Only apps I set"],
            ] as const
          }
        />
      )}
    </Row>
  );
}

/* The page has more than one look (lib/picks.ts, "settings"), the same settings in the same order in each: A a
   word list of sections and an "i" per setting; B the sections as cards like the sidebar's; C each setting says
   what it does under its name; D every choice a solid button; E all three, and the "i" stays wherever it holds
   more than that one sentence, what leaves this computer above all. Styles: styles/settings.css. */

/** The first sentence an "i" says, for the line under a setting's name. Nothing when the "i" opens with a list of
    choices: those rows bring a sentence of their own (`says`). */
function firstSaid(info: ReactNode): ReactNode {
  let first: ReactNode = info;
  if (isValidElement(info) && info.type === Fragment) first = Children.toArray((info as ReactElement<{ children?: ReactNode }>).props.children)[0];
  if (isValidElement(first)) {
    if (first.type !== "p") return null;
    first = (first as ReactElement<{ children?: ReactNode }>).props.children ?? null;
  }
  return typeof first === "string" ? firstSentence(first) : first;
}

/** Whether the "i" holds nothing more than the line under the name already says. */
const saidItAll = (info: ReactNode, line: ReactNode): boolean => typeof info === "string" && info.trim() === line;

/** F and G: the large controls and the pictures for the choices that decide how something works. */
function useBig(): boolean {
  const look = usePick("settings");
  return look === "F" || look === "G";
}

/** F and G: what each section is for, under its name at the top of the page. */
const SECTION_SAYS: Record<SectionId, string> = {
  checking: "How your proxies are tested.",
  profiles: "Ways to use HProxy, each with its own proxies and its own While connected.",
  connect: "What happens while you are connected.",
  advanced: "Where your traffic goes.",
  fraud: "How risky an address looks.",
  look: "How HProxy looks.",
  app: "Your account, updates, privacy and the background.",
};

function Row({
  id,
  name,
  info,
  says,
  value,
  note,
  stacked = false,
  children,
}: {
  /** For a row opened from elsewhere (lib/settingsNav.ts, a focus of the same name): it is scrolled to and marked. */
  id?: string;
  name: string;
  info?: ReactNode;
  /** The one line under the name (C and E), where the "i" has no first sentence that stands alone. */
  says?: string;
  value?: ReactNode;
  note?: ReactNode;
  stacked?: boolean;
  children?: ReactNode;
}) {
  const look = usePick("settings");
  const line = look === "C" || look === "E" || look === "F" || look === "G" ? (says ?? firstSaid(info)) : null;
  return (
    <div id={id ? `set-${id}` : undefined} className={cx("ux-setrow", stacked && "is-stacked")}>
      <div className="text">
        <div className="name">
          {name}
          {info && !saidItAll(info, line) && <InfoTip label={name}>{info}</InfoTip>}
          {value != null && <span className="value num">{value}</span>}
        </div>
        {line && <p className="ux-setsay">{line}</p>}
        {note && <p className="note">{note}</p>}
      </div>
      {children != null && <div className="control">{children}</div>}
    </div>
  );
}

/** Your hproxy.com account (2026-12-26, lib/account.ts): sign in in the browser, or out. Help's chat needs it. */
function AccountRow() {
  const a = useAccount();
  const says = a.signedIn
    ? `Signed in as ${a.email ?? "your hproxy.com account"}.`
    : "Sign in with hproxy.com to chat with support and keep your profiles in your account. Everything else works without one.";
  return (
    <Row name="Account" info={says} says={says} note={a.error ?? undefined}>
      {a.signedIn ? (
        <Button variant="soft" onClick={() => void account.signOut()}>
          Sign out
        </Button>
      ) : a.waiting ? (
        <Button variant="soft" onClick={() => account.cancel()}>
          Cancel
        </Button>
      ) : (
        <Button variant="solid" onClick={askSignIn}>
          Sign in
        </Button>
      )}
    </Row>
  );
}

/* The copy installed from the Microsoft Store (lib/tauri isStoreInstall): the
   Store updates it, and it does not start with the computer. */
function useStoreInstall(): boolean {
  const [store, setStore] = useState(false);
  useEffect(() => {
    void isStoreInstall().then(setStore);
  }, []);
  return store;
}

/* Where this copy came from (lib/tauri installChannel), which is where its updates come from.
   Null until known, and in a plain browser. */
function useChannel(): Channel | null {
  const [channel, setChannel] = useState<Channel | null>(null);
  useEffect(() => {
    void installChannel().then(setChannel);
  }, []);
  return channel;
}

/* Version + a manual update check. Two things every app owes its users: knowing which build
   you are running, and being able to ask for an update yourself rather than waiting to be told.
   Each kind of copy says who keeps it current. */
function UpdatesRow() {
  const channel = useChannel();
  const [version, setVersion] = useState("…");
  const [state, setState] = useState<"idle" | "checking" | "current" | "found">("idle");
  const [found, setFound] = useState<string | null>(null);
  const [checkedAt, setCheckedAt] = useState<number | null>(lastCheckedAt());

  useEffect(() => {
    void currentVersion().then(setVersion);
  }, []);

  const check = () => {
    setState("checking");
    // A version found here starts downloading at once; the title bar offers the restart when
    // the bytes are ready, and the next start installs it anyway.
    void checkForUpdate().then((info) => {
      setCheckedAt(lastCheckedAt());
      setFound(info?.version ?? null);
      setState(info ? "found" : "current");
    });
  };

  const ago = (t: number) => {
    const mins = Math.round((Date.now() - t) / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins} min ago`;
    const hrs = Math.round(mins / 60);
    return hrs < 24 ? `${hrs} h ago` : `${Math.round(hrs / 24)} d ago`;
  };

  const note =
    state === "checking"
      ? "Checking…"
      : state === "current"
        ? "Up to date"
        : state === "found"
          ? `Version ${found} is downloading. The title bar offers the restart.`
          : checkedAt
            ? `Checked ${ago(checkedAt)}`
            : undefined;

  if (channel === "google-play") {
    return (
      <Row name="Version" value={`HProxy ${version}`} info="Google Play keeps HProxy up to date, and installs a new version before HProxy opens.">
        <Button variant="text" onClick={() => void openStorePage(GOOGLE_PLAY_URL)}>
          Google Play
        </Button>
      </Row>
    );
  }

  if (channel === "microsoft-store") {
    return (
      <Row name="Version" value={`HProxy ${version}`} info="The Microsoft Store keeps HProxy up to date. HProxy asks it for a new version before it opens.">
        <Button variant="text" onClick={() => void openStorePage(MICROSOFT_STORE_URL)}>
          Microsoft Store
        </Button>
      </Row>
    );
  }

  if (channel === "apk" || channel === "linux-deb" || channel === "linux-rpm") {
    return (
      <Row
        name="Version"
        value={`HProxy ${version}`}
        info={`A new version is offered when HProxy opens. The download installs over this ${channel === "apk" ? "one" : "package"} and keeps your saved proxies.`}
      >
        <Button variant="text" onClick={() => void openManualDownload()}>
          Download
        </Button>
      </Row>
    );
  }

  if (channel && !updatesItself(channel)) {
    return <Row name="Version" value={`HProxy ${version}`} info="The App Store keeps HProxy up to date." />;
  }

  return (
    <Row
      name="Updates"
      value={`HProxy ${version}`}
      note={note}
      info={
        <>
          <p>Updates come from hproxy.com. One installs only when it carries HProxy&rsquo;s signature and is newer than yours.</p>
          <p>
            A new version installs when HProxy starts. While you use it, it waits for your click; while nobody does (in the tray, nothing
            connected, no check running), it installs by itself and HProxy comes back in the tray. An AI agent using HProxy keeps working
            through it.
          </p>
        </>
      }
    >
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button disabled={state === "checking"} onClick={check}>
          Check for updates
        </Button>
        <Button variant="text" onClick={() => void openManualDownload()}>
          Download
        </Button>
      </div>
    </Row>
  );
}

/* Fraud scores, a section of its own since 2026-10-22: every service is a tick box, several can be
   on, and one always is. Each shows its website (opened in the browser), what it gives for free in one line,
   and its key field from the start, whether it is on or not; a key typed into a service that needs
   one turns it on. A test asks once, past the session's saved scores, so a new key is really tried.
   Keys stay on this computer. */
function FraudSection({ settings, update }: { settings: SettingsType; update: (patch: Partial<SettingsType>) => void }) {
  const on = settings.fraudServices;
  const turn = (id: FraudService["id"], v: boolean) =>
    update({ fraudServices: fraudServicesOf(v ? [...on, id] : on.filter((x) => x !== id)) });
  const typeKey = (s: FraudService, k: string) => {
    const wakes = !!k.trim() && !on.includes(s.id) && !!s.key && !s.key.optional;
    update({ fraudKeys: { ...settings.fraudKeys, [s.id]: k }, ...(wakes ? { fraudServices: fraudServicesOf([...on, s.id]) } : {}) });
  };
  return (
    <>
      <Row
        name="Services"
        stacked
        says="How risky sites may think an address is, from 0 to 100. Lower is better."
        info={
          <>
            <p>
              How risky sites may think an address is, from 0 to 100. <b>Lower is better.</b>
            </p>
            <p>
              Asked from {thisDevice()} straight to each service you tick: only the address being scored goes there, nothing goes through
              HProxy, and your keys stay on {thisDevice()}. In the Checker, the scores come when you ask for them
              {isMobile() ? "; on Connect, for the address you appear as." : "."}
            </p>
            <p>With several ticked, the highest score shows, and its &ldquo;i&rdquo; names what each one said.</p>
          </>
        }
      >
        <div className="ux-services">
          {FRAUD_SERVICES.map((s) => (
            <ServiceLine
              key={s.id}
              service={s}
              on={on.includes(s.id)}
              last={on.length === 1 && on[0] === s.id}
              keys={settings.fraudKeys}
              onTurn={(v) => turn(s.id, v)}
              onKey={(k) => typeKey(s, k)}
            />
          ))}
        </div>
      </Row>
      {/* A phone shows it on its first screen; the computer's Dashboard shows none, so it asks for none
          (connect/useExitChecks.ts) and there is nothing to switch. */}
      {isMobile() && (
        <Row name="On Connect" info="The score of the address you appear as, beside it, while you are connected.">
          <Check on={settings.fraudOnConnect} onChange={(fraudOnConnect) => update({ fraudOnConnect })} label="Show it while connected" />
        </Row>
      )}
    </>
  );
}

/** One fraud-score service: its tick, its website, what it gives for free, its key, its test. */
function ServiceLine({
  service,
  on,
  last,
  keys,
  onTurn,
  onKey,
}: {
  service: FraudService;
  on: boolean;
  last: boolean;
  keys: FraudKeys;
  onTurn: (on: boolean) => void;
  onKey: (key: string) => void;
}) {
  const [test, setTest] = useState<{ busy: boolean; ok: boolean; text: string } | null>(null);
  // Its site opens after one question in the row (2026-12-27): never a page out of the window by surprise.
  const [asking, setAsking] = useState(false);
  const key = service.key ? (keys[service.id as keyof FraudKeys] ?? "") : "";
  const needsKey = !!service.key && !service.key.optional && !key;
  useEffect(() => setTest(null), [on, key]);
  const runTest = () => {
    if (missingKey(service.id, keys)) {
      setTest({ busy: false, ok: false, text: "Add your key first" });
      return;
    }
    setTest({ busy: true, ok: false, text: "" });
    void testFraudService(service.id, keys).then((r) => setTest({ busy: false, ok: r.ok, text: r.ok ? "Works" : r.text }));
  };
  return (
    <div className="ux-service" data-on={on || undefined}>
      <span className="pick">
        <Check
          on={on}
          onChange={onTurn}
          label={service.name}
          icon={<img className="ux-service-icon" src={service.icon} alt="" width={20} height={20} draggable={false} />}
          disabled={last}
          title={last ? "One service stays on" : undefined}
        />
      </span>
      <span className="free">{service.free}</span>
      <span className="setup">
        {service.key && (
          <span className="key">
            <Input type="password" value={key} onChange={onKey} placeholder={service.key.placeholder} mono label={`${service.name} ${service.key.label}`} />
          </span>
        )}

        {on && (
          <Button size="sm" variant="text" onClick={runTest} disabled={test?.busy}>
            {test?.busy ? "Asking…" : "Test"}
          </Button>
        )}
        {test && !test.busy && (
          <span className={cx("result", test.ok ? "text-ok" : "text-danger")} title={test.text}>
            {test.text}
          </span>
        )}
        {/* Its site, by its name alone, at the row's end: a key is made there. */}
        <button type="button" className="ux-site" onClick={() => setAsking(true)} aria-expanded={asking} title={needsKey ? "Your free key is made there" : undefined}>
          {service.site.domain}
          <Icon.external />
        </button>
      </span>
      {asking && (
        <span className="ux-site-ask" role="alert">
          <span>
            Open <b>{service.site.domain}</b> in your browser?{needsKey ? " Your free key is made there." : ""}
          </span>
          <span className="ux-site-do">
            <button
              type="button"
              className="ux-site-btn is-main"
              onClick={() => {
                setAsking(false);
                void openExternal(service.site.url);
              }}
            >
              Open
            </button>
            <button type="button" className="ux-site-btn" onClick={() => setAsking(false)}>
              Cancel
            </button>
          </span>
        </span>
      )}
    </div>
  );
}

/* The computer's time zone matched to the exit while connected
   (src-tauri/src/timezone.rs). Windows only: elsewhere there is no row, and
   the privacy check on Connect advises instead. */
function TimeZoneRow({ on, setOn }: { on: boolean; setOn: (v: boolean) => void }) {
  const [zone, setZone] = useState<ZoneStatus | null>(null);
  useEffect(() => {
    void zoneStatus()
      .then(setZone)
      .catch(() => {});
  }, []);
  if (!zone?.supported) return null;
  return (
    <Row
      name="Time zone"
      note={on && zone.automatic ? <span className="text-warn">Windows sets its own time zone. Turn that off for this to hold.</span> : undefined}
      info={
        <>
          <p>Sites compare your computer&rsquo;s time zone with the address you appear as.</p>
          <p>
            With this on, Windows takes the exit&rsquo;s time zone while you are connected. Yours comes back when you disconnect or quit, or
            at the next start if HProxy was closed some other way. Every program on this computer sees the change, not only browsers.
          </p>
        </>
      }
    >
      <div className="flex flex-col items-end gap-2">
        <Check on={on} onChange={setOn} label="Match the exit's" />
        {on && zone.automatic && (
          <Button variant="text" onClick={() => void openExternal(DATE_TIME_SETTINGS)}>
            Date and time settings
          </Button>
        )}
      </div>
    </Row>
  );
}

/* In the background, with no taskbar button. Closing the window hides
   it to the icon by the clock; starting with the computer is the person's
   choice and off until ticked. */
function BackgroundRow({ keepRunning, setKeepRunning }: { keepRunning: boolean; setKeepRunning: (v: boolean) => void }) {
  const store = useStoreInstall();
  const [withComputer, setWithComputer] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    void startsWithComputer()
      .then(setWithComputer)
      .catch(() => {});
  }, []);
  const toggleWithComputer = (on: boolean) => {
    setProblem(null);
    void setStartsWithComputer(on)
      .then(() => setWithComputer(on))
      .catch((e: unknown) => setProblem(String(e)));
  };
  return (
    <Row
      name="In the background"
      note={problem ? <span className="text-danger">{problem}</span> : undefined}
      info={
        <>
          <p>Closing the window keeps HProxy running by the clock, connection and all, with no taskbar button.</p>
          <p>
            Click the icon to open it again; right-click it to connect, disconnect or quit.{" "}
            {store ? "The Microsoft Store brings the updates." : "Updates install on their own while nobody is using it."}
          </p>
        </>
      }
    >
      <div className="flex flex-col items-start gap-3">
        <Check on={keepRunning} onChange={setKeepRunning} label="Keep running when closed" />
        {!store && <Check on={withComputer} onChange={toggleWithComputer} label="Start with the computer" />}
      </div>
    </Row>
  );
}

/* Usage counts (lib/usage.ts): the answer to the question the app asked once, changed here, and
   the last report exactly as it was sent. Off deletes this copy's number and every count. */
function UsageRow() {
  const [view, setView] = useState<UsageView | null>(null);
  const [shown, setShown] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    void usageGet()
      .then(setView)
      .catch(() => {});
  }, []);
  if (!view) return null;
  const turn = (on: boolean) => {
    setProblem(null);
    void usageAnswer(on)
      .then(setView)
      .catch((e: unknown) => setProblem(String(e)));
  };
  return (
    <>
      <Row
        name="Usage counts"
        says="Once a day, a few counts, so we fix what fails most."
        note={problem ? <span className="text-danger">{problem}</span> : undefined}
        info={
          <>
            <p>Once a day, a few counts about the day before, so we fix what fails most and build what you use:</p>
            <ul className="list-disc pl-4">
              {USAGE_HOLDS.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <p>{USAGE_NEVER} Off: nothing is sent, and this copy&rsquo;s random number and its counts are deleted.</p>
          </>
        }
      >
        <div className="flex flex-col items-start gap-2">
          <Check on={view.answer === "yes"} onChange={turn} label="Send once a day" />
          <Button variant="text" onClick={() => setShown((v) => !v)}>
            {shown ? "Hide what was sent" : "What was sent"}
          </Button>
        </div>
      </Row>
      {shown && (
        <pre className="num max-h-72 overflow-auto rounded-lg border border-hairline bg-surface p-3 text-[12px] leading-relaxed text-ink-mute">
          {view.last ? JSON.stringify(view.last, null, 2) : "Nothing sent yet. The first report goes the day after you said yes."}
        </pre>
      )}
    </>
  );
}

/** How the Checker checks (Settings, Checking): the same rows on the Checker's own Settings tab (look L, 2026-12-27), so
    both places change one setting. */
/** The Checker's settings in parts, for the Checker's own Settings tab, where a list on the left shows one at a time
    (2026-12-27: no scrolling through all of them); Settings, Checking shows them all. */
export type CheckingPart = "speed" | "protocols" | "where" | "extra";
export const CHECKING_PARTS: readonly { id: CheckingPart; name: string }[] = [
  { id: "speed", name: "Speed" },
  { id: "protocols", name: "Protocols" },
  { id: "where", name: "Where it checks" },
  { id: "extra", name: "Extra tests" },
];

export function CheckingRows({ settings, update, part }: { settings: SettingsType; update: (patch: Partial<SettingsType>) => void; part?: CheckingPart }) {
  const has = (p: CheckingPart) => !part || part === p;
  const toggleProto = (k: keyof Protocols, on: boolean) => update({ protocols: { ...settings.protocols, [k]: on } });
  const highConcurrency = settings.concurrency > GENTLE_CONCURRENCY_CEILING;
  const seconds = Math.round(settings.timeoutMs / 1000);
  const device = thisDevice();
  return (
    <>
    {has("speed") && (
      <Row
        name="Checks at once"
        value={highConcurrency ? <span className="text-danger">{settings.concurrency}</span> : settings.concurrency}
        note={
          highConcurrency ? (
            <span className="text-danger">Above {GENTLE_CONCURRENCY_CEILING}, a home router can drop for a moment.</span>
          ) : undefined
        }
        info={
          <>
            <p>How many proxies are checked at the same time. More is quicker.</p>
            <p>
              Above {GENTLE_CONCURRENCY_CEILING}, a home router can be overwhelmed and your internet can drop for a moment: for strong
              connections only. A ceiling, not a target: HProxy backs off when your line queues.
            </p>
          </>
        }
      >
        <Range
          value={settings.concurrency}
          onChange={(v) => update({ concurrency: v })}
          min={1}
          max={MAX_CONCURRENCY}
          label="Checks at once"
          danger={highConcurrency}
        />
      </Row>
    )}

    {has("speed") && (
      <Row
        name="Wait per proxy"
        value={waitWords(seconds)}
        info="How long to wait for a proxy to answer before it counts as not answering. Up to two minutes."
      >
        <Range
          value={seconds}
          onChange={(v) => update({ timeoutMs: Math.max(1000, v * 1000) })}
          min={1}
          max={MAX_WAIT_SECONDS}
          label="Wait per proxy, in seconds"
        />
      </Row>
    )}

    {has("protocols") && (
      <Row
        name="Protocols"
        says="Which kinds are tried."
        info={
          <>
            <dl>
              <dt>HTTP, HTTPS</dt>
              <dd>Web proxies, for browsers and most programs.</dd>
              <dt>SOCKS4, SOCKS5</dt>
              <dd>Carry any program&rsquo;s traffic. SOCKS5 also takes a login.</dd>
            </dl>
            <p>Only the ticked ones are tried. Fewer means fewer connections per proxy.</p>
          </>
        }
      >
        <div className="ux-ticks">
          {(Object.keys(PROTOCOL_LABEL) as (keyof Protocols)[]).map((k) => (
            <Check key={k} on={settings.protocols[k]} onChange={(v) => toggleProto(k, v)} label={PROTOCOL_LABEL[k]} />
          ))}
        </div>
      </Row>
    )}

    {has("speed") && (
      <Row name="Retries" info="How many more times to try a proxy that did not answer.">
        <ButtonGroup
          size="sm"
          value={String(settings.retries)}
          onChange={(v) => update({ retries: Number(v) })}
          options={
            [
              ["0", "None"],
              ["1", "1"],
              ["2", "2"],
              ["3", "3"],
            ] as const
          }
        />
      </Row>
    )}

    {has("where") && (
      <Row
        name="Check from"
        says={settings.source === "local" ? `On ${device}: your list and its logins stay here.` : "Who does the checking."}
        note={settings.source !== "local" ? <span className="text-warn">Your list, logins included, goes to HProxy&rsquo;s servers.</span> : undefined}
        /* Stated where the choice is made, not in a help page nobody
           opens. Every mode that touches our servers sends credentials
           with the list. Keep this, settings.ts and the README's "What
           leaves your machine" table saying the same thing. */
        info={
          <>
            <dl>
              <dt>{thisDevice(true)}</dt>
              <dd>The default. Your list and its logins stay here, and every detail is measured. A big list is many connections from your address.</dd>
              <dt>Both</dt>
              <dd>The fastest. Our servers and {device} share the list: part of it, logins included, is sent to us.</dd>
              <dt>HProxy&rsquo;s servers</dt>
              <dd>Your address never touches the proxies. Your whole list, logins included, is sent to us, and fewer details come back.</dd>
            </dl>
            <p>Proxies locked to your own IP address fail from our servers.</p>
          </>
        }
      >
        {/* Default first: the order of a set of choices reads as a recommendation. */}
        <ButtonGroup
          size="sm"
          value={settings.source}
          onChange={(source) => update({ source })}
          options={
            [
              ["local", thisDevice(true)],
              ["both", "Both"],
              ["api", "HProxy's servers"],
            ] as const
          }
        />
      </Row>
    )}

    {has("where") && (
      <Row
        name="Country and network"
        /* ⚠️ The second half is derived from the mode above rather than
           asserted: a privacy claim that quietly goes stale is worse than
           no claim. */
        info={
          <>
            <p>Shows each proxy&rsquo;s country, city and provider.</p>
            <p>
              The addresses you check go to HProxy&rsquo;s free IP lookup in batches. Never the ports, the logins or the results.{" "}
              {settings.source === "local"
                ? `Checking runs entirely on ${device}, so with this off the app sends nothing at all.`
                : "Checking also runs on our servers, so part of your list reaches us either way."}
            </p>
          </>
        }
      >
        <Check on={settings.geoLookup} onChange={(v) => update({ geoLookup: v })} label="Look up" />
      </Row>
    )}

    {has("extra") && (
      <Row
        name="Extra tests"
        info={
          <>
            <p>Two more tests for every working proxy, shown in its details. Each costs one more round trip.</p>
            <dl>
              <dt>UDP</dt>
              <dd>Whether a SOCKS5 proxy carries UDP, which games, calls and DNS use.</dd>
              <dt>Speed</dt>
              <dd>Pulls a small file through the proxy and shows Mbit/s.</dd>
            </dl>
          </>
        }
      >
        <div className="flex flex-col items-start gap-3">
          <Check on={settings.measureUdp} onChange={(v) => update({ measureUdp: v })} label="UDP on SOCKS5" />
          <Check on={settings.measureSpeed} onChange={(v) => update({ measureSpeed: v })} label="Download speed" />
        </div>
      </Row>
    )}
    </>
  );
}

export default function Settings({
  settings,
  setSettings,
}: {
  settings: SettingsType;
  setSettings: (s: SettingsType) => void;
}) {
  const update = (patch: Partial<SettingsType>) => setSettings({ ...settings, ...patch });
  const { card, profiles: pf } = useConnection();
  const big = useBig();
  // With profiles, While connected is the profile in use's own: the page says whose.
  const profileName = pf.on ? (pf.list.find((p) => p.id === pf.active)?.name ?? null) : null;
  const probePreset = PROBE_PRESETS.find(([url]) => url === settings.connectProbeUrl);
  const probeChoice = probePreset ? probePreset[0] : "custom";
  const device = thisDevice();

  const phone = isMobile();
  // A phone opens on the list of sections; a computer on the one open last.
  const [section, setSection] = useState<SectionId | null>(() => (phone ? null : loadSection()));
  // Opened at a section from elsewhere (lib/settingsNav.ts: the profile menu's Edit profiles), with a field to focus.
  const [focusId, setFocusId] = useState<string | null>(null);
  const open = (id: SectionId) => {
    if (phone) {
      pushPage(() => setSection(id));
      return;
    }
    setSection(id);
    try {
      localStorage.setItem(SECTION_KEY, id);
    } catch {
      /* not kept: fine */
    }
  };
  // Profiles has its section only while the look shows them.
  const sections = SECTIONS.filter((s) => s.id !== "profiles" || pf.on);
  const here = sections.find((s) => s.id === section) ?? sections[0];
  useEffect(() => {
    const take = (ask: SectionAsk) => {
      if (!SECTIONS.some((s) => s.id === ask.id)) return;
      open(ask.id as SectionId);
      setFocusId(ask.focus ?? null);
      // A row asked for by name (the sidebar's kill switch): brought into sight and marked a moment, once it is drawn.
      if (ask.focus)
        window.setTimeout(() => {
          const row = document.getElementById(`set-${ask.focus}`);
          if (!row) return;
          row.scrollIntoView({ block: "center", behavior: "smooth" });
          row.setAttribute("data-asked", "");
          window.setTimeout(() => row.removeAttribute("data-asked"), 1800);
        }, 120);
    };
    const waiting = takeSectionAsk();
    if (waiting) take(waiting);
    return onSectionAsk(take);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  usePhoneSub(phone && section ? { title: here.name, back: () => setSection(null) } : null);

  // A computer: the section list's blue pill slides to the one opened, and the section
  // comes in from below or above as the list runs (ui/slidingPill.ts, lib/motion.ts).
  const navRef = useRef<HTMLElement>(null);
  const pillRef = useRef<HTMLElement>(null);
  useSlidingPill(navRef, pillRef, "[aria-current='page']", section);
  const paneRef = useRef<HTMLElement>(null);
  const shownSection = useRef(section);
  useLayoutEffect(() => {
    const from = shownSection.current;
    shownSection.current = section;
    if (phone || !from || !section || from === section) return;
    const at = (id: SectionId) => SECTIONS.findIndex((s) => s.id === id);
    slideIn(paneRef.current, at(section) > at(from) ? "down" : "up");
  }, [section, phone]);

  return (
    <div className="h-full overflow-y-auto">
      <div className="ux-page mx-auto max-w-[1100px] px-6 pb-8 pt-1.5 max-sm:px-3">
        <Card tone="flat" pad="roomy">
          {/* On a phone the top bar names the page. */}
          {/* In the sidebar frame the sidebar names the page. */}
          {!phone && !SIDE && <PageHead title="Settings" />}

          {phone && section === null ? (
            <nav className="ux-setlist" aria-label="Settings sections">
              {sections.map((s) => (
                <button key={s.id} type="button" className="ux-setlink" onClick={() => open(s.id)}>
                  <span className="icon">
                    <s.icon />
                  </span>
                  <span className="name">{s.name}</span>
                  <Icon.chevronRight className="go" />
                </button>
              ))}
            </nav>
          ) : (
            <div className="ux-settings">
              {!phone && (
                <nav ref={navRef} className="ux-setnav" aria-label="Settings sections">
                  <i ref={pillRef} className="ux-pill" aria-hidden="true" />
                  {sections.map((s) => (
                    <button key={s.id} type="button" aria-current={s.id === here.id ? "page" : undefined} onClick={() => open(s.id)}>
                      <s.icon />
                      {s.name}
                    </button>
                  ))}
                </nav>
              )}

              {ROUND && offered("settings") && (
                <div data-vs-section="settings" data-vs-label="Settings page" data-vs-quiet>
                  <span data-vs-variant="A" data-vs-name="Today" data-vs-shown />
                  <span data-vs-variant="B" data-vs-name="Sections as cards" />
                  <span data-vs-variant="C" data-vs-name="Each setting says what it does" />
                  <span data-vs-variant="D" data-vs-name="Every choice a solid button" />
                  <span data-vs-variant="E" data-vs-name="B, C and D together" />
                  <span data-vs-variant="F" data-vs-name="E, each setting a card, large controls" />
                  <span data-vs-variant="G" data-vs-name="E, large controls on lines" />
                </div>
              )}
              <section ref={paneRef} className="ux-setpane" aria-label={here.name}>
                {big && (
                  <header className="set-head">
                    <h2>{here.name}</h2>
                    <p>{here.id === "connect" && profileName ? `For ${profileName}: each profile keeps its own.` : SECTION_SAYS[here.id]}</p>
                  </header>
                )}
                {here.id === "profiles" && <ProfilesList focus={focusId} />}
                {here.id === "checking" && <CheckingRows settings={settings} update={update} />}

                {here.id === "connect" && (
                  <>
                    {profileName && !big && (
                      <p className="set-profile">
                        For <b>{profileName}</b>: each profile keeps its own.
                      </p>
                    )}
                    {!phone && <WhichApps listen={settings.listen} />}
                    {profileName && <SitesRow settings={settings} update={update} />}

                    <Row
                      name="Connection check"
                      says="Every twenty seconds, one request shows that your proxy still works."
                      value={probePreset ? undefined : "custom"}
                      info={
                        <>
                          <p>Every twenty seconds while connected, one request goes through the proxy to see that it still works.</p>
                          <dl>
                            {PROBE_PRESETS.map(([url, name, what]) => (
                              <div key={url} className="contents">
                                <dt>{name}</dt>
                                <dd>{what}</dd>
                              </div>
                            ))}
                            <dt>Custom</dt>
                            <dd>any http or https address; empty means HProxy</dd>
                          </dl>
                        </>
                      }
                    >
                      <div className="flex flex-wrap items-center justify-end gap-3">
                        <ButtonGroup
                          size="sm"
                          value={probeChoice}
                          onChange={(v) => update({ connectProbeUrl: v === "custom" ? "" : v })}
                          options={[...PROBE_PRESETS.map(([url, name]) => [url, name] as const), ["custom", "Custom"] as const]}
                        />
                        {probeChoice === "custom" && (
                          <Input
                            value={settings.connectProbeUrl}
                            onChange={(v) => update({ connectProbeUrl: v })}
                            placeholder="https://example.com/"
                            width="short"
                            mono
                            label="Check address"
                          />
                        )}
                      </div>
                    </Row>

                    <Row id="kill-switch" name="Kill switch" says="If your proxy stops, nothing goes out on your own address." info={<KillSwitchWords />}>
                      <Check on={settings.killSwitch} onChange={card.setKillSwitch} label="Block if the proxy stops" />
                    </Row>

                    <TimeZoneRow on={settings.matchTimeZone} setOn={(matchTimeZone) => update({ matchTimeZone })} />
                  </>
                )}

                {here.id === "advanced" && <AdvancedSection settings={settings} update={update} />}

                {here.id === "fraud" && <FraudSection settings={settings} update={update} />}

                {here.id === "look" && (
                  <>
                    <Row name="White or dark" stacked={big}>
                      {big ? (
                        <Choice
                          label="White or dark"
                          value={settings.theme}
                          onChange={(theme) => update({ theme })}
                          options={[
                            { id: "midnight", name: "Dark", says: "Black, with our blue", pic: <ThemePic dark /> },
                            { id: "electric", name: "White", says: "Pure white, with our blue", pic: <ThemePic dark={false} /> },
                          ]}
                        />
                      ) : (
                        <ButtonGroup
                          size="sm"
                          value={settings.theme}
                          onChange={(theme) => update({ theme })}
                          options={
                            [
                              ["electric", "White"],
                              ["midnight", "Dark"],
                            ] as const
                          }
                        />
                      )}
                    </Row>

                    <Row name="Background" stacked info={`Each picture is the real page, small. Your own picture stays on ${device} and is never sent anywhere.`}>
                      <BackgroundPicker value={settings.background} onChange={(background) => update({ background })} />
                    </Row>

                  </>
                )}

                {here.id === "app" && (
                  <>
                    {!isMobile() && ACCOUNT_LIVE && <AccountRow />}
                    {!isMobile() && <BackgroundRow keepRunning={settings.keepRunning} setKeepRunning={(keepRunning) => update({ keepRunning })} />}
                    <UpdatesRow />
                    <UsageRow />
                    <Row
                      name="Privacy"
                      info="Every server HProxy talks to, what each one receives, what our servers keep and for how long, and how to have it deleted."
                    >
                      <Button variant="text" onClick={() => void openExternal(PRIVACY_POLICY_URL)}>
                        Privacy policy
                      </Button>
                    </Row>
                  </>
                )}
              </section>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
