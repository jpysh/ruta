import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useTrial } from "@/lib/centreName";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { useLocation, useNavigate } from "react-router-dom";
import { LinkAlerts } from "@/components/LinkAlerts";
import { BottomBar, WeekStrip, SCREENS } from "@/components/BottomBar";
import { GuestRooms } from "@/components/GuestRooms";
import { TeamRooms } from "@/components/TeamRooms";
import { LogScreen } from "@/components/LogScreen";
import { useNewDay } from "@/components/NewDay";
import { AttentionSheet, type DayProblem, type ReplanBatch } from "@/components/AttentionSheet";
import { useStaffScreen } from "./tabs/StaffTab";
import { useRoomsScreen } from "./tabs/RoomsTab";
import { useTherapiesScreen } from "./tabs/TherapiesTab";
import { notAvailable, useTimeOffScreen } from "./tabs/TimeOffTab";
import { useEventsScreen } from "./tabs/EventsTab";
import { useDietScreen } from "./tabs/DietTab";
import { usePatientsScreen } from "./tabs/PatientsTab";
import { planningDay } from "@/lib/centreDay";
import { canSharePdf, useScheduleScreen } from "./tabs/ScheduleTab";
import Settings from "./Settings";
import { RulesSheet } from "@/components/RulesSheet";
import { needCount, useAttention, type AttentionItem } from "@/lib/attention";
import { API_BASE } from "@/lib/apiBase";
import { fetchJsonWithTimeout, API_TOKEN, type ApiAppointment, type ApiProgramEvent, type Patient, type UiRoom, type UiStaff, type UiTherapy, type UiTimeOff } from "./tabs/shared";
import PageHead, { BackContext } from "@/components/PageHead";
import { BottomSheet } from "@/components/BottomBar";
import { Btn, Callout, Consequence, Strip, dayText, ListGroup, Row, SheetFoot, saveError, setCurrency, undoBatch } from "@/components/kit";
import { inWords } from '@/lib/words';

/** Builds the schedule's time rows from the centre's opening hours. */
const buildTimeSlots = (openingTime: string, closingTime: string, slotMinutes: number) => {
  const toMin = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    return h * 60 + m;
  };
  const start = toMin(openingTime);
  const end = toMin(closingTime);
  const step = slotMinutes > 0 ? slotMinutes : 30;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
  return Array.from({ length: Math.floor((end - start) / step) + 1 }, (_, i) => {
    const mins = start + i * step;
    const hh = String(Math.floor(mins / 60)).padStart(2, "0");
    const mm = String(mins % 60).padStart(2, "0");
    return `${hh}:${mm}`;
  });
};
const useServerHealth = (base: string) => {
  const [serverOk, setServerOk] = useState(true);
  const [isOnline, setIsOnline] = useState(true);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    setIsOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    let cancel = false;
    const ping = async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(`${base}/health`, { cache: "no-store", signal: controller.signal });
        let ok = res.ok;
        const j = await res.clone().json().catch(() => null as unknown);
        ok = j ? !!(j as { ok?: boolean }).ok : ok;
        if (!cancel) setServerOk(ok);
      } catch (e) {
        if ((e as { name?: string })?.name === 'AbortError') return;
        if (!cancel) setServerOk(false);
      } finally {
        clearTimeout(timer);
      }
    };
    ping();
    const intervalMs = serverOk ? 240000 : 15000;
    const id = setInterval(ping, intervalMs);
    return () => {
      cancel = true;
      clearInterval(id);
    };
  }, [base, serverOk]);

  return { serverOk, isOnline };
};

type ApiTherapy = { id: string; name: string; required_amenities: string[]; duration_minutes: number; requires_gender_match: boolean; staff_required?: number; once_per_course?: boolean; is_purification?: boolean; before_purification?: boolean; is_consultation?: boolean; checklist?: { text: string; required: boolean }[]; vitals?: string[] };
type ApiStaff = { morning_check?: boolean; id: string; name: string; gender: "male" | "female" | "other"; specializations: string[]; phone?: string; weekly_schedule?: UiStaff["hours"] };
type ApiRoom = { id: string; name: string; amenities: string[]; is_active: boolean };
type ApiTimeOffSimple = { id?: string; entity_type: 'center'|'staff'|'room'|'guest_room'|'therapy'|'patient'; entity_id?: string | null };
type ApiPatient = { id: string; name: string; gender: "male" | "female" | "other"; phone?: string; email?: string | null; emergency_contact?: string | null; emergency_phone?: string | null; date_of_birth?: string | null; medical_notes?: string | null; Stays?: { start_date: string; end_date: string }[] };
type HandedLeft = { date: string; start_time: string; patient_name: string; therapy_name: string };

