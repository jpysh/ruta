import DayList, { type DayView } from "@/components/DayList";
import DayClasses from "@/components/DayClasses";
import { BookSheet, TreatmentCard, type CardAppt } from "@/components/TreatmentCard";
import { SearchScreen } from "@/components/SearchScreen";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { dayText, plural, saveError, undoBatch } from "@/components/kit";
import { API_BASE } from "@/lib/apiBase";
import { inWords } from '@/lib/words';

// A problem on a row, in a few words: the pill's sheet says the rest.
const SHORT: Record<string, string> = {
  STAFF_OFF: inWords("Therapist on leave"), ROOM_OFF: "Room out of use", THERAPY_OFF: "Therapy not given that day", PATIENT_OFF: inWords("Patient has no treatments then"), STAFF_BUSY: inWords("Therapist booked twice"), STAFF_IN_EVENT: inWords("Therapist in an event"),
  GENDER_MISMATCH: inWords("Therapist must match"), STAFF_SHORT: inWords("Needs 2 therapists"), PATIENT_BUSY: inWords("Patient booked twice"),
  ROOM_BUSY: "Room booked twice", AMENITIES_MISSING: "Room lacks what it needs", NO_THERAPIST: inWords("Needs a therapist"), EVENT_OVERLAP: "Runs through an event", CENTRE_HOURS: "Outside the centre's hours",
};
const flagsFor = (problems: { appointment_id: string | null; kind: string; problem_class: string; what?: string; start_time?: string | null }[], history: Record<string, string> = {}) =>
  Object.fromEntries([...Object.entries(history).map(([id, text]) => [id, { text, blocking: false, info: true }]), ...problems.filter((p) => p.appointment_id && p.kind !== "CONSULTED").map((p) => [p.appointment_id!, { text: partDay(p) || SHORT[p.kind] || "Needs a look", blocking: p.problem_class === "blocking" }])]);
/** A therapist out, by name as the menu says it (#829); part of the day said as when (#633): "Anjali leaves at 10:00", "Anjali away until 12:00". */
const partDay = (p: { kind: string; what?: string; start_time?: string | null }) => {
  if (p.kind !== "STAFF_OFF") return null;
  // Once under way the server's sentence opens with the guest ("Nisha is waiting: Ravi Gupta is not in"): it is Ravi who is away.
  const what = p.what?.replace(/^.+? is waiting: /, "");
  const m = what?.match(/^((?:Dr\.? )?\S+).* is not in from (\d\d:\d\d) to (\d\d:\d\d)/);
  if (m) return p.start_time && p.start_time < m[2] ? `${m[1]} leaves at ${m[2]}` : `${m[1]} away until ${m[3]}`;
  const who = what?.match(/^((?:Dr\.? )?\S+).* is not in/)?.[1];
  return who ? `${who} on leave` : null;
};

