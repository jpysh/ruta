/**
 * The morning check on a private link (server/src/morningCheck.ts): every guest who slept here, by room.
 * One save a guest, and the next unchecked one opens in its place. An unusual reading is asked about once,
 * then told to the admin and the doctor; nothing here changes a diet or a treatment.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { API_BASE } from "@/lib/apiBase";
import { keepDraft, readDraft } from "@/lib/draft";
import { Area, BottomSheet, Btn, Callout, Empty, ErrorLine, Foot, Group, ListGroup, Loading, Row, Seg, Text, TextRow } from "@/components/kit";
import { CHECK_FIELDS, checkReading, FEELINGS, type CheckField, type Feeling } from "../../server/src/readings";

type Guest = {
  patient_id: string; name: string; room: string | null; day: number; days: number; diet: string | null; next: string | null; last: { on: string; text: string } | null;
  done: { at: string; by: string; mine: boolean; readings: Partial<Record<CheckField, string>>; feeling: Feeling; note: string | null; text: string } | null; told: { seen: boolean } | null;
};
type Form = Record<CheckField, string> & { feeling: Feeling | ""; note: string };
const BLANK: Form = { bp: "", pulse: "", weight: "", feeling: "", note: "" };
const LABEL: Record<CheckField, string> = { bp: "BP", pulse: "Pulse", weight: "Weight (kg)" };
const formOf = (g: Guest): Form => (g.done ? { ...BLANK, ...g.done.readings, feeling: g.done.feeling, note: g.done.note ?? "" } : BLANK);

export function MorningCheck({ token, folded }: { token: string; /** On the doctor's link, under the round: one row until it is opened. */ folded: boolean }) {
  const [list, setList] = useState<Guest[] | null | false>(null);
  const [open, setOpen] = useState(!folded);
  const [at, setAt] = useState<Guest | null>(null);
  const [form, setForm] = useState<Form>(BLANK);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const url = `${API_BASE}/public/link/${token}/morning`;
  const load = useCallback(() => { fetch(url).then((r) => (r.ok ? r.json() : false)).then(setList).catch(() => setList(false)); }, [url]);
  useEffect(load, [load]);
  const draft = (g: Guest) => `check:${token}:${g.patient_id}`;
  const show = (g: Guest | null) => { setAt(g); setTried(false); setFailed(""); if (g) setForm(readDraft<Form>(draft(g)) ?? formOf(g)); };
  const change = (part: Partial<Form>) => { const next = { ...form, ...part }; setForm(next); setTried(false); setFailed(""); keepDraft(draft(at!), next); };
  // The next guest's sheet opens where this one stood, scrolled to its top.
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { if (at) top.current?.scrollIntoView({ block: "nearest" }); }, [at]);

  const read = CHECK_FIELDS.map((f) => [f, checkReading(f, form[f], true)] as const);
  const wrong = read.some(([, c]) => c.error);
  const odd = read.filter(([, c]) => c.ask).map(([f, c]) => `${LABEL[f].replace(" (kg)", "")} ${c.value}`);
  const save = async (sure = false) => {
    setTried(true); setFailed("");
    if (!at || wrong || (odd.length && !sure)) return;
    setBusy(true);
    const res = await fetch(`${url}/${at.patient_id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, ...(sure ? { sure } : {}) }) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { setFailed((res && (res.status === 400 || res.status === 404) ? (await res.json().catch(() => null))?.error : null) || "Not saved. Check the connection and try again."); return; }
    const saved = (await res.json()) as Guest;
    keepDraft(draft(at), null);
    const now = (list || []).map((g) => (g.patient_id === saved.patient_id ? saved : g));
    setList(now);
    show(after(now, saved.patient_id));
  };
  /** The next guest down the list still unchecked, then from the top. */
  const after = (l: Guest[], id: string) => { const i = l.findIndex((g) => g.patient_id === id); return [...l.slice(i + 1), ...l.slice(0, i)].find((g) => !g.done) ?? null; };

  if (list === null) return <Loading rows={3} />;
  if (list === false) return <ErrorLine text="The morning check could not be read." retry={load} />;
  const done = list.filter((g) => g.done).length;
  const upNext = at ? after(list, at.patient_id) : null;
  const told = (g: Guest) => (g.told ? (g.told.seen ? "The centre has seen it" : folded ? "Told to the admin" : "Told to the admin and the doctor") : null);
  return (
    <section className="mt-3" aria-label="Morning check">
      {!open ? <ListGroup><Row title="Morning check" facts={list.length ? `${done} of ${list.length} done` : "Nobody due this morning"} trailing="Open ›" onClick={() => setOpen(true)} /></ListGroup> : (
        <ListGroup title="Morning check" count={list.length ? `${done} of ${list.length} done` : undefined}>
          {list.length ? list.map((g) => (
            <Row key={g.patient_id} title={g.name} onClick={() => show(g)} trailing="›"
              facts={<>
                <span className="block">{[g.room ? `Room ${g.room.replace(/^room\s+/i, "")}` : null, g.diet ?? "No diet chosen"].filter(Boolean).join(" · ")}</span>
                {g.done ? <span className="block font-semibold text-primary">✓ {g.done.at}{g.done.mine ? "" : ` · ${g.done.by}`} · {g.done.text}</span> : null}
                {told(g) ? <span className="block font-semibold text-destructive">{told(g)}</span> : null}
              </>} />
          )) : <Empty text="Nobody due this morning. A guest is on this list from the morning after they arrive." />}
        </ListGroup>
      )}
      <BottomSheet open={!!at} onOpenChange={(o) => { if (!o) show(null); }} title={at?.name ?? "Morning check"} note={at ? [at.room ? `Room ${at.room.replace(/^room\s+/i, "")}` : null, `day ${at.day} of ${at.days}`].filter(Boolean).join(" · ").replace(/^d/, "D") : undefined}
        foot={<Foot busy={busy} ok={!!form.feeling && !(tried && (wrong || odd.length > 0))} save={() => save()}
          label={!form.feeling ? "Choose how they feel" : tried && wrong ? "Correct the reading above" : tried && odd.length ? "Answer the question above" : upNext ? `Save, next ${upNext.name}` : "Save"} />}>
        {at ? <div ref={top} key={at.patient_id}>
          <ListGroup>
            <TextRow label="Diet" faint={!at.diet}>{[at.diet ?? "No diet chosen", at.next].filter(Boolean).join(". ")}</TextRow>
            <TextRow label={at.last ? `Last check, ${at.last.on}` : "Last check"} faint={!at.last}>{at.last?.text ?? "None yet"}</TextRow>
          </ListGroup>
          <div className="grid grid-cols-3 gap-x-2">
            {read.map(([f, c]) => <div key={f} className={tried && c.error ? "col-span-full" : ""}>
              <Text label={LABEL[f]} inputMode={f === "bp" ? "text" : "decimal"} autoComplete="off" value={form[f]} error={tried && c.error ? `Not saved. ${c.error}` : undefined} onChange={(e) => change({ [f]: e.target.value })} />
            </div>)}
          </div>
          <Group label="How do they feel?"><Seg<Feeling | ""> options={Object.entries(FEELINGS) as [Feeling, string][]} value={form.feeling} onChange={(feeling) => change({ feeling })} /></Group>
          <Area label="In their words (optional)" rows={2} maxLength={500} value={form.note} onChange={(e) => change({ note: e.target.value })} />
          {tried && !wrong && odd.length ? <div role="alert" ref={(el) => el?.scrollIntoView({ block: "end" })} className="mt-3 scroll-mb-4 pb-1"><Callout tone="notice" title={`${odd.join(", ")}: unusual. Is this right?`} actions={<Btn inline disabled={busy} onClick={() => save(true)}>Yes, save it</Btn>}>{folded ? "Not saved yet." : "Not saved yet. Saved as it is, the admin and the doctor are told."}</Callout></div> : null}
          {failed ? <div className="mt-3"><Callout tone="alert" title={failed} /></div> : null}
        </div> : null}
      </BottomSheet>
    </section>
  );
}
