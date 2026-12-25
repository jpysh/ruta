/**
 * A group booking (#1196): who came with it, the rooms held for it before the names arrive, the organiser's list
 * filling them, and the organiser's new dates applied to everyone not yet here in one move. Whoever could not move
 * is named. Undo moves them back by the same days.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { API_BASE } from "@/lib/apiBase";
import { fetchJsonWithTimeout, place, stayDay, stayDays } from "@/pages/tabs/shared";
import { BottomSheet } from "@/components/BottomBar";
import { ResidentsFromSheet } from "@/components/ResidentImport";
import { Btn, Callout, ChangeLine, Consequence, DateRow, Dropdown, Empty, LineDate, Loading, Seg, SheetFoot, ListGroup, Row, Switch, Text, TimeList, datePair, dayText, plural, timesBetween, toastUndo, undoWrite } from "@/components/kit";
import { inWords } from '@/lib/words';

type Hold = { accommodation_id: string; type: string; rooms: number; filled: number; start_date: string; end_date: string; keep_until: string | null; lapsed: boolean };
type Part = { id: string; activity_name: string; start_time: string; end_time: string; is_optional: boolean; from_day: number | null; to_day: number | null; staff_ids: string[]; room_id: string | null; leader: string | null; room: string | null };
type Taken = { id: string; activity_name: string; start_time: string; end_time: string; why: string[] };
type Earlier = { name: string; start_date: string | null; end_date: string | null; classes: number };
type Copied = Omit<Part, "id"> & { without: string[]; off: string[]; skip: string | null };
export type Group = { name: string; count: number; start_date: string; end_date: string; holds: Hold[]; programme: Part[]; guests: { stay_id: string; patient_id: string; name: string; start_date: string; end_date: string; room: string | null; started: boolean }[] };
export const fetchGroups = () => fetchJsonWithTimeout<Group[]>(`${API_BASE}/groups`).then((r) => (Array.isArray(r) ? r : []));
const DAY_MS = 86400000;
const classes = (n: number) => `${n} ${n === 1 ? "class" : "classes"}`;
const everyDay = (p: Pick<Part, "from_day" | "to_day">) => !p.from_day || (p.from_day === 1 && p.to_day === -1);
/** "Day 2 to the last but one · 07:00–08:00 · Asha · Yoga Hall" */
const partFacts = (p: Omit<Part, "id">) => [everyDay(p) ? "Every day" : stayDays(p.from_day!, p.to_day), `${p.start_time}–${p.end_time}`, p.leader, p.room, p.is_optional ? "optional" : null].filter(Boolean).join(" · ");
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

