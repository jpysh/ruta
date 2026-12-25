import { useState } from "react";
import { toast } from "sonner";
import { API_BASE } from "@/lib/apiBase";
import { BottomSheet } from "@/components/BottomBar";
import PageHead from "@/components/PageHead";
import { DateRow, Days, dayText, Dropdown, Empty, ListGroup, plural, Row, saveError, Seg, SheetFoot, Text, TimeList, timesBetween, toastUndo, undoWrite, Group } from "@/components/kit";
import { confirmSheet } from "@/components/ConfirmSheet";
import { API_TOKEN, place, stayDay, stayDays, type ApiProgramEvent, type UiStaff, type UiRoom } from "./shared";
import { inWords } from '@/lib/words';

/**
 * Classes and events (#227): a list, and one labelled form for adding and
 * editing, as the Leave sheet has: name, time, days, who runs it, room, and
 * whether patients are expected (#285 session 6: rows and sheet from the kit).
 */
const WEEK = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
type Form = {
  id?: string; activity_name: string; start_time: string; end_time: string;
  days: "daily" | "weekdays" | "once" | "stay"; weekdays: string[]; date: string;
  /** Days of the stay: 1 is arrival, -1 the last day. */
  from_day: number; to_day: number;
  /** The last day of a class that repeats; empty, it keeps going. */
  until: string;
  staff_ids: string[]; room_id: string; is_optional: boolean;
  /** What the form does not show (who among residents, amenities), kept as it was. */
  raw?: ApiProgramEvent & { patients_scope?: string | null; patient_ids?: string[] };
};
const blank = (): Form => ({ activity_name: "", start_time: "07:00", end_time: "08:00", days: "daily", weekdays: [], date: "", from_day: 1, to_day: 1, until: "", staff_ids: [], room_id: "", is_optional: false });

// Every quarter hour of a day: a time is picked, in 24-hour, never typed on a clock face.
const times = timesBetween("00:00", "23:45", 15);
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** The end that keeps the class as long as it was when its start moves, never past the day's last time. */
const endFor = (f: Form, start: string) => {
  const long = f.end_time > f.start_time ? mins(f.end_time) - mins(f.start_time) : 60;
  return times.find((t) => mins(t) >= mins(start) + long) ?? times[times.length - 1];
};

const STAY_DAYS = [...Array.from({ length: 30 }, (_, i) => i + 1), -2, -1];
export const daysOf = (ev: ApiProgramEvent) => {
  if (ev.from_day) return stayDays(ev.from_day, ev.to_day);
  const d = ev.weekdays || [];
  if (ev.recurrence !== "weekly" || d.length === 0) {
    const on = ev.date || ev.start_date;
    return on ? dayText(on) : "Once";
  }
  return (d.length === 7 ? "Daily" : WEEK.filter((w) => d.includes(w)).map((w) => w[0].toUpperCase() + w.slice(1, 3)).join(", ")) + (ev.end_date ? `, until ${dayText(ev.end_date)}` : "");
};

const formOf = (ev: ApiProgramEvent): Form => {
  const d = ev.weekdays || [];
  const weekly = ev.recurrence === "weekly" && d.length > 0;
  const x = ev as ApiProgramEvent & { staff_ids?: string[]; is_optional?: boolean };
  return {
    id: String(ev.id), activity_name: ev.activity_name, start_time: ev.start_time || "", end_time: ev.end_time || "",
    from_day: ev.from_day || 1, to_day: ev.to_day || ev.from_day || 1,
    days: ev.from_day ? "stay" : !weekly ? "once" : d.length === 7 ? "daily" : "weekdays", weekdays: weekly ? d : [],
    date: String(ev.date || ev.start_date || "").slice(0, 10), until: weekly ? String(ev.end_date || "").slice(0, 10) : "",
    staff_ids: x.staff_ids?.length ? x.staff_ids : ev.staff_id ? [String(ev.staff_id)] : [],
    room_id: ev.room_id ? String(ev.room_id) : "", is_optional: !!x.is_optional, raw: ev,
  };
};

