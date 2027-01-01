import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource-variable/inter";
import "flag-icons/css/flag-icons.min.css";
import "./styles/globals.css";
import "./styles/connect-designs.css";
import "./styles/connect-mix.css";
import "./styles/settings.css";
import "./styles/pages.css";
import "./styles/tips.css";
import "./styles/phone.css";
import "./styles/sidenav.css";
import "./styles/sidenav-smooth.css";
import "./styles/dash.css";
import "./styles/dashnext.css";
import "./styles/ai.css";
import "./styles/frame.css";
import "./styles/add.css";
import "./styles/fit.css";
import "./styles/account.css";
import App from "./App";
import { listenForBack } from "./lib/back";
import { followFrame } from "./lib/frame";
import { applyLook, loadPicture } from "./lib/look";
import { followInsets } from "./lib/phone";
import { applyShipped, keepPicks, ROUND, SIDE } from "./lib/picks";
import { startPress } from "./lib/press";
import { loadSettings } from "./lib/settings";
import { isMobile } from "./lib/tauri";

// Every control presses and springs back (styles/globals.css, "Pressing").
startPress();

// A phone: its own frame (styles/phone.css reads data-phone), the room its
// bars take, and Back, which goes through the app instead of ending it.
if (isMobile()) {
  document.documentElement.dataset.phone = "";
  followInsets();
  listenForBack();
}

// The background and the theme before the first frame, so the app never
// flashes a look the person did not choose. App keeps them in step after.
// The looks the installed app draws and its frame go on the page with them
// (lib/picks.ts; styles/frame.css reads data-shell).
applyShipped();
keepPicks();
if (SIDE) {
  document.documentElement.dataset.shell = "side";
  followFrame();
}
{
  const s = loadSettings();
  applyLook(s.background, loadPicture());
  if (s.theme === "midnight") document.documentElement.setAttribute("data-theme", "midnight");
}

const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);

// The design round's one switcher (the toolbox's design/version-switcher/, copied to public/designs/): in the
// browser preview of the sidebar frame only (`?shell=side`), never inside the installed app, whose build drops
// the files (vite.config.ts). Sections mark themselves with data-vs-* (DashDesign.tsx); the script finds them.
if (ROUND) {
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "/designs/version-switcher/version-switcher.css";
  document.head.appendChild(css);
  for (const [file, title] of [["version-switcher-boot.js", ""], ["version-switcher.js", "App versions"]]) {
    const script = document.createElement("script");
    script.src = `/designs/version-switcher/${file}`;
    script.async = false;
    if (title) script.dataset.title = title;
    document.head.appendChild(script);
  }
  // With the pages along the window's foot, the panel and its folded button stand above them.
  const above = document.createElement("style");
  above.textContent = 'html[data-frame="phone"] .vs-panel { bottom: 84px; }';
  document.head.appendChild(above);
  // A window made narrow folds the panel, which would cover the page; made wide again, it opens as it was.
  let folded = false;
  new MutationObserver(() => {
    const wide = document.documentElement.dataset.frame === "wide";
    const open = !!document.querySelector(".vs-panel[data-open]");
    const press = (button: string) => document.querySelector<HTMLButtonElement>(`.vs-panel ${button}`)?.click();
    if (!wide && open) {
      press(".vs-fold");
      folded = true;
    } else if (wide && folded) {
      press(".vs-toggle");
      folded = false;
    }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-frame"] });
}

// The design lab for the computer app's new frame (lab/ShellLab.tsx): only in the
// browser preview, by address (`?lab=shell`), never inside the installed app, and
// loaded as its own chunk so the app itself carries none of it.
if (new URLSearchParams(window.location.search).get("lab") === "shell" && !("__TAURI_INTERNALS__" in window)) {
  void import("./lab/ShellLab").then(({ default: ShellLab }) =>
    root.render(
      <React.StrictMode>
        <ShellLab />
      </React.StrictMode>,
    ),
  );
} else {
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
