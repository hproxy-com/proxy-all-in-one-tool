import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "../ui";

/* Settings F and G (components/Settings.tsx): a choice that decides how something works is a row of large cards, each
   with a small drawing of what happens, its name and a few words; the chosen one is our blue. The drawings are code,
   rows of bars, no words in them, so they read at a glance. Styles: styles/settings.css, "F and G". */

export type ChoiceOption<T extends string> = { id: T; name: string; says: string; pic: ReactNode };

export function Choice<T extends string>({
  value,
  onChange,
  options,
  label,
  disabled = false,
}: {
  value: T;
  onChange: (v: T) => void;
  options: readonly ChoiceOption<T>[];
  label: string;
  disabled?: boolean;
}) {
  // Arrows move the choice, as in any group of radio buttons.
  const key = (e: KeyboardEvent<HTMLButtonElement>, at: number) => {
    const by = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const next = options[(at + by + options.length) % options.length];
    onChange(next.id);
    (e.currentTarget.parentElement?.children[(at + by + options.length) % options.length] as HTMLElement | undefined)?.focus();
  };
  return (
    <div className="set-choice" role="radiogroup" aria-label={label} data-n={options.length}>
      {options.map((o, i) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            className="set-option"
            data-on={on || undefined}
            disabled={disabled}
            onClick={() => onChange(o.id)}
            onKeyDown={(e) => key(e, i)}
          >
            <span className="set-pic" aria-hidden="true">
              {o.pic}
            </span>
            <b>{o.name}</b>
            <span className="set-says">{o.says}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Rows that go through the proxy (blue) or past it (grey): sites with a globe, apps with a window. */
export function RowsPic({ through, kind }: { through: readonly boolean[]; kind: "site" | "app" }) {
  return (
    <span className="set-rows" data-kind={kind}>
      {through.map((on, i) => (
        <span key={i} className="set-row" data-on={on || undefined}>
          <i className="set-row-mark">{kind === "site" ? <Icon.globe /> : null}</i>
          <i className="set-row-bar" style={{ width: `${[78, 58, 70, 46][i % 4]}%` }} />
        </span>
      ))}
    </span>
  );
}

/** A small window in white or in black, our blue bar on top: what the app looks like in it. */
export function ThemePic({ dark }: { dark: boolean }) {
  return (
    <span className="set-win" data-dark={dark || undefined}>
      <span className="set-win-side" />
      <span className="set-win-main">
        <span className="set-win-top" />
        <span className="set-win-line" />
        <span className="set-win-line is-short" />
      </span>
    </span>
  );
}

/** The sites that skip the proxy, or that alone use it: one a row, an x to take one out, and a field to add more. A
    pasted list adds every site in it. The engine reads them as they are written (hproxy-relay, routes.rs). */
export function SitesEditor({ value, onChange, only }: { value: string; onChange: (v: string) => void; only: boolean }) {
  const [typed, setTyped] = useState("");
  const sites = value.split(/[\s,;]+/).filter(Boolean);
  const add = () => {
    const more = typed.split(/[\s,;]+/).filter((w) => w && !sites.includes(w));
    if (!more.length) return setTyped("");
    onChange([...sites, ...more].join("\n"));
    setTyped("");
  };
  return (
    <div className="set-sites">
      {sites.length > 0 && (
        <ul aria-label={only ? "The sites that use the proxy" : "The sites that skip the proxy"}>
          {sites.map((s) => (
            <li key={s}>
              <Icon.globe />
              <span className="num">{s}</span>
              <button type="button" aria-label={`Take ${s} out`} title="Take it out" onClick={() => onChange(sites.filter((x) => x !== s).join("\n"))}>
                <Icon.cross />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="set-sites-add">
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData("text");
            if (!/[\s,;]/.test(pasted.trim())) return;
            e.preventDefault();
            const more = pasted.split(/[\s,;]+/).filter((w) => w && !sites.includes(w));
            if (more.length) onChange([...sites, ...more].join("\n"));
          }}
          placeholder={sites.length ? "Add another site" : "example.com"}
          aria-label="Add a site"
          spellCheck={false}
          className="num"
        />
        <button type="button" onClick={add} disabled={!typed.trim()}>
          Add
        </button>
      </div>
    </div>
  );
}
