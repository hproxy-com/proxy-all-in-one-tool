import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { MAX_NOTE, expiryOf, type Details } from "../../lib/places";
import { Button, Input } from "../ui";

/* What a person says about one of their places, under its row: a name, the
   day it expires and a note (a group keeps its name when the field is
   emptied). Save or Enter keeps them, Escape or Cancel leaves them as they
   were; a date that is not a day says so and the editor stays open. */
export default function DetailsEditor({
  name,
  expires,
  note,
  nameHint,
  keepsName = false,
  onSave,
  onDone,
}: {
  name: string;
  expires?: string;
  note?: string;
  nameHint: string;
  keepsName?: boolean;
  /** The words of why it was not kept, or null. */
  onSave: (d: Details) => Promise<string | null>;
  onDone: () => void;
}) {
  const [title, setTitle] = useState(name);
  const [day, setDay] = useState(expires ?? "");
  const [text, setText] = useState(note ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    first.current?.focus();
    first.current?.select();
  }, []);
  const save = async () => {
    if (saving) return;
    setSaving(true);
    const why = await onSave({ name: keepsName && !title.trim() ? undefined : title, expires: day, note: text });
    setSaving(false);
    if (why) setProblem(why);
    else onDone();
  };
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void save();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onDone();
    }
  };
  const left = expiryOf(day || undefined);
  return (
    <div className="ux-details flex flex-col gap-3 px-2 pb-2 pt-1">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_190px]">
        <label className="flex min-w-0 flex-col gap-1">
          <span className="px-1 text-[12.5px] font-semibold text-ink-mute">Name</span>
          <Input inputRef={first} value={title} onChange={setTitle} placeholder={nameHint} label="Name" onKeyDown={keys} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="px-1 text-[12.5px] font-semibold text-ink-mute">
            Expires on{left ? ` · ${left.words}` : ""}
          </span>
          <Input type="date" value={day} onChange={setDay} label="Expires on" onKeyDown={keys} />
        </label>
      </div>
      <label className="flex flex-col gap-1">
        <span className="px-1 text-[12.5px] font-semibold text-ink-mute">Note</span>
        <Input value={text} onChange={setText} placeholder="Where it is from, what it is for" label="Note" onKeyDown={keys} />
      </label>
      {problem && <p className="px-1 text-[13px] font-semibold text-danger">{problem}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="solid" disabled={saving} onClick={() => void save()}>
          Save
        </Button>
        <Button size="sm" variant="text" onClick={onDone}>
          Cancel
        </Button>
        {day && (
          <Button size="sm" variant="text" onClick={() => setDay("")} title="It does not expire">
            No end date
          </Button>
        )}
        {text.length > MAX_NOTE && <span className="text-[12.5px] font-semibold text-warn">The first {MAX_NOTE} characters are kept.</span>}
      </div>
    </div>
  );
}