export function useEventsScreen({ events, setEvents, roomsList, staff, staffNameById, q }: {
  events: ApiProgramEvent[]; setEvents: React.Dispatch<React.SetStateAction<ApiProgramEvent[]>>;
  roomsList: UiRoom[]; staff: UiStaff[]; staffNameById: Record<string, string>; q: string;
}) {
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const headers = { "Content-Type": "application/json", ...(API_TOKEN ? { "x-api-key": API_TOKEN } : {}) };

  const save = async () => {
    if (!form) return;
    if (!form.activity_name.trim()) { toast.error("Give it a name"); return; }
    if (!form.start_time || !form.end_time || form.end_time <= form.start_time) { toast.error("The end must be after the start"); return; }
    if (form.days === "once" && !form.date) { toast.error("Choose the day"); return; }
    if (form.days === "weekdays" && !form.weekdays.length) { toast.error("Choose at least one day"); return; }
    if (form.days === "stay" && place(form.to_day) < place(form.from_day)) { toast.error("The last day must come after the first"); return; }
    const weekdays = form.days === "daily" ? [...WEEK] : form.days === "weekdays" ? form.weekdays : [];
    const payload = {
      activity_name: form.activity_name.trim(), start_time: form.start_time, end_time: form.end_time,
      recurrence: weekdays.length ? "weekly" : null, weekdays,
      from_day: form.days === "stay" ? form.from_day : null, to_day: form.days === "stay" ? form.to_day : null,
      // A period the sheet does not show (weekly between two dates, or a run of days) is kept.
      ...(() => {
        const r = form.raw, day = (d?: string | Date | null) => (d ? String(d).slice(0, 10) : null);
        if (form.days === "stay") return { date: null, start_date: null, end_date: null };
        if (weekdays.length) return { date: null, start_date: day(r?.start_date), end_date: form.until || null };
        if (r?.end_date && !r.date && day(r.start_date) === form.date) return { date: null, start_date: form.date, end_date: day(r.end_date) };
        return { date: form.date, start_date: null, end_date: null };
      })(),
      room_id: form.room_id || null,
      staff_scope: form.staff_ids.length ? "custom" : "none", staff_ids: form.staff_ids, staff_id: form.staff_ids[0] || null,
      patients_scope: form.raw?.patients_scope || "all", patient_ids: form.raw?.patient_ids || [], is_optional: form.is_optional,
      required_amenities: form.raw?.required_amenities || [],
    };
    setBusy(true);
    const res = await fetch(`${API_BASE}/program-events${form.id ? `/${form.id}` : ""}`, { method: form.id ? "PUT" : "POST", headers, body: JSON.stringify(payload) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { const j = await res?.json().catch(() => ({})); toast.error(j?.error || "Not saved", { duration: 10000 }); return; }
    setEvents(await fetch(`${API_BASE}/program-events`).then((r) => r.json()));
    toast.success(form.id ? "Saved" : `${payload.activity_name} added`);
    setForm(null);
  };
  const remove = async () => {
    if (!form?.id) return;
    const id = form.id, name = form.activity_name;
    const read = () => fetch(`${API_BASE}/program-events`).then((r) => (r.ok ? r.json() : Promise.reject())) as Promise<ApiProgramEvent[]>;
    // As the server has it now, every field: the form shows only some, and another phone may have changed it.
    const kept = await read().then((all) => all.find((x) => String(x.id) === id)).catch(() => undefined) as (ApiProgramEvent & { patients_scope?: string | null }) | undefined;
    // A group's class cannot be written back with its group, so it is asked first; so is one that could not be read.
    const undoable = !!kept && kept.patients_scope !== "group";
    if (!undoable && !(await confirmSheet(`Delete ${name}?\n\nIt goes from every day it runs on. This cannot be undone.`, "Delete"))) return;
    const res = await fetch(`${API_BASE}/program-events/${id}`, { method: "DELETE", headers }).catch(() => null);
    if (!res?.ok) { toast.error(res ? await saveError(res) : "Not deleted. Try again."); return; }
    setEvents((prev) => prev.filter((x) => String(x.id) !== id));
    setForm(null);
    if (!undoable) { toast.success(`${name} deleted`); return; }
    toastUndo(`${name} deleted`, async () => {
      const back = await undoWrite(() => fetch(`${API_BASE}/program-events`, { method: "POST", headers, body: JSON.stringify(kept) }), () => read().then(setEvents).catch(() => {}));
      // Refused, as when a treatment now has the therapist: the form comes back filled, so nothing is typed again.
      if (!back) setForm({ ...formOf(kept), id: undefined });
    });
  };

  // The daily round first, by time of day, then classes by day of stay in their own list, then one-off events by their day (#137).
  const once = (x: ApiProgramEvent) => (x.recurrence === "weekly" && (x.weekdays || []).length ? "" : String(x.date || x.start_date || ""));
  const ql = q.trim().toLowerCase();
  // A group's own classes are on the group's sheet; every past group's week would bury the centre's round here.
  const centres = events.filter((x) => (x as ApiProgramEvent & { patients_scope?: string | null }).patients_scope !== "group");
  const rows = centres.filter((x) => !ql || x.activity_name.toLowerCase().includes(ql)).sort((a, b) => once(a).localeCompare(once(b)) || (a.start_time || "").localeCompare(b.start_time || "") || a.activity_name.localeCompare(b.activity_name));
  const who = (ev: ApiProgramEvent) => {
    const ids = (ev as ApiProgramEvent & { staff_ids?: string[] }).staff_ids?.length ? (ev as ApiProgramEvent & { staff_ids: string[] }).staff_ids : ev.staff_id ? [String(ev.staff_id)] : [];
    return ids.map((id) => staffNameById[id] || "").filter(Boolean).join(", ");
  };
  const roomName = (id?: string | null) => roomsList.find((r) => String(r.id) === String(id))?.name;

  const line = (ev: ApiProgramEvent) => (
    <Row key={ev.id} title={ev.activity_name} trailing={`${ev.start_time}–${ev.end_time}`}
      facts={[daysOf(ev), who(ev), roomName(ev.room_id), (ev as ApiProgramEvent & { is_optional?: boolean }).is_optional ? "optional" : null].filter(Boolean).join(" · ")} onClick={() => setForm(formOf(ev))} />
  );
  const byStay = rows.filter((ev) => ev.from_day).sort((a, b) => place(a.from_day!) - place(b.from_day!) || a.start_time.localeCompare(b.start_time));
  const byDate = rows.filter((ev) => !ev.from_day);

  const tab = (
    <div>
      <PageHead title="Classes and events" note={plural(centres.length, "event")} />
      {rows.length === 0 ? <Empty text={ql ? "No event matches." : "No classes or events yet. Tap + to add one."} /> : (
        <>
          {byDate.length ? <ListGroup>{byDate.map(line)}</ListGroup> : null}
          {byStay.length ? <div className={byDate.length ? "mt-3" : ""}><ListGroup title="By day of stay">{byStay.map(line)}</ListGroup></div> : null}
        </>
      )}
    </div>
  );

  const dialogs = (
    <BottomSheet open={!!form} onOpenChange={(o) => { if (!o) setForm(null); }} title={form?.id ? "Edit event" : "Add event"} note="A class or event on the centre's round. Name and time are needed."
      foot={form ? <SheetFoot busy={busy} save={save} label={form.id ? "Save the event" : "Add the event"} remove={form.id ? remove : undefined} removeLabel="Delete this event" /> : undefined}>
      {form ? (<>
        <Text label="Name" value={form.activity_name} placeholder="Morning Yoga" onChange={(e) => set({ activity_name: e.target.value })} />
        <div className="grid grid-cols-2 gap-3">
          <TimeList label="From" times={times.slice(0, -1)} value={form.start_time} onChange={(t) => set({ start_time: t, end_time: endFor(form, t) })} />
          <TimeList label="To" times={times} after={form.start_time} value={form.end_time} onChange={(t) => set({ end_time: t })} />
        </div>
        <Group label="Days">
          <Seg options={[["daily", "Every day"], ["weekdays", "Some days"], ["once", "One day"], ["stay", "By day of stay"]]} value={form.days} onChange={(d) => set({ days: d })} />
        </Group>
        {form.days === "weekdays" ? <div className="mt-2"><Days value={form.weekdays} onChange={(v) => set({ weekdays: v })} /></div> : null}
        {form.days === "stay" ? <>
          <div className="mt-2 grid grid-cols-2 gap-3">
            <Dropdown label="First day" value={form.from_day} onChange={(e) => { const n = Number(e.target.value); set({ from_day: n, ...(form.to_day === form.from_day || place(form.to_day) < place(n) ? { to_day: n } : {}) }); }}>
              {STAY_DAYS.map((n) => <option key={n} value={n}>{stayDay(n)}</option>)}
            </Dropdown>
            <Dropdown label="Last day" value={form.to_day} onChange={(e) => set({ to_day: Number(e.target.value) })}>
              {STAY_DAYS.filter((n) => place(n) >= place(form.from_day)).map((n) => <option key={n} value={n}>{stayDay(n)}</option>)}
            </Dropdown>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{inWords("Counted from each patient's arrival, or from the group's when they came together.")}</p>
        </> : null}
        {form.days === "daily" || form.days === "weekdays" ? <div className="mt-2"><Seg options={[["on", "Keeps going"], ["until", "Until a day"]]} value={form.until ? "until" : "on"} onChange={(v) => set({ until: v === "on" ? "" : form.until || new Date(Date.now() + 28 * 86400000).toISOString().slice(0, 10) })} /></div> : null}
        {(form.days === "daily" || form.days === "weekdays") && form.until ? <DateRow label="Last day" value={form.until} onChange={(d) => set({ until: d })} /> : null}
        {form.days === "once" ? <DateRow label="On" value={form.date} onChange={(d) => set({ date: d })} /> : null}
        <Dropdown label="Run by (optional)" value={form.staff_ids[0] || ""} onChange={(e) => set({ staff_ids: e.target.value ? [e.target.value, ...form.staff_ids.slice(1).filter((x) => x !== e.target.value)] : [] })}>
          <option value="">No staff</option>
          {staff.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
        </Dropdown>
        <Dropdown label="Room (optional)" value={form.room_id} onChange={(e) => set({ room_id: e.target.value })}>
          <option value="">No room (outdoors, the hall)</option>
          {roomsList.map((r) => <option key={r.id} value={String(r.id)}>{r.name}</option>)}
        </Dropdown>
        <Group label={inWords("Patients")} note="A treatment that would miss all of it is flagged on the day.">
          <Seg options={[["all", "Everyone attends"], ["optional", "Optional"]]} value={form.is_optional ? "optional" : "all"} onChange={(v) => set({ is_optional: v === "optional" })} />
        </Group>
      </>) : null}
    </BottomSheet>
  );

  return { tab, dialogs, openAdd: () => setForm(blank()), openEdit: (id: string) => { const ev = events.find((x) => String(x.id) === id); if (ev) setForm(formOf(ev)); } };
}
