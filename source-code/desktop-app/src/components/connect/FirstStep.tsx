import { openExternal } from "../../lib/tauri";
import { GET_PROXIES } from "./AddProxies";
import { useConnection } from "./connection";
import DotMap from "./DotMap";
import { addOnArrival } from "./useAdding";

/* A first start's one step, over the Dashboard it unlocks (DashDesign.tsx, "veil"); lib/picks.ts "first":

     K  one sentence and one button (2026-12-22)
     L  the title larger, Add proxies to the Proxies list, and Get proxies for who has none yet (2026-12-26; 2026-12-29
        without the line and the example under the title)

   The press takes what was copied and goes to the Proxies page, where the list fills in and is tested in front of you
   (AddInList.tsx); with nothing copied, its box waits there with every other way in. Styles: styles/add.css, "K". */
export default function FirstStep({ rich = false }: { rich?: boolean }) {
  const { adding: a, open } = useConnection();
  const go = () => {
    open("proxies");
    a.open("proxies");
    // L (2026-12-29): the press goes to the Proxies list, its box open with every way in; K still takes what was copied.
    if (rich) return;
    addOnArrival();
    // A list seen on the clipboard already is added on this press; else what is copied now.
    if (a.found && a.box.lines.length) a.add("proxies");
    else a.paste();
  };
  return (
    <section className="first-step" data-rich={rich || undefined} aria-label="Add your first proxies">
      <div className="first-step-art" aria-hidden="true">
        <DotMap phase="off" />
      </div>
      <h1>Add your first proxies</h1>
      <div className="first-step-do">
        <button type="button" className="first-step-go" onClick={go}>
          {rich ? "Add proxies" : "Paste your proxies"}
        </button>
        {rich && (
          <button type="button" className="first-step-more" onClick={() => void openExternal(GET_PROXIES)}>
            Get proxies
          </button>
        )}
      </div>
    </section>
  );
}
