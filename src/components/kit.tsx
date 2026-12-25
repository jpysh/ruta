import { useEffect, useLayoutEffect, useRef, useState, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { Lock, Search as SearchIcon } from "lucide-react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { API_BASE } from "@/lib/apiBase";
import { inWords } from '@/lib/words';

/**
 * The form kit (#283): every form is built from these parts, so a field has one
 * height, one radius, one label size and one focus ring (the global one). Taken
 * from the room, therapist and therapy sheets, which are the reference look.
 */

// The boundary is dark enough to read as a box to type in; focus is a soft halo on the box itself.
/** A greyed main button stays readable (about 5:1); its label says what is missing (#1077). */
const offPrimary = "disabled:bg-secondary disabled:text-muted-foreground";

export const field = `h-11 w-full rounded-xl border border-input bg-background px-3.5 text-base tabular-nums transition-shadow placeholder:text-muted-foreground focus:border-primary focus:shadow-[0_0_0_3px_hsl(var(--primary)/0.18)] focus-visible:outline-none disabled:opacity-60`;
/** A field that is a button or a date line: the same box, but it grows with large text rather than cutting its value. */
const growing = field.replace("h-11", "min-h-11 py-2");
const chevron = <svg aria-hidden viewBox="0 0 16 16" className="pointer-events-none h-4 w-4 flex-none text-muted-foreground"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const lbl = "mt-3 mb-1 block text-sm font-semibold text-muted-foreground";
export const noteText = "text-sm text-muted-foreground";
/** Two short fields side by side (From and Until), one above the other when large text would clip them. */
export const pair = "grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-3";
export const chip = "min-h-11 max-w-full overflow-hidden text-ellipsis whitespace-nowrap rounded-full border border-input px-3.5 text-sm font-semibold aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground";
export const wide = "min-h-11 w-full rounded-full font-semibold";
// Seeded names are stored as massage_table; the admin reads "massage table".
export const say = (s: string) => s.replace(/_/g, " ");
/** The starter catalogue's note on every price (catalogueSeed.ts): said once above a list, not on each row (#1078). */
export const EXAMPLE_PRICE = "Example price: change it to yours";
export const ownNote = (n: string | null | undefined) => (n && n !== EXAMPLE_PRICE ? n : "");
/** A stored tag ("bp monitor") read in sentence case ("BP monitor") (#1078). */
const sentence = (s: string) => say(s).replace(/^./, (c) => c.toUpperCase()).replace(/\bbp\b/gi, "BP");

/** The line under a sheet's title that says what the sheet is for. */
export const SheetNote = ({ children }: { children: ReactNode }) => <p className={noteText}>{children}</p>;

/** A label over one control. */
const Field = ({ label, note, error, children }: { label: string; note?: ReactNode; error?: string; children: ReactNode }) => (
  <label className="block min-w-0">
    <span className={lbl}>{label}</span>
    {note ? <span className={`-mt-1 mb-2 block font-normal ${noteText}`}>{note}</span> : null}
    {children}
    {error ? <span role="alert" className="mb-3 mt-1 block text-sm font-semibold text-destructive">{error}</span> : null}
  </label>
);

/** A label over a set of buttons: a <label> would press the first one when its text is tapped. */
export const Group = ({ label, note, children }: { label: string; note?: ReactNode; children: ReactNode }) => (
  <div role="group" aria-label={label}>
    <span className={lbl}>{label}</span>
    {note ? <p className={`-mt-1 mb-2 ${noteText}`}>{note}</p> : null}
    {children}
  </div>
);

/** `valid` puts the green check at the end of the box: the field is right, nothing more to do here. */
export const Text = ({ label, note, valid, error, className = "", ...rest }: { label: string; note?: ReactNode; valid?: boolean; error?: string } & InputHTMLAttributes<HTMLInputElement>) => (
  <Field label={label} note={note} error={error}>
    <span className="relative block">
      <input className={`${field} ${valid ? "pr-10" : ""} ${className}`} {...rest} />
      {valid ? <span aria-hidden className="absolute inset-y-0 right-3.5 flex items-center font-bold text-primary">✓</span> : null}
    </span>
  </Field>
);

/** A few lines of free text, in the same box as Text. */
export const Area = ({ label, note, rows = 3, error, className = "", ...rest }: { label: string; note?: ReactNode; rows?: number; error?: string } & TextareaHTMLAttributes<HTMLTextAreaElement>) => (
  <Field label={label} note={note} error={error}>
    <textarea rows={rows} className={`${field} h-auto py-2.5 leading-snug ${className}`} {...rest} />
  </Field>
);

/** "More details (optional)": what is not needed yet stays folded, one tap away. */
export function More({ label = "More details", hint, children }: { label?: string; hint?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-dashed px-3 text-left">
        <span className="font-semibold">{label}</span>
        <span className={`flex min-w-0 items-center gap-1 ${noteText}`}><span className="truncate">{hint}</span><span aria-hidden>{open ? "⌄" : "›"}</span></span>
      </button>
      {open ? <div className="pt-1">{children}</div> : null}
    </div>
  );
}

/** The phone's own list: one tap opens it, one picks. `required` with nothing chosen reads as a prompt, in grey. */
export const Dropdown = ({ label, note, children, ...rest }: { label: string; note?: ReactNode; children: ReactNode } & SelectHTMLAttributes<HTMLSelectElement>) => (
  <Field label={label} note={note}>
    <span className="relative block">
      <select className={`${field} appearance-none pr-10 ${rest.value === "" && rest.required ? "text-muted-foreground" : ""}`} {...rest}>{children}</select>
      <span className="absolute inset-y-0 right-3.5 flex items-center">{chevron}</span>
    </span>
  </Field>
);

/**
 * A long list (more than ~15) is a sheet with a search field, never a phone's wheel of 150 names.
 * The field looks like a Dropdown; groups keep their headings and typing filters across them.
 */
export function PickField({ label, value, placeholder, groups, onPick }: { label: string; value: string; placeholder: string; groups: { title: string; options: { id: string; name: string }[]; /** One row until tapped, so the usual answer is at the top; typing searches it anyway. */ folded?: boolean }[]; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [unfolded, setUnfolded] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const all = groups.flatMap((g) => g.options);
  const chosen = all.find((o) => o.id === value);
  const needle = q.trim().toLowerCase();
  const shown = groups.map((g) => ({ ...g, options: g.options.filter((o) => !needle || o.name.toLowerCase().includes(needle)) })).filter((g) => g.options.length);
  return (
    <>
      <Field label={label}>
      <button type="button" aria-label={`${label}: ${chosen?.name ?? placeholder}`} onClick={() => { setQ(""); setOpen(true); }} className={`${growing} flex items-center justify-between text-left ${chosen ? "" : "text-muted-foreground"}`}>
        <span className="min-w-0 break-words">{chosen?.name ?? placeholder}</span>{chevron}
      </button>
      </Field>
      <BottomSheet open={open} onOpenChange={setOpen} title={label} foot={<SearchField value={q} onChange={setQ} placeholder="Type a name" />}>
        {shown.length ? shown.map((g) => (
          <ListGroup key={g.title} title={g.title} count={g.options.length}>
            {g.folded && !needle && !unfolded.includes(g.title) && !g.options.some((o) => o.id === value)
              ? <Row title={`Show ${g.title.toLowerCase()}`} trailing="›" onClick={() => setUnfolded([...unfolded, g.title])} />
              : g.options.map((o) => <Row key={o.id} title={o.name} trailing={o.id === value ? "✓" : undefined} onClick={() => { onPick(o.id); setOpen(false); }} />)}
          </ListGroup>
        )) : <Empty text="No one by that name." />}
      </BottomSheet>
    </>
  );
}

/** "Wed 30 Sept", the stored calendar day read as itself, never through a clock (#189). Linux adds a comma. */
export const dayText = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(",", "");
/** A date to copy into a government form: the year is part of it ("12 Mar 1984"). */
export const dayYear = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** "1 room", "2 rooms": a count with its noun (#463). */
export const plural = (n: number, noun: string) => `${n} ${inWords(noun)}${n === 1 ? "" : "s"}`;

/**
 * A date as a row reading "Wed 30 Sept ›" that opens the phone's own calendar.
 * The date box is there, unseen, over the whole row: a tap lands on it, which
 * is the one way every phone opens its calendar.
 */
/** Two date boxes side by side, stacked once large text leaves no room for a word (#794). */
export const datePair = "grid grid-cols-[repeat(auto-fit,minmax(min(9rem,100%),1fr))] gap-3";

export function DateRow({ label, value, onChange, min, max }: { label: string; value: string; onChange: (iso: string) => void; min?: string; max?: string }) {
  return (
    <div className="min-w-0">
      <span className={lbl} aria-hidden>{label}</span>
      <div className={`${growing} relative flex items-center justify-between gap-2 focus-within:border-primary focus-within:shadow-[0_0_0_3px_hsl(var(--primary)/0.18)]`}>
        <span className="min-w-0 break-words">{value ? dayText(value) : "Choose"}</span>
        <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4 flex-none text-muted-foreground"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <input type="date" aria-label={label} className="absolute inset-0 h-full w-full cursor-pointer opacity-0 focus-visible:outline-none" value={value.slice(0, 10)} min={min} max={max}
          // A desktop opens its calendar only from the box's small icon.
          onClick={(e) => { try { (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.(); } catch { /* already open */ } }}
          onChange={(e) => { if (e.target.value) onChange(e.target.value); }} />
      </div>
    </div>
  );
}

/** What a phone's keyboard must not do to a name, a place or an address: no autocorrect, no red underline, a capital at each word (#1425). */
export const properNoun = { autoCapitalize: "words", autoCorrect: "off", spellCheck: false } as const;

const isoDay = /^\d{4}-\d{2}-\d{2}$/;
/** What was typed, with the slashes put in: "07031984" and "7/3/1984" both read 07/03/1984. A pasted 1984-03-07 is turned round. */
const typedDate = (s: string) => {
  const t = s.trim().replace(/[.\- ]/g, "/").replace(/^(\d{4})\/(\d\d)\/(\d\d)$/, "$3/$2/$1").replace(/^(\d)\//, "0$1/").replace(/^(\d\d)\/(\d)\//, "$1/0$2/");
  const d = t.replace(/\D/g, "").slice(0, 8);
  const out = [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join("/");
  return t.endsWith("/") && (d.length === 2 || d.length === 4) ? `${out}/` : out;
};
const birthIso = (t: string, today: string) => {
  const iso = t.replace(/^(\d\d)\/(\d\d)\/(\d{4})$/, "$3-$2-$1");
  if (!isoDay.test(iso) || iso < "1900-01-01" || iso > today) return "";
  const at = new Date(`${iso}T00:00:00Z`);
  return !isNaN(at.getTime()) && at.toISOString().slice(0, 10) === iso ? iso : "";
};
/** A date of birth that can be saved: none, or a whole one. */
export const birthOk = (v: string) => !v || isoDay.test(v);

/**
 * A date of birth, typed as dd/mm/yyyy: a calendar opens at today and is forty years of taps away (#1425).
 * `onChange` gives the ISO day once it is a real one, else the words as typed, so a half-typed date is never lost or saved.
 */
export function BirthField({ label, value, today, onChange, ahead }: { label: string; value: string; today: string; onChange: (v: string) => void; /** Not a birth but a day to come, years ahead (a passport's last day): the same typing, no age. */ ahead?: boolean }) {
  const [left, setLeft] = useState(false);
  const whole = isoDay.test(value);
  const age = whole ? Number(today.slice(0, 4)) - Number(value.slice(0, 4)) - (today.slice(5) < value.slice(5) ? 1 : 0) : 0;
  return <Text label={label} note={whole && !ahead ? `${plural(age, "year")} old` : "Day, month, year"} inputMode="numeric" autoComplete="off" placeholder="dd/mm/yyyy" valid={whole}
    error={value && !whole && (left || value.length === 10) ? "Not a date yet. Type it as 07/03/1984." : undefined}
    value={whole ? value.split("-").reverse().join("/") : value} onBlur={() => setLeft(true)}
    onChange={(e) => { setLeft(false); const t = typedDate(e.target.value); onChange(birthIso(t, ahead ? "2100-01-01" : today) || t); }} />;
}

/** Every "HH:MM" from one time to another, a step apart. */
export const timesBetween = (from: string, to: string, step: number) => {
  const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const out: string[] = [];
  for (let m = min(from); m <= min(to); m += step > 0 ? step : 30) out.push(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
  return out;
};

/** A time picked from a list, 24-hour: no clock face and no AM/PM. A stored time off the list stays in it. */
export const TimeList = ({ label, value, onChange, times, after }: { label: string; value: string; onChange: (t: string) => void; times: string[]; /** Only later times than this are offered. */ after?: string }) => (
  <Dropdown label={label} value={value} onChange={(e) => onChange(e.target.value)}>
    {[...new Set([...times.filter((t) => !after || t > after), value])].filter(Boolean).sort().map((t) => <option key={t}>{t}</option>)}
  </Dropdown>
);

/** A yes/no choice. */
export const Switch = ({ label, note, on, set }: { label: string; note?: ReactNode; on: boolean; set: (v: boolean) => void }) => (
  <label className="mt-4 flex min-h-11 items-center justify-between gap-4 text-base">
    <span className="min-w-0">{label}{note ? <span className={`mt-0.5 block ${noteText}`}>{note}</span> : null}</span>
    <input type="checkbox" role="switch" checked={on} onChange={(e) => set(e.target.checked)} />
  </label>
);

/** One of several things to tick in a list. */
export const Tick = ({ label, on, set }: { label: ReactNode; on: boolean; set: (v: boolean) => void }) => (
  <label className="flex min-h-11 items-center gap-3 text-base">
    <input type="checkbox" className="h-6 min-h-0 w-6 min-w-0 flex-none accent-[hsl(var(--primary))]" checked={on} onChange={(e) => set(e.target.checked)} />
    <span>{label}</span>
  </label>
);

/** One of a few, all in view. */
export function Seg<T extends string | number>({ options, value, onChange }: { options: [T, string][]; value: T; onChange: (v: T) => void }) {
  return (
    // Wraps to a second line at large text instead of drawing one label over the next.
    <div className="flex flex-wrap gap-1 rounded-xl bg-secondary p-1">
      {options.map(([v, l]) => (
        <button key={String(v)} type="button" aria-pressed={value === v} onClick={() => onChange(v)}
          className="min-h-11 min-w-fit flex-[1_1_0] whitespace-nowrap rounded-lg border px-2 border-transparent text-base font-medium text-foreground/75 transition-colors aria-pressed:bg-card aria-pressed:font-semibold aria-pressed:text-foreground aria-pressed:border-input/40">{l}</button>
      ))}
    </div>
  );
}

/** Any of many. */
export function Chips({ options, value, onChange, addLabel }: { options: string[]; value: string[]; onChange: (v: string[]) => void; addLabel?: string }) {
  const [draft, setDraft] = useState("");
  const all = [...new Set([...options, ...value])].sort((a, b) => a.localeCompare(b));
  const toggle = (o: string) => onChange(value.includes(o) ? value.filter((x) => x !== o) : [...value, o]);
  return (
    <div className="flex flex-wrap gap-1.5">
      {all.map((o) => <button key={o} type="button" className={chip} aria-pressed={value.includes(o)} onClick={() => toggle(o)}>{sentence(o)}</button>)}
      {addLabel ? (
        <input className="h-11 min-w-0 flex-1 rounded-full border bg-background px-3 text-sm" placeholder={addLabel} aria-label={addLabel} value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && draft.trim()) { e.preventDefault(); onChange([...new Set([...value, draft.trim()])]); setDraft(""); } }}
          onBlur={() => { if (draft.trim()) { onChange([...new Set([...value, draft.trim()])]); setDraft(""); } }} />
      ) : null}
    </div>
  );
}

export const WEEK = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
/** The week as seven round buttons, two letters each: a full "Wed" does not fit a thumb-sized button on a phone. */
export const Days = ({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) => (
  <div className="grid grid-cols-7 justify-items-center gap-1.5">
    {WEEK.map((d) => (
      <button key={d} type="button" aria-label={d[0].toUpperCase() + d.slice(1)} aria-pressed={value.includes(d)} onClick={() => onChange(value.includes(d) ? value.filter((x) => x !== d) : [...value, d])}
        className="aspect-square min-h-11 w-full min-w-0 max-w-11 rounded-full border border-input text-sm font-semibold capitalize text-foreground/75 transition-colors aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground">{d.slice(0, 2)}</button>
    ))}
  </div>
);

/**
 * The sheet's foot: one main button, always in view however long the sheet, and
 * for an existing entry a quiet Remove under it.
 */
export function Foot({ busy, save, label = "Save", remove, removeLabel = "Remove", ok = true }: { busy?: boolean; save: () => void; label?: string; remove?: () => void; removeLabel?: string; ok?: boolean }) {
  return (
    <div className="sticky bottom-[calc(-1rem-env(safe-area-inset-bottom))] z-10 -mx-4 -mb-[calc(1rem+env(safe-area-inset-bottom))] mt-4 grid gap-1 bg-card px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3">
      <button type="button" className={`${wide} bg-primary text-primary-foreground ${offPrimary}`} disabled={busy || !ok} onClick={save}>{busy ? "Saving…" : label}</button>
      {remove ? <button type="button" className={`${wide} text-sm text-destructive`} onClick={remove}>{removeLabel}</button> : null}
    </div>
  );
}

/* ---- Navigation and feedback (#285, DESIGN.md §7). Colours, radii and the one shadow come from the tokens in index.css. ---- */

/** Long first names ("Lakshminarayanan") are in no hyphenation dictionary, so at 200% text the browser cut them bare; a soft hyphen after each vowel that precedes a consonant gives it syllable-ish places to break with a hyphen (#918). */
const breakable = (t: string) => t.replace(/\p{L}{13,}/gu, (w) => w.replace(/([aeiou])(?=[^aeiou]\p{L}{2})/giu, "$1\u00AD"));

// A closed sheet drops its history entry with history.back(), which lands later. A sheet opened in between (after a fetch, as Share their link does) must not read that landing as the phone's Back (#965).
let backsInFlight = 0;
let popIsOurs = false;
if (typeof window !== "undefined") window.addEventListener("popstate", () => { popIsOurs = backsInFlight > 0; if (popIsOurs) backsInFlight--; });

/**
 * A sheet: title with Close beside it, one line saying what it is for, body, and a foot
 * that stays in view however long the body. Scrolls inside itself.
 */
export function BottomSheet({ open, onOpenChange, title, label, note, help, children, foot, onBack }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; /** The job's help page (docs/help), under the title. */ help?: string; /** The name a screen reader hears when the sheet shows no title. */ label?: string; note?: ReactNode; children: ReactNode; foot?: ReactNode; /** A sheet's second page: Back above the title. */ onBack?: () => void }) {
  const opener = useRef<HTMLElement | null>(null);
  const close = useRef(onOpenChange); close.current = onOpenChange;
  // A sheet's next page starts at its top; Back returns to where the thumb was. Left alone, the body keeps the last page's scroll and hides the first lines.
  const scroller = useRef<HTMLDivElement>(null);
  const places = useRef<Record<string, number>>({});
  const second = !!onBack;
  useLayoutEffect(() => { if (!open) places.current = {}; }, [open]);
  useLayoutEffect(() => { if (scroller.current) scroller.current.scrollTop = (second ? 0 : places.current[title]) ?? 0; }, [title, second]);
  // Back is how a thumb dismisses a sheet on Android: an open sheet owns one history entry, and Back pops it and closes the sheet (#936).
  useEffect(() => {
    if (!open) return;
    const mark = `sheet-${Math.random().toString(36).slice(2)}`;
    window.history.pushState({ ...window.history.state, sheet: mark }, "");
    let popped = false;
    // Back lands on the entry below ours; a sheet underneath sees its own mark and stays open.
    const onPop = () => {
      if (window.history.state?.sheet === mark) return;
      // Our own back took this sheet's entry with it: put the entry back so the phone's Back still closes the sheet.
      if (popIsOurs) { window.history.pushState({ ...window.history.state, sheet: mark }, ""); return; }
      popped = true; close.current(false);
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // Closed by a tap: drop our entry, unless a sheet that replaced this one in the same moment, or a page move, has since taken the top (Back would undo it).
      if (!popped) setTimeout(() => { if (window.history.state?.sheet === mark) { backsInFlight++; window.history.back(); } }, 0);
    };
  }, [open]);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="mx-auto flex max-h-[88dvh] max-w-xl flex-col gap-0 rounded-t-sheet bg-card p-0 outline-none"
        // The sheet takes the focus, not its first field: that raised the phone's keyboard over half the form before it had been read.
        onOpenAutoFocus={(e) => { const was = document.activeElement as HTMLElement | null; opener.current = was && was !== document.body ? was : null; e.preventDefault(); (e.currentTarget as HTMLElement).focus(); }}
        // Focus goes back to what opened the sheet; when the menu hands it to Search, Search keeps it (#311).
        onCloseAutoFocus={(e) => { e.preventDefault(); const from = opener.current; setTimeout(() => { if (document.activeElement && document.activeElement !== document.body) return; (from?.isConnected ? from : document.querySelector<HTMLElement>('button[aria-label=Menu]'))?.focus(); }, 0); }}>
        {/* The title and Close stay put while the body scrolls, so nothing ever passes under Close (#1425). A very long title at large text scrolls inside its own part. */}
        <div className="max-h-[35dvh] min-h-[52px] flex-none overflow-y-auto pl-4 pr-14 pt-4">
          {onBack ? <BackLink onBack={onBack} /> : null}
          {/* A sheet with no title in the design still names itself to a screen reader (#590). */}
          <SheetTitle className={title ? "hyphens-auto break-words text-xl font-bold" : "sr-only"}>{title ? breakable(title) : label || "Dialog"}</SheetTitle>
        </div>
        {/* The fade softens a row sliced by the scroll edge (#975). */}
        <div ref={scroller} onScroll={(e) => { places.current[title] = e.currentTarget.scrollTop; }} className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-3 [mask-image:linear-gradient(to_bottom,#000_calc(100%-14px),transparent)]">
          {note ? <p className={`-mt-2 mb-3 ${noteText}`}>{note}</p> : null}
          {help ? <div className="-mt-3 mb-1"><HelpLink help={help} /></div> : null}
          {children}
        </div>
        {foot ? <div className="flex-none border-t bg-card px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3">{foot}</div> : <div className="h-[env(safe-area-inset-bottom)] flex-none" />}
      </SheetContent>
    </Sheet>
  );
}

/** Search takes the bar's place: its field sits at the bottom, above the keyboard. */
export function BottomSearch({ value, onChange, onClose, placeholder, label }: { value: string; onChange: (v: string) => void; onClose: () => void; placeholder: string; label: string }) {
  const input = useRef<HTMLInputElement>(null);
  // After the menu's own focus handling has finished; a phone still counts it as the tap that opened search, so the keyboard rises.
  useEffect(() => { const t = setTimeout(() => input.current?.focus(), 30); return () => clearTimeout(t); }, []);
  return (
  <nav aria-label="Search" data-kit="bar" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }} className="fixed inset-x-[var(--bar-gap)] bottom-[calc(var(--bar-gap)+env(safe-area-inset-bottom))] z-40 mx-auto grid min-h-[var(--bar-h)] max-w-xl grid-cols-[auto_1fr_auto] items-center rounded-full border bg-card p-1 shadow-float">
    <SearchIcon className="ml-3 h-5 w-5 flex-none text-muted-foreground" />
    <input ref={input} autoFocus type="text" enterKeyHint="search" placeholder={placeholder} aria-label={label} autoComplete="off" className="min-h-12 min-w-0 bg-transparent px-2 text-base outline-none" value={value} onChange={(e) => onChange(e.target.value)} />
    <button type="button" className="min-h-12 rounded-full px-3.5 font-semibold text-primary" onClick={onClose}>Cancel</button>
  </nav>
  );
}

/** A screen to go to, two across: its name and, when there is one, a live fact ("65 in house"). */
export const Tile = ({ title, facts, onClick, href }: { title: ReactNode; facts?: ReactNode; onClick?: () => void; href?: string }) => {
  const cls = "flex min-h-14 flex-col justify-center rounded-xl border bg-card px-3 py-2 text-left active:bg-secondary";
  const body = <><span className="line-clamp-3 text-row font-semibold leading-snug">{title}</span>{facts ? <span className="text-sm text-muted-foreground">{facts}</span> : null}</>;
  return href ? <a className={cls} href={href} target="_blank" rel="noopener noreferrer" onClick={onClick}>{body}</a> : <button type="button" className={cls} onClick={onClick}>{body}</button>;
};

/** One row: title, up to two facts, one trailing fact, and a flag line only when something needs doing. */
export const Row = ({ title, facts, trailing, flag, onClick, href, faint, action }: { title: ReactNode; facts?: ReactNode; trailing?: ReactNode; flag?: ReactNode; /** One button beside the row that settles it without opening it (#1436); under the name at large text. */ action?: ReactNode; onClick?: () => void; /** A row that leaves the app (WhatsApp) is a link, so it can be opened in a new tab. */ href?: string; /** Listed but not available: greyed out, and with no onClick it cannot be tapped. */ faint?: boolean }) => {
  const body = (
    <>
      {/* An arrow alone needs no line of its own at large text; words do. */}
      <span className={trailing === "›" ? "min-w-0 flex-1" : "min-w-[min(100%,11rem)] flex-1"}>
        <span className="line-clamp-3 text-row font-semibold">{title}</span>
        {facts ? <span className="block text-sm text-muted-foreground">{facts}</span> : null}
        {flag ? <span className="block text-sm font-semibold text-destructive">{flag}</span> : null}
      </span>
      {trailing ? <span className="ml-auto flex-none text-sm text-muted-foreground">{trailing}</span> : null}
    </>
  );
  // The name keeps 11rem; at large text the trailing fact goes under it rather than squeezing it to a few letters.
  const cls = `flex min-h-[56px] w-full flex-wrap items-center gap-x-3 border-b border-border px-3 py-2 text-left last:border-b-0${faint ? " opacity-60" : ""}`;
  if (action) return (
    <div className="flex flex-wrap items-center justify-end border-b border-border pr-2 last:border-b-0">
      <button type="button" className="flex min-h-[56px] min-w-[min(100%,11rem)] flex-1 flex-wrap items-center gap-x-3 px-3 py-2 text-left" onClick={onClick}>{body}</button>
      {action}
    </div>
  );
  if (href) return <a className={cls} href={href} target="_blank" rel="noopener noreferrer" onClick={onClick}>{body}</a>;
  return onClick ? <button type="button" className={cls} onClick={onClick}>{body}</button> : <div className={cls}>{body}</div>;
};

/** White, radius 12, hairlines, a caption header with a count. */
export const ListGroup = ({ title, count, children }: { title?: string; /** A bare number, or words when a number alone would not say what it counts ('4 free'). */ count?: number | string; children: ReactNode }) => (
  <section>
    {title ? <div className="flex justify-between px-1 pb-1.5 pt-3 text-xs font-semibold uppercase tracking-[0.05em] text-muted-foreground">{title}{count !== undefined ? <span className="font-normal normal-case tracking-normal">{count}</span> : null}</div> : null}
    {/* A change line is flush on its own; inside a group it lines up with the rows. */}
    <div className="overflow-hidden rounded-xl bg-card [&>.change-line]:px-3">{children}</div>
  </section>
);

/** The inbox behind the pill: sections, each a list of rows; empty sections do not show. */
export function InboxSheet({ open, onOpenChange, title, sections, empty = "Nothing needs you.", children, foot, help, after }: { foot?: ReactNode; /** A quiet line that ends the list. */ after?: ReactNode; help?: string; open: boolean; onOpenChange: (o: boolean) => void; title: string; sections: { name: string; /** What needs action; information rows are not counted. */ count: number; body: ReactNode }[]; empty?: string; children?: ReactNode }) {
  const shown = sections.filter((x) => x.body);
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title={title} foot={foot} help={help}>
      {children}
      {shown.length ? shown.map((x) => <div key={x.name}><div className="pb-1 pt-3 text-xs font-semibold uppercase tracking-[0.05em] text-muted-foreground">{x.name}{x.count > 0 ? ` · ${x.count}` : ""}</div>{x.body}</div>) : <Empty text={empty} />}
      {after}
    </BottomSheet>
  );
}

/** Under a field that changes other things: one live line saying what will change. */
export const Consequence = ({ children }: { children: ReactNode }) => <p role="status" className="mt-2 rounded-xl bg-secondary px-3 py-2 text-sm font-semibold text-primary">{children}</p>;

/** "Discharge summary · 5 of 8 ready", with a slim line. Informs, never blocks. */
export const ChecklistBar = ({ label, done, total, onClick, unit = "ready", missing }: { label: string; done: number; total: number; onClick: () => void; unit?: string; /** What is left, named, so the admin need not open it to know. */ missing?: string[] }) => done >= total ? (
  // Finished, it only confirms: one quiet line, so the top of the card goes to what still needs doing.
  <button type="button" onClick={onClick} className="flex min-h-11 w-full items-center justify-between text-left text-sm">
    <span className="font-semibold">{label}</span><span className="text-muted-foreground">✓ All {total} {unit} ›</span>
  </button>
) : (
  <button type="button" onClick={onClick} className="block w-full rounded-xl border bg-card px-3 py-2.5 text-left">
    <span className="flex justify-between text-sm font-semibold"><span>{label}</span><span className="text-muted-foreground">{done} of {total} {unit}</span></span>
    <span className="mt-2 block h-1 overflow-hidden rounded-full bg-secondary"><span className="block h-full rounded-full bg-primary" style={{ width: `${total ? (done / total) * 100 : 0}%` }} /></span>
    {missing?.length ? <span className="mt-1.5 block text-sm text-muted-foreground">Still to do: {missing.join(", ")}</span> : null}
  </button>
);

/** Dated changes in order; each starts where the last ended. */
export const Timeline = ({ items }: { items: { key: string; from: string; title: string; note?: string; onClick?: () => void }[] }) => (
  <ol className="border-l-2 border-primary/30 pl-3">
    {items.map((i) => (
      <li key={i.key} className="py-1.5">
        <button type="button" disabled={!i.onClick} onClick={i.onClick} className="block min-h-11 w-full text-left">
          <span className="block text-sm font-semibold text-muted-foreground">From {i.from}</span>
          <span className="block text-base font-semibold">{i.title}</span>
          {i.note ? <span className={`block ${noteText}`}>{i.note}</span> : null}
        </button>
      </li>
    ))}
  </ol>
);

/** A list of options: name, one line, a trailing fact; the chosen one has a border and a check. Edit opens the catalogue. */
export function Picker<T extends string>({ options, value, onChange, onEdit }: { options: { id: T; name: string; note?: string; fact?: string; faint?: boolean }[]; value: T | ""; onChange: (id: T) => void; onEdit?: () => void }) {
  // Opened with one already chosen (or ready), it is in view rather than somewhere down the list.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" }); }, []);
  return (
    <div ref={box} className="grid gap-2">
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)}
          className={`flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border-[1.5px] border-border px-3 py-2 text-left aria-pressed:border-primary aria-pressed:bg-secondary ${o.faint ? "opacity-60" : ""}`}>
          {/* At large text the price goes under the name rather than squeezing its line to a word a row (#903). */}
          <span className="min-w-[min(10rem,100%)] flex-1"><b className="block text-base">{o.name}</b>{o.note ? <span className={`block ${noteText}`}>{o.note}</span> : null}</span>
          {o.fact ? <span className="flex-none text-sm text-muted-foreground">{o.fact}</span> : null}
          {value === o.id ? <span aria-hidden className="flex-none font-bold text-primary">✓</span> : null}
        </button>
      ))}
      {onEdit ? <button type="button" className="min-h-11 text-sm font-semibold text-primary" onClick={onEdit}>Edit the list</button> : null}
    </div>
  );
}