const AdminDashboard = () => {
  const [currentDate, setCurrentDate] = useState(new Date());
  // Opening hours drive the schedule's time rows. Defaults match the old
  // hardcoded 09:00-18:00 grid so the page renders before settings arrive.
  const [centreHours, setCentreHours] = useState({ opening_time: "09:00", closing_time: "18:00", slot_minutes: 30, timezone: "Asia/Kolkata" });
  const timeSlots = useMemo(
    () => buildTimeSlots(centreHours.opening_time, centreHours.closing_time, centreHours.slot_minutes),
    [centreHours],
  );
  useEffect(() => {
    fetch(`${API_BASE}/settings`)
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => {
        // Setup is a gate (#60) for an empty centre; one showing its example opens on the day, with Make it mine in the banner (#728).
        if (s?.setup_complete === false && !s.demo_data && localStorage.getItem("authRole") === "Admin") { navigate("/setup"); return; }
        setCurrency(s?.currency);
        setDemo(!!s?.demo_data);
        setTreats(s?.own_treatments !== false);
        if (s?.opening_time && s?.closing_time) {
          setHoursLoaded(true);
          setCentreHours({ opening_time: s.opening_time, closing_time: s.closing_time, slot_minutes: s.slot_minutes ?? 30, timezone: s.timezone || "Asia/Kolkata" });
        }
        setSettled(true);
      })
      .catch(() => setSettled(true)); // falls back to the defaults above
    // No answer at all must not hold the day back for ever.
    const late = setTimeout(() => setSettled(true), 6000);
    return () => clearTimeout(late);
  }, []);
  // The hours say which day to open on, so the day is read once they are in (or cannot be read): asked earlier, every read went out twice.
  const [settled, setSettled] = useState(false);
  const [dayKnown, setDayKnown] = useState(false);
  const [hoursLoaded, setHoursLoaded] = useState(false);
  const [demo, setDemo] = useState(false);
  const [treats, setTreats] = useState(true);
  const [activeTab, setActiveTab] = useState("schedule");
  const [showAttention, setShowAttention] = useState(false);
  const [addingRooms, setAddingRooms] = useState(false);
  // The guest rooms sheet is offered only to a centre that has guest rooms (#559); read again whenever the admin changes screen, since rooms are added from the Guest rooms screen.
  const [hasGuestRooms, setHasGuestRooms] = useState(false);
  useEffect(() => { fetch(`${API_BASE}/guest-rooms`).then((r) => (r.ok ? r.json() : [])).then((r) => setHasGuestRooms(Array.isArray(r) && r.some((x: { is_active: boolean }) => x.is_active))).catch(() => {}); }, [activeTab]);
  // What needs you (#288): the rules and the patient and team items they raise; the rules sheet opens from Settings, the pill and the gear on Patients and Team.
  // A guest room not available (#695): the free room offered under What needs you, applied only on this tap, with Undo.
  const moveGuest = async (who: string, m: NonNullable<AttentionItem['move']>) => {
    const put = (room: string) => fetch(`${API_BASE}/patients/${m.patient_id}/stays/${m.stay_id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...(API_TOKEN ? { 'x-api-key': API_TOKEN } : {}) }, body: JSON.stringify({ guest_room_id: room }) });
    const res = await put(m.room_id);
    if (!res.ok) { toast.error((await res.json().catch(() => ({}))).message || 'That room is no longer free.'); attention.reload(); return; }
    attention.reload();
    toast(`${who} moved to ${m.room_name}`, { action: { label: 'Undo', onClick: async () => { if (!(await put(m.from_room_id)).ok) toast.error('It could not be put back: that room is not available.'); attention.reload(); } } });
  };
  const [rules, setRules] = useState<{ section: "Day" | "Patients" | "Team" | null } | null>(null);
  // A link on another screen to a Settings list ("Edit the list" on a picker).
  const [settingsSheet, setSettingsSheet] = useState<string | null>(null);
  // The server says whether this admin is still on demo1234; the public demo always answers no (#1173).
  const [demoPassword, setDemoPassword] = useState(false);
  const checkAccount = useCallback(() => { fetch(`${API_BASE}/account`).then((r) => (r.ok ? r.json() : null)).then((a) => setDemoPassword(!!a?.demo_password)).catch(() => {}); }, []);
  // "Later" hides the reminder for the rest of the day on this phone (#1290); it comes back tomorrow.
  const laterKey = 'demoPasswordLater';
  const [passwordLater, setPasswordLater] = useState(() => { try { return localStorage.getItem(laterKey) === new Date().toDateString(); } catch { return false; } });
  useEffect(checkAccount, [checkAccount]);
  const [patients, setPatients] = useState<Patient[]>([]);
  // Until the first load lands, an empty list means "not yet", not "a new centre" (#220).
  const [loaded, setLoaded] = useState(false);
  // What a deleted therapist's hand-over could not place (#1080), listed once.
  const [handed, setHanded] = useState<{ name: string; moved: number; left: HandedLeft[] } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ kind: 'staff'|'room'|'therapy'|'patient'|'appointment'; id: string; name?: string; counts?: Record<string, number> } | null>(null);

  const TAB_ORDER = SCREENS.map(([key]) => key as string);
  const [staff, setStaff] = useState<UiStaff[]>([]);
  const [roomsList, setRoomsList] = useState<UiRoom[]>([]);
  const [therapies, setTherapies] = useState<UiTherapy[]>([]);
  const [timeOffs, setTimeOffs] = useState<UiTimeOff[]>([]);
  const [events, setEvents] = useState<ApiProgramEvent[]>([]);
  // An ended trial is read-only (#273 H3): + and Get started say so instead of offering what the server refuses.
  const readOnly = !!useTrial()?.read_only;
  const [appointmentsByDate, setAppointmentsByDate] = useState<Record<string, ApiAppointment[]>>({});
  const therapyNameById = useMemo(() => Object.fromEntries(therapies.map((t: UiTherapy) => [String(t.id), t.name])), [therapies]);
  const staffNameById = useMemo(() => Object.fromEntries(staff.map((s) => [s.id, s.name])), [staff]);
  const roomNameById = useMemo(() => Object.fromEntries(roomsList.map((r) => [r.id, r.name])), [roomsList]);
  const patientNameById = useMemo(() => Object.fromEntries(patients.map((p) => [p.id, p.name])), [patients]);
  const amenityOptions = useMemo(() => {
    const s = new Set<string>();
    for (const r of roomsList) for (const a of r.amenities) s.add(a);
    for (const t of therapies) for (const a of t.amenities) s.add(a);
    return [...s].sort((a, b) => a.localeCompare(b));
  }, [roomsList, therapies]);

  // The centre's timezone, set once in Settings. Never the machine's: an admin
  // on a laptop abroad, or a browser with the wrong clock, must still see the
  // centre's day — the day sheet is printed from it.
  const ADMIN_TZ = centreHours.timezone;
  const ymdInTZ = (date: Date) => {
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: ADMIN_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
    const parts = fmt.formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value || String(date.getFullYear());
    const m = parts.find((p) => p.type === 'month')?.value || String(date.getMonth() + 1).padStart(2, '0');
    const d = parts.find((p) => p.type === 'day')?.value || String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  };
  const attention = useAttention(dayKnown ? ymdInTZ(currentDate) : '');

  // A chosen day (YYYY-MM-DD) as the instant of that day's noon on the centre's clock, so reading it back through ymdInTZ gives the same day on a phone in any zone (#599). Local midnight of the phone does not: ahead of the centre it is the evening before there.
  const dayDate = (iso: string) => {
    const noonUtc = new Date(`${iso}T12:00:00Z`);
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: ADMIN_TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(noonUtc).map((x) => [x.type, Number(x.value)]));
    return new Date(noonUtc.getTime() - (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - noonUtc.getTime()));
  };
  // A day named in the address (?date=YYYY-MM-DD) opens on that day, e.g. tomorrow after Make it mine (#755).
  const dateParam = new URLSearchParams(window.location.search).get('date');
  useEffect(() => { if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) setCurrentDate(dayDate(dateParam)); }, [ADMIN_TZ]); // eslint-disable-line react-hooks/exhaustive-deps
  // ?check=1 opens What needs you on that day, e.g. after Settings shortened the hours (#1326).
  useEffect(() => { if (new URLSearchParams(window.location.search).get('check')) setShowAttention(true); }, []);
  // After the centre closes, Day opens on the day Staff, link pages and Print use (#951); once, and never over a day named in the address.
  useEffect(() => { if (hoursLoaded && !dateParam) setCurrentDate(dayDate(planningDay(ymdInTZ(new Date()), centreHours.closing_time, ADMIN_TZ))); }, [hoursLoaded]); // eslint-disable-line react-hooks/exhaustive-deps
  // After the effect above, so the day and "the day is known" arrive in one draw.
  useEffect(() => { if (settled) setDayKnown(true); }, [settled]);
  const shiftDay = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

  // The bar's search on the Team, Therapies and Events lists: it filters the list on screen.
  const [listQuery, setListQuery] = useState('');
  const [listSearching, setListSearching] = useState(false);

  // The centre's lists, read once and side by side; a change of day keeps them. The next day read asks for them again after a failed read,
  // a save, coming back to the phone or a visit to another screen, since any of those may have changed one.
  const lists = useRef<Promise<void> | null>(null);
  // The therapies last read, so staff read without them still say what each gives.
  const lastTherapies = useRef<ApiTherapy[]>([]);
  const readLists = () => (lists.current ??= (async () => {
      // A read that fails is null and keeps what is on screen: an empty list would take every name off the day.
      const read = <T,>(path: string) => fetchJsonWithTimeout<T[]>(`${API_BASE}${path}`, 6000, true).catch(() => { lists.current = null; return null; });
      try {
        const [t, s, r, p] = await Promise.all([
          read<ApiTherapy>('/therapies'),
          read<ApiStaff & { is_active?: boolean; status?: string; role?: 'therapist' | 'doctor' }>('/staff'),
          read<ApiRoom>('/rooms'),
          read<ApiPatient>('/patients'),
        ]);
        if (t) lastTherapies.current = t;
        if (t) setTherapies(t.map((x) => ({ id: x.id, name: x.name, duration: x.duration_minutes, amenities: x.required_amenities, genderMatch: x.requires_gender_match, staffRequired: x.staff_required ?? 1, once: !!x.once_per_course, purification: !!x.is_purification, before: !!x.before_purification, consultation: !!x.is_consultation, checklist: x.checklist || [], vitals: x.vitals || ["bp"] })));
        if (s) setStaff(s.map((x) => ({ id: x.id, name: x.name, role: x.role, morningCheck: x.morning_check, gender: x.gender === "male" ? "Male" : x.gender === "female" ? "Female" : "Other", specializations: x.specializations.map((id) => lastTherapies.current.find((k) => k.id === id)?.name).filter((n): n is string => !!n), phone: x.phone ?? "", schedule: "", hours: x.weekly_schedule, status: (typeof x.is_active === 'boolean' ? (x.is_active ? 'Active' : 'Inactive') : (x.status === 'Active' ? 'Active' : 'Inactive')) })));
        if (r) setRoomsList(r.map((x) => ({ id: x.id, name: x.name, amenities: x.amenities, schedule: "", status: x.is_active ? "Active" : "Maintenance" })));
        if (p) setPatients(p.map((x) => ({ id: x.id, name: x.name, phone: x.phone ?? "", email: x.email ?? "", gender: x.gender === "male" ? "Male" : x.gender === "female" ? "Female" : "Other", dob: x.date_of_birth ? new Date(x.date_of_birth).toISOString().slice(0,10) : "", emergencyContact: x.emergency_contact ?? "", emergencyPhone: x.emergency_phone ?? "", address: (x as { address?: string | null }).address ?? "", country: (x as { country?: string | null }).country ?? "", idNumber: (x as { id_number?: string | null }).id_number ?? "", passportUntil: (x as { passport_valid_until?: string | null }).passport_valid_until ?? "", visaNumber: (x as { visa_number?: string | null }).visa_number ?? "", visaValidUntil: (x as { visa_valid_until?: string | null }).visa_valid_until ?? "", registrationNumber: (x as { registration_number?: string | null }).registration_number ?? "", medicalNotes: x.medical_notes ?? "", actualStart: x.Stays?.[0]?.start_date || "", actualEnd: x.Stays?.[0]?.end_date || "", stays: x.Stays || [], preferredStaffId: (x as { preferred_staff_id?: string | null }).preferred_staff_id ?? null })));
      } catch {
        lists.current = null;
      }
  })());
  useEffect(() => { void readLists(); }, []);

  const dayKeyMemo = useMemo(() => ymdInTZ(currentDate), [currentDate, ADMIN_TZ]);
  // The days as first drawn, then as the load below read them: the day check is asked for with that load, so only a later change asks again.
  const weekRead = useRef(appointmentsByDate);
  useEffect(() => {
    if (!dayKnown) return;
    let stale = false;
    const load = async () => {
      const listsIn = readLists();
      // Monday to Sunday of the chosen day, summed on the day string: local getDay and setDate mix the phone's zone with the centre's (#599).
      const [cy, cm, cd] = dayKeyMemo.split('-').map(Number);
      const wd = new Date(Date.UTC(cy, cm - 1, cd)).getUTCDay();
      const weekDates: string[] = Array.from({ length: 7 }).map((_, i) => shiftDay(dayKeyMemo, (wd === 0 ? -6 : 1 - wd) + i));
      // One call for the week, not seven: each is a round trip on a hill-station signal (#416).
      let week: ApiAppointment[];
      try {
        week = await fetchJsonWithTimeout<ApiAppointment[]>(`${API_BASE}/appointments?from=${weekDates[0]}&to=${weekDates[6]}`, 6000, true);
      } catch {
        // No signal: the days already on screen stay, the banner says so (#931).
        return;
      }
      await listsIn;
      if (stale) return;
      const map: Record<string, ApiAppointment[]> = Object.fromEntries(weekDates.map((d) => [d, []]));
      for (const a of week) map[String(a.scheduled_date).slice(0, 10)]?.push(a);
      weekRead.current = map;
      setAppointmentsByDate(map);
      setLoaded(true);
      try {
        type ApiTimeOff = { id?: string; entity_type: 'center'|'staff'|'room'|'guest_room'|'therapy'|'patient'; entity_id?: string | null; date?: string | null; start_date?: string | null; end_date?: string | null; start_time?: string | null; end_time?: string | null; description?: string | null };
        const [tOff, hol] = await Promise.all([
          fetchJsonWithTimeout<ApiTimeOff[]>(`${API_BASE}/timeoff`),
          fetchJsonWithTimeout<ApiTimeOff[]>(`${API_BASE}/holidays`),
        ]);
        const list1 = Array.isArray(tOff) ? tOff : [];
        const list2 = Array.isArray(hol) ? hol : [];
        const mergedKeys = new Map<string, ApiTimeOff>();
        [...list1, ...list2].forEach((x) => {
          const key = String(x.id ?? `${x.entity_type}-${x.entity_id ?? 'All'}-${x.date ?? x.start_date ?? ''}-${x.end_date ?? ''}-${x.start_time ?? ''}-${x.end_time ?? ''}`);
          if (!mergedKeys.has(key)) mergedKeys.set(key, x);
        });
        const merged = Array.from(mergedKeys.values());
        setTimeOffs((merged || []).map((x) => ({
          id: x.id,
          date: x.date ? new Date(x.date).toISOString() : undefined,
          startDate: x.start_date ? new Date(x.start_date).toISOString() : undefined,
          endDate: x.end_date ? new Date(x.end_date).toISOString() : undefined,
          startTime: x.start_time || undefined,
          endTime: x.end_time || undefined,
          type:
            x.entity_type === "center" ? "Center" :
            x.entity_type === "staff" ? "Staff" :
            x.entity_type === "room" ? "Room" :
            x.entity_type === "guest_room" ? "GuestRoom" :
            x.entity_type === "therapy" ? "Therapy" : "Patient",
          entity: x.entity_id ?? "All",
          description: x.description ?? "",
        })));
      } catch {
        toast.error("Failed to load time off");
      }
    };
    load();
    return () => { stale = true; };
  }, [dayKeyMemo, dayKnown]);

  const refreshAppointmentsForDate = async (iso: string, silent?: boolean) => {
    lists.current = null;
    try {
      const list: ApiAppointment[] = await fetchJsonWithTimeout(`${API_BASE}/appointments?date=${iso}`, 6000, true);
      setAppointmentsByDate((prev) => ({ ...prev, [iso]: list }));
    } catch {
      if (!silent) toast.error("Failed to refresh appointments");
    }
  };

  /** Another day is read by the effect above; the day already on screen is read again here. */
  const showDay = (iso: string) => { if (iso === dayKeyMemo) void refreshAppointmentsForDate(iso, true); else setCurrentDate(dayDate(iso)); };

  const requestDelete = async (kind: 'staff'|'room'|'therapy'|'patient'|'appointment', id: string, name?: string) => {
    const counts: Record<string, number> = {};
    // Counted from the server's whole list, not the days loaded here (#567). A patient takes
    // everything with them; anything else keeps its done treatments.
    const param = { staff: 'staff_id', room: 'room_id', therapy: 'therapy_id', patient: 'patient_id' }[kind as string];
    try {
      if (param) {
        const appts = await fetchJsonWithTimeout<ApiAppointment[]>(`${API_BASE}/appointments?${param}=${id}`);
        const today = ymdInTZ(new Date());
        counts.done = kind === 'patient' ? 0 : appts.filter((a) => String(a.scheduled_date).slice(0, 10) < today).length;
        counts.appointments = appts.length - counts.done;
        const timeoff = await fetchJsonWithTimeout<ApiTimeOffSimple[]>(`${API_BASE}/timeoff`);
        counts.timeoff = (timeoff || []).filter(x => x.entity_type === kind && x.entity_id === id).length;
      }
      if (kind === 'patient') {
        type ApiDietPlanSimple = { id: string }[];
        const diet = await fetchJsonWithTimeout<ApiDietPlanSimple>(`${API_BASE}/dietplans?patient_id=${id}`);
        counts.dietplans = diet.length;
      }
      } catch { return; }
    setConfirmDelete({ kind, id, name, counts });
  };

  const executeDelete = async () => {
    if (!confirmDelete) return;
    const { kind, id } = confirmDelete;
    // Closed on the first tap, so a second tap on a slow line cannot send a second delete (#876).
    setConfirmDelete(null);
    const headers = { ...(API_TOKEN ? { 'x-api-key': API_TOKEN } : {}) };
    // A refused delete leaves everything as it was; the server removes the leave entries itself, in the same transaction.
    const del = async (path: string) => { const res = await fetch(`${API_BASE}/${path}/${id}`, { method: 'DELETE', headers }); if (!res.ok) throw new Error(await saveError(res, 'That could not be deleted.')); };
    try {
      if (kind === 'staff') {
        const res = await fetch(`${API_BASE}/staff/${id}`, { method: 'DELETE', headers });
        if (!res.ok) throw new Error(await saveError(res, 'That could not be deleted.'));
        const result: { moved: number; left: HandedLeft[] } = await res.json();
        setStaff(prev => prev.filter(s => s.id !== id));
        setTimeOffs(prev => prev.filter(h => !(h.type === 'Staff' && h.entity === id)));
        setAppointmentsByDate({});
        void refreshAppointmentsForDate(dayKeyMemo, true);
        if (result.left.length) setHanded({ name: confirmDelete.name || 'They', ...result });
        else if (result.moved) toast.success(`${result.moved} treatment${result.moved === 1 ? '' : 's'} handed to others`);
      } else if (kind === 'room') {
        await del('rooms');
        setRoomsList(prev => prev.filter(r => r.id !== id));
        setTimeOffs(prev => prev.filter(h => !(h.type === 'Room' && h.entity === id)));
        setAppointmentsByDate(prev => {
          const next: Record<string, ApiAppointment[]> = {};
          for (const [key, list] of Object.entries(prev)) {
            next[key] = (Array.isArray(list) ? list : []).filter((a) => a.room_id !== id);
          }
          return next;
        });
      } else if (kind === 'therapy') {
        await del('therapies');
        setTimeOffs(prev => prev.filter(h => !(h.type === 'Therapy' && h.entity === id)));
        setAppointmentsByDate(prev => {
          const next: Record<string, ApiAppointment[]> = {};
          for (const [key, list] of Object.entries(prev)) {
            next[key] = (Array.isArray(list) ? list : []).filter((a) => String(a.therapy_id) !== String(id));
          }
          return next;
        });
        const t2: ApiTherapy[] = await fetchJsonWithTimeout(`${API_BASE}/therapies`);
        setTherapies(t2.map((x) => ({ id: x.id, name: x.name, duration: x.duration_minutes, amenities: x.required_amenities, genderMatch: x.requires_gender_match, staffRequired: x.staff_required ?? 1, once: !!x.once_per_course, purification: !!x.is_purification, before: !!x.before_purification, consultation: !!x.is_consultation, checklist: x.checklist || [], vitals: x.vitals || ["bp"] })));
        const s2: (ApiStaff & { is_active?: boolean; status?: string })[] = await fetchJsonWithTimeout(`${API_BASE}/staff`);
        setStaff(s2.map((x) => ({ id: x.id, name: x.name, morningCheck: x.morning_check, gender: x.gender === "male" ? "Male" : x.gender === "female" ? "Female" : "Other", specializations: x.specializations.map((tid) => t2.find((k) => k.id === tid)?.name).filter((n): n is string => !!n), phone: x.phone ?? "", schedule: "", hours: x.weekly_schedule, status: (typeof x.is_active === 'boolean' ? (x.is_active ? 'Active' : 'Inactive') : (x.status === 'Active' ? 'Active' : 'Inactive')) })));
      } else if (kind === 'patient') {
        await del('patients');
        setPatients(prev => prev.filter(p => p.id !== id));
        setTimeOffs(prev => prev.filter(h => !(h.type === 'Patient' && h.entity === id)));
        setAppointmentsByDate(prev => {
          const next: Record<string, ApiAppointment[]> = {};
          for (const [key, list] of Object.entries(prev)) {
            next[key] = (Array.isArray(list) ? list : []).filter((a) => a.patient_id !== id);
          }
          return next;
        });
      }
      toast.success('Deleted');
    } catch (e) {
      toast.error((e as Error).message || 'That could not be deleted.');
    }
  };

  const todayKey = ymdInTZ(currentDate);
  // Sheets that start a plan (a leave, one day's meals) open on tomorrow once today is over (#586).
  const startDay = planningDay(ymdInTZ(new Date()), centreHours.closing_time, ADMIN_TZ);

  // What the replan did when a therapist was marked off, in the words the admin
  // would use. It is the only place those moves are reported, so it is dismissed
  // per day rather than switched off: mark someone else off and it comes back.
  const [replans, setReplans] = useState<ReplanBatch[]>([]);
  // The centre's day, not the machine's. The warnings read appointments keyed
  // by the centre's timezone and absences by the machine's local date, which on
  // an evening in Europe is already tomorrow in Asia/Kolkata — a therapist read
  // as absent on a day they are working. Both sides use the centre's day.
  const exceptionDayKey = todayKey;
  // Dismissed per day, in this browser: dismiss a note today and it is gone
  // today; mark someone else off and their move shows as new.
  const [dismissed, setDismissed] = useState<string[]>([]);
  const loadReplans = useCallback(() => {
    fetch(`${API_BASE}/replan/summary?date=${exceptionDayKey}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: ReplanBatch[]) => setReplans(Array.isArray(rows) ? rows : []))
      .catch(() => setReplans([]));
  }, [exceptionDayKey]);
  useEffect(() => { if (dayKnown) loadReplans(); }, [loadReplans, dayKnown]);
  useEffect(() => {
    try { setDismissed(JSON.parse(localStorage.getItem(`attentionDismissed:${exceptionDayKey}`) || '[]')); } catch { setDismissed([]); }
  }, [exceptionDayKey]);
  const dismiss = (id: string) => {
    // A staff report is put away for everyone, not only on this phone: the sender's page then says it was seen (#1474).
    if (id.startsWith('ISSUE:')) void fetch(`${API_BASE}/link-issues/${id.slice(6)}/seen`, { method: 'POST' }).catch(() => {});
    const next = [...dismissed, id];
    setDismissed(next);
    try { localStorage.setItem(`attentionDismissed:${exceptionDayKey}`, JSON.stringify(next)); } catch { /* private window */ }
  };
  const undoReplanBatch = async (batch: ReplanBatch) => {
    return undoBatch(batch.batch_id, async () => { loadReplans(); await refreshAppointmentsForDate(todayKey, true); });
  };
  const visibleReplans = replans.filter((r) => !dismissed.includes(r.batch_id));

  // What is wrong with the day comes from the server, which is the same code
  // that refuses a booking. Two screens used to work this out in the browser and
  // both disagreed with it; #88 deleted them.
  const [dayCheck, setDayCheck] = useState<{ problems: DayProblem[]; headline: string | null; history?: Record<string, string>; closed?: { name: string | null; time_off_id: string | null; booked: number; movable: number } | null }>({ problems: [], headline: null });
  // A check that failed is not a day with nothing wrong: what was known of the same day stays, and the screen says so.
  const checkedDay = useRef(''), askedDay = useRef('');
  const [unchecked, setUnchecked] = useState(false);
  const loadDayCheck = useCallback(() => {
    askedDay.current = exceptionDayKey;
    fetch(`${API_BASE}/day-check?date=${exceptionDayKey}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('not checked'))))
      .then((d) => { if (exceptionDayKey !== askedDay.current) return; checkedDay.current = exceptionDayKey; setUnchecked(false); setDayCheck({ problems: Array.isArray(d.problems) ? d.problems : [], headline: d.headline ?? null, history: d.history || {}, closed: d.closed ?? null }); })
      .catch(() => { if (exceptionDayKey !== askedDay.current) return; setUnchecked(true); if (checkedDay.current !== exceptionDayKey) setDayCheck({ problems: [], headline: null }); });
  }, [exceptionDayKey]);
  useEffect(() => { if (dayKnown) loadDayCheck(); }, [loadDayCheck, dayKnown]);
  // And after every change to the day, but not for the week's own arrival, which the line above was asked with.
  useEffect(() => { if (weekRead.current !== appointmentsByDate) loadDayCheck(); }, [appointmentsByDate]); // eslint-disable-line react-hooks/exhaustive-deps
  // Time off saved on another phone or tab, or on another screen here, leaves the
  // pill and row flags stale: re-read on coming back to the app and after any save (#188).
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') { loadDayCheck(); loadReplans(); } };
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', again);
    window.addEventListener('timeoff-changed', again);
    return () => {
      window.removeEventListener('focus', again);
      document.removeEventListener('visibilitychange', again);
      window.removeEventListener('timeoff-changed', again);
    };
  }, [loadDayCheck, loadReplans]);
  const fixReady = dayCheck.problems.filter((p) => p.problem_class === 'blocking' && p.fix).length;

  // The day itself too: a treatment cancelled or moved on the other phone of a shared login
  // still showed here after coming back to the app (#898).
  const refreshDay = useRef(refreshAppointmentsForDate);
  refreshDay.current = refreshAppointmentsForDate;
  useEffect(() => {
    const back = () => { if (document.visibilityState === 'visible') void refreshDay.current(dayKeyMemo, true); };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => { window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back); };
  }, [dayKeyMemo]);

  // A day left open on the desk is never focused again, so it also rereads by itself. Not under
  // an open sheet or while something is being typed: a reread must not move what is in use.
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState !== 'visible' || document.querySelector('[role="dialog"], [role="alertdialog"]') || document.activeElement?.matches('input, textarea, select')) return;
      loadDayCheck(); loadReplans(); void refreshDay.current(dayKeyMemo, true);
    }, 120_000);
    return () => clearInterval(t);
  }, [dayKeyMemo, loadDayCheck, loadReplans]);

  // After closing, the admin is checking tomorrow (#458): its things to fix count
  // too, so a treatment with no therapist does not wait for the morning to be seen.
  const nowHM = new Date().toLocaleTimeString("en-GB", { timeZone: ADMIN_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const realToday = ymdInTZ(new Date());
  const [ty, tm, td] = realToday.split('-').map(Number);
  const tomorrowKey = new Date(Date.UTC(ty, tm - 1, td + 1)).toISOString().slice(0, 10);
  const evening = dayKnown && dayKeyMemo === realToday && nowHM >= centreHours.closing_time;
  const [tomorrowFix, setTomorrowFix] = useState(0);
  useEffect(() => {
    if (!evening) { setTomorrowFix(0); return; }
    fetch(`${API_BASE}/day-check?date=${tomorrowKey}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('not checked'))))
      .then((d) => setTomorrowFix((Array.isArray(d.problems) ? d.problems : []).filter((p: DayProblem) => p.problem_class === 'blocking').length))
      .catch(() => setUnchecked(true));
  }, [evening, tomorrowKey, dayCheck]);

  // The days ahead that still have something to fix, for the inbox (#620); read when it opens and after a change.
  const [comingDays, setComingDays] = useState<{ date: string; count: number; headline: string | null }[]>([]);
  useEffect(() => {
    if (!showAttention) return;
    fetch(`${API_BASE}/day-check/upcoming?from=${dayKeyMemo}&days=14`)
      .then((r) => (r.ok ? r.json() : { days_with_problems: [] }))
      .then((d) => setComingDays(Array.isArray(d.days_with_problems) ? d.days_with_problems : []))
      .catch(() => setComingDays([]));
  }, [showAttention, dayKeyMemo, dayCheck]);

  const location = useLocation();
  const navigate = useNavigate();
  useServerHealth(API_BASE);
  useEffect(() => {
    const segs = location.pathname.split('/').filter(Boolean);
    const tabSeg = segs[1] || 'schedule';
    const next = TAB_ORDER.includes(tabSeg as any) ? tabSeg : 'schedule';
    if (next !== activeTab) {
      setActiveTab(next);
      // The phone's own back: keep ‹ in step with it.
      setTrail((t) => (t[t.length - 1] === next ? t.slice(0, -1) : t));
    }
  }, [location.pathname]);
  // Loaded on every tab, not only Events: the headline card counts them too and
  // read 0 until the Events tab had been opened.
  useEffect(() => {
    (async () => {
      try {
        const list = await fetch(`${API_BASE}/program-events`, { cache: 'no-store' }).then(r => r.json());
        setEvents(Array.isArray(list) ? list : []);
      } catch (e) { void e; }
    })();
  }, [activeTab]);

  // The screens the admin came through, for ‹ (#313). The day clears it.
  const [trail, setTrail] = useState<string[]>([]);
  const go = (v: string, back = false) => {
    if (v !== activeTab) lists.current = null;
    if (v !== activeTab && !back) setTrail((t) => (v === 'schedule' ? [] : [...t.slice(-9), activeTab]));
    setActiveTab(v);
    if (v !== 'patients') patientsScreen.setSearching(false);
    setListSearching(false); setListQuery('');
    // The first part is the role, as sign-in sets it; never the email, which would sit in history and shared links (#1123).
    const uname = location.pathname.split('/').filter(Boolean)[0] || (localStorage.getItem('authRole') === 'Staff' ? 'staff' : 'admin');
    navigate(`/${uname}/${v}`);
    window.scrollTo(0, 0);
  };

  // Treatments the app moved off an absent therapist, for the list's "Was X's".
  const movedFrom = useMemo(() => Object.fromEntries(visibleReplans.flatMap((b) => b.moved.map((m) => [m.appointment_id, m.from.staff_name]))), [visibleReplans]);
  // The day is read against the clock: a redraw each minute moves the line
  // at now and the bar's time. Nothing is fetched.
  const [, setMinute] = useState(0);
  useEffect(() => { const t = setInterval(() => setMinute((m) => m + 1), 60000); return () => clearInterval(t); }, []);

  // Each screen keeps its own state and dialogs in its own file (#147).
  const newDay = useNewDay();
  const scheduleScreen = useScheduleScreen({ treats, eventsStamp: events, openEvent: (id: string) => eventsScreen.openEdit(id), openPerson: (id: string) => staffScreen.openEdit(id),
    // From Search: the two sheets that open over any screen, a Settings sheet, or a screen.
    openPlace: (to: string) => { if (to === 'holidays') timeOffScreen.openHolidays(); else if (to === 'rules') setRules({ section: null }); else if (to.startsWith('settings:')) { setSettingsSheet(to.slice(9)); go('settings'); } else go(to); }, tell: newDay.tell, openOut: (id: string) => timeOffScreen.openOne(id), ADMIN_TZ, ymdInTZ, appointmentsByDate, dayKeyMemo, patients, roomsList, staff, therapyNameById, closingTime: centreHours.closing_time, refreshDay: (iso: string) => refreshAppointmentsForDate(iso, true), movedFrom, problems: dayCheck.problems, history: dayCheck.history, closed: dayCheck.closed, openClosedDays: () => timeOffScreen.openHolidays(), showDay, openResident: (id: string) => residentOpener.current?.(id), staffCount: staff.length, addTherapist: (a: { gender?: string; therapy_id?: string }) => staffAdder.current?.(a), addRoom: (a: { amenities?: string[] }) => roomAdder.current?.(a), addPatient: (name: string, arriving: string, done: (p: { id: string; name: string }) => void) => patientAdder.current?.(name, arriving, done) });
  const staffScreen = useStaffScreen({ staff, setStaff, therapies, requestDelete, centre: { opening: centreHours.opening_time, closing: centreHours.closing_time } });
  const roomsScreen = useRoomsScreen({ roomsList, setRoomsList, amenityOptions, requestDelete, out: (id) => timeOffScreen.outFor('Room', id) });
  const therapiesScreen = useTherapiesScreen({ therapies, setTherapies, amenityOptions, requestDelete, q: listQuery, out: (id) => timeOffScreen.outFor('Therapy', id), flag: (id) => notAvailable(timeOffs, 'Therapy', id, ymdInTZ(new Date())) });
  // A day away applies to a guest staying or coming (#695).
  const guests = useMemo(() => patients.filter((p) => (p.stays ?? []).some((st) => st.end_date.slice(0, 10) >= ymdInTZ(new Date()))).map((p) => ({ id: p.id, name: p.name })), [patients]); // eslint-disable-line react-hooks/exhaustive-deps
  const guestRoomOuts = timeOffs.filter((h) => h.type === 'GuestRoom');
  const timeOffScreen = useTimeOffScreen({ tell: newDay.tell, timeOffs, setTimeOffs, staff, staffNameById, roomNameById, therapyNameById, patientNameById, guests, todayKey, centreToday: ymdInTZ(new Date()), timezone: ADMIN_TZ, closingTime: centreHours.closing_time, timeSlots });
  const eventsScreen = useEventsScreen({ events, setEvents, roomsList, staff, staffNameById, q: listQuery });
  // The treatment card opens the resident card, which the Residents screen holds.
  const residentOpener = useRef<((id: string) => void) | null>(null);
  // A booking short of a therapist opens the new-therapist form over the sheet, filled in with what it lacks (#330).
  // A dead end with no room that has what a therapy needs opens the Rooms screen's sheet with those ticked (#544).
  const roomAdder = useRef<((a: { amenities?: string[] }) => void) | null>(null);
  roomAdder.current = (a) => { go('rooms'); roomsScreen.openAdd(a.amenities); };
  const staffAdder = useRef<((a: { gender?: string; therapy_id?: string }) => void) | null>(null);
  staffAdder.current = (a) => staffScreen.openAdd({ gender: a.gender === 'male' ? 'Male' : a.gender === 'female' ? 'Female' : undefined, gives: therapies.filter((t) => t.id === a.therapy_id).map((t) => t.name), role: therapies.find((t) => t.id === a.therapy_id)?.consultation ? 'doctor' : undefined });
  const patientAdder = useRef<((name: string, arriving: string, done: (p: { id: string; name: string }) => void) => void) | null>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const patientsScreen = usePatientsScreen({ out: (id) => timeOffScreen.outFor('Patient', id), away: (id) => notAvailable(timeOffs, 'Patient', id, ymdInTZ(new Date())), needs: attention.items.filter((i) => i.section === 'Patients' && i.kind === 'action' && i.patient_id), patients, setPatients, staff, therapyNameById, timezone: ADMIN_TZ, startDay,
    openTreatment: (a) => { go('schedule'); scheduleScreen.openCard(a); },
    // A day on the card books on that day (#350).
    book: (p) => { go('schedule'); if (p?.date) showDay(p.date); scheduleScreen.openBook(p); },
    // The same words, over every treatment: the day's own search.
    openCatalogue: (which) => { setSettingsSheet(which); go('settings'); },
    openRules: () => setRules({ section: 'Patients' }),
    searchEverything: (q) => { patientsScreen.setSearching(false); patientsScreen.setQuery(''); go('schedule'); scheduleScreen.setQuery(q); scheduleScreen.setSearching(true); } });
  residentOpener.current = patientsScreen.openResident;
  patientAdder.current = (name, arriving, done) => patientsScreen.openAdd({ name, arriving, done });
  // The adaptive + (#285): it adds what the screen is about. A trial that has ended adds nothing and says so.
  const guard = (adds: string, what: string, run: () => void) => ({ adds, run: () => { if (readOnly) { toast(`The free trial has ended, so nothing new can be ${what}. Nothing is deleted.`, { duration: 10000, action: { label: "Choose a plan", onClick: () => { setSettingsSheet('help'); go('settings'); } } }); return; } run(); } });
  const dietScreen = useDietScreen({ active: activeTab === 'diet' });
  const plusFor = activeTab === 'schedule' ? guard('Book a treatment', 'booked', scheduleScreen.openBook)
    : activeTab === 'patients' ? guard(inWords('New patient'), 'added', patientsScreen.openAdd)
    : activeTab === 'timeoff' ? guard('Mark not available', 'added', () => timeOffScreen.openAdd())
    : activeTab === 'diet' ? guard('New diet plan', 'added', dietScreen.openAdd)
    : activeTab === 'team' ? guard(inWords('Add a therapist or doctor'), 'added', () => staffScreen.openAdd())
    : activeTab === 'rooms' ? guard('Add a room', 'added', roomsScreen.openAdd)
    : activeTab === 'guestrooms' ? guard('Add guest rooms', 'added', () => setAddingRooms(true))
    : activeTab === 'therapies' ? guard('Add therapy', 'added', therapiesScreen.openAdd)
    : activeTab === 'events' ? guard('Add event', 'added', eventsScreen.openAdd)
    : null;



  const signOut = () => {
    localStorage.removeItem("authRole");
    toast.success("Signed out");
    navigate("/login");
  };

  const cameFrom = trail[trail.length - 1] ?? 'schedule';
  const backTo = activeTab === 'schedule' ? null : {
    label: cameFrom === 'schedule' ? 'Day' : (SCREENS.find(([k]) => k === cameFrom)?.[1] ?? 'Day'),
    run: () => { setTrail((t) => t.slice(0, -1)); go(cameFrom, true); },
  };

  return (
    <BackContext.Provider value={backTo}>
    <div className="min-h-screen bg-background overflow-x-clip pb-[calc(var(--bar-h)+var(--bar-gap)+env(safe-area-inset-bottom)+5rem)]">
      {/* Main Content */}
      {/* The phone design widened on a desktop, never a second layout (#67): one centred column. */}
      {/* No top padding: each screen's own header carries the design's 12–14px (#193). */}
      <div className="mx-auto w-full max-w-xl px-3 pb-3">
        <LinkAlerts onSeen={loadDayCheck} />
        {unchecked ? <div className="mt-2"><Callout tone="alert" title="Problems could not be checked" actions={<Btn inline onClick={() => { loadDayCheck(); }}>Check again</Btn>}>Something may be wrong with the day that is not shown here.</Callout></div> : null}
        {demoPassword && !passwordLater ? <Strip action="Change it" onLater={() => { try { localStorage.setItem(laterKey, new Date().toDateString()); } catch { /* still hidden for now */ } setPasswordLater(true); }} onAction={() => { setSettingsSheet('account'); go('settings'); }}>Still on the demo password.</Strip> : null}
        <Tabs value={activeTab} onValueChange={go} className="space-y-6 [&>[role=tabpanel]]:mt-0">
          {/* Swipe the day left and right, as the date sheet says (#67). */}
          <TabsContent value="schedule" className="space-y-6"
            onTouchStart={(e) => { swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
            onTouchEnd={(e) => {
              const s = swipe.current; swipe.current = null;
              if (!s || scheduleScreen.searching) return;
              const dx = e.changedTouches[0].clientX - s.x, dy = e.changedTouches[0].clientY - s.y;
              if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) {
                setCurrentDate((d) => dayDate(shiftDay(ymdInTZ(d), dx < 0 ? 1 : -1)));
              }
            }}>
            {/* A new centre's first steps, until it can book (#60): each row opens the screen that adds it. A doctor gives only consultations, so is not a therapist here (#1162). */}
            {/* The checklist is the screen until the centre can book (#972): no date bar over an empty day. It stays until the first treatment is booked, and the example centre has Make it mine instead. */}
            {(() => {
              // Where guests have no treatments of their own (#1453), the classes come instead of therapies and rooms.
              const steps = [["therapies", "Add your therapies", therapies.length], ["rooms", "Add your rooms", roomsList.length], ["staff", inWords("Add your therapists"), staff.filter((s) => s.role !== "doctor").length], ["events", "Add your classes", events.length], ["patients", inWords("Add your first patient"), patients.length]] as const;
              const basics = steps.filter(([tab]) => (treats ? tab !== "events" : tab === "events" || tab === "patients"));
              const ready = basics.every(([, , n]) => n > 0);
              const booked = Object.values(appointmentsByDate).some((l) => l.length > 0);
              const show = loaded && !readOnly && !demo && !booked && (treats || !ready);
              const open = (tab: string, n: number) => { if (tab === "rooms") { go("rooms"); roomsScreen.openAdd(); } else if (tab === "staff") { go("team"); staffScreen.openAdd(); } else if (tab === "patients") { go("patients"); patientsScreen.openAdd(); } else if (tab === "events") { go("events"); eventsScreen.openAdd(); } else { go(tab); if (tab === "therapies" && !n) therapiesScreen.openLibrary(); } };
              const next = basics.find(([, , n]) => n === 0)?.[0];
              return (<>
                {show ? (
                  <div aria-label="Get started">
                    <ListGroup title="Get started">
                      {ready ? null : basics.map(([tab, label, n]) => (
                        <Row key={tab} title={label} facts={n ? `${n} added` : "Not yet"} trailing={n ? "✓" : tab === next ? <span className="font-bold text-primary">Add ›</span> : "Add ›"} onClick={() => open(tab, n)} />
                      ))}
                      {ready ? <Row title="Book your first treatment" facts="Not yet" trailing={<span className="font-bold text-primary">Book ›</span>} onClick={() => scheduleScreen.openBook()} /> : null}
                    </ListGroup>
                  </div>
                ) : null}
                {loaded && (ready || !show) && !scheduleScreen.searching ? <WeekStrip day={dayKeyMemo} today={ymdInTZ(new Date())} stamp={appointmentsByDate[dayKeyMemo]} setDay={(iso) => setCurrentDate(dayDate(iso))} /> : null}
                {loaded && (ready || !show) ? scheduleScreen.tab : null}
              </>);
            })()}
          </TabsContent>

          {eventsScreen.dialogs}

    {dietScreen.dialogs}

          <TabsContent value="guestrooms" data-testid="tabpanel-guestrooms">
            {activeTab === 'guestrooms' ? <GuestRooms today={ymdInTZ(new Date())} openPatient={(id) => patientsScreen.openResident(id)}
              newPatient={(p) => patientsScreen.openAdd(p)} openSettings={() => { setSettingsSheet('accommodation'); go('settings'); }} adding={addingRooms} setAdding={setAddingRooms}
                out={(id) => timeOffScreen.outFor('GuestRoom', id)}
                openOut={(id, day) => { const h = guestRoomOuts.find((x) => x.entity === id && (x.startDate || x.date || '').slice(0, 10) <= day && day <= (x.endDate || x.startDate || x.date || '').slice(0, 10)); if (h) timeOffScreen.openOne(h.id); else toast('Its days out of use are still being read. Tap again in a moment.'); }}
                outs={JSON.stringify(guestRoomOuts)} /> : null}
          </TabsContent>

          <TabsContent value="log" data-testid="tabpanel-log">
            <LogScreen timezone={ADMIN_TZ} refresh={() => refreshAppointmentsForDate(dayKeyMemo, true)} />
          </TabsContent>

          <TabsContent value="team" data-testid="tabpanel-team">
            <TeamRooms kind="team" staff={staff} rooms={roomsList} q={listQuery} today={ymdInTZ(new Date())}
              nowHM={new Date().toLocaleTimeString("en-GB", { timeZone: ADMIN_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}
              opening={centreHours.opening_time} closing={centreHours.closing_time}
              refresh={() => refreshAppointmentsForDate(ymdInTZ(new Date()), true)}
              openPerson={staffScreen.openEdit} openRoom={roomsScreen.openEdit} openScreen={go} openRules={() => setRules({ section: 'Team' })} markOut={timeOffScreen.openAdd} />
          </TabsContent>
          <TabsContent value="rooms" data-testid="tabpanel-rooms">
            <TeamRooms kind="rooms" staff={staff} rooms={roomsList} q={listQuery} today={ymdInTZ(new Date())}
              nowHM={new Date().toLocaleTimeString("en-GB", { timeZone: ADMIN_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}
              opening={centreHours.opening_time} closing={centreHours.closing_time}
              refresh={() => refreshAppointmentsForDate(ymdInTZ(new Date()), true)}
              openPerson={staffScreen.openEdit} openRoom={roomsScreen.openEdit} openScreen={go} openRules={() => setRules({ section: 'Team' })} markOut={timeOffScreen.openAdd} />
          </TabsContent>

          {/* Therapies Tab */}
          <TabsContent value="therapies" data-testid="tabpanel-therapies">
            {therapiesScreen.tab}
          </TabsContent>

          <TabsContent value="timeoff" data-testid="tabpanel-timeoff">
            {timeOffScreen.tab}
          </TabsContent>

          <TabsContent value="events" data-testid="tabpanel-events">
            {eventsScreen.tab}
          </TabsContent>

          <TabsContent value="settings" data-testid="tabpanel-settings">
            <Settings signOut={signOut} openLog={() => go("log")} openScreen={go} initialSheet={settingsSheet} sheetOpened={() => setSettingsSheet(null)} accountChanged={checkAccount}
              attention={attention} openRules={() => setRules({ section: null })} openHolidays={timeOffScreen.openHolidays} />
          </TabsContent>

          <TabsContent value="diet" className="space-y-6" forceMount>
            {dietScreen.tab}
          </TabsContent>

  
  <TabsContent value="patients">
    {patientsScreen.tab}
  </TabsContent>
        </Tabs>
      </div>

      <BottomBar
        activeTab={activeTab}
        go={go}
        day={dayKeyMemo}
        today={ymdInTZ(new Date())}
        now={new Date().toLocaleTimeString("en-GB", { timeZone: ADMIN_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}
        setDay={(iso) => setCurrentDate(dayDate(iso))}
        printing={!!scheduleScreen.pdfLoading}
        // After closing on today the evening job is tomorrow's sheet (#459), so Print gives that day and says so.
        printDay={evening ? tomorrowKey : dayKeyMemo}
        print={(kind) => scheduleScreen.printSheet(kind, evening ? tomorrowKey : dayKeyMemo)}
        share={canSharePdf ? (kind) => scheduleScreen.shareSheet(kind, evening ? tomorrowKey : dayKeyMemo) : undefined}
        // Still prints with problems open: the admin may be printing on purpose, so the sheet only says so (#134, #1030).
        printProblems={{ count: evening ? tomorrowFix : dayCheck.problems.filter((p) => p.problem_class === 'blocking').length, fix: () => { if (evening) setCurrentDate(dayDate(tomorrowKey)); setShowAttention(true); } }}
        hasGuestRooms={hasGuestRooms}
        treats={treats}
        plus={plusFor}
        // One search: on Patients it filters that list, anywhere else it searches the day.
        search={['team', 'rooms', 'therapies', 'events'].includes(activeTab)
          ? { query: listQuery, setQuery: setListQuery, on: listSearching, setOn: setListSearching, placeholder: activeTab === 'team' ? 'Search staff' : `Search ${activeTab}`, label: `Search ${activeTab === 'team' ? 'staff' : activeTab}`, start: () => setListSearching(true) }
          : activeTab === 'patients'
          ? { query: patientsScreen.query, setQuery: patientsScreen.setQuery, on: patientsScreen.searching, setOn: patientsScreen.setSearching, placeholder: inWords('Search patients'), label: inWords('Search patients'), start: () => patientsScreen.setSearching(true) }
          : { query: scheduleScreen.query, setQuery: scheduleScreen.setQuery, on: scheduleScreen.searching, setOn: scheduleScreen.setSearching, placeholder: treats ? 'Name, therapy or room' : 'Name or room', label: 'Search', hint: inWords(treats ? 'Patients, therapists, treatments, any day' : 'Patients, therapists, any day'), start: () => { go('schedule'); scheduleScreen.setSearching(true); } }}
        // A patient with nothing booked is a rest day, not a note (#144).
        attention={{
          fix: dayCheck.problems.filter((p) => p.problem_class === 'blocking' || (p.urgent && !dismissed.includes(p.id))).length + tomorrowFix + needCount(attention.items),
          // What the app already fixed for the admin: a therapist's day moved.
          done: visibleReplans.length,
          note: dayCheck.problems.filter((p) => p.problem_class === 'worth_knowing' && p.kind !== 'IDLE_RESIDENT' && !p.urgent && !dismissed.includes(p.id)).length,
          // Checked again on opening: a booking made since can have taken the answer's slot.
          open: () => { loadDayCheck(); loadReplans(); attention.reload(); setShowAttention(true); },
        }}
      />

            <AttentionSheet
        reloadItems={attention.reload}
        tell={newDay.tell}
        roomOut={(id, reason) => timeOffScreen.openAdd({ type: 'Room', entity: id, mode: 'now', description: reason ? `Not usable: ${reason}` : 'Not usable' })}
        open={showAttention}
        onOpenChange={setShowAttention}
        apiBase={API_BASE}
        day={exceptionDayKey}
        today={ymdInTZ(new Date())}
        dayOver={exceptionDayKey === realToday && nowHM >= centreHours.closing_time}
        problems={dayCheck.problems}
        tomorrow={tomorrowFix ? { day: tomorrowKey, count: tomorrowFix, open: () => setCurrentDate(dayDate(tomorrowKey)) } : null}
        coming={comingDays.filter((c) => !(tomorrowFix && c.date === tomorrowKey)).map((c) => ({ ...c, open: () => setCurrentDate(dayDate(c.date)) }))}
        replans={visibleReplans}
        dismissed={dismissed}
        dismiss={dismiss}
        undoReplan={undoReplanBatch}
        items={attention.items}
        openRules={() => setRules({ section: null })}
        addStaff={(a) => staffAdder.current?.(a)}
        onItem={(i: AttentionItem) => {
          setShowAttention(false);
          if (i.move) { void moveGuest(i.who, i.move); return; }
          if (i.action === 'diet') patientsScreen.openMeals({ id: i.patient_id!, name: i.who });
          else if (i.action === 'followup') patientsScreen.openFollowUp(i.patient_id!);
          else if (i.action === 'week') patientsScreen.openWeek(i.patient_id!);
          else patientsScreen.openResident(i.patient_id!);
        }}
        afterConsultation={(p, what) => {
          setShowAttention(false);
          dismiss(p.id);
          if (what === 'diet') patientsScreen.openMeals({ id: p.patient_id!, name: p.patient_name });
          else patientsScreen.openResident(p.patient_id!);
        }}
        onChanged={async () => { await refreshAppointmentsForDate(exceptionDayKey, true); loadDayCheck(); loadReplans(); }}
        seeIt={(id) => {
          setShowAttention(false);
          scheduleScreen.setView('time');
          scheduleScreen.setQuery('');
          // After the sheet has closed and the list has drawn by time.
          setTimeout(() => {
            const row = document.querySelector(`[data-appt="${id}"]`);
            row?.scrollIntoView({ block: 'center' });
            row?.animate?.([{ background: 'hsl(var(--destructive) / 0.12)' }, { background: 'hsl(var(--card))' }], { duration: 1400 });
          }, 350);
        }}
      />
      <RulesSheet open={!!rules} onOpenChange={(o) => { if (!o) setRules(null); }} section={rules?.section} attention={attention} reload={attention.reload} />
      {patientsScreen.dialogs}
      {staffScreen.dialogs}

      {roomsScreen.dialogs}

      {therapiesScreen.dialogs}

      {timeOffScreen.dialogs}
      {newDay.sheet}
      {/* What a delete takes with it, in words, before it happens (it cannot be undone). */}
      <BottomSheet open={!!confirmDelete} onOpenChange={(open) => !open && setConfirmDelete(null)} title={confirmDelete ? `Delete ${confirmDelete.name || `this ${confirmDelete.kind}`}?` : ''}
        note="This cannot be undone."
        foot={<SheetFoot save={executeDelete} label={confirmDelete?.kind === 'staff' && confirmDelete.counts?.appointments ? `Hand their ${confirmDelete.counts.appointments} treatment${confirmDelete.counts.appointments === 1 ? '' : 's'} to others first` : 'Delete'} tone="destructive" />}>
        {confirmDelete?.kind === 'staff' && confirmDelete.counts ? (
          <Consequence>{[
            confirmDelete.counts.appointments ? inWords(`Their ${confirmDelete.counts.appointments} coming treatment${confirmDelete.counts.appointments === 1 ? ' goes' : 's go'} to other therapists, then they are deleted. Any nobody can take wait under What needs you.`) : '',
            confirmDelete.counts.done ? `${confirmDelete.counts.done} already done stay on the records.` : '',
            confirmDelete.counts.timeoff ? `${confirmDelete.counts.timeoff} leave entr${confirmDelete.counts.timeoff === 1 ? 'y' : 'ies'} will go too.` : '',
          ].filter(Boolean).join(' ') || 'Nothing else depends on them.'}</Consequence>
        ) : confirmDelete?.counts ? (
          <Consequence>{[
            confirmDelete.counts.appointments ? confirmDelete.kind === 'room' ? `${confirmDelete.counts.appointments} treatment${confirmDelete.counts.appointments === 1 ? ' is' : 's are'} booked in it. Take it out of use for those days first, which moves them.` : `${confirmDelete.counts.appointments} treatment${confirmDelete.counts.appointments === 1 ? '' : 's'} ${confirmDelete.counts.done ? 'coming up' : 'booked'} will go with it.` : '',
            confirmDelete.counts.done ? `${confirmDelete.counts.done} already done stay on the records.` : '',
            confirmDelete.counts.timeoff ? `${confirmDelete.counts.timeoff} leave entr${confirmDelete.counts.timeoff === 1 ? 'y' : 'ies'} will go too.` : '',
            confirmDelete.counts.dietplans ? `${confirmDelete.counts.dietplans} diet plan${confirmDelete.counts.dietplans === 1 ? '' : 's'} will go too.` : '',
          ].filter(Boolean).join(' ') || 'Nothing else depends on it.'}</Consequence>
        ) : null}
      </BottomSheet>
      <BottomSheet open={!!handed} onOpenChange={(open) => !open && setHanded(null)} title={handed ? inWords(`${handed.left.length} treatment${handed.left.length === 1 ? '' : 's'} still need a therapist`) : ''}
        note={handed ? `${handed.moved} went to others. These wait under What needs you.` : undefined}
        foot={<SheetFoot save={() => setHanded(null)} label="Done" />}>
        <ListGroup>{handed?.left.map((l, i) => <Row key={i} title={l.patient_name} facts={`${dayText(l.date)} · ${l.start_time} · ${l.therapy_name}`} />)}</ListGroup>
      </BottomSheet>
    </div>
    </BackContext.Provider>
  );
};
export default AdminDashboard;