export function GroupSheet({ group, today, onClose, onChanged, openPatient }: { group: Group | null; today: string; onClose: () => void; onChanged: () => void; openPatient: (id: string) => void }) {
  const [arrive, setArrive] = useState("");
  const [busy, setBusy] = useState(false);
  const [holding, setHolding] = useState(false);
  const [listing, setListing] = useState(false);
  // The class being changed, "new" for one being added.
  const [part, setPart] = useState<Part | "new" | null>(null);
  const [copying, setCopying] = useState(false);
  const [earlier, setEarlier] = useState<Earlier[]>([]);
  useEffect(() => setArrive(group?.start_date ?? ""), [group?.name, group?.start_date]);
  // Classes whose leader or room the last move of dates ran into.
  const [taken, setTaken] = useState<Taken[]>([]);
  useEffect(() => setTaken([]), [group?.name]);
  // To the top of the sheet: the Undo message sits over its foot and at large text hid the warning.
  // Only when the list changes, so a later redraw does not pull the admin back.
  const showTaken = useCallback((el: HTMLDivElement | null) => el?.scrollIntoView({ block: "start" }), []);
  const settled = (id?: string) => setTaken((t) => t.filter((x) => x.id !== id));
  // Days the group needs more therapist time than is free (#1242), as the server counts it.
  const [short, setShort] = useState<{ date: string; guests: number; needed: number; free: number }[]>([]);
  useEffect(() => {
    setShort([]);
    if (!group) return;
    let stale = false;
    fetchJsonWithTimeout<Earlier[]>(`${API_BASE}/groups/programme/earlier?name=${encodeURIComponent(group.name)}`).then((r) => { if (!stale && Array.isArray(r)) setEarlier(r); }).catch(() => {});
    fetchJsonWithTimeout<typeof short>(`${API_BASE}/groups/capacity?name=${encodeURIComponent(group.name)}`).then((r) => { if (!stale && Array.isArray(r)) setShort(r); }).catch(() => {});
    return () => { stale = true; };
  }, [group]);
  if (!group) return null;
  const days = Math.round((Date.parse(arrive) - Date.parse(group.start_date)) / DAY_MS);
  const waiting = group.guests.filter((g) => !g.started).length;
  const move = (n: number) => fetch(`${API_BASE}/groups/move`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: group.name, days: n }) });
  const save = async () => {
    setBusy(true);
    const res = await move(days).catch(() => null);
    setBusy(false);
    if (!res?.ok) { toast.error("The group was not moved. Try again."); return; }
    const out: { moved: string[]; not_moved: { name: string; why: string }[]; taken: Taken[] } = await res.json();
    // With a class to check, short and at the top: at large text the full line covered that warning.
    toastUndo(out.taken.length ? "Group moved" : `${group.name}: ${plural(out.moved.length, "guest")} moved ${plural(Math.abs(days), "day")} ${days > 0 ? "later" : "earlier"}`, () => undoWrite(() => move(-days), () => { setTaken([]); onChanged(); }), out.taken.length ? "top-center" : undefined);
    if (out.not_moved.length) toast.warning(`${plural(out.not_moved.length, "guest")} not moved`, { description: out.not_moved.map((n) => `${n.name}: ${n.why}`).join(" · ") });
    setTaken(out.taken);
    onChanged();
    // Left open when a class needs a look: the sheet is where it is said and changed.
    if (!out.taken.length) onClose();
  };
  const notHere = group.start_date > today;
  const removePart = async (e: Part) => {
    const res = await fetch(`${API_BASE}/groups/programme/${e.id}?keep=1`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) { toast.error("That was not removed. Try again."); return; }
    const removed = await res.text();
    setPart(null);
    settled(e.id);
    toastUndo(`${e.activity_name} removed from ${group.name}`, () => undoWrite(() => fetch(`${API_BASE}/groups/programme/restore`, { method: "POST", headers: { "Content-Type": "application/json" }, body: removed }), onChanged));
    onChanged();
  };
  return (
    <>
      <BottomSheet open={!holding && !listing && !part && !copying} onOpenChange={(o) => { if (!o) onClose(); }} title={group.name} note={`${plural(group.count, "guest")}, ${dayText(group.start_date)} to ${dayText(group.end_date)}.`}
        foot={waiting || (notHere && group.holds.length) ? <Btn kind="primary" disabled={busy || !days} onClick={save}>{days ? `Move ${waiting ? plural(waiting, "guest") : "the held rooms"} to ${dayText(arrive)}` : "Choose the new arrival day"}</Btn> : undefined}>
        {waiting || (notHere && group.holds.length) ? <div className="border-y border-border">
          <ChangeLine label="Group arrives" value={dayText(arrive)} select={<LineDate label="Group arrives" value={arrive} min={today} onChange={setArrive} />} />
        </div> : null}
        {days && (waiting || group.holds.length) ? <Consequence>{`Everyone not yet here moves ${plural(Math.abs(days), "day")} ${days > 0 ? "later" : "earlier"}, with their treatments, meals and held rooms; each room is checked first. Anyone who cannot move is named.`}</Consequence> : null}
        {taken.length ? <div role="alert" key={taken.map((t) => t.id).join()} className="mt-2" ref={showTaken}><Callout tone="notice" title={`${classes(taken.length)} to check after the move`}>{taken.map((t) => <p key={t.id} className="mt-1">{`${t.activity_name}, ${t.start_time}: ${t.why.join(". ")}.`}</p>)}</Callout></div> : null}
        {short.length ? <div className="mt-2"><Callout tone="notice" title={inWords(`Short of therapists on ${plural(short.length, "day")}`)}>{inWords(`${short.slice(0, 3).map((d) => `${dayText(d.date)}: about ${Math.round(d.needed / 60)} h needed, ${Math.round(d.free / 60)} h free`).join(" · ")}${short.length > 3 ? ` · and ${short.length - 3} more` : ""}. Ask a therapist in, or spread the treatments.`)}</Callout></div> : null}
        <div className="mt-3"><ListGroup title="Held rooms" count={group.holds.reduce((n, h) => n + h.rooms, 0) || undefined}>
          {group.holds.map((h) => <Row key={h.accommodation_id} title={`${plural(h.rooms, "room")} · ${h.type}`} facts={`${dayText(h.start_date)} to ${dayText(h.end_date)} · ${h.filled} named${h.keep_until ? (h.lapsed ? ` · lapsed ${dayText(h.keep_until)}, free again` : ` · kept until ${dayText(h.keep_until)}`) : ""}`} flag={h.lapsed ? "Lapsed" : undefined} />)}
          <Row title={group.holds.length ? "Change the held rooms" : "Hold rooms before the names arrive"} trailing="›" onClick={() => setHolding(true)} />
          {group.holds.length ? <Row title="Add guests from the organiser's list" trailing="›" onClick={() => setListing(true)} /> : null}
        </ListGroup></div>
        <div className="mt-3"><ListGroup title="Programme for everyone">
          {[...group.programme].sort((a, b) => place(a.from_day ?? 1) - place(b.from_day ?? 1) || a.start_time.localeCompare(b.start_time)).map((e) => <Row key={e.id} title={e.activity_name} facts={partFacts(e)} trailing="›" onClick={() => setPart(e)} />)}
          {earlier.length ? <Row title="Copy an earlier group's timetable" trailing="›" onClick={() => setCopying(true)} /> : null}
          <Row title="Add a class" facts={group.programme.length ? undefined : inWords("Yoga at 7 for the whole group; each patient's own treatments go on top.")} trailing="›" onClick={() => setPart("new")} />
        </ListGroup></div>
        {group.count ? <div className="mt-3"><ListGroup title="Guests" count={group.count}>
          {group.guests.map((g) => <Row key={g.stay_id} title={g.name} facts={`${dayText(g.start_date)} to ${dayText(g.end_date)}${g.room ? ` · ${g.room}` : ""}${g.started ? " · here" : ""}`} trailing="›" onClick={() => openPatient(g.patient_id)} />)}
        </ListGroup></div> : null}
      </BottomSheet>
      <PartSheet part={part} group={group} onClose={() => setPart(null)} onSaved={() => { if (part && part !== "new") settled(part.id); onChanged(); }} remove={(p) => void removePart(p)} />
      <CopySheet open={copying} group={group.name} earlier={earlier} onClose={() => setCopying(false)} onSaved={onChanged} />
      <HoldSheet open={holding} group={group} today={today} onClose={() => setHolding(false)} onSaved={onChanged} />
      <ResidentsFromSheet open={listing} group={group.holds[0] ? { name: group.name, start_date: group.holds[0].start_date, end_date: group.holds[0].end_date } : undefined} onClose={() => setListing(false)} onAdded={() => onChanged()} />
    </>
  );
}