/** Minutes past midnight now, on the centre's clock. */
const nowInTZ = (timeZone: string) => {
  try {
    const [h, m] = new Date().toLocaleTimeString("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).split(":").map(Number);
    return h * 60 + m;
  } catch {
    return new Date().getHours() * 60 + new Date().getMinutes();
  }
};

/** The Schedule screen, and the day sheets the bottom bar prints for the day it is on. */
export type PrintKind = 'all' | 'patient' | 'therapist' | 'doctor' | 'kitchen' | 'rooms';

// Once, after the first sheet on a phone (#1310): tomorrow's morning starts from the home screen.
// Stays until dismissed, since the sheet opens in another tab. Per device, so browser storage is right.
function offerHomeScreen() {
  try {
    if (localStorage.getItem('homeScreenOffered') || matchMedia('(display-mode: standalone)').matches || !matchMedia('(pointer: coarse)').matches) return;
    localStorage.setItem('homeScreenOffered', '1');
  } catch { return; }
  const how = /iPhone|iPad/.test(navigator.userAgent) ? 'In Safari tap Share, then Add to Home Screen.' : 'In Chrome tap ⋮, then Add to Home screen.';
  toast('Open Ruta in one tap tomorrow', { description: how, duration: Infinity, action: { label: 'OK', onClick: () => {} } });
}

const NO_PDF = () => (navigator.onLine ? 'The PDF could not be made. Try again.' : 'No signal, so the PDF could not be made. Try again when the connection is back.');
const sheetName = (kind: PrintKind, iso: string) => `ayurcalm-${kind === 'patient' ? 'daily-schedule' : kind === 'kitchen' ? 'kitchen-sheet' : kind === 'rooms' ? 'guest-rooms' : kind === 'all' ? 'all-sheets' : `${kind}-rota`}-${iso}.pdf`;

/** The phone's own share sheet takes a PDF (#1427): asked once, with an empty one. */
export const canSharePdf = (() => {
  try { return !!navigator.canShare?.({ files: [new File([''], 'day.pdf', { type: 'application/pdf' })] }); } catch { return false; }
})();

export function useScheduleScreen({ ADMIN_TZ, ymdInTZ, appointmentsByDate, dayKeyMemo, patients, roomsList, staff, therapyNameById, closingTime, refreshDay, movedFrom, problems, history, closed, openClosedDays, showDay, openResident, openOut, staffCount, addTherapist, addRoom, addPatient, tell, treats, eventsStamp, openEvent, openPerson, openPlace }: Record<string, any>) {
  const [view, setView] = useState<DayView>("time");
  const [query, setQuery] = useState("");
  // Search is its own screen over every day (#165); the day list does not filter.
  const [searching, setSearching] = useState(false);
  // Opened from search: the card's day is the treatment's, not the one on screen.
  const [fromSearch, setFromSearch] = useState(false);
  const [card, setCard] = useState<CardAppt | null>(null);
  const [booking, setBooking] = useState(false);
  const [bookHour, setBookHour] = useState<string | undefined>();
  const [bookFor, setBookFor] = useState<{ id: string; name: string; consult?: boolean; therapy?: string } | null>(null);
  const [pdfLoading, setPdfLoading] = useState<PrintKind | null>(null);
  // Two sheets off the same day: the patient one for the notice board, the
  // therapist rota for the treatment team.
  const printSheet = async (kind: PrintKind = 'patient', iso = dayKeyMemo) => {
    setPdfLoading(kind);
    // Opened before the await, because a phone browser blocks a window opened
    // after one: by then the tap is over and it is a popup. The tab sits blank
    // while the sheet is built, then gets the same blob the download uses.
    const tab = window.open('', '_blank');
    try {
      const res = await fetch(`${API_BASE}/daily-schedule-pdf?date=${iso}${kind === 'patient' ? '' : `&view=${kind}`}`);
      if (!res.ok) throw new Error('failed');
      const url = URL.createObjectURL(await res.blob());
      if (tab) tab.location.href = url;
      const a = document.createElement('a');
      a.href = url;
      a.download = sheetName(kind, iso);
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Not revoked: the new tab is still reading this URL. The browser frees it
      // when the page goes.
      offerHomeScreen();
      return true;
    } catch {
      tab?.close();
      toast.error(NO_PDF());
      return false;
    } finally {
      setPdfLoading(null);
    }
  };

  // The same PDF into the phone's share sheet (#1427), which is how it reaches the team's WhatsApp group.
  const shareSheet = async (kind: PrintKind, iso = dayKeyMemo) => {
    setPdfLoading(kind);
    const wait = toast.loading('Making the PDF…');
    try {
      const res = await fetch(`${API_BASE}/daily-schedule-pdf?date=${iso}${kind === 'patient' ? '' : `&view=${kind}`}`);
      if (!res.ok) throw new Error('failed');
      const file = new File([await res.blob()], sheetName(kind, iso), { type: 'application/pdf' });
      toast.dismiss(wait);
      await navigator.share({ files: [file] }).catch((e: Error) => {
        if (e.name === 'AbortError') return;
        // A slow connection outlives the tap the browser asks for, so the ready file waits for another.
        if (e.name !== 'NotAllowedError') throw e;
        toast('The PDF is ready', { duration: Infinity, action: { label: 'Share', onClick: () => { navigator.share({ files: [file] }).catch(() => {}); } } });
      });
    } catch {
      toast.dismiss(wait);
      toast.error(NO_PDF());
    } finally {
      setPdfLoading(null);
    }
  };

  const isToday = dayKeyMemo === ymdInTZ(new Date());
  // Who arrives and who leaves on this day: named on the day (#583).
  // First name and initial: a centre can have four Ananyas (#633).
  const firstName = (n: string) => { const [f, ...rest] = n.replace(/^Dr\.? /, "").split(" "); const last = rest.at(-1); return last ? `${f} ${last[0]}.` : f; };
  const comings = {
    in: patients.filter((p: { stays?: { start_date: string }[] }) => (p.stays ?? []).some((s) => s.start_date.slice(0, 10) === dayKeyMemo)).map((p: { name: string }) => firstName(p.name)),
    out: patients.filter((p: { stays?: { end_date: string }[] }) => (p.stays ?? []).some((s) => s.end_date.slice(0, 10) === dayKeyMemo)).map((p: { id: string; name: string }) => ({ id: String(p.id), name: firstName(p.name) })),
    past: dayKeyMemo < ymdInTZ(new Date()),
  };
  const now = nowInTZ(ADMIN_TZ);

  // Asked again when the day's treatments change, and each quarter hour as the day goes by.
  const [free, setFree] = useState<{ day: string; hours: { hour: string; count: number }[] } | null>(null);
  const dayRows = appointmentsByDate?.[dayKeyMemo], quarter = Math.floor(now / 15), ahead = dayKeyMemo >= ymdInTZ(new Date());
  useEffect(() => {
    if (treats === false || !ahead || !dayRows?.length) { setFree(null); return; }
    let live = true;
    fetch(`${API_BASE}/appointments/free-hours?date=${dayKeyMemo}`).then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => { if (live) setFree({ day: dayKeyMemo, hours: d.hours }); }).catch(() => { if (live) setFree(null); });
    return () => { live = false; };
  }, [dayKeyMemo, dayRows, quarter, treats, ahead]);

  const nameIn = (list: { id: string | number; name: string }[], id: unknown) => list.find((x) => String(x.id) === String(id))?.name;

  // "Not in from now" (a therapist) and "out of use from now" (a room): the
  // same time off Verify records, so the server moves the treatments at once;
  // Undo removes it. Today from now, any other day the whole day.
  // A treatment opened from Search can be on another day than the one on screen: its own day is the one meant (#1419).
  const takeOut = async (entity_type: "staff" | "room", id: string, name: string, day = dayKeyMemo) => {
    const onToday = day === ymdInTZ(new Date());
    const from = onToday ? `${String(Math.floor(now / 60)).padStart(2, "0")}:${String(now % 60).padStart(2, "0")}` : null;
    const res = await fetch(`${API_BASE}/timeoff`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entity_type, entity_id: id, date: day, start_time: from, end_time: from ? closingTime : null, description: entity_type === "staff" ? "Not in" : "Out of use" }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { toast.error(body.error || "That could not be saved."); return; }
    await refreshDay(day);
    const moved = (body.replan || []).reduce((n: number, r: { moved: unknown[] }) => n + r.moved.length, 0);
    const replan = (body.replan || []) as { batch_id: string | null }[];
    await tell({
      text: `${name} ${entity_type === "staff" ? "on leave" : "out of use"} ${from ? `from ${from}` : `all day${day === dayKeyMemo ? "" : `, ${dayText(day)}`}`}${moved ? ` · ${moved} moved` : ""}`,
      batches: replan.map((r) => r.batch_id).filter(Boolean), dates: replan.length ? [day] : [],
      undo: async () => {
        // A refused Undo leaves them out; say so, or the admin believes the day is back (#878).
        const undo = await fetch(`${API_BASE}/timeoff/${body.id}`, { method: "DELETE" }).catch(() => null);
        if (!undo?.ok) toast.error(undo ? await saveError(undo, "That could not be undone.") : "That could not be undone.");
        await refreshDay(day);
      },
    });
  };
  const notIn = (staffId: string, name: string, day?: string) => takeOut("staff", staffId, name, day);

  // Booked before the centre closed (#940): the server moves them to the next open day, and each batch has its Undo.
  const moveClosed = async () => {
    const res = await fetch(`${API_BASE}/day-check/move-closed`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date: dayKeyMemo }) }).catch(() => null);
    if (!res?.ok) { toast.error("They could not be moved. Try again."); return; }
    const r = await res.json() as { moved: number; left: number; batches: string[]; first: string | null; last: string | null };
    await refreshDay(dayKeyMemo);
    await tell({
      text: r.moved ? `${plural(r.moved, "treatment")} moved to ${r.first === r.last ? dayText(r.first!) : `${dayText(r.first!)} to ${dayText(r.last!)}`}${r.left ? `. ${r.left} wait under "need you".` : ""}` : `Nothing could be moved. ${r.left} wait under "need you".`,
      batches: r.batches,
      undo: r.batches.length ? async () => { for (const b of r.batches) await undoBatch(b, async () => {}); await refreshDay(dayKeyMemo); } : undefined,
    });
  };

  // The day, the print buttons, booking and search are on the bottom bar (#66, #62).
  const todayISO = ymdInTZ(new Date());
  const tab = searching ? (
    <SearchScreen
      treats={treats}
      query={query}
      setQuery={setQuery}
      today={todayISO}
      nowMinutes={now}
      residents={[...new Set((Array.isArray(appointmentsByDate?.[todayISO]) ? appointmentsByDate[todayISO] : [])
        .map((a: { patient_id: string }) => nameIn(patients, a.patient_id)).filter(Boolean) as string[])]}
      therapists={staff.filter((s: { status?: string }) => s.status !== 'Inactive').map((s: { name: string }) => s.name.replace(/^Dr\.? /, 'Dr ').split(' ').slice(0, s.name.startsWith('Dr') ? 2 : 1).join(' '))}
      onOpen={(h) => { setFromSearch(true); setCard(h); }}
      onOpenPatient={openResident}
      onOpenOut={openOut}
      staff={staff}
      events={eventsStamp || []}
      onOpenPerson={openPerson}
      onOpenEvent={openEvent}
      onGo={(to) => { if (to !== "holidays" && to !== "rules") { setSearching(false); setQuery(""); } openPlace(to); }}
      onAdd={(name) => addPatient(name, todayISO, () => {})}
    />
  ) : (
    <DayList
      appointments={Array.isArray(appointmentsByDate?.[dayKeyMemo]) ? appointmentsByDate[dayKeyMemo] : []}
      loaded={Array.isArray(appointmentsByDate?.[dayKeyMemo])}
      isToday={isToday}
      nowMinutes={now}
      view={view}
      setView={setView}
      query=""
      patients={patients}
      roomsList={roomsList}
      staff={staff}
      therapyNameById={therapyNameById}
      onOpen={setCard}
      onNotIn={(id, name) => notIn(id, name)}
      programme={treats === false ? <DayClasses day={dayKeyMemo} stamp={eventsStamp} staff={staff} rooms={roomsList} open={openEvent} /> : undefined}
      movedFrom={movedFrom}
      roomCount={roomsList.filter((r: { is_active?: boolean }) => r.is_active !== false).length}
      flags={flagsFor(problems || [], history)}
      free={free?.day === dayKeyMemo ? free.hours : undefined}
      onFree={(hour) => { setBookFor(null); setBookHour(hour); setBooking(true); }}
      comings={comings}
      openPatient={openResident}
      closed={closed}
      onEditClosed={openClosedDays}
      onMoveClosed={moveClosed}
    />
  );

  const cardDay = card ? String(card.scheduled_date).slice(0, 10) : dayKeyMemo;
  const cardSheet = (
    <TreatmentCard
      appt={card}
      onClose={() => { setCard(null); setFromSearch(false); }}
      isToday={cardDay === todayISO}
      nowMinutes={now}
      tz={ADMIN_TZ}
      patients={patients}
      staff={staff}
      roomsList={roomsList}
      therapyNameById={therapyNameById}
      refresh={() => refreshDay(cardDay)}
      tell={tell}
      openResident={openResident ? (id: string) => { setCard(null); openResident(id); } : undefined}
      problem={(() => {
        type P = { appointment_id: string | null; kind: string; problem_class: string; what: string; fix: Fix | null; choices: Fix[] };
        type Fix = { label: string; appointment_id: string; staff_id: string | null; co_staff_ids?: string[]; room_id: string | null; start_time: string; date: string; cancel?: boolean };
        const p = card ? (problems || []).find((x: P) => x.appointment_id === card.id && x.kind !== 'IDLE_RESIDENT' && x.kind !== 'CONSULTED') as P | undefined : undefined;
        if (!p) return null;
        const fixes = (p.choices.length > 1 ? p.choices : p.fix ? [p.fix] : []).map((f) => ({
          label: f.label,
          move: { appointment_id: f.appointment_id, staff_id: f.staff_id, co_staff_ids: f.co_staff_ids || [], room_id: f.room_id, start_time: f.start_time, date: f.date, cancel: f.cancel },
        }));
        return { what: p.what, short: SHORT[p.kind] || 'Needs a look', blocking: p.problem_class === 'blocking', fixes };
      })()}
      onShowDay={fromSearch ? () => { setCard(null); setFromSearch(false); setSearching(false); setQuery(""); setView("time"); showDay(cardDay); } : undefined}
      isFuture={cardDay > todayISO}
      staffNotIn={(id, name) => notIn(id, name, cardDay)}
      roomOut={(id, name) => takeOut("room", id, name, cardDay)}
    />
  );

  // After closing, the evening's booking is for tomorrow (#546), as Print and the inbox already are (#458, #459).
  const [ch, cm] = String(closingTime || "").split(":").map(Number);
  const afterClosing = isToday && Number.isFinite(ch) && now >= ch * 60 + (cm || 0);
  const bookDay = afterClosing ? new Date(Date.parse(`${dayKeyMemo}T00:00:00Z`) + 86400000).toISOString().slice(0, 10) : dayKeyMemo;
  const bookSheet = (
    <BookSheet open={booking} onClose={() => setBooking(false)} day={bookHour ? dayKeyMemo : bookDay} today={ymdInTZ(new Date())} isToday={isToday && !afterClosing} nowMinutes={now} patient={bookFor} hour={bookHour} rev={staffCount}
      onAction={(a: { kind: string; amenities?: string[] }) => (a.kind === "add_room" ? addRoom(a) : addTherapist(a))} onAddPatient={addPatient}
      onShowDay={(d: string) => { if (d !== dayKeyMemo) showDay(d); }}
      onOpenCard={(a) => { setBooking(false); setCard(a); }}
      refresh={() => refreshDay(bookDay)} />
  );

  return { tab: <>{tab}{cardSheet}{bookSheet}</>, openBook: (p?: { id: string; name: string; consult?: boolean; therapy?: string }) => { setBookFor(p || null); setBookHour(undefined); setBooking(true); }, openCard: setCard, printSheet, shareSheet, pdfLoading, view, setView, query, setQuery, searching, setSearching };
}