/** The main action, and beneath it one quiet alternative. Never two fills. */
export const TwoFoot = ({ main, onMain, alt, onAlt, busy, ok = true }: { main: string; onMain: () => void; alt: string; onAlt: () => void; busy?: boolean; ok?: boolean }) => (
  <div className="grid gap-1">
    <button type="button" className={`${wide} bg-primary text-base text-primary-foreground ${offPrimary}`} disabled={busy || !ok} onClick={onMain}>{busy ? "Saving…" : main}</button>
    <button type="button" className={`${wide} text-sm font-semibold text-primary`} disabled={busy || !ok} onClick={onAlt}>{alt}</button>
  </div>
);

/** Done, with a way back: one line, one Undo, five seconds. */
/**
 * An Undo's write: when the other phone of a shared login changed it since, the
 * server refuses and the admin chooses (#900, #911). `send(true)` writes regardless.
 */
export async function undoWrite(send: (anyway: boolean) => Promise<Response | null>, after?: () => unknown, anyway = false): Promise<boolean> {
  const res = await send(anyway).catch(() => null);
  const why = res && !res.ok ? await res.clone().json().catch(() => ({})) : null;
  if (why?.reason === "CHANGED_SINCE") toast.error(why.message, { duration: 8000, action: { label: "Undo anyway", onClick: () => { void undoWrite(send, after, true); } } });
  else if (!res?.ok) toast.error(res ? await saveError(res, "That could not be undone.") : "That could not be undone.");
  await after?.();
  return !!res?.ok;
}