const savePart = (name: string, p: Omit<Part, "id" | "leader" | "room">, id?: string) => fetch(`${API_BASE}/groups/programme${id ? `/${id}` : ""}`, { method: id ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, activity_name: p.activity_name, start_time: p.start_time, end_time: p.end_time, is_optional: p.is_optional, from_day: p.from_day, to_day: p.to_day, staff_ids: p.staff_ids, room_id: p.room_id }) });

type Named = { id: string; name: string; is_active?: boolean };
const blankPart = { activity_name: "", start_time: "07:00", end_time: "08:00", is_optional: false, from_day: 1 as number | null, to_day: -1 as number | null, staff_ids: [] as string[], room_id: null as string | null };

/** One class of a group's own timetable (#1196): every day of its stay or some, who leads it and where. */
function PartSheet({ part, group, onClose, onSaved, remove }: { part: Part | "new" | null; group: Group; onClose: () => void; onSaved: () => void; remove: (p: Part) => void }) {
  const [form, setForm] = useState(blankPart);
  const [every, setEvery] = useState(true);
  const [staff, setStaff] = useState<Named[]>([]);
  const [rooms, setRooms] = useState<Named[]>([]);
  const [no, setNo] = useState("");
  const [busy, setBusy] = useState(false);
  const old = part && part !== "new" ? part : null;
  const set = (patch: Partial<typeof blankPart>) => { setNo(""); setForm((f) => ({ ...f, ...patch })); };
  useEffect(() => {
    if (!part) return;
    setNo("");
    setForm(part === "new" ? blankPart : { ...part, from_day: part.from_day ?? 1, to_day: part.from_day ? part.to_day ?? part.from_day : -1 });
    setEvery(part === "new" || everyDay(part));
    for (const [path, put] of [["staff", setStaff], ["rooms", setRooms]] as const) fetchJsonWithTimeout<Named[]>(`${API_BASE}/${path}`).then((l) => { if (Array.isArray(l)) put(l); }).catch(() => {});
  }, [part]);
  const what = form.activity_name.trim();
  const days = Math.round((Date.parse(group.end_date) - Date.parse(group.start_date)) / DAY_MS) + 1;
  // Its own days are offered even where this group stays shorter, so what is saved is what is shown.
  const choices = [...new Set([...Array.from({ length: days }, (_, i) => i + 1), form.from_day!, form.to_day!, -2, -1])].sort((a, b) => place(a) - place(b));
  const save = async () => {
    setBusy(true);
    const res = await savePart(group.name, { ...form, activity_name: what }, old?.id).catch(() => null);
    setBusy(false);
    if (!res?.ok) { setNo(res?.status === 409 ? (await res.json()).error : "That was not saved. Try again."); return; }
    const { off }: { off: string[] } = await res.json();
    toast.success([`${what} ${old ? "saved" : "added"} for ${group.name}`, ...off].join(" · "));
    onSaved();
    onClose();
  };
  // Whoever has left the team stays listed on a class they lead, so opening it changes nothing.
  const listed = (l: Named[], id?: string | null) => l.filter((x) => x.is_active !== false || x.id === id);
  return (
    <BottomSheet open={!!part} onOpenChange={(o) => { if (!o) onClose(); }} title={old ? "Change the class" : "Add a class"} note={inWords(`For everyone in ${group.name}. It prints in each patient's row of the day sheet.`)}
      foot={<SheetFoot busy={busy} ok={!!what && form.end_time > form.start_time} save={() => void save()} label={!what ? "Name it first" : old ? "Save the class" : "Add the class"} remove={old ? () => remove(old) : undefined} removeLabel="Remove it from the programme" />}>
      <div className="grid gap-3">
        <Text label="What" placeholder="Yoga" maxLength={80} value={form.activity_name} onChange={(e) => set({ activity_name: e.target.value })} />
        <div className={datePair}>
          <TimeList label="From" value={form.start_time} onChange={(t) => set({ start_time: t, ...(form.end_time <= t ? { end_time: t.replace(/^(\d\d)/, (h) => String(Math.min(23, Number(h) + 1)).padStart(2, "0")) } : {}) })} times={timesBetween("05:00", "22:00", 15)} />
          <TimeList label="To" value={form.end_time} onChange={(t) => set({ end_time: t })} times={timesBetween("05:15", "23:00", 15)} />
        </div>
        <Seg options={[["all", "Every day"], ["some", "Some days"]]} value={every ? "all" : "some"} onChange={(v) => { setEvery(v === "all"); set(v === "all" ? { from_day: 1, to_day: -1 } : { from_day: 1, to_day: 1 }); }} />
        {every ? null : <div className={datePair}>
          <Dropdown label="First day" value={form.from_day!} onChange={(e) => { const n = Number(e.target.value); set({ from_day: n, ...(form.to_day === form.from_day || place(form.to_day!) < place(n) ? { to_day: n } : {}) }); }}>
            {choices.map((n) => <option key={n} value={n}>{stayDay(n)}</option>)}
          </Dropdown>
          <Dropdown label="Last day" value={form.to_day!} onChange={(e) => set({ to_day: Number(e.target.value) })}>
            {choices.filter((n) => place(n) >= place(form.from_day!)).map((n) => <option key={n} value={n}>{stayDay(n)}</option>)}
          </Dropdown>
        </div>}
        <Dropdown label="Led by (optional)" value={form.staff_ids[0] ?? ""} onChange={(e) => set({ staff_ids: e.target.value ? [e.target.value] : [] })}>
          <option value="">Nobody yet</option>
          {listed(staff, form.staff_ids[0]).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Dropdown>
        <Dropdown label="Room (optional)" value={form.room_id ?? ""} onChange={(e) => set({ room_id: e.target.value || null })}>
          <option value="">No room</option>
          {listed(rooms, form.room_id).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </Dropdown>
        <Switch label="Optional" note="Off: a treatment across it is named on the day check." on={form.is_optional} set={(on) => set({ is_optional: on })} />
        {/* Brought into view: below the fold, a refused save looked like a button that does nothing. */}
        {no ? <div role="alert" ref={(el) => el?.scrollIntoView({ block: "nearest" })}><Callout tone="alert" title="Not saved">{no}</Callout></div> : null}
      </div>
    </BottomSheet>
  );
}

/** Last month's week for this month's group: each class on the new dates, and who or what is not free then, before it is saved. */
function CopySheet({ open, group, earlier, onClose, onSaved }: { open: boolean; group: string; earlier: Earlier[]; onClose: () => void; onSaved: () => void }) {
  const [from, setFrom] = useState("");
  const [list, setList] = useState<Copied[] | null | false>(null);
  const [busy, setBusy] = useState(false);
  // The list is read again after every save; a group already picked stays picked.
  useEffect(() => { if (open) setFrom((f) => (earlier.some((g) => g.name === f) ? f : earlier[0]?.name ?? "")); }, [open, earlier]);
  useEffect(() => {
    if (!open || !from) return;
    let stale = false;
    setList(null);
    fetch(`${API_BASE}/groups/programme/copy?name=${encodeURIComponent(group)}&from=${encodeURIComponent(from)}`).then((r) => (r.ok ? r.json() : Promise.reject())).then((l) => { if (!stale) setList(l); }).catch(() => { if (!stale) setList(false); });
    return () => { stale = true; };
  }, [open, from, group]);
  const chosen = earlier.find((g) => g.name === from);
  const coming = list ? list.filter((c) => !c.skip).length : 0;
  const save = async () => {
    setBusy(true);
    const res = await fetch(`${API_BASE}/groups/programme/copy`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: group, from }) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { toast.error("The timetable was not copied. Try again."); return; }
    const out: { ids: string[]; without: number } = await res.json();
    onSaved();
    onClose();
    toastUndo(`${classes(out.ids.length)} copied to ${group}${out.without ? ` · ${out.without} still ${out.without === 1 ? "needs" : "need"} a leader or a room` : ""}`,
      () => undoWrite(() => fetch(`${API_BASE}/groups/programme/${out.ids.join(",")}`, { method: "DELETE" }), onSaved));
  };
  return (
    <BottomSheet open={open} onOpenChange={(o) => { if (!o) onClose(); }} title="Copy a timetable" note={`Every class lands on the same day of the stay for ${group}. Change any of them afterwards.`}
      foot={<Btn kind="primary" disabled={busy || !coming} onClick={() => void save()}>{busy ? "Saving…" : coming ? `Copy ${classes(coming)}` : list ? "Nothing new to copy" : "Copy"}</Btn>}>
      {/* The closed list cuts a long name at large text, and two groups then look alike: said in full above it. */}
      <Dropdown label="From" note={chosen ? `${chosen.name}${chosen.start_date && chosen.end_date ? `, ${dayText(chosen.start_date)} to ${dayText(chosen.end_date)}` : ""}` : undefined} value={from} onChange={(e) => setFrom(e.target.value)}>
        {earlier.map((g) => <option key={g.name} value={g.name}>{`${g.name}${g.start_date ? ` · ${dayText(g.start_date)}` : ""}`}</option>)}
      </Dropdown>
      <div className="mt-3"><ListGroup title="What comes" count={coming || undefined}>
        {list === null ? <Loading rows={4} /> : list === false ? <Empty text="The timetable could not be read. Close this and try again." /> : list.length ? list.map((c, i) => (
          <Row key={i} title={c.activity_name} faint={!!c.skip} facts={c.skip ? `Not copied: ${c.skip}` : [partFacts(c), ...c.off].join(" · ")} flag={c.without.length ? `${c.without.join(". ")}. Left empty.` : undefined} />
        )) : <Empty text={`${group} already has every class of theirs.`} />}
      </ListGroup></div>
    </BottomSheet>
  );
}

type Night = { accommodation_id: string; type: string; free: boolean };

/** Rooms held for a group (#1196): the dates and how many of each type. A new group starts here, before any name. */
export function HoldSheet({ open, group, today, onClose, onSaved }: { open: boolean; group: Group | null; today: string; onClose: () => void; onSaved: (name: string) => void }) {
  const [name, setName] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [want, setWant] = useState<Record<string, string>>({});
  // Tentative (#1203): a phone enquiry's rooms are kept until a day, then free again unless confirmed.
  const [keep, setKeep] = useState<string | null>(null);
  const [types, setTypes] = useState<{ id: string; type: string; free: number }[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    const h = group?.holds[0];
    setName(group?.name ?? "");
    setFrom(h?.start_date ?? group?.start_date ?? addDays(today, 30));
    setTo(h?.end_date ?? group?.end_date ?? addDays(today, 37));
    setWant(Object.fromEntries((group?.holds ?? []).map((x) => [x.accommodation_id, String(x.rooms)])));
    setKeep(h?.keep_until ?? null);
  }, [open, group, today]);
  useEffect(() => {
    if (!open || !from || to <= from) return;
    let stale = false;
    // The group's own held rooms count as free to it, so changing a hold never refuses itself.
    fetchJsonWithTimeout<Night[]>(`${API_BASE}/guest-rooms/free?from=${from}&to=${to}${group ? `&group=${encodeURIComponent(group.name)}` : ""}`).then((rooms) => {
      if (stale || !Array.isArray(rooms)) return;
      const by = new Map<string, { id: string; type: string; free: number }>();
      for (const r of rooms) { const t = by.get(r.accommodation_id) ?? { id: r.accommodation_id, type: r.type, free: 0 }; t.free += Number(r.free); by.set(r.accommodation_id, t); }
      setTypes([...by.values()]);
    }).catch(() => {});
    return () => { stale = true; };
  }, [open, from, to, group]);
  const total = Object.values(want).reduce((n, v) => n + (Number(v) || 0), 0);
  const save = async () => {
    setBusy(true);
    const res = await fetch(`${API_BASE}/groups/hold`, { method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name.trim(), start_date: from, end_date: to, rooms: types.map((t) => ({ accommodation_id: t.id, rooms: Number(want[t.id]) || 0 })), keep_until: keep }) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { toast.error(res?.status === 409 ? (await res.json()).message : "The rooms were not held. Try again."); return; }
    toast.success(total ? `${plural(total, "room")} held for ${name.trim()}` : `The held rooms for ${name.trim()} were let go`);
    onSaved(name.trim());
    onClose();
  };
  return (
    <BottomSheet open={open} onOpenChange={(o) => { if (!o) onClose(); }} title={group ? `Rooms for ${group.name}` : "Hold rooms"}
      note="How many rooms of each type, held before the names arrive. Others see them as taken."
      foot={<Btn kind="primary" disabled={busy || !name.trim() || to <= from || (!total && !group?.holds.length)} onClick={() => void save()}>{total ? `Hold ${plural(total, "room")}` : group?.holds.length ? "Let the held rooms go" : "Choose how many rooms"}</Btn>}>
      <div className="grid gap-3">
        {group ? null : <Text label="Group or enquiry" placeholder="Rishikesh Yoga, Nov" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />}
        <div className={datePair}>
          <DateRow label="Arriving" value={from} min={today} onChange={(d) => { setFrom(d); if (to <= d) setTo(addDays(d, 7)); }} />
          <DateRow label="Leaving" value={to} min={addDays(from || today, 1)} onChange={setTo} />
        </div>
        <Switch label="Tentative" note="For an enquiry not yet confirmed: the rooms are free again after the day you choose." on={keep !== null} set={(on) => setKeep(on ? addDays(today, 3) : null)} />
        {keep !== null ? <DateRow label="Keep until" value={keep} min={today} max={from} onChange={setKeep} /> : null}
        {types.map((t) => <Text key={t.id} label={t.type} note={`${plural(t.free, "room")} free for all those nights`} type="number" inputMode="numeric" min={0} placeholder="0" value={want[t.id] ?? ""} onChange={(e) => setWant({ ...want, [t.id]: e.target.value })} />)}
      </div>
    </BottomSheet>
  );
}
