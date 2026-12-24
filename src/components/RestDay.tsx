// A guest unwell for a day (#1328): one action on their card, one Undo. The server moves or cancels and refuses new bookings.
import { useState } from "react";
import { toast } from "sonner";
import { API_BASE } from "@/lib/apiBase";
import { BottomSheet } from "@/components/BottomBar";
import { Btn, ChangeLine, ListGroup, QuickDates, dayText, saveError, toastUndo, undoWrite } from "@/components/kit";

const plural = (n: number) => `${n} treatment${n === 1 ? "" : "s"}`;

export function RestDay({ patientId, name, today, until, rest, onChanged }: { patientId: string; name: string; today: string; until: string; rest: { id: string; date: string }[]; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const first = name.split(" ")[0];
  const remove = async (id: string) => undoWrite(() => fetch(`${API_BASE}/timeoff/${id}`, { method: "DELETE" }), onChanged);
  const save = async (cancel: boolean) => {
    setBusy(true);
    const res = await fetch(`${API_BASE}/timeoff`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entity_type: "patient", entity_id: patientId, date, start_date: date, end_date: date, description: "No treatments", cancel, move: !cancel }) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { toast.error(res ? await saveError(res, "Nothing was changed.") : "Nothing was changed. Try again."); return; }
    const { id, rested } = await res.json();
    const did = [rested?.moved ? `${plural(rested.moved)} moved` : "", rested?.cancelled ? `${plural(rested.cancelled)} cancelled${cancel ? "" : ", no other day free"}` : ""].filter(Boolean).join(", ");
    toastUndo(`No treatments for ${first} on ${dayText(date)}${did ? `: ${did}` : ""}`, () => remove(id));
    setOpen(false);
    onChanged();
  };
  return (
    <>
      <ListGroup>
        {rest.map((r) => <ChangeLine key={r.id} label={`No treatments ${r.date === today ? "today" : dayText(r.date)}`} value="Allow again" onClick={() => void remove(r.id)} />)}
        <ChangeLine label="Unwell?" value="No treatments on a day" onClick={() => { setDate(today); setOpen(true); }} />
      </ListGroup>
      <BottomSheet open={open} onOpenChange={setOpen} title={`No treatments for ${first}`} note="Their treatments that day move or are cancelled, and none can be booked. The doctor can still be booked."
        foot={<div className="flex flex-col gap-2"><Btn kind="primary" disabled={busy} onClick={() => void save(false)}>Move them to another day</Btn><Btn kind="secondary" disabled={busy} onClick={() => void save(true)}>Cancel them</Btn></div>}>
        <QuickDates label="Which day" value={date} today={today} min={today} max={until} onChange={setDate} />
      </BottomSheet>
    </>
  );
}
