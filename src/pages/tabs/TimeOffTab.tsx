import { pair, Btn, Consequence, deleteAll, DateRow, datePair, dayText, Empty, Foot, LinkRow, ListGroup, plural, Row, SearchField, Seg, SheetNote, Text, Tick, TimeList, TwoFoot, undoBatch } from "@/components/kit";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import type { Fixed } from "@/components/NewDay";
import { API_BASE } from "@/lib/apiBase";
import { API_TOKEN, fetchJsonWithTimeout, leaveWhen, type UiTimeOff, type UiStaff } from "./shared";
import PageHead from "@/components/PageHead";
import { BottomSheet } from "@/components/BottomBar";
import { HolidaysSheet } from "@/components/HolidaysSheet";
import type { MarkOut } from "@/components/TeamRooms";
import { GuestsToMove } from "@/components/GuestRoomManage";
import { inWords } from '@/lib/words';

type Kind = Exclude<UiTimeOff['type'], 'Center'>;
type Mode = 'now' | 'part' | 'days';
/** The server's name for what is not available: a guest room is `guest_room`, the rest are the lower-cased type. */
const entityKey = (t: string) => (t === 'GuestRoom' ? 'guest_room' : t.toLowerCase());
const nextDay = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
const sortKey = (h: UiTimeOff) => h.startDate || h.date || '';
const isFullDay = (h: UiTimeOff) => !h.startTime || !h.endTime;
const headers = { 'Content-Type': 'application/json', ...(API_TOKEN ? { 'x-api-key': API_TOKEN } : {}) };

/** Every kind in one list and one form (#695), each said in its own words. */
const KINDS: Kind[] = ['Staff', 'Room', 'GuestRoom', 'Therapy', 'Patient'];
const GROUP: Record<Kind, string> = { Staff: 'Staff', Room: 'Treatment rooms', GuestRoom: 'Guest rooms', Therapy: 'Therapies', Patient: 'Guests staying or coming' };
const ONE: Record<Kind, [string, string]> = { Staff: ['staff', 'staff'], Room: ['treatment room', 'treatment rooms'], GuestRoom: ['guest room', 'guest rooms'], Therapy: ['therapy', 'therapies'], Patient: ['guest', 'guests'] };
/** What each kind's treatments will need once it is not available. */
const NEEDS: Partial<Record<Kind, [string, string]>> = { Staff: ['treatment', inWords('another therapist')], Room: ['treatment', 'another room'], Therapy: ['booking', 'another day'], Patient: ['treatment', 'another time'] };

/** The day as the centre lives it: until it ends, or it starts later; a part of today that has ended is over (#743). */
const nowOrLater = (h: UiTimeOff, today: string, hm = '') => {
  const end = (h.endDate || h.date || '').slice(0, 10);
  return end > today || (end === today && (isFullDay(h) || !h.endTime || h.endTime > hm));
};
const isNow = (h: UiTimeOff, today: string, hm: string) => {
  const start = sortKey(h).slice(0, 10);
  if (start > today) return false;
  if (isFullDay(h)) return true;
  const end = (h.endDate || h.date || '').slice(0, 10);
  return (start < today || h.startTime! <= hm) && (end > today || h.endTime! > hm);
};

/** The line a list row carries while its thing is not available, now or coming (#695); the server says it the same way in Search. */
export const notAvailable = (timeOffs: UiTimeOff[], type: UiTimeOff['type'], entity: string, today: string) => {
  const h = timeOffs.filter((x) => x.type === type && x.entity === entity && nowOrLater(x, today)).sort((a, b) => sortKey(a).localeCompare(sortKey(b)))[0];
  if (!h) return undefined;
  const start = sortKey(h).slice(0, 10), end = (h.endDate || h.date || '').slice(0, 10);
  if (start <= today) return end > today ? `Not available until ${dayText(end)}` : 'Not available today';
  return start === end ? `Not available ${dayText(start)}` : `Not available from ${dayText(start)}`;
};

/** The centre's clock now, "HH:MM", whatever zone the phone is in. */
const clockIn = (timeZone: string) => new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());

/**
 * Availability (#695): everything not available, now and coming, of every kind. A tap opens
 * the same form that marks it; + asks what is not available first.
 */
