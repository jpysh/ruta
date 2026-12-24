// A guest unwell for a day (#1328): one action on their card, one Undo. Keep none and the day is closed to treatments;
// keep some and it is a lighter day. The person chooses which stay; the server says where the others could go.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { API_BASE } from "@/lib/apiBase";
import { BottomSheet } from "@/components/BottomBar";
import { Btn, ChangeLine, ErrorLine, ListGroup, Loading, QuickDates, Tick, dayText, noteText, saveError, toastUndo, undoBatch, undoWrite } from "@/components/kit";

const plural = (n: number) => `${n} treatment${n === 1 ? "" : "s"}`;
type Item = { id: string; start_time: string; therapy_name: string; later: string | null };

export function RestDay({ patientId, name, today, until, rest, onChanged }: { patientId: string; name: string; today: string; until: string; rest: { id: string; date: string }[]; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  // null while read; false when it could not be.
  const [items, setItems] = useState<Item[] | null | false>(null);
  const [keep, setKeep] = useState<string[]>([]);
  const [again, setAgain] = useState(0);
  const first = name.split(" ")[0];
  useEffect(() => {
    if (!open) return;
    let gone = false;
    setItems(null); setKeep([]);
    fetch(`${API_BASE}/patients/${patientId}/lighter-day?date=${date}`).then((r) => (r.ok ? r.json() : false)).catch(() => false).then((x) => { if (!gone) setItems(x); });
    return () => { gone = true; };
  }, [open, date, patientId, again]);
  const off = (items || []).filter((i) => !keep.includes(i.id));
  const remove = async (id: string) => undoWrite(() => fetch(`${API_BASE}/timeoff/${id}`, { method: "DELETE" }), onChanged);
  const save = async (cancel: boolean) => {
    setBusy(true);
    const post = (path: string, body: object) => fetch(`${API_BASE}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const res = keep.length ? await post(`/patients/${patientId}/lighter-day`, { date, off: off.map((i) => i.id), cancel })
      : await post("/timeoff", { entity_type: "patient", entity_id: patientId, date, start_date: date, end_date: date, description: "No treatments", cancel, move: !cancel });
    setBusy(false);
    if (!res?.ok) { toast.error(res ? await saveError(res, "Nothing was changed.") : "Nothing was changed. Try again."); if (res?.status === 409) setAgain((n) => n + 1); return; }
    const body = await res.json();
    const done = keep.length ? body : body.rested;
    const did = [done?.moved ? `${plural(done.moved)} moved` : "", done?.cancelled ? `${plural(done.cancelled)} cancelled${cancel ? "" : ", no other day free"}` : ""].filter(Boolean).join(", ");
    toastUndo(`${keep.length ? "A lighter day" : "No treatments"} for ${first} on ${dayText(date)}${did ? `: ${did}` : ""}`, () => (keep.length ? undoBatch(body.batch_id, onChanged) : remove(body.id)));
    setOpen(false);
    onChanged();
  };
  const them = keep.length ? off.length === 1 ? "the other" : `the other ${off.length}` : "them";
  const ready = !busy && !!items && !(keep.length && !off.length);
  return (
    <>
      <ListGroup>
        {rest.map((r) => <ChangeLine key={r.id} label={`No treatments ${r.date === today ? "today" : dayText(r.date)}`} value="Allow again" onClick={() => void remove(r.id)} />)}
        <ChangeLine label="Unwell?" value="Lighter day, or none" onClick={() => { setDate(today); setOpen(true); }} />
      </ListGroup>
      <BottomSheet open={open} onOpenChange={setOpen} title={`A lighter day for ${first}`} note="Tick what they keep. Keep nothing and no treatments can be booked that day; the doctor still can."
        foot={<div className="flex flex-col gap-2"><Btn kind="primary" disabled={!ready} onClick={() => void save(false)}>{items && !items.length ? "No treatments that day" : keep.length && !off.length ? "Everything stays" : `Move ${them} to another day`}</Btn>{items && (!items.length || !off.length) ? null : <Btn kind="secondary" disabled={!ready} onClick={() => void save(true)}>{`Cancel ${them}`}</Btn>}</div>}>
        <QuickDates label="Which day" value={date} today={today} min={today} max={until} onChange={setDate} />
        <div className="mt-3">
          {items === null ? <Loading rows={2} /> : items === false ? <ErrorLine text="Their day could not be read." retry={() => setAgain((n) => n + 1)} />
            : items.length ? items.map((i) => (
              <Tick key={i.id} on={keep.includes(i.id)} set={(v) => setKeep(v ? [...keep, i.id] : keep.filter((x) => x !== i.id))}
                label={<>{i.start_time} {i.therapy_name}<span className={`block ${noteText}`}>{keep.includes(i.id) ? "Stays" : i.later ? `Can go to ${dayText(i.later)}${i.later === until.slice(0, 10) ? ", the day they leave" : ""}` : "No other day free: it would be cancelled"}</span></>} />
            )) : <p className={noteText}>Nothing left to take off that day.</p>}
        </div>
      </BottomSheet>
    </>
  );
}