/** Undo a batch of moves (leave, "Not in", fix-it, Log), asking first when changed since. */
export const undoBatch = (batchId: string, after?: () => unknown) =>
  undoWrite((anyway) => fetch(`${API_BASE}/replan/undo`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ batch_id: batchId, anyway }) }), after);

export const toastUndo = (text: string, undo: () => unknown, position?: "top-center") => toast(text, { duration: 5000, position, action: { label: "Undo", onClick: () => { void undo(); } } });

/** A job's help page under docs/help, by its story slug. */
export const HelpLink = ({ help }: { help: string }) => <QuietLink href={`https://github.com/jpysh/ruta/blob/main/docs/help/${help}.md`} target="_blank" rel="noopener noreferrer">How this works</QuietLink>;

/** Each refusal reason the server sends, with the story page that explains it (#1338). One list, so a new reason is added here once. */
const REFUSAL_HELP: Record<string, string> = Object.fromEntries([
  ["s4-book-or-move", "STAFF_BUSY ROOM_BUSY PATIENT_BUSY STAFF_SHORT GENDER_MISMATCH AMENITIES_MISSING CENTRE_HOURS CENTER_HOLIDAY THERAPY_OFF NOT_FOR_PATIENT PATIENT_REST_DAY NO_MATCHING_TIME_SLOTS NO_ROOM_AVAILABLE NO_STAFF_AVAILABLE WINDOW_TOO_NARROW OUT_OF_RANGE STAY_TOO_SHORT"],
  ["s2-fix-the-day", "STAFF_OFF ROOM_OFF STAFF_IN_EVENT PATIENT_OFF"],
  ["s8-consultation-and-round", "NOT_STAYING ROOM_TAKEN"],
].flatMap(([slug, reasons]) => reasons.split(" ").map((r) => [r, slug])));

