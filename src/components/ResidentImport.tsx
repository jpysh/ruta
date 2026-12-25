import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { toast } from "sonner";
import { BottomSheet } from "@/components/BottomBar";
import { Area, Btn, ListGroup, Seg, Tag, datePair, dayYear, noteText, plural, properNoun, saveError } from "@/components/kit";
import { API_BASE } from "@/lib/apiBase";
import { readList } from "@/lib/readPhoto";
import { inWords } from '@/lib/words';

/** A resident row from a spreadsheet, as the server read it (#741). An empty `problems` is ready to save. */
export type Resident = { name: string; gender: "" | "female" | "male" | "other"; arriving: string; leaving: string; phone: string; problems: string[]; /** It says no dates at all. */ undated?: boolean };

const SAY: Record<string, string> = {
  no_name: "No name",
  no_gender: "Woman or man?",
  bad_date: "Dates could not be read",
  leaving_past: "Already left",
  leaving_before_arriving: "Leaves before arriving",
  invalid: "Cannot be saved as it is",
};

/** The rows are read and judged by the server, never here, so a fixed row is sent back to be checked again. */
export async function checkResidents(text: string): Promise<Resident[]> {
  const res = await fetch(`${API_BASE}/patients/import/check`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
  if (!res.ok) { toast.error("Those rows could not be read. Try again."); return []; }
  const { rows } = await res.json();
  return rows.map((r: Resident & { gender: Resident["gender"] | null; arriving: string | null; leaving: string | null }) => ({ ...r, gender: r.gender ?? "", arriving: r.arriving ?? "", leaving: r.leaving ?? "" }));
}

/** Rows that say nothing of dates come for these; one whose dates could not be read stays red. */
export async function checkWithStay(text: string, arriving: string, leaving: string): Promise<Resident[]> {
  const got = await checkResidents(text);
  return got.some((r) => r.undated) ? checkResidents(asTable(got.map((r) => (r.undated ? { ...r, arriving, leaving } : r)))) : got;
}

const asTable = (rows: Resident[]) => ["name\tgender\tarriving\tleaving\tphone", ...rows.map((r) => [r.name, r.gender, r.arriving, r.leaving, r.phone].join("\t"))].join("\n");

/** An Excel file as the rows its first sheet holds, one tab between cells, dates as days. The reader is fetched only now: most days nobody needs it. */
async function excelText(file: File): Promise<string> {
  // The single-thread one: the page's security policy allows no worker made on the spot.
  const { readSheet } = await import("read-excel-file/universal-single-thread");
  const cell = (c: unknown) => (c === null || c === undefined ? "" : c instanceof Date ? c.toISOString().slice(0, 10) : String(c).replace(/[\t\r\n"]+/g, " ").trim());
  return (await readSheet(file)).map((r) => r.map(cell).join("\t")).join("\n");
}

/** A printed list photographed, a PDF, an Excel file or a CSV: whatever the list came as (#1426). */
export function FromFile({ onText }: { onText: (text: string) => unknown }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const read = async (f: File) => {
    setBusy(true);
    try {
      const picture = /^image\//.test(f.type) || /\.pdf$/i.test(f.name);
      const text = picture ? await readList(f) : /\.xlsx$/i.test(f.name) ? await excelText(f) : await f.text();
      if (text.trim()) await onText(text);
      else toast.error(picture ? inWords("No patients could be read there. Take the photo straight on, in good light, or paste the list.") : "That file has no rows in its first sheet.");
    } catch (e) { toast.error((e as Error).message && e instanceof Error && e.name === "Error" ? e.message : "That file could not be read. Try a photo, a PDF, Excel (.xlsx) or CSV, or paste the list."); } finally { setBusy(false); }
  };
  return (
    <>
      <input ref={input} type="file" aria-label="Choose a photo or file" accept="image/*,.pdf,.xlsx,.csv,.tsv,.txt,application/pdf,text/csv,text/plain" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void read(f); }} />
      <Btn className="mt-3" disabled={busy} onClick={() => input.current?.click()}>{busy ? "Reading…" : "Choose a photo or file"}</Btn>
      <p className={`mt-1 ${noteText}`}>A printed list, Excel, CSV or PDF. It is read on your own server and not kept. Handwriting cannot be read.</p>
    </>
  );
}

/** A list just read: what needs fixing first, for it was off a phone's screen under the good rows (#1426). Only then, never after a fix, so a row stays under the finger. */
export const redFirst = (rows: Resident[]) => [...rows.filter((r) => r.problems.length), ...rows.filter((r) => !r.problems.length)];

const GENDER: Record<string, string> = { female: "Woman", male: "Man", other: "Other" };

/** Rows as they came; one that does not fit is red and fixed where it stands, and any other opens with Change. Only the admin leaves one out. */
export function ResidentRows({ rows, set }: { rows: Resident[]; set: Dispatch<SetStateAction<Resident[]>> }) {
  const fix = async (i: number, patch: Partial<Resident>) => {
    const next = rows.map((r, j) => (j === i ? { ...r, ...patch } : r));
    set(next);
    // No answer keeps the list: an empty one would throw it all away.
    const checked = await checkResidents(asTable(next));
    if (checked.length) set(checked);
  };
  const [open, setOpen] = useState<number | null>(null);
  const wrong = rows.filter((r) => r.problems.length).length;
  return (
    <ListGroup title={wrong ? `${wrong} to fix` : "Ready"} count={rows.length}>
      {rows.map((r, i) => (
        // minmax(0,1fr): a grid's own column grows with a long name and pushed the row off the edge.
        <div key={i} className="grid grid-cols-[minmax(0,1fr)] gap-2 border-b border-border px-3 py-2 last:border-b-0">
          <div className="flex flex-wrap items-center gap-x-2">
            <span className="min-w-[min(100%,9rem)] flex-1 break-words text-row font-semibold">{r.name || "—"}</span>
            {r.problems.length ? <Tag tone="alert">{SAY[r.problems[0]] ?? r.problems[0]}</Tag> : null}
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className={`min-w-0 break-words ${noteText}`}>{[GENDER[r.gender], r.arriving && r.leaving ? `${dayYear(r.arriving)} – ${dayYear(r.leaving)}` : "No dates", r.phone].filter(Boolean).join(" · ")}</span>
            <Btn kind="quiet" inline className="flex-none text-sm" aria-label={`${open === i ? "Done" : "Change"} ${r.name}`} onClick={() => setOpen(open === i ? null : i)}>{open === i ? "Done" : "Change"}</Btn>
          </div>
          {open === i || r.problems.includes("no_name") || r.problems.includes("invalid") ? <input aria-label="Name" {...properNoun} maxLength={80} className="h-11 rounded-xl border border-input bg-background px-3 text-base" defaultValue={r.name} onBlur={(e) => { if (e.target.value.trim() && e.target.value.trim() !== r.name) void fix(i, { name: e.target.value.trim() }); }} /> : null}
          {open === i || r.problems.includes("no_gender") ? <Seg<Resident["gender"]> options={[["female", "Woman"], ["male", "Man"]]} value={r.gender} onChange={(gender) => void fix(i, { gender })} /> : null}
          {open === i || r.problems.some((p) => p === "bad_date" || p === "leaving_past" || p === "leaving_before_arriving") ? (
            <div className={datePair}>
              <input type="date" aria-label={`${r.name} arriving`} className="h-11 w-full min-w-0 rounded-xl border border-input bg-background px-3 text-base" value={r.arriving} onChange={(e) => void fix(i, { arriving: e.target.value })} />
              <input type="date" aria-label={`${r.name} leaving`} className="h-11 w-full min-w-0 rounded-xl border border-input bg-background px-3 text-base" value={r.leaving} onChange={(e) => void fix(i, { leaving: e.target.value })} />
            </div>
          ) : null}
          {open === i || r.problems.length ? <Btn kind="destructive" inline className="-ml-1 justify-self-start text-sm" onClick={() => { setOpen(null); set(rows.filter((_, j) => j !== i)); }}>Leave out</Btn> : null}
        </div>
      ))}
    </ListGroup>
  );
}

/** Residents on the Patients screen: many at once from a list, each saved as one added by hand would be. */
export function ResidentsFromSheet({ open, onClose, onAdded, onUndone, group }: { open: boolean; onClose: () => void; onAdded: (created: unknown[]) => void; /** Undo took these away again. */ onUndone?: (ids: string[]) => void; /** The organiser's list (#1196): a name without dates comes for the group's. */ group?: { name: string; start_date: string; end_date: string } }) {
  const [text, setText] = useState("");
  const [rows, setRows] = useState<Resident[]>([]);
  // Rows read anew may stand elsewhere: the one open for Change is closed, not swapped for its neighbour.
  const [lists, setLists] = useState(0);
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState("");
  // Saved from this list so far: a second try after a refusal belongs to the same Undo.
  const made = useRef<string[]>([]);
  const clear = () => { setText(""); setRows([]); setWhy(""); };
  // Another group's list is another list.
  useEffect(clear, [group?.name]);
  // Typing sends each letter; only the answer to the newest counts.
  const asked = useRef(0);
  /** A file's rows join what is there, so a list in two files is one list; the box is only for what is typed or pasted. */
  const read = async (t: string, file = false) => {
    const mine = ++asked.current;
    if (!file) setText(t);
    setWhy("");
    let got = t.trim() ? await checkResidents(t) : [];
    if (group && got.some((r) => !r.arriving && !r.leaving)) got = await checkResidents(asTable(got.map((r) => (!r.arriving && !r.leaving ? { ...r, arriving: group.start_date, leaving: group.end_date } : r))));
    if (mine !== asked.current) return;
    setRows((was) => redFirst(file ? [...was, ...got] : got));
    setLists((n) => n + 1);
  };
  const ready = rows.length > 0 && rows.every((r) => !r.problems.length);
  // One toast and one Undo for the whole list, once its sheet is away. What is still in the list stays in it.
  const close = () => {
    const ids = made.current; made.current = [];
    onClose();
    if (!ids.length) return;
    toast.success(`${plural(ids.length, "patient")} added`, { action: { label: "Undo", onClick: async () => {
      const gone: string[] = [];
      for (const id of ids) { const r = await fetch(`${API_BASE}/patients/${id}`, { method: "DELETE" }).catch(() => null); if (r?.ok) gone.push(id); }
      onUndone?.(gone); onAdded([]);
      if (gone.length < ids.length) toast.error(`${plural(ids.length - gone.length, "patient")} could not be undone: they have a record now. Open their card and tap Remove.`);
    } } });
  };
  const save = async () => {
    setBusy(true); setWhy("");
    const created: { id: string }[] = [], failed: Resident[] = [];
    let reason = "";
    for (const r of rows) {
      const res = await fetch(`${API_BASE}/patients`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: r.name, gender: r.gender, phone: r.phone || undefined, on_site: true, group_name: group?.name, stay: { start_date: r.arriving, end_date: r.leaving } }) }).catch(() => null);
      if (res?.ok) created.push(await res.json()); else { failed.push(r); reason ||= res ? await saveError(res) : "No connection."; }
    }
    made.current.push(...created.map((c) => c.id));
    setBusy(false);
    onAdded(created);
    if (!failed.length) { clear(); close(); return; }
    setText(""); setRows(failed);
    setWhy(`${created.length} of ${rows.length} added. ${failed.length === 1 ? "This one was" : "These were"} not: ${reason}`);
  };
  return (
    <BottomSheet open={open} onOpenChange={(o) => { if (!o) close(); }} title={group ? `Guests for ${group.name}` : inWords("Many patients at once")}
      note={group ? "Paste the organiser's list, one guest a line. Dates left out are the group's; each guest takes a held room." : inWords("Paste a message or a list, one patient a line. Nothing is saved until you tap Add.")}
      foot={<div className="grid gap-1">
        <Btn kind="primary" disabled={!ready || busy} onClick={() => void save()}>{busy ? "Adding…" : rows.length && !ready ? "Fix the rows in red first" : rows.length ? `Add ${plural(rows.length, "patient")}` : inWords("Add patients")}</Btn>
        {rows.length && !busy ? <Btn kind="destructive" onClick={clear}>Discard</Btn> : null}
      </div>}>
      <Area label="Message or list" rows={4} {...properNoun} placeholder={"Maria Lopez F 2 Jan to 16 Jan +34 612 345 678"} value={text} onChange={(e) => void read(e.target.value)} />
      <FromFile onText={(t) => read(t, true)} />
      {why ? <p role="alert" className="mt-3 text-sm font-semibold text-destructive">{why}</p> : null}
      {rows.length ? <ResidentRows key={lists} rows={rows} set={setRows} /> : null}
    </BottomSheet>
  );
}
