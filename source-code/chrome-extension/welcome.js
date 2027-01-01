/* The welcome tab (welcome.html, 1.0.7), opened once by background.js when
   HProxy is installed. It shows where HProxy lives in Chrome and follows the
   real setting: once the H is pinned next to the address bar, the drawing
   gets its H and the line under it says so (chrome.action.getUserSettings,
   no permission needed). "Open HProxy" opens the popup where Chrome lets an
   extension page do that (chrome.action.openPopup, Chrome 127 and later);
   elsewhere it says where to click. No network, nothing counted. */
import { COUNTRY_CELLS, OTHER_LAND } from "./world.js";
import { dots } from "./map.js";

const $ = (id) => document.getElementById(id);

/* The popup's world behind the top: land only. */
$("mapLand")?.setAttribute("d", dots([...Object.values(COUNTRY_CELLS), OTHER_LAND].join(",")));

let pinned = false;

function paintPinned(on) {
  pinned = !!on;
  $("chrome")?.setAttribute("data-pinned", String(pinned));
  $("pinned")?.setAttribute("data-pinned", String(pinned));
  const words = $("pinnedWords");
  if (words) words.textContent = pinned ? "Pinned. The H is next to your address bar." : "Not pinned yet";
  // Once pinned, where to click is plain: the hint under the button follows.
  if (!$("openNote")?.hidden) sayWhereToClick();
}

async function readPinned() {
  try {
    const settings = await chrome.action.getUserSettings();
    paintPinned(settings?.isOnToolbar);
  } catch {
    // A browser that does not say: the two steps stand on their own.
    const line = $("pinned");
    if (line) line.hidden = true;
  }
}

void readPinned();
/* Chrome 130 and later say when it changes; before that, a look every second
   while this tab is in view. */
if (chrome.action.onUserSettingsChanged) {
  chrome.action.onUserSettingsChanged.addListener((settings) => paintPinned(settings?.isOnToolbar));
} else {
  setInterval(() => {
    if (document.visibilityState === "visible") void readPinned();
  }, 1000);
}
// Back on this tab after pinning elsewhere: the newest answer at once.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void readPinned();
});

function sayWhereToClick() {
  const note = $("openNote");
  if (!note) return;
  note.textContent = pinned
    ? "Click the H at the top right of Chrome."
    : "Click the puzzle piece at the top right of Chrome, then HProxy.";
  note.hidden = false;
}

$("openBtn")?.addEventListener("click", async () => {
  try {
    if (!chrome.action.openPopup) throw new Error("This Chrome cannot open it from a page.");
    await chrome.action.openPopup();
    const note = $("openNote");
    if (note) note.hidden = true;
  } catch {
    sayWhereToClick();
  }
});