/** Toast options for a refusal: its help page under the message, when the reason has one. */
export const refusalHelp = (reason?: string) => (reason && REFUSAL_HELP[reason] ? { description: <HelpLink help={REFUSAL_HELP[reason]} /> } : {});

/** Empty: one line saying why, the action if there is one, and the job's help page (docs/help) if it has one. */
export const Empty = ({ text, action, help }: { text: string; action?: ReactNode; help?: string }) => (
  <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-base text-muted-foreground"><span>{text}</span>{action}
    {help ? <HelpLink help={help} /> : null}</div>
);

/** Loading: rows the height of real ones, and nothing at all for the first 300ms. */
export function Loading({ rows = 4 }: { rows?: number }) {
  const [late, setLate] = useState(false);
  useEffect(() => { const t = setTimeout(() => setLate(true), 300); return () => clearTimeout(t); }, []);
  if (!late) return null;
  return <div aria-busy="true" aria-label="Loading" className="overflow-hidden rounded-xl bg-card">{Array.from({ length: rows }, (_, i) => <div key={i} className="h-14 animate-pulse border-b border-border bg-secondary/40 last:border-b-0" />)}</div>;
}

/** Error: where it happened, what failed, a retry. */
export const ErrorLine = ({ text, retry }: { text: string; retry?: () => void }) => (
  <div role="alert" className="flex items-center justify-between gap-3 rounded-xl bg-destructive/10 px-3 py-2.5 text-sm text-destructive"><span>{text}</span>{retry ? <button type="button" className="min-h-11 flex-none font-semibold" onClick={retry}>Try again</button> : null}</div>
);