export function useTimeOffScreen({ tell, timeOffs, setTimeOffs, staff, staffNameById, roomNameById, therapyNameById, patientNameById, guests, todayKey, centreToday, timezone, closingTime, timeSlots }: {
  /** Says what the plan did, whose day it changed and who is left without cover (#1427). */
  tell: (f: Fixed) => Promise<void>;
  timeOffs: UiTimeOff[]; setTimeOffs: React.Dispatch<React.SetStateAction<UiTimeOff[]>>;
  staff: UiStaff[];
  staffNameById: Record<string, string>; roomNameById: Record<string, string>; therapyNameById: Record<string, string>; patientNameById: Record<string, string>;
  /** Guests staying or coming: the ones a day away can apply to. */
  guests: { id: string; name: string }[];
  todayKey: string; centreToday: string; timezone: string; closingTime: string;
  /** The centre's slot times, "HH:MM": what part of a day starts and ends on. */
  timeSlots: string[];
}) {
  const [showHolidays, setShowHolidays] = useState(false);
  const [showLater, setShowLater] = useState(false);
  const [thing, setThing] = useState<{ type: UiTimeOff['type']; entity: string } | null>(null);
  const closedDays = useMemo(() => timeOffs.filter((h) => h.type === "Center").map((h) => ({ id: h.id, date: sortKey(h).slice(0, 10), endDate: (h.endDate || h.date || '').slice(0, 10), description: h.description, hours: h.startTime && h.endTime ? `${h.startTime.slice(0, 5)}–${h.endTime.slice(0, 5)}` : undefined })), [timeOffs]);
  /** After the closed-days sheet changes something: the centre's rows read again from the server. */
  const reloadClosed = async () => {
    const all = await fetchJsonWithTimeout<{ id: string; entity_type: string; date: string | null; start_date: string | null; end_date: string | null; description: string | null }[]>(`${API_BASE}/timeoff`).catch(() => null);
    if (!Array.isArray(all)) return;
    const centre: UiTimeOff[] = all.filter((x) => x.entity_type === 'center').map((x) => ({ id: x.id, date: x.date ? new Date(x.date).toISOString() : undefined, startDate: x.start_date ? new Date(x.start_date).toISOString() : undefined, endDate: x.end_date ? new Date(x.end_date).toISOString() : undefined, type: 'Center', entity: 'All', description: x.description || '' }));
    setTimeOffs((prev) => [...prev.filter((h) => h.type !== 'Center'), ...centre]);
    window.dispatchEvent(new Event('timeoff-changed'));
  };
  const [guestRooms, setGuestRooms] = useState<{ id: string; name: string; is_active: boolean }[]>([]);
  useEffect(() => { fetchJsonWithTimeout<{ id: string; name: string; is_active: boolean }[]>(`${API_BASE}/guest-rooms`).then((r) => setGuestRooms(Array.isArray(r) ? r : [])).catch(() => {}); }, [timeOffs.length]);

  const options: Record<Kind, { id: string; name: string }[]> = {
    Staff: staff.map((s) => ({ id: String(s.id), name: s.name })),
    Room: Object.entries(roomNameById).map(([id, name]) => ({ id, name })),
    GuestRoom: guestRooms.filter((r) => r.is_active).map((r) => ({ id: r.id, name: r.name })),
    Therapy: Object.entries(therapyNameById).map(([id, name]) => ({ id, name })),
    Patient: guests,
  };
  const nameOf = (type: UiTimeOff['type'], id: string) => (type === 'Center' ? 'Whole centre' : type === 'Staff' ? staffNameById[id] : type === 'Room' ? roomNameById[id] : type === 'GuestRoom' ? guestRooms.find((r) => r.id === id)?.name : type === 'Therapy' ? therapyNameById[id] : patientNameById[id]) ?? id;
  // Rows mix people, rooms, therapies and guests; a name alone does not say which (#360).
  const kindOf = (h: Pick<UiTimeOff, 'type' | 'entity'>) => h.type === 'Staff' ? (staff.find((s) => String(s.id) === h.entity)?.role === 'doctor' ? 'Doctor' : 'Therapist') : h.type === 'GuestRoom' ? 'Guest room' : h.type === 'Room' ? 'Treatment room' : h.type === 'Patient' ? 'Guest' : h.type;

  // The picker: one kind, one or several of it.
  const [picking, setPicking] = useState(false);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Kind | null>(null);
  const [chosen, setChosen] = useState<{ kind: Kind; ids: string[] } | null>(null);

  // The one form.
  const blank = { mode: 'now' as Mode, date: centreToday, endDate: centreToday, startTime: '', endTime: '', description: '' };
  const [form, setForm] = useState<(typeof blank & { kind: Kind; ids: string[]; editing?: UiTimeOff }) | null>(null);
  const set = (p: Partial<typeof blank>) => setForm((f) => (f ? { ...f, ...p } : f));

  const openAdd = (preset?: MarkOut | { type: 'Center'; entity: string }) => {
    if (preset && preset.type !== 'Center') { startForm(preset.type, [preset.entity], preset); return; }
    // Staff leave is the common case, so its names are already open: one tap fewer (#1349).
    setChosen(null); setQ(''); setOpen('Staff'); setPicking(true);
  };
  const startForm = (kind: Kind, ids: string[], p: Partial<MarkOut> = {}) => {
    setPicking(false);
    // A guest room is let by the night, so it is only ever whole days.
    // Opened while a later day is on screen, the form starts on that day, never silently on today (#1072).
    const later = todayKey > centreToday;
    const date = p.date ?? (later ? todayKey : centreToday);
    setForm({ ...blank, mode: kind === 'GuestRoom' ? 'days' : p.mode ?? (later && !p.date ? 'days' : 'now'), date, endDate: date, startTime: p.startTime ?? '', endTime: p.endTime ?? '', description: p.description ?? '', kind, ids });
  };
  const openEdit = (h: UiTimeOff) => {
    if (h.type === 'Center') return;
    const date = sortKey(h).slice(0, 10), endDate = (h.endDate || h.date || '').slice(0, 10);
    setForm({ kind: h.type, ids: [h.entity], editing: h, mode: isFullDay(h) ? 'days' : 'part', date, endDate, startTime: h.startTime || '', endTime: h.endTime || '', description: h.description || '' });
  };

  /** What the form will store: today from now, hours on one day, or whole days. */
  const stored = (f: NonNullable<typeof form>) => {
    const now = clockIn(timezone);
    if (f.mode === 'now') return { date: centreToday, endDate: centreToday, start: now, end: f.endTime && f.endTime > now ? f.endTime : closingTime };
    if (f.mode === 'part') return { date: f.date, endDate: f.date, start: f.startTime || timeSlots[0] || '09:00', end: f.endTime || closingTime };
    return { date: f.date, endDate: f.endDate < f.date ? f.date : f.endDate, start: null, end: null };
  };

  // The consequence line, said before the tap for every kind.
  const [impact, setImpact] = useState<string | null>(null);
  // Nothing booked then, so there is nothing to fix and the form only saves (#1418).
  const [nothing, setNothing] = useState(false);
  useEffect(() => {
    setImpact(null);
    setNothing(false);
    if (!form || !form.ids.length) return;
    const s = stored(form);
    const when = form.mode === 'now' ? 'today' : s.date === s.endDate ? 'that day' : 'those days';
    let stale = false;
    if (form.kind === 'GuestRoom') {
      fetchJsonWithTimeout<{ id: string; guests: { name: string }[] }[]>(`${API_BASE}/guest-rooms/free?from=${s.date}&to=${nextDay(s.endDate)}`).then((r) => {
        if (stale || !Array.isArray(r)) return;
        const names = r.filter((x) => form.ids.includes(x.id)).flatMap((x) => x.guests.map((g) => g.name));
        setImpact(names.length ? `${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]} ${names.length === 1 ? 'is' : 'are'} in ${form.ids.length === 1 ? 'it' : 'them'} then and will need another room: move them below, or later from "need you".` : 'Nobody is in it then.');
      }).catch(() => {});
    } else {
      const hours = s.start ? `&after=${s.start}&before=${s.end}` : '';
      fetchJsonWithTimeout<{ treatments: number }>(`${API_BASE}/timeoff/impact?type=${entityKey(form.kind)}&ids=${form.ids.join(',')}&from=${s.date}&to=${s.endDate}${hours}`).then((r) => {
        if (stale || typeof r?.treatments !== 'number') return;
        setNothing(!r.treatments);
        const [noun, need] = NEEDS[form.kind]!;
        const away = form.kind === 'Patient' ? ' Meals are marked "Away" on the kitchen sheet.' : '';
        setImpact((r.treatments ? `${plural(r.treatments, noun)} ${when} will need ${need}.` : `Nothing is booked ${when === 'today' ? 'for the rest of today' : when}.`) + away);
      }).catch(() => {});
    }
    return () => { stale = true; };
  }, [form?.kind, form?.ids.join(), form?.mode, form?.date, form?.endDate, form?.startTime, form?.endTime]); // eslint-disable-line react-hooks/exhaustive-deps

  const toUi = (c: Record<string, string | null>, kind: Kind): UiTimeOff => ({ id: c.id, date: c.date ? new Date(c.date).toISOString() : undefined, startDate: c.start_date ? new Date(c.start_date).toISOString() : undefined, endDate: c.end_date ? new Date(c.end_date).toISOString() : undefined, startTime: c.start_time || undefined, endTime: c.end_time || undefined, type: kind, entity: c.entity_id ?? '', description: c.description || '' });
  const body = (f: NonNullable<typeof form>, id: string) => {
    const s = stored(f);
    // Whole days are calendar days, stored as midnight UTC like every other date (#597).
    return { entity_type: entityKey(f.kind), entity_id: id, start_date: `${s.date}T00:00:00.000Z`, end_date: `${s.endDate}T00:00:00.000Z`, start_time: s.start, end_time: s.end, description: f.description, plan: false };
  };

  /** Several at once are all saved or none: one that fails takes back the ones before it. */
  const save = async (fixNow: boolean) => {
    if (!form) return;
    const f = form;
    const s = stored(f);
    setForm(null);
    const made: UiTimeOff[] = [];
    try {
      for (const id of f.ids) {
        const res = await fetch(`${API_BASE}/timeoff`, { method: 'POST', headers, body: JSON.stringify(body(f, id)) });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || String(res.status));
        made.push(toUi(await res.json(), f.kind));
      }
    } catch (e) {
      await deleteAll(made.map((h) => `${API_BASE}/timeoff/${h.id}`), { headers });
      toast.error(`Not saved: ${(e as Error).message}. Try again.`);
      return;
    }
    setTimeOffs((prev) => [...prev, ...made]);
    window.dispatchEvent(new Event('timeoff-changed'));
    const names = f.ids.map((id) => nameOf(f.kind, id)).join(', ');
    const when = s.start ? `${s.date === centreToday ? 'today' : dayText(s.date)} ${s.start}–${s.end}` : s.date === s.endDate ? dayText(s.date) : `${dayText(s.date)} to ${dayText(s.endDate)}`;
    const undoLeave = async () => {
      if (!(await deleteAll(made.map((h) => `${API_BASE}/timeoff/${h.id}`), { headers }))) return false;
      setTimeOffs((prev) => prev.filter((x) => !made.some((h) => h.id === x.id)));
      window.dispatchEvent(new Event('timeoff-changed'));
      return true;
    };
    const text = `${names} not available ${when}`;
    if (!fixNow) { toast(`${text}${f.kind === 'GuestRoom' ? '' : nothing ? '. Nothing needed moving.' : '. Anything it affects waits under "need you".'}`, { action: { label: 'Undo', onClick: () => { void undoLeave(); } } }); return; }
    void planRange(s.date, s.endDate, { text, undo: undoLeave });
  };

  // One leave is one toast, raised once the planning has settled, with one Undo for all it did.
  type Leave = { text: string; undo: () => Promise<boolean> };
  const leaveToast = (l: Leave, tail: string, batch?: string | null, waiting: { date: string }[] = []) => tell({ text: `${l.text}. ${tail}`, batches: batch ? [batch] : [], dates: [...new Set(waiting.map((w) => w.date))], undo: async () => {
    if (batch) await undoBatch(batch, () => window.dispatchEvent(new Event('timeoff-changed')));
    await l.undo();
  } });

  // Save and fix (#695): one plan over every day in the range, shown before anything moves, accepted once.
  type RangeRow = { date: string; who: string; start_time: string | null; fix: { label: string; appointment_id: string; staff_id: string | null; co_staff_ids: string[]; room_id: string | null; start_time: string; date: string; cancel?: boolean } };
  type Waiting = { date: string; who: string; start_time: string | null; what: string; later: RangeRow['fix'] | null };
  const [plan, setPlan] = useState<{ rows: RangeRow[]; left: number; waiting: Waiting[]; why: string | null; leave: Leave } | null>(null);
  // Closing the sheet without accepting still owes the leave its toast.
  const closePlan = () => { if (plan) leaveToast(plan.leave, `${plural(plan.rows.length, 'treatment')} still to move; ${plan.rows.length === 1 ? 'it waits' : 'they wait'} under "need you".`); setPlan(null); };
  const planRange = async (from: string, to: string, leave: Leave) => {
    const r = await fetchJsonWithTimeout<{ rows: RangeRow[]; left: number; waiting: Waiting[]; why: string | null }>(`${API_BASE}/day-check/range?from=${from}&to=${to}`).catch(() => null);
    if (!r) { leaveToast(leave, 'The plan could not be worked out; it waits under "need you".'); return; }
    // Something waiting with a later day to go to is worth the sheet (#987): the one tap that moves them is there.
    if (!r.rows.length && !r.waiting.some((w) => w.later)) { leaveToast(leave, r.left ? `${plural(r.left, 'treatment')} need${r.left === 1 ? 's' : ''} you to choose; ${r.left === 1 ? 'it waits' : 'they wait'} under "need you".` : 'Nothing needed moving.', null, r.waiting); return; }
    setPlan({ ...r, leave });
  };
  // Everything waiting goes to its own next free day (#987): added to the plan, so one Accept and one Undo cover it.
  const moveLater = () => setPlan((p) => p && ({ ...p,
    rows: [...p.rows, ...p.waiting.filter((w) => w.later).map((w) => ({ date: w.date, who: w.who, start_time: w.start_time, fix: w.later! }))],
    waiting: p.waiting.filter((w) => !w.later), left: p.waiting.filter((w) => !w.later).length }));
  const acceptPlan = async () => {
    if (!plan) return;
    const p = plan;
    if (!p.rows.length) { closePlan(); return; }
    setPlan(null);
    const res = await fetch(`${API_BASE}/day-check/accept`, { method: 'POST', headers, body: JSON.stringify({ date: p.rows[0].date, moves: p.rows.map((r) => ({ ...r.fix, co_staff_ids: r.fix.co_staff_ids || [] })) }) });
    if (!res.ok) { leaveToast(p.leave, 'The days changed while this was open, so nothing was moved; it waits under "need you".'); return; }
    const batch = (await res.json()).batch_id as string | null;
    window.dispatchEvent(new Event('timeoff-changed'));
    leaveToast(p.leave, `${plural(p.rows.length, 'treatment')} moved${p.left ? `; ${p.left} wait${p.left === 1 ? 's' : ''} under "need you"` : ''}.`, batch, p.waiting);
  };

  const saveEdit = async () => {
    if (!form?.editing) return;
    const f = form, h = form.editing;
    const res = await fetch(`${API_BASE}/timeoff/${h.id}`, { method: 'PUT', headers, body: JSON.stringify(body(f, h.entity)) });
    if (!res.ok) { toast.error('Not saved. Try again.'); return; }
    const u = toUi(await res.json(), f.kind);
    setTimeOffs((prev) => prev.map((x) => (x.id === h.id ? u : x)));
    window.dispatchEvent(new Event('timeoff-changed'));
    setForm(null);
    toast.success('Saved');
  };

  // Available again: removed at once, and Undo puts it back as the server held it (#608).
  const remove = async (h: UiTimeOff) => {
    const kept = await fetchJsonWithTimeout<Record<string, unknown>[]>(`${API_BASE}/timeoff`).then((all) => (all || []).find((x) => x.id === h.id)).catch(() => undefined);
    const res = await fetch(`${API_BASE}/timeoff/${h.id}`, { method: 'DELETE', headers });
    if (!res.ok) { toast.error('Not changed. Try again.'); return; }
    setTimeOffs((prev) => prev.filter((x) => x.id !== h.id));
    window.dispatchEvent(new Event('timeoff-changed'));
    toast(`${nameOf(h.type, h.entity)} available again`, { action: kept ? { label: 'Undo', onClick: async () => {
      const { id: _id, ...back } = kept;
      const again = await fetch(`${API_BASE}/timeoff`, { method: 'POST', headers, body: JSON.stringify({ ...back, plan: false }) });
      if (!again.ok) { toast.error('It could not be put back.'); return; }
      const back2 = (await again.json()).id;
      setTimeOffs((prev) => [...prev, { ...h, id: back2 }]);
      window.dispatchEvent(new Event('timeoff-changed'));
    } } : undefined });
  };

  /** One row per thing (#1078): someone off on three separate days is one row naming the days; a tap opens all of them. */
  const rowsFor = (list: UiTimeOff[]) => {
    const by = new Map<string, UiTimeOff[]>();
    for (const h of list) by.set(`${h.type}:${h.entity}`, [...(by.get(`${h.type}:${h.entity}`) ?? []), h]);
    return [...by.values()].map((g) => g.length === 1 ? rowFor(g[0])
      : <Row key={g[0].id} title={nameOf(g[0].type, g[0].entity)} facts={[kindOf(g[0]), g.map((h) => leaveWhen(h, isFullDay(h))).join(', ')].join(' · ')} trailing="›" onClick={() => setThing({ type: g[0].type, entity: g[0].entity })} />);
  };
  const rowFor = (h: UiTimeOff) => <Row key={h.id} title={nameOf(h.type, h.entity)} facts={[kindOf(h), leaveWhen(h, isFullDay(h)), h.description].filter(Boolean).join(' · ')} trailing="›" onClick={() => openEdit(h)} />;

  /** A thing's own sheet, the same rows for every kind (#695): Available again when it is not, its times, Not available…. */
  const outFor = (type: UiTimeOff['type'], entity: string) => {
    const mine = timeOffs.filter((h) => h.type === type && h.entity === entity && nowOrLater(h, centreToday, clockIn(timezone))).sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
    const nowOut = mine.find((h) => isNow(h, centreToday, clockIn(timezone)));
    return (
      <ListGroup title={mine.length ? 'Not available' : undefined}>
        {nowOut ? <Row title="Available again" facts="From now; Undo puts it back" trailing="›" onClick={() => void remove(nowOut)} /> : null}
        {mine.map((h) => <Row key={h.id} title={leaveWhen(h, isFullDay(h))} facts={h.description || undefined} trailing="›" onClick={() => openEdit(h)} />)}
        <LinkRow label="Not available…" onClick={() => openAdd({ type, entity })} />
      </ListGroup>
    );
  };

  const hm = clockIn(timezone);
  const live = timeOffs.filter((h) => h.type !== 'Center' && nowOrLater(h, centreToday, hm)).sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  const now = live.filter((h) => isNow(h, centreToday, hm));
  const coming = live.filter((h) => !isNow(h, centreToday, hm));
  // The soonest ten, the rest folded: a centre's leave ran to 80 rows on one screen (#706).
  const soon = coming.slice(0, 10), later = coming.slice(10);
  const closed = timeOffs.filter((h) => h.type === 'Center').sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  const nextClosed = closed.find((h) => sortKey(h).slice(0, 10) >= centreToday);
  const tab = (
    <div data-testid="timeoff-table">
      <PageHead title="Availability" note={`${now.length || 'None'} now · ${coming.length} coming`} />
      {live.length === 0 ? <Empty text="Everything is available. Tap + when something is not." help="s10-record-leave" /> : null}
      {now.length ? <ListGroup title="Not available now" count={now.length}>{rowsFor(now)}</ListGroup> : null}
      {soon.length ? <div className="mt-3"><ListGroup title="Coming up" count={soon.length}>{rowsFor(soon)}</ListGroup></div> : null}
      {later.length ? <div className="mt-3"><ListGroup title="Later" count={later.length}>{showLater ? rowsFor(later) : <Row title={`Show ${later.length} more`} facts={`From ${dayText(sortKey(later[0]).slice(0, 10))}`} trailing="›" onClick={() => setShowLater(true)} />}</ListGroup></div> : null}
      <div className="mt-3"><ListGroup title="The centre"><Row title="Centre closed days" facts={nextClosed ? `Next: ${nextClosed.description || 'Closed'}, ${leaveWhen(nextClosed, true)}` : 'None coming up'} trailing="›" onClick={() => setShowHolidays(true)} /></ListGroup></div>
    </div>
  );

  const needle = q.trim().toLowerCase();
  const toggle = (kind: Kind, id: string, on: boolean) => setChosen((c) => {
    // Several of one kind: choosing another kind starts again.
    const ids = c && c.kind === kind ? c.ids : [];
    const next = on ? [...ids, id] : ids.filter((x) => x !== id);
    return next.length ? { kind, ids: next } : null;
  });
  const f = form;
  const names = f ? f.ids.map((id) => nameOf(f.kind, id)).join(', ') : '';
  const s = f ? stored(f) : null;
  const fixLabel = !s ? '' : s.date === s.endDate ? (s.date === centreToday ? 'Save and fix the day' : 'Save and fix that day') : 'Save and fix those days';
  const dialogs = (
    <>
      <BottomSheet open={!!thing} onOpenChange={(o) => { if (!o) setThing(null); }} title={thing ? nameOf(thing.type, thing.entity) : ''}>{thing ? outFor(thing.type, thing.entity) : null}</BottomSheet>
      <HolidaysSheet open={showHolidays} onOpenChange={setShowHolidays} closed={closedDays} today={centreToday} shown={todayKey} onChanged={reloadClosed} />
      <BottomSheet open={picking} onOpenChange={setPicking} title="What is not available?" note="Choose one or several of the same kind."
        foot={<>
          <SearchField value={q} onChange={setQ} placeholder="Type a name" />
          <Btn kind="primary" disabled={!chosen} onClick={() => chosen && startForm(chosen.kind, chosen.ids)}>{chosen ? `Next: ${chosen.ids.length === 1 ? nameOf(chosen.kind, chosen.ids[0]) : `${chosen.ids.length} ${ONE[chosen.kind][1]}`}` : 'Choose what is not available'}</Btn>
        </>}>
        {KINDS.map((k) => {
          const list = options[k].filter((o) => !needle || o.name.toLowerCase().includes(needle));
          if (!list.length) return null;
          const shown = needle || open === k || chosen?.kind === k;
          return (
            <ListGroup key={k} title={GROUP[k]} count={list.length}>
              {shown ? list.map((o) => <div key={o.id} className="px-4"><Tick label={o.name} on={chosen?.kind === k && chosen.ids.includes(o.id)} set={(v) => toggle(k, o.id, v)} /></div>)
                : <Row title={`Show ${GROUP[k].toLowerCase()}`} trailing="›" onClick={() => setOpen(k)} />}
            </ListGroup>
          );
        })}
      </BottomSheet>
      <BottomSheet open={!!f} onOpenChange={(o) => { if (!o) setForm(null); }} title={f ? `${names}: not available` : ''} note={f ? (f.editing ? kindOf(f.editing) : f.ids.length === 1 ? kindOf({ type: f.kind, entity: f.ids[0] }) : `${f.ids.length} ${ONE[f.kind][1]}`) : undefined}
        foot={!f ? null : f.editing
          ? <Foot label="Save" save={saveEdit} remove={() => { const h = f.editing!; setForm(null); void remove(h); }} removeLabel="Delete this entry" />
          : f.kind === 'GuestRoom' || nothing ? <Foot label="Save" save={() => save(false)} />
          : <TwoFoot main={fixLabel} onMain={() => save(true)} alt="Save, fix later" onAlt={() => save(false)} />}>
        {f ? <>
          {f.kind === 'GuestRoom' ? <SheetNote>Whole nights only: a guest sleeps there.</SheetNote>
            : <Seg<Mode> value={f.mode} onChange={(mode) => set({ mode })} options={[['now', 'From now'], ['part', 'Part of a day'], ['days', 'Some days']]} />}
          {f.mode === 'now' ? (
            <div className={pair}>
              <Row title="From" facts={`Now, ${hm}`} />
              <TimeList label="Until" times={[...timeSlots, closingTime]} after={hm} value={f.endTime && f.endTime > hm ? f.endTime : closingTime} onChange={(t) => set({ endTime: t })} />
            </div>
          ) : f.mode === 'part' ? <>
            <DateRow label="Day" value={f.date} min={centreToday} onChange={(v) => set({ date: v, endDate: v })} />
            <div className={pair}>
              <TimeList label="From" times={timeSlots} value={f.startTime || timeSlots[0] || '09:00'} onChange={(t) => set({ startTime: t })} />
              <TimeList label="Until" times={[...timeSlots, closingTime]} after={f.startTime || timeSlots[0]} value={f.endTime || closingTime} onChange={(t) => set({ endTime: t })} />
            </div>
          </> : (
            <div className={datePair}>
              <DateRow label="From" value={f.date} onChange={(v) => set({ date: v, endDate: f.endDate < v ? v : f.endDate })} />
              <DateRow label="Until" value={f.endDate} min={f.date} onChange={(v) => set({ endDate: v })} />
            </div>
          )}
          <Text label="Reason (optional)" id="newTimeOffDescription" value={f.description} onChange={(e) => set({ description: e.target.value })} />
          {impact ? <Consequence>{impact}</Consequence> : null}
          {/* The guests in it those nights, each with a free room and one tap (#1188), as removing a room offers. */}
          {f.kind === 'GuestRoom' ? f.ids.map((id) => { const s = stored(f); return <GuestsToMove key={id} roomId={id} from={s.date} to={nextDay(s.endDate)} title="Move them to another room" onChanged={() => {}} />; }) : null}
        </> : null}
      </BottomSheet>
      <BottomSheet open={!!plan} onOpenChange={(o) => { if (!o) closePlan(); }} title="The plan" help="s2-fix-the-day"
        note={plan ? `${plural(plan.rows.length, 'treatment')} to move${plan.left ? `; ${plan.left} more wait${plan.left === 1 ? 's' : ''} for you under "need you"` : ''}. Nothing moves until you accept.` : undefined}
        foot={<TwoFoot main="Accept the plan" onMain={acceptPlan} alt="Not now" onAlt={closePlan} />}>
        {plan ? Object.entries(plan.rows.reduce<Record<string, RangeRow[]>>((by, r) => { (by[r.date] ??= []).push(r); return by; }, {})).map(([date, rows]) => (
          <ListGroup key={date} title={date === centreToday ? 'Today' : dayText(date)} count={rows.length}>
            {rows.map((r) => <Row key={r.fix.appointment_id} title={[r.start_time, r.who].filter(Boolean).join(' · ')} facts={r.fix.label} />)}
          </ListGroup>
        )) : null}
        {plan?.waiting?.length ? (
          <div className="mt-3">
            {plan.why ? <Consequence>{plan.why}</Consequence> : null}
            <ListGroup title="Waiting for you" count={plan.waiting.length}>
              {plan.waiting.map((w, i) => <Row key={i} title={[w.date === centreToday ? null : dayText(w.date), w.start_time, w.who].filter(Boolean).join(' · ')} facts={w.later ? `Next free: ${w.later.label}` : w.what} />)}
            </ListGroup>
            {plan.waiting.some((w) => w.later) ? <Btn className="mt-2" onClick={moveLater}>{`Move ${plan.waiting.filter((w) => w.later).length === 1 ? 'it' : `these ${plan.waiting.filter((w) => w.later).length}`} to their next free day`}</Btn> : null}
          </div>
        ) : null}
      </BottomSheet>
    </>
  );

  /** Public holidays live with Opening hours in Settings (#288); the sheet is here because it adds to this list. */
  /** Search's row for a thing not available opens its entry (#695). */
  const openOne = (id: string) => { const h = timeOffs.find((x) => x.id === id); if (h) openEdit(h); };
  return { tab, dialogs, outFor, openAdd, openOne, openHolidays: () => setShowHolidays(true) };
}