/**
 * Booking on one sheet (story 5). "Who" first: at most five suggestions, and the
 * search field (`SearchField`, in the sheet's foot, at the bottom above the keyboard)
 * filters everyone. Choosing one fills the rest in place.
 */
export function WhoPicker<T extends { id: string; name: string; note?: string }>({ groups, all, q, chosen, onChoose, onAdd }: { groups: { title: string; list: T[] }[]; all: T[]; q: string; chosen: string | null; onChoose: (p: T) => void; /** When nobody matches, the typed name as a new patient (#330); with nobody staying, a blank one (#1413). */ onAdd?: (name: string) => void }) {
  const ql = q.trim().toLowerCase();
  const row = (p: T) => <Row key={p.id} title={p.name} facts={p.note} trailing={chosen === p.id ? "✓" : undefined} onClick={() => onChoose(p)} />;
  if (ql) {
    const list = all.filter((p) => p.name.toLowerCase().includes(ql)).slice(0, 8);
    if (!list.length && onAdd) return <ListGroup title="No one found"><Row title={inWords(`Add “${q.trim()}” as a new patient`)} trailing="+" onClick={() => onAdd(q.trim())} /></ListGroup>;
    return <ListGroup title="Matches">{list.length ? list.map(row) : <Empty text="No one found." />}</ListGroup>;
  }
  const shown = groups.filter((g) => g.list.length);
  return <div>{shown.length ? shown.map((g) => <ListGroup key={g.title} title={g.title} count={g.list.length}>{g.list.map(row)}</ListGroup>) : <><Empty text="No one is staying on this day." />{onAdd ? <ListGroup><Row title={inWords("Add a new patient")} trailing="+" onClick={() => onAdd("")} /></ListGroup> : null}</>}</div>;
}

/** The field at the bottom of a sheet, above the keyboard: the same box as Search in the bar. */
export const SearchField = ({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) => (
  <div className="flex h-12 items-center gap-2 rounded-full border bg-background px-3 focus-within:border-primary focus-within:shadow-[0_0_0_3px_hsl(var(--primary)/0.18)]">
    <SearchIcon className="h-5 w-5 flex-none text-muted-foreground" />
    <input type="text" enterKeyHint="search" autoComplete="off" placeholder={placeholder} aria-label={placeholder} className="h-full min-w-0 flex-1 bg-transparent text-base outline-none" value={value} onChange={(e) => onChange(e.target.value)} />
  </div>
);

/**
 * A line: label on the left, the value on the right, tap to change ("Therapist · Kriti ›").
 * With `select` (a <select> or date box) the phone's own list opens under the tap, so a
 * line changes in one tap. With no `onClick` and no `select` it only tells.
 */
export const ChangeLine = ({ label, value, onClick, select, faint }: { label: string; value: ReactNode; onClick?: () => void; select?: ReactNode; faint?: boolean }) => {
  const cls = "change-line relative flex min-h-12 w-full flex-wrap items-center justify-between gap-x-3 border-b border-border py-2 text-left last:border-b-0";
  const inner = (
    <>
      <span className={noteText}>{label}</span>
      <span className={`ml-auto flex min-w-[min(100%,11rem)] items-center justify-end gap-1 ${faint ? "text-muted-foreground" : "font-semibold"}`}><span className="line-clamp-3 text-right">{value}</span>{onClick || select ? <span aria-hidden className="text-muted-foreground">›</span> : null}</span>
      {select}
    </>
  );
  return onClick ? <button type="button" onClick={onClick} className={cls}>{inner}</button> : <div className={cls}>{inner}</div>;
};

/** A fact that needs its whole text (a plan, a meal): label above, the words wrapped below, a › when a tap edits it. */
export const TextRow = ({ label, children, onClick, faint }: { label: string; children: ReactNode; onClick?: () => void; faint?: boolean }) => {
  const cls = "flex min-h-12 w-full items-center gap-3 border-b border-border px-3 py-2.5 text-left last:border-b-0";
  const body = (<>
    <span className="min-w-0 flex-1"><span className={`block ${noteText}`}>{label}</span><span className={`block whitespace-pre-line text-base ${faint ? "text-muted-foreground" : ""}`}>{children}</span></span>
    {onClick ? <span aria-hidden className="flex-none text-muted-foreground">›</span> : null}
  </>);
  return onClick ? <button type="button" className={cls} onClick={onClick}>{body}</button> : <div className={cls}>{body}</div>;
};

/** The phone's calendar laid over a ChangeLine, the way DateRow does it. */
export const LineDate = ({ label, value, onChange, min }: { label: string; value: string; onChange: (iso: string) => void; min?: string }) => (
  <input type="date" aria-label={label} value={value.slice(0, 10)} min={min} className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
    onClick={(e) => { try { (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.(); } catch { /* already open */ } }}
    onChange={(e) => { if (e.target.value) onChange(e.target.value); }} />
);

/** The <select> laid over a ChangeLine: invisible, whole-row, so the tap lands on it. Free choices first; busy ones stay in the list, greyed. */
export const LineSelect = ({ label, value, onChange, free, busy = [], busyLabel = "Busy then" }: { label: string; value: string; onChange: (v: string) => void; free: { id: string; name: string; tag?: string }[]; busy?: { id: string; name: string; why?: string }[]; busyLabel?: string }) => (
  <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0">
    {free.map((o) => <option key={o.id} value={o.id}>{o.name}{o.tag ? ` · ${o.tag}` : ""}</option>)}
    {busy.length ? <optgroup label={busyLabel}>{busy.map((o) => <option key={o.id} value={o.id} disabled>{o.name}{o.why ? ` · ${o.why}` : ""}</option>)}</optgroup> : null}
  </select>
);

let currency = "Rs";
/** The centre's symbol, read from Settings when the app opens (#609). */
export const setCurrency = (symbol?: string | null) => { currency = symbol?.trim() || "Rs"; };
/** "Rs 70,750" or "$1,600": whole units, reference figures, never an invoice (#53). Rupees group the Indian way; a letter symbol gets a space. */
// A non-breaking space, so a wrapped line never leaves "Rs" at the end and the number under it.
export const money = (n: number) => `${currency}${/[A-Za-z]$/.test(currency) ? "\u00a0" : ""}${n.toLocaleString(currency === "Rs" || currency === "₹" ? "en-IN" : "en-GB")}`;

/**
 * Today and Tomorrow above the phone's own calendar: most changes start on one of them.
 * The chosen day is shown on the calendar row either way.
 */
/** One-tap stay lengths under a Leaving date (#1212): "7 · 14 · 21 nights" from the arrival, or "+1 · +3 · +7" on a stay being changed. */
export function NightChips({ from, value, steps, plus, onChange }: { from: string; value: string; steps: number[]; plus?: boolean; onChange: (iso: string) => void }) {
  const at = (n: number) => new Date(Date.parse(`${from}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  return (
    <div className="flex flex-wrap gap-1.5 px-1 py-2">
      {steps.map((n) => <button key={n} type="button" aria-pressed={value === at(n)} onClick={() => onChange(at(n))} className={`${chip} flex-none`}>{plus ? `+${n}` : n}</button>)}
      <span className="self-center text-sm text-muted-foreground">nights</span>
    </div>
  );
}

export function QuickDates({ label, value, today, onChange, min, max }: { label: string; value: string; today: string; onChange: (iso: string) => void; min?: string; max?: string }) {
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const ok = (iso: string) => (!min || iso >= min) && (!max || iso <= max);
  return (
    <div>
      <div className="mt-3 flex gap-1.5">
        {([["Today", today], ["Tomorrow", tomorrow]] as const).map(([name, iso]) => (
          <button key={name} type="button" disabled={!ok(iso)} aria-pressed={value === iso} onClick={() => onChange(iso)} className={`${chip} disabled:opacity-40`}>{name}</button>
        ))}
      </div>
      <div className="mt-1"><DateRow label={label} value={value} min={min} max={max} onChange={onChange} /></div>
    </div>
  );
}

/** The foot of a BottomSheet (its `foot` slot): one main button, and for something that exists a quiet destructive line under it. */
export function SheetFoot({ busy, save, label = "Save", remove, removeLabel = "Delete", ok = true, tone }: { tone?: "destructive"; busy?: boolean; save: () => void; label?: string; remove?: () => void; removeLabel?: string; ok?: boolean }) {
  return (
    <div className="grid gap-1">
      <button type="button" className={`${wide} ${tone === "destructive" ? "border-[1.5px] border-destructive text-destructive" : `bg-primary text-primary-foreground ${offPrimary}`}`} disabled={busy || !ok} onClick={save}>{busy ? "Saving…" : label}</button>
      {remove ? <button type="button" className={`${wide} text-sm text-destructive`} onClick={remove}>{removeLabel}</button> : null}
    </div>
  );
}

/** A list's first row when the list has somewhere else to go: "Add from the library ›". */
export const LinkRow = ({ label, value, onClick }: { label: string; value?: ReactNode; onClick: () => void }) => (
  <div className="px-3"><ChangeLine label={label} value={value ?? ""} onClick={onClick} /></div>
);

/** A row whose trailing control is a switch: the name, one line of state, and the switch at the right (#288). `locked` shows a lock and cannot be switched. */
export const SwitchRow = ({ title, facts, on, set, locked, flag, children }: { title: ReactNode; facts?: ReactNode; on: boolean; set: (v: boolean) => void; locked?: boolean; flag?: ReactNode; children?: ReactNode }) => (
  <div className="border-b border-border px-3 py-2 last:border-b-0">
    {/* At large text the switch drops under the words rather than squeeze them to a word a line (#1334). */}
    <label className="flex min-h-[48px] flex-wrap items-center gap-3">
      <span className="min-w-0 flex-1 basis-48">
        <span className="block text-base font-semibold">{title}</span>
        {facts ? <span className="block text-sm text-muted-foreground">{facts}</span> : null}
        {flag ? <span className="block text-sm font-semibold text-notice">{flag}</span> : null}
      </span>
      <span className="ml-auto flex items-center gap-3">
        {locked ? <Lock aria-label="Always on" className="h-4 w-4 flex-none text-muted-foreground" /> : null}
        <input type="checkbox" role="switch" aria-label={typeof title === "string" ? title : undefined} checked={on} disabled={locked} onChange={(e) => set(e.target.checked)} />
      </span>
    </label>
    {children}
  </div>
);

/** A photo chosen from the phone, as a button: the browser's own "Choose File · No file chosen" is cut off on a phone (#265 P4). */
export const PickPhoto = ({ id, has, disabled, onPick }: { id: string; has: boolean; disabled?: boolean; onPick: (f?: File) => void }) => (
  <label className="flex min-h-11 cursor-pointer items-center rounded-full border px-4 font-semibold">
    {has ? "Change photo" : "Choose a photo"}
    <input id={id} type="file" accept="image/png,image/jpeg" className="sr-only" disabled={disabled} onChange={(e) => { onPick(e.target.files?.[0]); e.target.value = ""; }} />
  </label>
);

/** A caption over a part of a long sheet or page ("Centre", "Letterhead"): the same words ListGroup puts over its list. */
export const SectionHead = ({ children }: { children: ReactNode }) => <div className="pb-1.5 pt-5 text-xs font-semibold uppercase tracking-[0.05em] text-muted-foreground">{children}</div>;

/** One dated line of a record (the Log): time, the sentence wrapped in full (a long therapy name breaks inside the card at large text, #1151), who did it, and one action such as Undo. */
export const EntryRow = ({ time, text, by, muted, action }: { time: string; text: ReactNode; by?: ReactNode; muted?: boolean; action?: { label: string; run: () => void } }) => (
  <div className="flex min-h-[56px] items-start gap-3 border-b border-border px-3 py-2.5 last:border-b-0">
    <span className="w-12 flex-none pt-px text-base font-semibold tabular-nums">{time}</span>
    <span className="min-w-0 flex-1">
      <span className={`block break-words text-base leading-snug ${muted ? "text-muted-foreground" : ""}`}>{text}</span>
      {by ? <span className={`block ${noteText}`}>{by}</span> : null}
    </span>
    {action ? <button type="button" className="-my-1 min-h-11 flex-none rounded-full px-3 text-sm font-bold text-primary" onClick={action.run}>{action.label}</button> : null}
  </div>
);

/** An inbox item: what it is, one or two facts, and its actions as quiet buttons under it. `stacked` puts a choice of actions one under another. */
export const ItemRow = ({ title, facts, children, stacked, form }: { title: ReactNode; facts?: ReactNode; children?: ReactNode; stacked?: boolean; /** The children are fields, one under another, not actions. */ form?: boolean }) => (
  <div className="border-b border-border px-3 py-2.5 last:border-b-0">
    <span className="block text-base font-semibold leading-snug">{title}</span>
    {facts ? <span className={`block ${noteText}`}>{facts}</span> : null}
    {children ? <div className={form ? "mt-1 grid gap-1" : `mt-1 flex gap-1 ${stacked ? "flex-col items-end" : "flex-wrap justify-end"}`}>{children}</div> : null}
  </div>
);

/* ---- Session 8 (#285): the card, sign-in, setup and the private links ---- */

const btnKinds = { primary: `bg-primary text-primary-foreground ${offPrimary}`, secondary: "border-[1.5px] border-border", quiet: "text-primary", destructive: "text-destructive" };
const btnClass = (kind: keyof typeof btnKinds, inline?: boolean) => `inline-flex min-h-11 items-center justify-center rounded-full ${kind === "quiet" || kind === "destructive" ? "px-2" : "px-4"} font-semibold ${kind === "primary" ? "" : "disabled:opacity-50"} ${inline ? "" : "w-full"} ${btnKinds[kind]}`;

/** A button that says its action: primary (fill), secondary (border), quiet (text) or destructive (alert text). One primary per view. `inline` gives it its own width, not the row's. */
export const Btn = ({ kind = "secondary", inline, className = "", onClick, disabled, ...rest }: { kind?: keyof typeof btnKinds; inline?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) => {
  // A save on a slow network is tapped again; while its promise is out, further taps do nothing (#849).
  const [busy, setBusy] = useState(false);
  const out = useRef(false);
  return (
    <button type="button" {...rest} disabled={disabled || busy} aria-busy={busy || undefined} className={`${btnClass(kind, inline)} ${className}`}
      onClick={(e) => {
        if (out.current) return;
        const r: unknown = onClick?.(e);
        if (r instanceof Promise) { out.current = true; setBusy(true); r.finally(() => { out.current = false; setBusy(false); }); }
      }} />
  );
};

/** A button that leaves the app (WhatsApp, a PDF): a link, so it opens in a new tab, in a button's look. */
export const LinkBtn = ({ kind = "secondary", inline, className = "", ...rest }: { kind?: keyof typeof btnKinds; inline?: boolean } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
  <a target="_blank" rel="noopener noreferrer" {...rest} className={`${btnClass(kind, inline)} ${className}`} />
);

/** A small state word on a card ("Finished", "Didn't come", "In progress"). The word carries the state; the tint only backs it. */
export const Tag = ({ tone = "quiet", children }: { tone?: "quiet" | "good" | "alert" | "now"; children: ReactNode }) => (
  <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${{ quiet: "bg-secondary text-muted-foreground", good: "bg-secondary text-primary", alert: "bg-destructive/10 text-destructive", now: "bg-now/10 text-now" }[tone]}`}>{children}</span>
);

/** What is wrong, in words, with the fix under it. Alert tint only when it must be fixed now. */
export const Callout = ({ tone = "plain", title, children, actions }: { tone?: "alert" | "notice" | "plain"; title: ReactNode; children?: ReactNode; actions?: ReactNode }) => (
  <div role="group" aria-label={typeof title === "string" ? title : undefined} className={`rounded-xl px-3 py-2.5 ${tone === "alert" ? "bg-destructive/10" : tone === "notice" ? "bg-notice-bg text-notice" : "bg-secondary"}`}>
    <b className={`block text-sm ${tone === "alert" ? "text-destructive" : ""}`}>{title}</b>
    {children ? <span className="block text-sm">{children}</span> : null}
    {actions ? <div className="mt-0.5 flex flex-wrap justify-end gap-1">{actions}</div> : null}
  </div>
);

/** One line across the top of every screen for something only the admin can fix; it has no close, it goes when the fix is made (#1173). */
export const Strip = ({ children, action, onAction, onLater }: { children: ReactNode; action: string; onAction: () => void; /** "Later": hidden until tomorrow, so a reminder does not crowd large text all day (#1290). */ onLater?: () => void }) => (
  <div role="status" className="mt-2 flex flex-wrap items-center justify-between gap-x-3 rounded-xl bg-destructive/10 px-3 text-sm">
    <span className="py-2">{children}</span>
    <span className="flex shrink-0 gap-3">
      {onLater ? <button type="button" className="min-h-11 font-semibold text-muted-foreground" onClick={onLater}>Later</button> : null}
      <button type="button" className="min-h-11 font-semibold text-destructive underline" onClick={onAction}>{action}</button>
    </span>
  </div>
);

/** Back, for BottomSheet's `onBack`. */
const BackLink = ({ onBack }: { onBack: () => void }) => (
  <button type="button" className="-ml-1 -mt-2 mb-1 flex min-h-11 items-center px-1 font-semibold text-primary" onClick={onBack}>‹ Back</button>
);

/** A screen that is not the app (sign-in, setup, a private link): the page colour, one centred column, the sheet's gutter. */
export const FullPage = ({ title, note, children }: { title?: ReactNode; note?: ReactNode; children: ReactNode }) => (
  <main className="min-h-dvh bg-background px-4 pb-10 pt-[min(2rem,32px)]">
    <div className="mx-auto max-w-md">
      {title ? <h1 className="text-xl font-bold">{title}</h1> : null}
      {note ? <p className={`mt-1 ${noteText}`}>{note}</p> : null}
      {children}
    </div>
  </main>
);

/** Whatever a small link reads as: quiet, primary, 44 high. */
export const QuietLink = ({ className = "", ...rest }: AnchorHTMLAttributes<HTMLAnchorElement>) => (
  <a className={`inline-flex min-h-11 items-center text-sm font-semibold text-primary ${className}`} {...rest} />
);

/** A refused save says the server's reason (a closed day, a limit) rather than a bare failure (#874). */
export async function saveError(res: Response, fallback = "That could not be saved."): Promise<string> {
  const body = await res.clone().json().catch(() => null);
  return body?.message || body?.error || fallback;
}

/** Deletes that take something back; a refused one says the server's reason, or the admin believes it is gone (#882). */
export async function deleteAll(urls: string[], init: RequestInit = {}): Promise<boolean> {
  const answers = await Promise.all(urls.map((u) => fetch(u, { ...init, method: "DELETE" }).catch(() => null)));
  const bad = answers.find((r) => !r?.ok);
  if (bad === undefined) return true;
  toast.error(bad ? await saveError(bad, "That could not be undone.") : "That could not be undone.");
  return false;
}

/**
 * A week at a glance (#1213): rows down, seven nights across, each booking a bar. A bar opens what it
 * is; an empty night offers to fill it. Built for a phone: the label column is narrow and nights share
 * the rest, so the whole week fits 375px without a sideways scroll.
 */
export type WeekBar = { key: string; from: number; to: number; text: string; onClick: () => void };
export function WeekBars({ days, rows }: { days: { label: string; today?: boolean }[]; rows: { id: string; label: string; lanes: WeekBar[][]; onEmpty?: (night: number) => void }[] }) {
  const cols = { gridTemplateColumns: `3rem repeat(${days.length}, minmax(0, 1fr))` };
  return (
    <div className="rounded-2xl bg-card">
      <div className="grid border-b border-border px-1 py-1.5 text-center text-xs font-semibold text-muted-foreground" style={cols}>
        <span />{days.map((d, i) => <span key={i} className={d.today ? "text-primary" : ""}>{d.label}</span>)}
      </div>
      {rows.map((r) => (
        <div key={r.id} className="border-b border-border px-1 last:border-0">
          {(r.lanes.length ? r.lanes : [[]]).map((lane, li) => (
            <div key={li} className="grid min-h-11 items-center gap-y-0.5" style={cols}>
              <span className="truncate text-sm font-semibold" style={{ gridRow: 1, gridColumn: 1 }}>{li === 0 ? r.label : ""}</span>
              {r.onEmpty ? days.map((_, d) => lane.some((b) => b.from <= d && d < b.to) ? null : (
                <button key={`e${d}`} type="button" aria-label={`${r.label}, ${days[d].label}: free`} onClick={() => r.onEmpty!(d)} className="h-11" style={{ gridRow: 1, gridColumn: d + 2 }} />
              )) : null}
              {lane.map((b) => (
                <button key={b.key} type="button" onClick={b.onClick} title={b.text}
                  className="mx-px h-9 truncate rounded-lg bg-[hsl(var(--primary)/0.16)] px-1.5 text-left text-xs font-semibold text-foreground"
                  style={{ gridRow: 1, gridColumn: `${Math.max(b.from, 0) + 2} / ${Math.min(b.to, days.length) + 2}` }}>{b.text}</button>
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
