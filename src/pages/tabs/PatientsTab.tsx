import { useEffect, useMemo, useState, useRef } from "react";
import { toast } from "sonner";
import { useShareLink, waHref } from "@/components/ShareLink";
import { inHouseNote } from "@/lib/inHouse";
import { BottomSheet } from "@/components/BottomBar";
import { ResidentsFromSheet } from "@/components/ResidentImport";
import { LimitsSheet, limitsText, type Limits } from "@/components/LimitsSheet";
import { API_BASE } from "@/lib/apiBase";
import type { CardAppt } from "@/components/TreatmentCard";
import DayDietDialog from "./DayDietDialog";
import DischargeForm, { type DischargeView } from "@/components/DischargeForm";
import { API_TOKEN, fetchJsonWithTimeout, type ApiAppointment, type ApiStay, type Patient as PatientRow, type UiStaff } from "./shared";
import { GroupSheet, HoldSheet, fetchGroups, type Group as Booking } from "@/components/GroupSheet";
import PageHead from "@/components/PageHead";
import { Face, PhotoChoice, PhotoImg, shrinkPhoto, squarePhoto } from "@/components/PassportPhoto";
import { chip, saveError, BirthField, birthOk, properNoun, Area, ChangeLine, TextRow, ChecklistBar, DateRow, datePair, Empty, Foot, Group, ListGroup, LineSelect, Loading, More, Picker, Row, Seg, Switch, Text, dayText, dayYear, noteText, money, Btn, LinkBtn, NightChips, refusalHelp } from "@/components/kit";
import { RestDay } from "@/components/RestDay";
import { AccommodationSheet, DietSheet, DischargeSheet, NextWeekSheet, PackageSheet, StaySheet, takenBy, type CardStay, type GuestRoomNight, type StayTarget } from "@/components/CardSheets";
import { readPassport } from "@/lib/readPhoto";
import { PrescriptionSheet, type Paper } from "@/components/Prescription";
import { marked } from "@/components/SearchScreen";
import { confirmSheet } from "@/components/ConfirmSheet";
import type { AttentionItem } from "@/lib/attention";
import { inWords } from '@/lib/words';

type Patient = { id: string | number; name: string; phone?: string; gender: string; actualStart?: string; actualEnd?: string; preferredStaffId?: string | null };

/** Today and what is coming, soonest first, then what was given, latest first: nearest to today either way, but read as two runs instead of hopping between past and future. */
const byNearest = (today: string) => (a: { scheduled_date: string; start_time: string }, b: { scheduled_date: string; start_time: string }) => {
  const ka = `${a.scheduled_date.slice(0, 10)} ${a.start_time}`, kb = `${b.scheduled_date.slice(0, 10)} ${b.start_time}`;
  const fa = ka >= today, fb = kb >= today;
  return fa !== fb ? (fa ? -1 : 1) : fa ? ka.localeCompare(kb) : kb.localeCompare(ka);
};
/** "26 Sep": a stay is whole days, so no time. */
const stayDay = (iso?: string) => (iso ? dayText(iso) : '');
/** One day reads once: a day patient's visit is not 'Fri 9 Oct to Fri 9 Oct' (#720). */
const stayRange = (s: { start_date: string; end_date: string }) => s.start_date.slice(0, 10) === s.end_date.slice(0, 10) ? stayDay(s.start_date) : `${stayDay(s.start_date)} to ${stayDay(s.end_date)}`;
/** `seed` is a name the booking sheet filled in, which nobody typed here. */
const blankNew = () => ({ seed: '', dob: '', passportUntil: '', photo: null as Blob | null, keepPhoto: true, name: '', gender: '' as '' | 'Female' | 'Male' | 'Other', arriving: '', leaving: '', onSite: true, companion: false, group: '', phone: '', emergencyContact: '', emergencyPhone: '', address: '', country: '', idNumber: '', registrationNumber: '', foodLimits: '' });
type NewPatient = ReturnType<typeof blankNew>;
/** Something the admin put in, so it is worth keeping; the dates are ours. */
const typed = (n: NewPatient) => n.name.trim() !== n.seed || !!n.gender || n.companion || !n.onSite || !!n.photo || [n.dob, n.passportUntil, n.group, n.phone, n.emergencyContact, n.emergencyPhone, n.address, n.country, n.idNumber, n.registrationNumber, n.foodLimits].some((v) => v.trim());
type Slot = { date: string; start_time: string; staff_id: string; staff_name: string; room_id: string; room_name: string };
const clock = (timeZone: string) => new Date().toLocaleTimeString('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false });

type InHouse = { id: string; name: string; Stays: { id: string; start_date: string; end_date: string; on_site?: boolean }[] };
type ResidentDay = {
  rest: { id: string; date: string }[];
  id: string; name: string;
  /** Removed with a record kept (#1362): read only, with Restore. */
  archived: boolean;
  stay: (CardStay & { vitals: string | null; concerns: string | null; tests: string | null }) | null;
  /** A stay that starts later: its card shows before they arrive (#495). */
  coming: (CardStay & { vitals: string | null; concerns: string | null; tests: string | null }) | null;
  /** A foreign guest's Form C (#415): the day it is due, whether it is filed, and the FRRO site's fields in its order. */
  form_c: { due: string; filed: string | null; fields: [string, string][] } | null;
  /** Their latest stay, when they are not staying today and it is over (#437). */
  last_stay: { end_date: string; package: CardStay['package'] } | null;
  /** The follow-up the last discharge summary asked for (#487). */
  follow_up: { stay_id: string; due: string; done: string | null; phone: string | null; centre: string } | null;
  treatments: (CardAppt & { therapy_name: string; consultation: boolean; room_name: string | null; staff_names: string[] })[];
  plan_name: string; diet_next: { from: string; name: string } | null; meals: { meal: string; text: string }[];
  week: { date: string; treatments: { id: string; start_time: string; therapy_name: string; consultation: boolean; status: string }[] }[];
  doctor_plan: string | null;
  treatment_limits: Limits | null;
  /** When the passport photo was kept, or null (#510). */
  passport_photo: string | null;
  /** Pages of the doctor's paper kept for this stay (#1428); only the admin is told. */
  prescriptions?: number;
  /** When their own photo was kept, or null (#1429). */
  face_photo: string | null;
  /** How the guest said their stay was (#509). */
  feedback: { rating: string; note: string } | null;
  /** What therapists recorded after treatments, newest first (#508). */
  readings: { date: string; text: string }[];
  last_consultation: Visit | null; next_consultation: Visit | null;
  doctor_sees_guests?: boolean;
  /** Each therapy a plan promised this stay: given, still booked, and owed before they leave. */
  given: { therapy: string; promised: number; given: number; booked: number; owed: number }[];
  /** False where guests share a programme: an empty day is then an ordinary one. */
  own_treatments?: boolean;
  /** Their own therapist: the first choice everywhere, never the only one (#1043). */
  preferred_staff_id: string | null;
  /** Who has given most of this stay's treatments, offered while there is no preference (#1077). */
  suggested_staff_id?: string | null;
};
type Found = { id: string; name: string; plan: string; archived: boolean; stay: { start: string; end: string } | null; next_start: string | null; last_end: string | null };
type Visit = { id: string; date: string; start_time: string; doctor: string | null; note: string | null };
const DAY_MS = 86400000;

/**
 * Residents (#63, docs/design/DESIGN.md): who is in house today, arriving,
 * staying and leaving, from their stays. Search finds anyone, in house or not.
 */
function ResidentsList({ patients, today, onOpen, onAdd, q, onSearch, everything, openRules, needs, onNeed, away }: { patients: Patient[]; today: string; onOpen: (id: string) => void; onAdd: () => void; q: string; /** Opens the bar's search (#934): one tap from the list. */ onSearch: () => void; everything: (q: string) => void; openRules: () => void; /** What the rules in Settings say needs doing for a patient (#288), and what tapping one opens. */ needs: AttentionItem[]; onNeed: (i: AttentionItem) => void; away: (id: string) => string | undefined }) {
  const [onlyNeeds, setOnlyNeeds] = useState(false);
  // Group bookings (#1196): a chip only when a group is booked, its list, and the group's sheet.
  const [groupsOn, setGroupsOn] = useState(false);
  const [groupList, setGroupList] = useState<Booking[]>([]);
  const [group, setGroup] = useState<Booking | null>(null);
  const [newHold, setNewHold] = useState(false);
  // The open group is read again after a change, so its sheet shows the rooms and guests just saved.
  const loadGroups = (open?: string) => fetchGroups().then((list) => { setGroupList(list); setGroup((g) => list.find((x) => x.name === (open ?? g?.name)) ?? null); });
  useEffect(() => { void loadGroups(); }, [today, patients.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const [inHouse, setInHouse] = useState<InHouse[] | null>(null);
  // Counts the saves that change a patient, wherever they were made: both lists below read again.
  const [saves, setSaves] = useState(0);
  useEffect(() => { const on = () => setSaves((n) => n + 1); window.addEventListener('patients-changed', on); return () => window.removeEventListener('patients-changed', on); }, []);
  useEffect(() => {
    fetchJsonWithTimeout<InHouse[]>(`${API_BASE}/patients?resident_on=${today}&arriving_within=7`).then((r) => setInHouse(Array.isArray(r) ? r : [])).catch(() => setInHouse([]));
  }, [today, saves, patients.length, patients.map((p) => `${p.actualStart}${p.actualEnd}`).join()]);
  const stayOf = (p: InHouse) => p.Stays.find((s) => s.start_date.slice(0, 10) <= today && s.end_date.slice(0, 10) >= today);
  const dayOf = (s: { start_date: string; end_date: string; on_site?: boolean; companion?: boolean; GuestRoom?: { name: string } | null }) => {
    if (s.on_site === false && s.start_date.slice(0, 10) === s.end_date.slice(0, 10)) return inWords('Day patient');
    const n = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(s.start_date)) / DAY_MS) + 1;
    const of = Math.round((Date.parse(s.end_date) - Date.parse(s.start_date)) / DAY_MS) + 1;
    // Under Leaving today a date is a puzzle; today and tomorrow are said in words (#836).
    const left = of - n;
    return `${s.companion ? "Companion · " : ""}Day ${n} of ${of}${s.GuestRoom ? ` · ${s.GuestRoom.name}` : ""} · leaves ${left === 0 ? "today" : left === 1 ? "tomorrow" : stayDay(s.end_date)}`;
  };
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  // Guests whose stay starts in the next week, nearest first.
  const soon = (inHouse || []).filter((p) => !stayOf(p)).map((p) => ({ p, s: p.Stays.filter((x) => x.start_date.slice(0, 10) > today).sort((x, y) => x.start_date.localeCompare(y.start_date))[0] })).filter((x) => x.s).sort((x, y) => x.s.start_date.localeCompare(y.s.start_date));
  const people = (inHouse || []).map((p) => ({ p, s: stayOf(p) })).filter((x) => x.s).sort((a, b) => byName(a.p, b.p));
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
  const groups: [string, typeof people][] = [
    ['Arriving today', people.filter((x) => x.s!.start_date.slice(0, 10) === today)],
    ['Leaving today', people.filter((x) => x.s!.end_date.slice(0, 10) === today && x.s!.start_date.slice(0, 10) !== today)],
    ['Leaving tomorrow', people.filter((x) => x.s!.end_date.slice(0, 10) === tomorrow && x.s!.start_date.slice(0, 10) !== today)],
    ['Staying', people.filter((x) => x.s!.start_date.slice(0, 10) !== today && x.s!.end_date.slice(0, 10) !== today && x.s!.end_date.slice(0, 10) !== tomorrow)],
  ];
  // A flag only when something needs doing: the first thing the rules found, in its own words.
  const flagOf = (id: string | number) => [...needs.filter((i) => i.patient_id === String(id)).map((i) => i.what), away(String(id))].filter(Boolean).join(' · ') || undefined;
  // One row a patient, with everything that needs doing under the name.
  const needy = [...new Set(needs.map((i) => i.patient_id!))].map((id) => needs.find((i) => i.patient_id === id)!);
  const row = (id: string | number, name: string, sub: string) => <Row key={id} title={name} facts={sub} flag={flagOf(id)} onClick={() => onOpen(String(id))} />;
  const ql = q.trim();
  // Search (#285 story 6): by name or diet plan, each result with the facts a decision needs and a flag only when it needs doing.
  const [found, setFound] = useState<{ q: string; list: Found[] } | null>(null);
  useEffect(() => {
    if (!ql) { setFound(null); return; }
    const t = setTimeout(() => {
      fetchJsonWithTimeout<{ patients: Found[] }>(`${API_BASE}/patients/find?q=${encodeURIComponent(ql)}&date=${today}`).then((r) => setFound({ q: ql, list: r.patients || [] })).catch(() => setFound({ q: ql, list: [] }));
    }, 200);
    return () => clearTimeout(t);
  }, [ql, today, saves]);
  const leavesIn = (end: string) => Math.round((Date.parse(end) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
  return (
    <div>
      <PageHead title={inWords("Patients")} note={inHouse === null ? '' : inHouseNote(people.map((x) => x.s!))} gear={{ label: inWords('What needs you: patient rules'), run: openRules }} search={{ label: inWords('Search patients'), run: onSearch }} />
      {ql ? (
        found === null ? <Loading rows={3} /> : (<>
          <ListGroup title={inWords(`Patients matching “${found.q}”`)} count={found.list.length}>
            {found.list.length ? found.list.map((f) => {
              const n = f.stay ? leavesIn(f.stay.end) : 0;
              const day = f.stay ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(f.stay.start)) / DAY_MS) + 1 : 0;
              const of = f.stay ? Math.round((Date.parse(f.stay.end) - Date.parse(f.stay.start)) / DAY_MS) + 1 : 0;
              return <Row key={f.id} onClick={() => onOpen(f.id)} title={marked(f.name, found.q)}
                facts={f.archived ? 'Removed · record kept' : f.stay ? <>Day {day} of {of} · Diet: {f.plan ? marked(f.plan, found.q) : 'not chosen'}</> : f.next_start ? `Not in house · arrives ${stayDay(f.next_start)}` : f.last_end ? `Not in house · last stay to ${stayDay(f.last_end)}` : 'Not in house'}
                flag={f.stay && n <= 3 ? (n <= 0 ? 'Leaves today' : n === 1 ? 'Leaves tomorrow' : `Leaves in ${n} days`) : undefined} />;
            }) : <Empty text={inWords(`No patient or diet plan matches “${found.q}”.`)} />}
          </ListGroup>
          <Btn kind="quiet" inline className="-ml-1 mt-3" onClick={() => everything(found.q)}>Search everything for “{found.q}” ›</Btn>
        </>)
      ) : inHouse === null ? <Loading /> : (<>
        <div className="flex flex-wrap gap-1.5 px-1 pb-1">
          <button type="button" className={chip} aria-pressed={!onlyNeeds && !groupsOn} onClick={() => { setOnlyNeeds(false); setGroupsOn(false); }}>In house</button>
          <button type="button" className={chip} aria-pressed={onlyNeeds} onClick={() => { setOnlyNeeds(true); setGroupsOn(false); }}>Need you{needy.length ? ` · ${needy.length}` : ""}</button>
          <button type="button" className={chip} aria-pressed={groupsOn} onClick={() => { setGroupsOn(true); setOnlyNeeds(false); }}>Groups{groupList.length ? ` · ${groupList.length}` : ""}</button>
        </div>
        {groupsOn ? (
          <ListGroup>
            {groupList.map((g) => <Row key={g.name} title={g.name} facts={`${g.count ? `${g.count} guest${g.count === 1 ? '' : 's'}` : 'No names yet'}${g.holds.length ? ` · ${g.holds.reduce((n, h) => n + h.rooms, 0)} rooms held` : ""} · ${stayDay(g.start_date)} to ${stayDay(g.end_date)}`} trailing="›" onClick={() => setGroup(g)} />)}
            <Row title="Hold rooms for a group or enquiry" trailing="›" onClick={() => setNewHold(true)} />
          </ListGroup>
        ) : onlyNeeds ? (
          <ListGroup>{needy.length ? needy.map((i) => <Row key={i.id} title={i.who} flag={flagOf(i.patient_id!)} trailing="›" onClick={() => onNeed(i)} />) : <Empty text="Nothing needs attention. The rules are in the gear above." />}</ListGroup>
        ) : people.length === 0 && soon.length === 0 ? <Empty text="No one is staying today." action={<Btn kind="primary" inline onClick={onAdd}>{inWords("Add a patient")}</Btn>} help="s7-add-a-patient" /> : (<>
          {groups.filter(([, list]) => list.length).map(([title, list]) => (
            <ListGroup key={title} title={title} count={list.length}>{list.map(({ p, s }) => row(p.id, p.name, dayOf(s!)))}</ListGroup>
          ))}
          {soon.length ? <ListGroup title="Arriving soon" count={soon.length}>{soon.map(({ p, s }) => row(p.id, p.name, s.start_date.slice(0, 10) === s.end_date.slice(0, 10) ? `Day visit ${stayDay(s.start_date)}` : `Arrives ${stayDay(s.start_date)} · leaves ${stayDay(s.end_date)}`))}</ListGroup> : null}
        </>)}
      </>)}
      <GroupSheet group={group} today={today} onClose={() => setGroup(null)} onChanged={() => void loadGroups()} openPatient={(id) => { setGroup(null); onOpen(id); }} />
      <HoldSheet open={newHold} group={null} today={today} onClose={() => setNewHold(false)} onSaved={(name) => void loadGroups(name)} />
    </div>
  );
}

/** One resident: the stay, today's treatments, today's meals, and what to change. */
function ResidentCard({ id, today, startOn, onStarted, onClose, onRemoved, openTreatment, changeMeals, changePackage, changeHouse, changeStay, book, details, detailsHint, out, therapists }: {
  out: (id: string) => React.ReactNode;
  therapists: { id: string; name: string }[];
  id: string | null; today: string; onClose: () => void;
  /** After Remove (deleted or archived) or Restore, so the lists follow. */
  onRemoved: (id: string, restored?: boolean) => void;
  /** The inbox opens the card already on its follow-up message (#603); asked once the card has loaded. */
  startOn?: 'followup' | 'week' | null; onStarted?: () => void;
  openTreatment: (a: CardAppt) => void; changeMeals: (p: { id: string; name: string }) => void;
  changePackage: (p: ResidentDay) => void; changeHouse: (p: ResidentDay) => void;
  changeStay: (p: ResidentDay) => void; book: (p: { id: string; name: string; consult?: boolean; therapy?: string; date?: string }) => void; details: (id: string) => void;
  /** What the Details row says: what is filled, or what to add. */
  detailsHint: (id: string) => string;
}) {
  const [d, setD] = useState<ResidentDay | null>(null);
  // The server says which (#1362): nothing on record is deleted, anything else archived.
  const remove = async () => {
    if (!d) return;
    const post = (check?: boolean) => fetch(`${API_BASE}/patients/${d.id}/remove`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(check ? { check } : {}) });
    const r = await post(true);
    if (!r.ok) { toast.error(r.status === 403 ? inWords('Only an admin can remove a patient.') : 'Could not remove. Try again.'); return; }
    const { will, ahead } = await r.json() as { will: 'delete' | 'archive'; ahead: number };
    const coming = ahead ? ` Their ${ahead === 1 ? 'treatment' : `${ahead} treatments`} from today on will be cancelled.` : '';
    const ask = will === 'delete' ? `Delete ${d.name} for good?\n\nNothing is recorded for them yet, so nothing is kept.` : `Remove ${d.name}?\n\nTheir treatments and summaries are kept. They leave every list, the day and the sheets; search finds them to restore.${coming}`;
    if (!(await confirmSheet(ask, will === 'delete' ? 'Delete' : 'Remove'))) return;
    if (!(await post()).ok) { toast.error('Could not remove. Try again.'); return; }
    toast.success(will === 'delete' ? `${d.name} deleted` : `${d.name} removed; search finds them`);
    onRemoved(d.id);
  };
  const restore = async () => {
    if (!d) return;
    if (!(await fetch(`${API_BASE}/patients/${d.id}/restore`, { method: 'POST' })).ok) { toast.error('Could not restore. Try again.'); return; }
    toast.success(`${d.name} restored`);
    onRemoved(d.id, true);
  };
  const link = useShareLink();
  const [plan, setPlan] = useState<string | null>(null);
  const [limitsOpen, setLimitsOpen] = useState(false);
  const [intake, setIntake] = useState<{ vitals: string; concerns: string; tests: string } | null>(null);
  const saveIntake = async () => {
    if (!d?.stay || !intake) return;
    const body = { vitals: intake.vitals.trim() || null, concerns: intake.concerns.trim() || null, tests: intake.tests.trim() || null };
    const res = await fetch(`${API_BASE}/patients/${d.id}/stays/${d.stay.id}/arrival`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (res.ok) { setD({ ...d, stay: { ...d.stay, ...body } }); setIntake(null); } else toast.error(await saveError(res));
  };
  const summary = async () => {
    if (!d?.stay) return;
    const res = await fetch(`${API_BASE}/patients/${d.id}/stays/${d.stay.id}/discharge-pdf`);
    if (!res.ok) { toast.error(inWords("The discharge summary could not be made.")); return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await res.blob());
    a.download = inWords(`${d.name} - discharge summary.pdf`);
    a.click();
  };
  const [discharge, setDischarge] = useState<DischargeView | null>(null);
  const [doctors, setDoctors] = useState<{ id: string; name: string }[]>([]);
  const openDischarge = async () => {
    if (!d?.stay) return;
    const [view, team] = await Promise.all([
      fetchJsonWithTimeout<DischargeView>(`${API_BASE}/patients/${d.id}/stays/${d.stay.id}/discharge`).catch(() => null),
      fetchJsonWithTimeout<{ id: string; name: string; role?: string }[]>(`${API_BASE}/staff`).catch(() => []),
    ]);
    setDoctors(team.filter((x) => x.role === "doctor"));
    setDischarge(view);
  };
  const saveDischarge = async (body: Record<string, unknown>) => {
    const res = await fetch(`${API_BASE}/patients/${d!.id}/stays/${d!.stay!.id}/discharge`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) { toast.error(inWords("The discharge summary was not saved.")); return null; }
    toast.success("Saved");
    load();
    return (await res.json()) as DischargeView;
  };
  const savePlan = async () => {
    if (!d || plan === null) return;
    const res = await fetch(`${API_BASE}/patients/${d.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doctor_plan: plan.trim() || null }) });
    if (res.ok) { setD({ ...d, doctor_plan: plan.trim() || null }); setPlan(null); }
  };
  const setTheirs = async (staffId: string | null) => {
    if (!d) return;
    const res = await fetch(`${API_BASE}/patients/${d.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ preferred_staff_id: staffId }) });
    if (res.ok) setD({ ...d, preferred_staff_id: staffId }); else toast.error(await saveError(res));
  };
  const load = () => { if (id) fetchJsonWithTimeout<ResidentDay>(`${API_BASE}/patients/${id}/day?date=${today}`).then(setD).catch(() => setD(null)); };
  useEffect(() => {
    setD(null); setPlan(null); setIntake(null); setChecklist(false);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, today]);
  const [checklist, setChecklist] = useState(false);
  const [week, setWeek] = useState(false);
  const [formC, setFormC] = useState(false);
  const [paper, setPaper] = useState(false);
  // The plan made from it: the planner shows the photo and fills what could be read.
  const [planPaper, setPlanPaper] = useState<Paper | null>(null);
  // The passport photo (#510): from the camera or the phone's pictures, shrunk before it leaves.
  const [photoOpen, setPhotoOpen] = useState(false);
  const keepPhoto = async (file: File) => {
    if (!d) return;
    try {
      const image = await shrinkPhoto(file);
      const res = await fetch(`${API_BASE}/patients/${d.id}/passport-photo`, { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: image });
      if (!res.ok) throw new Error();
      toast.success("Photo kept"); load();
    } catch { toast.error("The photo could not be kept. Try again."); }
  };
  const dropPhoto = async () => {
    if (!d) return;
    const res = await fetch(`${API_BASE}/patients/${d.id}/passport-photo`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) { toast.error(res ? await saveError(res, "The photo could not be removed.") : "The photo could not be removed."); return; }
    setPhotoOpen(false); load();
  };
  // Their own face (#1429). Removed, it is still in hand for Undo.
  const [faceOpen, setFaceOpen] = useState(false);
  // Undo may be tapped with another patient's card open: only this one's is read again.
  const showing = useRef(id); showing.current = id;
  const putFace = async (patient: string, image: Blob) => {
    const res = await fetch(`${API_BASE}/patients/${patient}/face-photo`, { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: image }).catch(() => null);
    if (!res?.ok) { toast.error("The photo could not be kept. Try again."); return; }
    toast.success("Photo kept"); if (showing.current === patient) load();
  };
  const keepFace = async (file: File) => {
    if (!d) return;
    const image = await squarePhoto(file).catch(() => null);
    if (image) await putFace(d.id, image); else toast.error("That picture could not be opened. Try another.");
  };
  const dropFace = async () => {
    if (!d) return;
    const patient = d.id, url = `${API_BASE}/patients/${patient}/face-photo`;
    const was = await fetch(url).then((r) => (r.ok ? r.blob() : null)).catch(() => null);
    // Without the picture in hand there is no Undo, so it is not removed.
    const res = was && await fetch(url, { method: "DELETE" }).catch(() => null);
    if (!was || !res?.ok) { toast.error("The photo could not be removed. Try again."); return; }
    setFaceOpen(false); load();
    toast.success("Photo removed", { action: { label: "Undo", onClick: () => void putFace(patient, was) } });
  };
  const [followUp, setFollowUp] = useState(false);
  useEffect(() => { if (startOn === 'followup' && d?.id === id && d?.follow_up) { setFollowUp(true); onStarted?.(); } }, [startOn, d?.id, d?.follow_up?.stay_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const markFollowUp = async (done: boolean) => {
    const res = await fetch(`${API_BASE}/patients/${d!.id}/stays/${d!.follow_up!.stay_id}/follow-up`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ done }) });
    if (!res.ok) { toast.error(await saveError(res)); return; }
    setFollowUp(false); load();
  };
  const copy = async (label: string, value: string) => {
    try { await navigator.clipboard.writeText(value); toast.success(`${label} copied`); } catch { toast.error("Could not copy. Press and hold the text instead."); }
  };
  const fileFormC = async (filed: boolean) => {
    const res = await fetch(`${API_BASE}/patients/${d!.id}/stays/${up!.id}/form-c`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ filed }) });
    if (!res.ok) { toast.error(await saveError(res)); return; }
    setFormC(false); load();
  };
  // The week after the review: today's if the doctor saw them today, else the coming one, else (none booked yet, #523) today; next week repeats the week up to it and books the review.
  // From "Next week not planned" (#805) the week is the past review's, which the rule found unbooked.
  const [fromReview, setFromReview] = useState(false);
  useEffect(() => { if (startOn === 'week' && d?.id === id && d.last_consultation) { setFromReview(true); setWeek(true); onStarted?.(); } }, [startOn, d?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // No doctor, no review to wait for: the next week is planned from today.
  const noDoctor = d?.doctor_sees_guests === false;
  const noTreatments = d?.own_treatments === false;
  // Before they arrive, from the day before, so the first day planned is the day they come.
  const eve = d?.coming && new Date(Date.parse(d.coming.start_date.slice(0, 10)) - 86400000).toISOString().slice(0, 10);
  const weekFrom = noDoctor ? (eve && eve > today ? eve : today) : d ? (fromReview && d.last_consultation ? d.last_consultation.date.slice(0, 10) : d.last_consultation?.date.slice(0, 10) === today ? today : (d.next_consultation || d.last_consultation)?.date.slice(0, 10) ?? today) : undefined;
  const startIntake = (x: ResidentDay) => ({ vitals: x.stay!.vitals || '', concerns: x.stay!.concerns || '', tests: x.stay!.tests || '' });
  const visit = (v: Visit, withTime: boolean) => `${dayText(v.date)}${withTime ? ` ${v.start_time}` : ''}${v.doctor ? ` · ${v.doctor}` : ''}`;
  // On the last day the discharge comes first and nothing more is booked (#406).
  const leavingToday = !!d?.stay && d.stay.day === d.stay.days;
  // The summary is written in the last days; before them it is a line under Records, not a bar at the top.
  // A stay of three days or fewer starts with its arrival, and turns to leaving on the last day.
  const leavingSoon = !!d?.stay && d.stay.days - d.stay.day < (d.stay.day > 3 ? 3 : 1);
  const bar = d?.stay?.discharge ? <div className="mt-3"><ChecklistBar label={inWords("Discharge summary")} done={d.stay.discharge.done} total={d.stay.discharge.total} onClick={() => setChecklist(true)} /></div> : null;
  // Story s18 (#422): what a new patient needs, on the arrival days, each step opening its own line.
  const up = d?.stay ?? d?.coming ?? null;
  const arriving = !!up && (up.day <= 3 || (!noDoctor && !up.vitals));
  const steps = d && up && arriving ? ([
    ...(noDoctor ? [] : [['Consultation', !!(d.last_consultation || d.next_consultation), d.next_consultation ? visit(d.next_consultation, true) : d.last_consultation ? `Seen ${visit(d.last_consultation, false)}` : undefined, () => book({ id: d.id, name: d.name, consult: true })]]),
    ['Diet', !!d.plan_name, d.plan_name || undefined, () => changeMeals(d)],
    ['Package', !!up.package, up.package ? `${up.package.days} days` : undefined, () => changePackage(d)],
    ...(up.on_site !== false ? [['Guest room', !!up.accommodation, up.accommodation?.room?.name ?? up.accommodation?.name, () => changeHouse(d)]] : []),
    ...(d.form_c ? [['Form C', !!d.form_c.filed, d.form_c.filed ? `Filed ${dayText(d.form_c.filed)}` : undefined, () => setFormC(true)]] : []),
  ] as [string, boolean, string | undefined, () => void][]) : null;
  const [arrival, setArrival] = useState(false);
  // How soon, said as the admin would ("tomorrow", "in 4 days"), with the date beside it.
  const soon = (iso: string) => { const n = Math.round((Date.parse(iso.slice(0, 10)) - Date.parse(today)) / DAY_MS); return n === 1 ? `tomorrow, ${stayDay(iso)}` : n > 1 && n < 7 ? `in ${n} days, ${stayDay(iso)}` : stayDay(iso); };
  const nights = up ? Math.round((Date.parse(up.end_date) - Date.parse(up.start_date)) / DAY_MS) : 0;
  return (
    <>
    <BottomSheet open={!!id} onOpenChange={(o) => { if (!o) onClose(); }} title={d?.name || inWords('Patient')}>
      {d ? (
        <div className="-mt-2">
          <div className="flex items-center gap-3"><Face id={d.id} name={d.name} kept={d.face_photo} onOpen={() => setFaceOpen(true)} />
          <div className="min-w-0 text-sm text-muted-foreground">
            {d.stay ? `${d.stay.on_site === false ? inWords('Day patient ·') : 'Staying'} ${stayRange(d.stay)}${d.stay.days > 1 ? ` · day ${d.stay.day} of ${d.stay.days}` : ''}${d.stay.accommodation?.room ? ` · ${d.stay.accommodation.room.name}` : ''}` : d.coming ? `Arrives ${soon(d.coming.start_date)} · leaves ${stayDay(d.coming.end_date)}` : d.last_stay ? `Stayed until ${stayDay(d.last_stay.end_date)}` : 'Not staying today'}
          </div></div>
          {leavingSoon ? bar : null}
          {steps && !leavingSoon ? <div className="mt-3"><ChecklistBar label="Arrival" done={steps.filter((x) => x[1]).length} total={steps.length} missing={steps.filter((x) => !x[1]).map((x) => x[0])} onClick={() => setArrival(true)} /></div> : null}
          {/* The stay's dates and the diet first, above the days (decisions 2026-10-28-card-dates-first, 2026-10-27-card-diet-up): changing either needs no scroll. */}
          <div className="mt-3"><ListGroup>{up ? <ChangeLine label="Dates" value={stayRange(up)} onClick={() => changeStay(d)} /> : <ChangeLine label={d.last_stay ? 'New stay' : 'Stay'} value={d.last_stay?.package ? `From today · ${d.last_stay.package.name}` : 'Not staying · add a stay'} faint={!d.last_stay} onClick={() => changeStay(d)} />}
            <ChangeLine label="Diet" value={d.plan_name ? (d.diet_next ? `${d.plan_name}, then ${d.diet_next.name} from ${dayText(d.diet_next.from)}` : d.plan_name) : "Not decided yet"} faint={!d.plan_name} onClick={() => changeMeals(d)} /></ListGroup></div>
          {/* Today first, then the coming days, so the week reads in order (#801). Not here (yet, or any more) there is no day to rest: the group is only for a guest who is staying or has something booked (#514). */}
          {(d.stay && !noTreatments) || d.treatments.length ? (
            <ListGroup title="Treatments today">
              {d.treatments.length ? d.treatments.map((t) => (
                <Row key={t.id} onClick={() => openTreatment(t)} title={<>{t.start_time} · {t.status === 'no_show' ? <s>{t.therapy_name}</s> : t.therapy_name}</>}
                  facts={t.staff_names.length ? `with ${t.staff_names.join(' & ')}` : inWords('No therapist yet')} trailing={t.room_name || undefined} />
              )) : <Empty text={d.rest.some((r) => r.date === today) ? "No treatments today." : d.stay?.day === 1 ? "Arrives today: nothing booked yet." : "Rest day: nothing booked today."} />}
            </ListGroup>
          ) : null}
          {d.stay && !noTreatments ? <RestDay patientId={d.id} name={d.name} today={today} until={d.stay.end_date} rest={d.rest} onChanged={load} /> : null}
          {/* Story 14 (#353): the week and the doctor come first; the change lines follow, then the arrival notes. */}
          {/* Story 14 (#350): the week the doctor planned. A day with nothing booked before the next review needs booking; after it, planning waits for the review. */}
          {/* Before arrival the week starts on the arrival day, so none of it is today (#1068). */}
          {d.week.length > (d.stay ? 1 : 0) && (!noTreatments || d.week.some((w) => w.treatments.length)) ? (() => {
            const review = d.next_consultation?.date;
            const days = d.week.slice(d.stay ? 1 : 0);
            // Empty days after the review are one row: planning them is the review's job.
            const rested = (date: string) => d.rest.some((r) => r.date === date);
            const isLater = (w: typeof days[number]) => !rested(w.date) && !!review && w.date > review && !w.treatments.length && w.date !== d.stay?.end_date;
            // Each run of them folds where it falls, so the days still read in order once some are booked (#370).
            const rows: (typeof days | typeof days[number])[] = [];
            for (const w of days) {
              const last = rows[rows.length - 1];
              if (!isLater(w)) rows.push(w);
              else if (Array.isArray(last)) last.push(w);
              else rows.push([w]);
            }
            return (<>
              <ListGroup title={d.stay ? "Next days" : "First days"}>
                {rows.map((w) => Array.isArray(w) ? (
                  <Row key={w[0].date} title={w.length === 1 ? dayText(w[0].date) : `${dayText(w[0].date)} to ${dayText(w[w.length - 1].date)}`}
                    facts="Not planned yet: usually after the review" onClick={() => book({ id: d.id, name: d.name, date: w[0].date })} />
                ) : (() => {
                  const leaving = w.date === d.stay?.end_date;
                  const empty = !w.treatments.length;
                  return (
                    <Row key={w.date} title={dayText(w.date)} onClick={() => book({ id: d.id, name: d.name, date: w.date })}
                      facts={[...(rested(w.date) ? ['No treatments'] : empty && leaving ? ['Leaving day'] : []), ...w.treatments.map((t) => `${t.start_time} ${t.therapy_name}`)].join(' · ') || undefined}
                      flag={empty && !noTreatments && !leaving && !rested(w.date) ? 'Nothing booked' : undefined}
                      trailing={w.date === d.coming?.start_date ? 'Arrives' : w.date === review ? 'Review' : undefined} />
                  );
                })())}
              </ListGroup>
              {/* Story 14 (#354): after the review, next week is this week again; one sheet, Book all. */}
              {/* The admin may plan before the doctor has seen them, so it stays; it is not the card's main action. */}
              {weekFrom && !noTreatments ? <Btn className="mt-3" onClick={() => setWeek(true)}>Plan next week</Btn> : null}
            </>);
          })() : null}
          {/* What the plan promised against what was given, so nobody leaves short. One owed opens the booking. */}
          {d.given.length ? (
            <div className="mt-3"><ListGroup>
              <TextRow label="Given so far" onClick={d.given.some((g) => g.owed) && !leavingToday ? () => book({ id: d.id, name: d.name, therapy: d.given.find((g) => g.owed)?.therapy, ...(d.coming ? { date: d.coming.start_date } : {}) }) : undefined}>
                {d.given.map((g) => <span key={g.therapy} className="block">{`${g.therapy} ${g.given} of ${g.promised}`}{g.booked ? `, ${g.booked} booked` : ''}{g.owed ? <span className="font-semibold text-notice">, {g.owed} not booked</span> : null}</span>)}
              </TextRow>
            </ListGroup></div>
          ) : null}
          <ListGroup title={noDoctor ? "Notes" : "Doctor"}>
            {noDoctor || (d.coming && !d.last_consultation) ? null : d.last_consultation?.note ? <TextRow label={`Last seen · ${visit(d.last_consultation, false)}`}>{d.last_consultation.note}</TextRow>
              : <ChangeLine label="Last seen" value={d.last_consultation ? visit(d.last_consultation, false) : 'Not seen yet'} faint={!d.last_consultation} />}
            {noDoctor || (d.coming && d.next_consultation && d.week.some((w) => w.date === d.next_consultation!.date.slice(0, 10))) ? null : <ChangeLine label="Next" value={d.next_consultation ? visit(d.next_consultation, true) : leavingToday ? 'None · leaving today' : 'None booked · book one'} faint={!d.next_consultation} onClick={d.next_consultation || leavingToday ? undefined : () => book({ id: d.id, name: d.name, consult: true })} />}
            {d.feedback ? <TextRow label="Their stay">{`${({ good: "Very good", fine: "Fine", poor: "Not good" } as Record<string, string>)[d.feedback.rating] ?? d.feedback.rating}${d.feedback.note ? `: “${d.feedback.note}”` : ""}`}</TextRow> : null}
            {d.readings.length ? <TextRow label="Readings">{d.readings.map((r) => `${r.text} · ${dayText(r.date)}`).join("  ·  ")}</TextRow> : null}
            <TextRow label="Plan" faint={!d.doctor_plan} onClick={() => setPlan(d.doctor_plan || '')}>{d.doctor_plan || 'No plan written yet'}</TextRow>
            {up && d.prescriptions !== undefined && (!noDoctor || d.prescriptions) ? <ChangeLine label="Prescription" value={d.prescriptions ? `${d.prescriptions} ${d.prescriptions === 1 ? "page" : "pages"} kept` : "Add prescription"} faint={!d.prescriptions} onClick={() => setPaper(true)} /> : null}
            <TextRow label="Not for them" faint={!limitsText(d.treatment_limits)} onClick={() => setLimitsOpen(true)}>{limitsText(d.treatment_limits) || 'Nothing ruled out'}</TextRow>
          </ListGroup>
          {/* Story 4: everything a patient may have is a row with an arrow, filled when it is decided; nothing is forced. Grouped by what the admin does with it: the stay they sell and plan, then the records they keep. */}
          <ListGroup title="Stay">
            {up ? <ChangeLine label="Package" value={up.package ? `${up.package.days} days · ${money(up.package.price)}${up.package.days !== up.days ? ` · stay is ${up.days} days` : ''}` : "Not decided yet"} faint={!up.package} onClick={() => changePackage(d)} /> : null}
            {up && up.on_site !== false ? <ChangeLine label="Accommodation" value={up.accommodation ? `${up.accommodation.name}${up.accommodation.room ? ` · ${up.accommodation.room.name}` : ""} · ${nights} nights · ${money(nights * up.accommodation.price_per_day)}` : "Not decided yet"} faint={!up.accommodation} onClick={() => changeHouse(d)} /> : null}
            <ChangeLine label={inWords("Preferred therapist")} value={therapists.find((s) => s.id === d.preferred_staff_id)?.name || "No preference"} faint={!d.preferred_staff_id}
              select={<LineSelect label={inWords("Preferred therapist")} value={d.preferred_staff_id || ""} onChange={(v) => void setTheirs(v || null)} free={[{ id: "", name: "No preference" }, ...therapists]} />} />
            {!d.preferred_staff_id && d.suggested_staff_id && therapists.some((s) => s.id === d.suggested_staff_id) ? (
              <Btn kind="quiet" inline className="mx-1 my-1" onClick={() => void setTheirs(d.suggested_staff_id!)}>{inWords(`Make ${therapists.find((s) => s.id === d.suggested_staff_id)!.name} their preferred therapist`)}</Btn>
            ) : null}
          </ListGroup>
          {/* Arrival (#219): the first days, until the intake is written. Then the plan follows from the consultation. */}
          {/* No doctor, no vitals or tests to ask for; what is already written stays in sight. */}
          {d.stay && (noDoctor ? d.stay.vitals || d.stay.concerns || d.stay.tests : d.stay.day <= 3 || !d.stay.vitals) ? (
            <ListGroup title="Arrival notes">
              <TextRow label="Vitals and what they came about" faint={!d.stay.vitals && !d.stay.concerns} onClick={() => setIntake(startIntake(d))}>{d.stay.vitals || d.stay.concerns ? [d.stay.vitals, d.stay.concerns].filter(Boolean).join(' · ') : 'Not written yet'}</TextRow>
              <TextRow label="External tests" faint={!d.stay.tests} onClick={() => setIntake(startIntake(d))}>{d.stay.tests || 'None recorded'}</TextRow>
            </ListGroup>
          ) : null}
          <ListGroup title="Records">
            {/* Story 8: what the summary still lacks. It informs and never blocks; in the last days it is the bar at the top. */}
            {d.stay?.discharge && !leavingSoon ? <ChangeLine label={inWords("Discharge summary")} value={`${d.stay.discharge.done} of ${d.stay.discharge.total} ready`} faint onClick={() => setChecklist(true)} /> : null}
            {d.follow_up ? <ChangeLine label="Follow-up" value={d.follow_up.done ? `Done ${dayText(d.follow_up.done)}` : `Due ${dayText(d.follow_up.due)}`} onClick={() => setFollowUp(true)} /> : null}
            {d.form_c ? <ChangeLine label="Form C" value={d.form_c.filed ? `Filed ${dayText(d.form_c.filed)}` : `${d.form_c.due < today ? 'Overdue since' : 'Due by'} ${dayText(d.form_c.due)}${d.form_c.fields.some(([, v]) => !v) ? ` · ${d.form_c.fields.filter(([, v]) => !v).length} missing` : ''}`} onClick={() => setFormC(true)} /> : null}
            <ChangeLine label="Details" value={detailsHint(d.id)} faint onClick={() => details(d.id)} />
            <ChangeLine label="Passport photo" value={d.passport_photo ? `Kept ${dayText(d.passport_photo)}` : "Add a photo"} faint={!d.passport_photo} onClick={() => setPhotoOpen(true)} />
            {/* Before they come the link is how they fill in their own details (#489); once here it is their day. */}
            <ChangeLine label="Private link" value={d.coming ? "Send for their details" : "Share their day"} onClick={() => link.share('patients', d.id, d.name)} />
          </ListGroup>
          {d.stay ? <div className="mt-3">{out(d.id)}</div> : null}
          {d.archived ? <Btn className="mt-6" onClick={restore}>Restore {d.name}</Btn> : <Btn kind="destructive" className="mt-6" onClick={remove}>Remove {d.name}</Btn>}
        </div>
      ) : <div className="py-6 text-center text-muted-foreground"><Loading rows={4} /></div>}
      <BottomSheet open={intake !== null} onOpenChange={(o) => { if (!o) setIntake(null); }} title={`Arrival · ${d?.name.split(' ')[0] ?? ''}`} note="Written once, from the first days. Nothing here is required."
        foot={<Foot label="Save arrival notes" save={saveIntake} />}>
        {intake ? (<>
          <Text label="Vitals (optional)" placeholder="What was measured: BP, pulse, weight" value={intake.vitals} onChange={(e) => setIntake({ ...intake, vitals: e.target.value })} />
          <Area label="What they came about (optional)" rows={3} value={intake.concerns} onChange={(e) => setIntake({ ...intake, concerns: e.target.value })} />
          <Text label="External tests (optional)" placeholder="Blood sugar, thyroid" value={intake.tests} onChange={(e) => setIntake({ ...intake, tests: e.target.value })} />
        </>) : null}
      </BottomSheet>
      {d ? <LimitsSheet open={limitsOpen} patient={d} limits={d.treatment_limits} from={today} onClose={() => setLimitsOpen(false)} onSaved={(l) => setD({ ...d, treatment_limits: l })} /> : null}
      <BottomSheet open={plan !== null} onOpenChange={(o) => { if (!o) setPlan(null); }} title={`Doctor's plan · ${d?.name.split(' ')[0] ?? ''}`} note={inWords("Printed on their discharge summary.")}
        foot={<Foot label="Save the plan" save={savePlan} />}>
        {plan !== null ? <Area label="Plan (optional)" rows={6} value={plan} onChange={(e) => setPlan(e.target.value)} /> : null}
      </BottomSheet>
      {/* The follow-up after discharge (#487): a prepared WhatsApp, then mark it done. */}
      <BottomSheet open={followUp && !!d?.follow_up} onOpenChange={setFollowUp} title={`Follow-up · ${d?.name ?? ''}`}
        note={d?.follow_up?.done ? `Done ${dayText(d.follow_up.done)}.` : `The doctor asked to hear from them on ${d?.follow_up ? dayText(d.follow_up.due) : ''}.`}
        foot={d?.follow_up?.done ? <Btn onClick={() => markFollowUp(false)}>Not done yet</Btn> : <Btn kind="primary" onClick={() => markFollowUp(true)}>Mark follow-up done</Btn>}>
        {d?.follow_up ? <LinkBtn href={waHref(d.follow_up.phone, `Namaste ${d.name.split(' ')[0]}, this is ${d.follow_up.centre || 'the centre'}. The doctor asked us to see how you are since your stay. How are you feeling?`)}>Send on WhatsApp to {d.name.split(' ')[0]}</LinkBtn> : null}
      </BottomSheet>
      {/* Form C (#415): tap a line to copy it into indianfrro.gov.in, then mark it filed. */}
      <BottomSheet open={formC && !!d?.form_c} onOpenChange={setFormC} title={`Form C · ${d?.name ?? ''}`} help="s9-form-c"
        note={d?.form_c?.filed ? `Filed ${dayText(d.form_c.filed)}.` : `Due by ${d?.form_c ? dayText(d.form_c.due) : ''}, a day after arriving. Tap a line to copy it into indianfrro.gov.in.`}
        foot={d?.form_c?.filed ? <Btn onClick={() => fileFormC(false)}>Not filed yet</Btn> : <Btn kind="primary" onClick={() => fileFormC(true)}>Mark Form C filed</Btn>}>
        {d?.passport_photo ? <PhotoImg id={d.id} kept={d.passport_photo} small onOpen={() => setPhotoOpen(true)} /> : null}
        <ListGroup>
          {d?.form_c?.fields.map(([label, value]) => value
            ? <Row key={label} title={label} facts={/^\d{4}-\d{2}-\d{2}$/.test(value) ? dayYear(value) : value} trailing="Copy" onClick={() => copy(label, value.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1'))} />
            : <Row key={label} title={label} flag="Not recorded" onClick={() => details(d.id)} />)}
        </ListGroup>
      </BottomSheet>
      <BottomSheet open={photoOpen && !!d} onOpenChange={setPhotoOpen} title={`Passport photo · ${d?.name.split(' ')[0] ?? ''}`} note={inWords("Kept with the patient. Only you see it. On an Aadhaar card, cover the first eight digits before you take it.")}
        foot={<div className="grid gap-2"><PhotoChoice primary onPick={(f) => void keepPhoto(f)} />{d?.passport_photo ? <Btn kind="destructive" onClick={dropPhoto}>Remove it</Btn> : null}</div>}>
        {d?.passport_photo ? <PhotoImg id={d.id} kept={d.passport_photo} /> : null}
      </BottomSheet>
      {d && up ? <PrescriptionSheet open={paper} patient={d} stayId={up.id} onClose={() => setPaper(false)} onChanged={load} onPlan={(x) => { setPaper(false); setPlanPaper(x); setWeek(true); }} /> : null}
      <BottomSheet open={faceOpen && !!d} onOpenChange={setFaceOpen} title={`Photo · ${d?.name.split(' ')[0] ?? ''}`} note="So everyone at the desk greets the right person. It is never printed or on a private link."
        foot={<div className="grid gap-2"><PhotoChoice primary={!d?.face_photo} onPick={(f) => void keepFace(f)} />{d?.face_photo ? <Btn kind="destructive" onClick={dropFace}>Remove it</Btn> : null}</div>}>
        {d?.face_photo ? <Face large id={d.id} name={d.name} kept={d.face_photo} /> : null}
      </BottomSheet>
      <BottomSheet open={arrival && !!steps} onOpenChange={setArrival} title={`Arrival · ${d?.name.split(' ')[0] ?? ''}`} note={inWords("What a new patient needs. Nothing here blocks a booking.")}>
        <ListGroup>
          {steps?.map(([label, done, fact, open]) => <Row key={label} title={label} facts={done ? fact ?? 'Done' : undefined} flag={done ? undefined : 'Not done yet'} trailing={done ? '✓' : undefined} onClick={() => { setArrival(false); open(); }} />)}
        </ListGroup>
      </BottomSheet>
      {d && weekFrom ? <NextWeekSheet patient={week ? d : null} review={planPaper && d.last_consultation ? today : weekFrom} paper={planPaper} onClose={() => { setWeek(false); setPlanPaper(null); setFromReview(false); }} onBooked={load}
        firstDay={d.week.find((w) => !w.treatments.length && w.date !== d.stay?.end_date)?.date ?? today}
        bookDay={(date) => { setWeek(false); book({ id: d.id, name: d.name, date }); }} /> : null}
      {checklist && d ? <DischargeSheet patient={d} stay={d.stay} onClose={() => setChecklist(false)} print={summary}
        openField={(where) => { setChecklist(false); if (where === 'details') details(d.id); else openDischarge(); }} write={() => { setChecklist(false); openDischarge(); }} /> : null}
      <BottomSheet open={!!discharge} onOpenChange={(o) => { if (!o) setDischarge(null); }} title={inWords(`Discharge summary · ${d?.name ?? ''}`)}>
        {discharge ? <DischargeForm view={discharge} admin doctors={doctors} onSave={saveDischarge} onPdf={summary} /> : null}
      </BottomSheet>
    </BottomSheet>
      {link.sheet}
    </>
  );
}

/** The Patients screen: the Add and Details dialogs and the tab, held by the dashboard so they last as long as it does. */
export function usePatientsScreen({ patients, setPatients, staff, therapyNameById, timezone, startDay, openTreatment, book, searchEverything, openCatalogue, openRules, needs, out, away }: {
  /** The patient's days with no treatments (#671), drawn on their card. */
  out: (id: string) => React.ReactNode;
  /** "Not available until …" on a guest's row (#695). */
  away: (id: string) => string | undefined;
  /** The patient items the rules raise today: the "Need you" chip and the flags on rows. */
  needs: AttentionItem[];
  patients: PatientRow[]; setPatients: React.Dispatch<React.SetStateAction<PatientRow[]>>; staff: UiStaff[];
  therapyNameById: Record<string, string>; timezone: string;
  /** The day a plan starts on: today, or tomorrow after closing (#586). */
  startDay: string;
  /** A treatment on the resident card opens the treatment card, on its day. */
  openTreatment: (a: CardAppt) => void;
  /** A booking, for the patient on a card when there is one. */
  book: (p?: { id: string; name: string; consult?: boolean; therapy?: string; date?: string }) => void;
  /** "Search everything": the same words, over treatments. */
  searchEverything: (q: string) => void;
  /** "Edit the list" on a package or accommodation picker opens that list in Settings. */
  openCatalogue: (which: 'packages' | 'accommodation') => void;
  /** The gear on the head: the rules for what Patients raises (#288). */
  openRules: () => void;
}) {
  const ADMIN_TZ = timezone;
  const [showAddPatient, setShowAddPatient] = useState(false);
  const [fromSheet, setFromSheet] = useState(false);
  const [newPatient, setNewPatient] = useState(blankNew);
  // What is typed stays until Add or Discard (#1425): a stray tap, Back or Close only puts the sheet away.
  // Someone else started meanwhile (from a booking) never mixes with them: the first one waits here.
  const [waiting, setWaiting] = useState<NewPatient[]>([]);
  // The passport being read belongs to the patient on the sheet now: started over, its answer is nobody's.
  const reading = useRef<object | null>(null);
  const [passportSays, setPassportSays] = useState<'' | 'reading' | 'read' | 'unread'>('');
  const stopReading = () => { reading.current = null; setPassportSays(''); };
  const doneWithNew = () => { stopReading(); setNewPatient(waiting[waiting.length - 1] ?? blankNew()); setWaiting(waiting.slice(0, -1)); setGuestRoom(''); setConsult(0); setInline(null); };
  // Started from the booking sheet (#330): the name is filled in, no consultation is pre-booked, and the person goes back to the booking.
  const [inline, setInline] = useState<((p: { id: string; name: string }) => void) | null>(null);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  // Opening Add fills in the likely stay: arriving today, a fortnight.
  useEffect(() => {
    if (!showAddPatient) return;
    setNewPatient((p) => ({ ...p, arriving: p.arriving || today, leaving: p.leaving || addDays(today, 13) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showAddPatient]);
  const [groupNames, setGroupNames] = useState<string[]>([]);
  useEffect(() => { if (showAddPatient) void fetchGroups().then((g) => setGroupNames(g.map((x) => x.name))); }, [showAddPatient]);
  // Their guest room (#456): the first free for every night, cheapest type first, unless the admin chose one still free.
  const [freeRooms, setFreeRooms] = useState<GuestRoomNight[]>([]);
  const [guestRoom, setGuestRoom] = useState("");
  useEffect(() => {
    if (!showAddPatient || !newPatient.arriving || newPatient.leaving < newPatient.arriving) return;
    fetchJsonWithTimeout<GuestRoomNight[]>(`${API_BASE}/guest-rooms/free?from=${newPatient.arriving}&to=${newPatient.leaving}`).then((r) => {
      const list = Array.isArray(r) ? r : [];
      setFreeRooms(list);
      setGuestRoom((was) => (list.some((x) => x.id === was && x.free) ? was : list.find((x) => x.free)?.id ?? ""));
    });
  }, [showAddPatient, newPatient.arriving, newPatient.leaving]);
  // The consultation they are pre-booked into: the next free doctor time from the day they arrive (story 4).
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [consult, setConsult] = useState<number | 'later'>(0);
  const [why, setWhy] = useState('');
  const [changing, setChanging] = useState(false);
  useEffect(() => {
    if (!showAddPatient || !newPatient.arriving) return;
    setConsult((c) => (c === 'later' ? c : 0)); setChanging(false);
    fetchJsonWithTimeout<{ slots: Slot[]; why?: string; off?: boolean }>(`${API_BASE}/consultations/next?date=${newPatient.arriving}${newPatient.arriving === today ? `&now=${clock(timezone)}` : ''}`)
      .then((r) => { setSlots(r.off ? null : (r.slots || []).filter((x) => x.date <= newPatient.leaving)); setWhy(r.why || ''); }).catch(() => setSlots([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showAddPatient, newPatient.arriving]);
  const toRow = (c: any): PatientRow => ({
    id: c.id, name: c.name, phone: c.phone || '', email: c.email || '',
    gender: c.gender === 'male' ? 'Male' : c.gender === 'female' ? 'Female' : 'Other',
    dob: c.date_of_birth?.slice(0, 10) || '', emergencyContact: c.emergency_contact || '', emergencyPhone: c.emergency_phone || '', address: c.address || '', country: c.country || '', idNumber: c.id_number || '', passportUntil: c.passport_valid_until || '', registrationNumber: c.registration_number || '', medicalNotes: c.medical_notes || '',
    actualStart: c.Stays?.[0]?.start_date || '', actualEnd: c.Stays?.[0]?.end_date || '',
  });
  const fillFromPassport = async (file: File) => {
    const mine = reading.current = {};
    setPassportSays('reading');
    try {
      const got = await readPassport(file);
      if (reading.current !== mine) return;
      setPassportSays(got ? 'read' : 'unread');
      if (!got) return;
      const { passport: r, photo } = got;
      setNewPatient((n) => ({ ...n, name: r.name.slice(0, 80) || n.name, gender: r.gender === 'female' ? 'Female' : r.gender === 'male' ? 'Male' : n.gender, idNumber: r.number, dob: r.date_of_birth, passportUntil: r.valid_until, country: r.country ?? n.country, photo }));
    } catch (e) {
      if (reading.current !== mine) return;
      setPassportSays('unread');
      if (e instanceof Error && e.name === 'Error' && e.message) toast.error(e.message);
    }
  };
  // Two people may share a name, so it is said, never refused (#1418).
  const sameName = (n: string) => n.trim().replace(/\s+/g, ' ').toLowerCase();
  const namesake = newPatient.name.trim() ? patients.find((x) => sameName(x.name) === sameName(newPatient.name)) : undefined;
  const saveNewPatient = async () => {
    const n = newPatient;
    // A companion is not booked one, so the message must not say so either.
    const visit = inline || consult === 'later' || (n.onSite && n.companion) ? null : slots?.[consult];
    const blank = (v: string) => v.trim() || undefined;
    const res = await fetch(`${API_BASE}/patients`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: n.name.trim(), gender: n.gender.toLowerCase(), on_site: n.onSite, companion: n.onSite && n.companion, group_name: n.group.trim() || undefined,
        phone: blank(n.phone), emergency_contact: blank(n.emergencyContact), emergency_phone: blank(n.emergencyPhone),
        address: blank(n.address), country: blank(n.country), id_number: blank(n.idNumber), date_of_birth: blank(n.dob), passport_valid_until: blank(n.passportUntil), registration_number: blank(n.registrationNumber), food_limits: blank(n.foodLimits),
        stay: { start_date: n.arriving, end_date: n.leaving }, guest_room_id: n.onSite && guestRoom ? guestRoom : undefined,
        consultation: visit ? { date: visit.date, start_time: visit.start_time, staff_id: visit.staff_id, room_id: visit.room_id } : undefined,
      }),
    });
    if (!res.ok) {
      const why = await res.json().catch(() => ({}));
      // Only a refused consultation is answered by another time; no signal is not.
      toast.error(why.reason === 'ROOM_TAKEN' || (why.message && res.status !== 409) ? why.message : why.message ? `${why.message} Choose another consultation time.` : inWords('Could not save the patient'), refusalHelp(why.reason));
      return;
    }
    const created = await res.json();
    if (n.photo && n.keepPhoto) {
      const kept = await fetch(`${API_BASE}/patients/${created.id}/passport-photo`, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: n.photo }).catch(() => null);
      if (!kept?.ok) toast.warning('The passport photo was not kept. Add it again from their card.');
    }
    setPatients((prev) => [...prev, toRow(created)]);
    // Undo takes the patient away again.
    // Their room is named, so a preset hut is never a surprise (#935).
    const room = freeRooms.find((x) => x.id === guestRoom);
    toast.success(`${created.name} added${room && n.onSite ? `, ${room.name}` : ''}${visit ? `, consultation ${dayText(visit.date)} ${visit.start_time}` : ''}`, {
      cancel: inline ? undefined : { label: 'Open card', onClick: () => setCardId(created.id) },
      action: { label: 'Undo', onClick: async () => {
        const r = await fetch(`${API_BASE}/patients/${created.id}`, { method: 'DELETE' });
        if (!r.ok) { toast.error('Could not undo: they have a record now. Open their card and tap Remove.'); return; }
        setPatients((prev) => prev.filter((x) => x.id !== created.id)); setCardId(null);
      } },
    });
    if (created.warning) toast.warning(created.warning);
    setShowAddPatient(false);
    doneWithNew();
    if (inline) { inline({ id: created.id, name: created.name }); return; }
    // They stay on the list: the next arrival is one tap on + away, and the card is one tap on the toast (#935).
  };

  // The card's stay (story 10): one sheet to extend, shorten or end it, which says what follows before the tap.
  const [stayFor, setStayFor] = useState<{ patient: { id: string; name: string }; target: StayTarget } | null>(null);
  const refreshStays = async (id: string) => {
    const stays = await fetchJsonWithTimeout<ApiStay[]>(`${API_BASE}/patients/${id}/stays`);
    setInfoStays(stays);
    const patch = { actualStart: stays[0]?.start_date || '', actualEnd: stays[0]?.end_date || '' };
    setPatients((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    setInfoPatient((prev) => (prev ? { ...prev, ...patch } : prev));
  };
  const [searchPatients, setSearchPatients] = useState("");
  const [infoPatient, setInfoPatient] = useState<PatientRow | null>(null);
  const [infoDraft, setInfoDraft] = useState<PatientRow | null>(null);
  // null while loading: an empty list would say "Not staying" and "No treatments" for a moment (#265 B2).
  const [infoAppointments, setInfoAppointments] = useState<ApiAppointment[] | null>(null);
  const [infoStays, setInfoStays] = useState<ApiStay[] | null>(null);
  const [allTx, setAllTx] = useState(false);
  const showPatientInfo = async (p: PatientRow) => {
    setInfoPatient(p);
    setInfoDraft({ ...p });
    setInfoAppointments(null);
    setInfoStays(null);
    setAllTx(false);
    try {
      const [appts, stays] = await Promise.all([
        fetchJsonWithTimeout<ApiAppointment[]>(`${API_BASE}/appointments?patient_id=${p.id}`),
        fetchJsonWithTimeout<ApiStay[]>(`${API_BASE}/patients/${p.id}/stays`),
      ]);
      setInfoAppointments(Array.isArray(appts) ? appts : []);
      setInfoStays(Array.isArray(stays) ? stays : []);
    } catch {
      setInfoAppointments([]);
      setInfoStays([]);
    }
  };

  // Put away with something typed, it is kept and one tap opens it again, as New patient does (#1425).
  const closeDetails = () => {
    const p = infoPatient, d = infoDraft;
    setInfoPatient(null);
    // The dates are the stays', not typed here.
    if (!p || !d || (Object.keys(d) as (keyof PatientRow)[]).every((k) => ['actualStart', 'actualEnd', 'stays'].includes(k) || (d[k] ?? '') === (p[k] ?? ''))) return;
    toast(`${p.name.split(' ')[0]}'s details are not saved yet`, { action: { label: 'Open', onClick: () => { void showPatientInfo(p); setInfoDraft(d); } } });
  };
  const saveDetails = async () => {
    if (!infoDraft) return;
    const d = infoDraft;
    const res = await fetch(`${API_BASE}/patients/${d.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...(API_TOKEN ? { 'x-api-key': API_TOKEN } : {}) }, body: JSON.stringify({
      name: d.name.trim() || undefined, phone: d.phone, email: d.email, emergency_contact: d.emergencyContact, emergency_phone: d.emergencyPhone,
      address: d.address, country: d.country, id_number: d.idNumber, passport_valid_until: d.passportUntil || null, visa_number: d.visaNumber || null, visa_valid_until: d.visaValidUntil || null, registration_number: d.registrationNumber, medical_notes: d.medicalNotes, date_of_birth: d.dob,
    }) });
    if (!res.ok) { toast.error('That was not saved. Try again.'); return; }
    setPatients((prev) => prev.map((x) => (x.id === d.id ? { ...x, ...d, name: d.name.trim() || x.name } : x)));
    toast.success('Saved');
    setInfoPatient(null);
    toCard();
  };
  const toLocalDisplayNoSeconds = (iso?: string) => {
    if (!iso) return '';
    const d = new Date(iso);
    return d.toLocaleString('en-IN', { timeZone: ADMIN_TZ, year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  };

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [cardId, setCardId] = useState<string | null>(null);
  const [startOn, setStartOn] = useState<'followup' | 'week' | null>(null);
  const [dietFor, setDietFor] = useState<{ id: string; name: string } | null>(null);
  const [dayMealsFor, setDayMealsFor] = useState<{ id: string; name: string } | null>(null);
  const [packFor, setPackFor] = useState<{ patient: { id: string; name: string }; stay: CardStay } | null>(null);
  const [houseFor, setHouseFor] = useState<{ patient: { id: string; name: string }; stay: CardStay } | null>(null);
  const [stayEnd, setStayEnd] = useState<string | null>(null);
  // A sheet opened from the card gives the card back when it closes, saved or not: the card re-reads on opening.
  const [back, setBack] = useState<string | null>(null);
  const toCard = () => { if (back) { setCardId(back); setBack(null); } };
  const backToCard = (close: () => void) => () => { close(); toCard(); };
  const tab = (
    <>
      <ResidentsList patients={patients} today={today} onOpen={setCardId} onAdd={() => setShowAddPatient(true)} q={query} onSearch={() => setSearching(true)} everything={searchEverything} openRules={openRules} needs={needs} away={away} onNeed={(i) => (i.action === 'diet' ? setDietFor({ id: i.patient_id!, name: i.who }) : i.action === 'week' ? (setStartOn('week'), setCardId(i.patient_id!)) : setCardId(i.patient_id!))} />
    </>
  );

  const dialogs = (
    <>
      {/* With the dialogs, not the Residents tab: a card opened from the day changes meals too. */}
      <DayDietDialog patient={dayMealsFor} day={startDay} onClose={backToCard(() => setDayMealsFor(null))} />
      <DietSheet patient={dietFor} today={today} onClose={backToCard(() => setDietFor(null))} onChanged={() => {}} onDayMeals={(p) => { setDietFor(null); setDayMealsFor(p); }} />
      <PackageSheet patient={packFor?.patient ?? null} stay={packFor?.stay ?? null} onClose={backToCard(() => setPackFor(null))} onSaved={() => {}}
        editList={() => { setPackFor(null); setBack(null); openCatalogue('packages'); }}
        matchStay={(end) => { const f = packFor!; setPackFor(null); setStayFor({ patient: f.patient, target: { id: f.stay.id, start: f.stay.start_date, end: f.stay.end_date, package: f.stay.package, accommodation: f.stay.accommodation } }); setStayEnd(end); }} />
      <AccommodationSheet patient={houseFor?.patient ?? null} stay={houseFor?.stay ?? null} today={today} onClose={backToCard(() => setHouseFor(null))} onSaved={() => {}}
        editList={() => { setHouseFor(null); setBack(null); openCatalogue('accommodation'); }} />
      <StaySheet patient={stayFor?.patient ?? null} target={stayFor ? { ...stayFor.target, end: stayEnd ?? stayFor.target.end } : null} today={today}
        now={clock(timezone)} onClose={backToCard(() => { setStayFor(null); setStayEnd(null); })} onSaved={() => { if (stayFor) void refreshStays(stayFor.patient.id); }} />
      <ResidentCard therapists={staff.filter((s) => s.role !== "doctor" && s.status === "Active").map((s) => ({ id: String(s.id), name: s.name }))} out={out} id={cardId} today={today} startOn={startOn} onStarted={() => setStartOn(null)} onClose={() => { setCardId(null); setStartOn(null); }}
        onRemoved={(pid, restored) => { setCardId(null); if (restored) void fetchJsonWithTimeout<object[]>(`${API_BASE}/patients`).then((all) => setPatients(all.map(toRow))); else setPatients((prev) => prev.filter((x) => String(x.id) !== pid)); }}
        openTreatment={(a) => { setCardId(null); openTreatment(a); }}
        changeMeals={(p) => { setBack(p.id); setCardId(null); setDietFor(p); }}
        changePackage={(p) => { const st = p.stay ?? p.coming; if (st) { setBack(p.id); setCardId(null); setPackFor({ patient: p, stay: st }); } }}
        changeHouse={(p) => { const st = p.stay ?? p.coming; if (st) { setBack(p.id); setCardId(null); setHouseFor({ patient: p, stay: st }); } }}
        changeStay={(d) => {
          setBack(d.id);
          setCardId(null);
          setStayFor({ patient: d, target: (d.stay ?? d.coming) ? { id: (d.stay ?? d.coming)!.id, start: (d.stay ?? d.coming)!.start_date, end: (d.stay ?? d.coming)!.end_date, package: (d.stay ?? d.coming)!.package, accommodation: (d.stay ?? d.coming)!.accommodation, leaving_time: (d.stay ?? d.coming)!.leaving_time, arriving_time: (d.stay ?? d.coming)!.arriving_time } : { id: null, start: today, end: addDays(today, (d.last_stay?.package?.days || 14) - 1), package: d.last_stay?.package ?? null, accommodation: null } });
        }}
        book={(p) => { setCardId(null); book(p); }}
        detailsHint={(id) => { const r = patients.find((x) => String(x.id) === id); return r?.phone || r?.emergencyContact ? [r.phone, r.emergencyContact].filter(Boolean).join(' · ') : 'Add phone, emergency contact…'; }}
        details={(id) => { const row = patients.find((x) => String(x.id) === id); setBack(row ? id : null); setCardId(null); if (row) showPatientInfo(row); }} />

      <ResidentsFromSheet open={fromSheet} onClose={() => setFromSheet(false)} onAdded={(created) => setPatients((prev) => [...prev, ...created.map((c) => toRow(c as Parameters<typeof toRow>[0]))])} onUndone={(ids) => setPatients((prev) => prev.filter((x) => !ids.includes(String(x.id))))} />
      <BottomSheet open={showAddPatient} onOpenChange={(open) => { setShowAddPatient(open); if (open) return; if (!typed(newPatient)) { doneWithNew(); return; } const to = inline; setInline(null); toast(`${newPatient.name.trim() || 'What you typed'} is kept, not added yet`, { action: { label: 'Open', onClick: () => { setInline(() => to); setShowAddPatient(true); } } }); }} title={inWords("New patient")} note="Only name and gender are needed. Everything else can wait."
        foot={<div className="grid gap-1"><Btn kind="primary" disabled={!newPatient.name.trim() || !newPatient.gender || newPatient.leaving < newPatient.arriving || !birthOk(newPatient.dob) || !birthOk(newPatient.passportUntil) || passportSays === 'reading'} onClick={saveNewPatient}>{passportSays === "reading" ? "Reading the passport…" : !newPatient.name.trim() ? "Type a name first" : newPatient.leaving < newPatient.arriving ? "Leaving is before arriving" : !newPatient.gender ? "Choose a gender first" : !birthOk(newPatient.dob) ? "Finish the date of birth first" : !birthOk(newPatient.passportUntil) ? "Finish the passport's date first" : inWords("Add patient")}</Btn>
          {typed(newPatient) ? <Btn kind="destructive" onClick={() => { doneWithNew(); setShowAddPatient(false); }}>Discard</Btn> : null}</div>}>
        {inline ? null : <Btn kind="quiet" inline className="-ml-1" onClick={() => { setShowAddPatient(false); setFromSheet(true); }}>Many at once? A list, message or Excel ›</Btn>}
        {/* The passport first (#1426): it fills the fields under it, and nothing is saved until Add. */}
        <Group label="Fill from passport" note="Read on your own server. Aadhaar and other cards are not read.">
          <PhotoChoice disabled={passportSays === 'reading'} onPick={(f) => void fillFromPassport(f)} />
          <div role="status" className="text-sm">
            {passportSays === 'reading' ? <p className="mt-2 font-semibold">Reading the passport…</p>
              : passportSays === 'unread' ? <p className="mt-2 font-semibold text-notice">It could not be read. Type the details below, or try again: the whole photo page, straight on, with the two lines at its foot.</p>
              : newPatient.photo ? <p className="mt-2"><b>Check the name and number against the passport.</b> {[newPatient.idNumber && `Passport ${newPatient.idNumber}`, birthOk(newPatient.dob) && newPatient.dob && `born ${dayYear(newPatient.dob)}`, birthOk(newPatient.passportUntil) && newPatient.passportUntil && `valid until ${dayYear(newPatient.passportUntil)}`, newPatient.country].filter(Boolean).join(' · ')}</p> : null}
          </div>
          {newPatient.photo ? <Switch label="Keep the photo" note={inWords("With the patient, for Form C. Only you see it.")} on={newPatient.keepPhoto} set={(keepPhoto) => setNewPatient({ ...newPatient, keepPhoto })} /> : null}
        </Group>
        {/* A long name wraps rather than scrolling out of sight; a pasted line break becomes a space (#1132). */}
        <Area label="Name" className="resize-none" {...properNoun} rows={Math.min(3, Math.ceil(newPatient.name.length / 30) || 1)} autoComplete="off" maxLength={80} note={newPatient.name.length >= 80 ? "That's the most it can hold" : newPatient.name.length >= 70 ? `${newPatient.name.length} of 80 letters` : namesake ? `There is already a ${namesake.name}${namesake.actualStart ? `, ${stayRange({ start_date: namesake.actualStart, end_date: namesake.actualEnd })}` : ""}. Add this one only if it is someone else.` : undefined} value={newPatient.name} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} onChange={(e) => setNewPatient({ ...newPatient, name: e.target.value.replace(/\s*\n\s*/g, ' ') })} />
        {/* Nothing chosen to start with (#283): a list that opened on Male made every resident one until corrected. */}
        <Group label="Gender" note={newPatient.name.trim() && !newPatient.gender ? "Choose one to add them." : undefined}>
          <Seg options={[["Female", "Female"], ["Male", "Male"], ["Other", "Other"]]} value={newPatient.gender} onChange={(gender) => setNewPatient({ ...newPatient, gender })} />
        </Group>
        <div className={datePair}>
          <DateRow label="Arriving" value={newPatient.arriving} onChange={(v) => setNewPatient({ ...newPatient, arriving: v, leaving: newPatient.leaving < v ? v : newPatient.leaving })} />
          <DateRow label="Leaving" value={newPatient.leaving} min={newPatient.arriving} onChange={(v) => setNewPatient({ ...newPatient, leaving: v })} />
        </div>
        {newPatient.arriving ? <NightChips from={newPatient.arriving} value={newPatient.leaving} steps={[7, 14, 21]} onChange={(leaving) => setNewPatient({ ...newPatient, leaving })} /> : null}
        <Switch label="Stays on site" note={inWords("Off for a day patient")} on={newPatient.onSite} set={(onSite) => setNewPatient({ ...newPatient, onSite })} />
        {newPatient.onSite ? <Switch label="Companion" note="Stays and eats here, no treatments" on={newPatient.companion} set={(companion) => setNewPatient({ ...newPatient, companion })} /> : null}
        {/* A group booking (#1196): an existing name is offered as they type, so ten guests share one spelling. */}
        <Text label="Group (optional)" list="group-names" value={newPatient.group} onChange={(e) => setNewPatient({ ...newPatient, group: e.target.value })} maxLength={60} autoComplete="off" />
        <datalist id="group-names">{groupNames.map((g) => <option key={g} value={g} />)}</datalist>
        {newPatient.onSite && freeRooms.length ? (() => {
          const r = freeRooms.find((x) => x.id === guestRoom);
          return (
            <div className="mt-1 border-t border-border">
              <ChangeLine label="Guest room" value={r ? `${r.name} · ${r.type}` : freeRooms.some((x) => x.free) ? "Not yet" : "None free for these nights"} faint={!r}
                select={<LineSelect label="Guest room" busyLabel="Taken" value={guestRoom} onChange={setGuestRoom}
                  free={[{ id: "", name: "Not chosen yet" }, ...freeRooms.filter((x) => x.free).map((x) => ({ id: x.id, name: x.name, tag: [x.type, ...(x.tags ?? [])].join(" · ") }))]}
                  busy={freeRooms.filter((x) => !x.free).map((x) => ({ id: x.id, name: x.name, why: takenBy(x) }))} />} />
            </div>
          );
        })() : null}
        {inline || (newPatient.onSite && newPatient.companion) ? null : slots === null || slots.length === 0 ? (
          slots?.length === 0 ? <p className={`mt-3 ${noteText}`}>{why || 'No doctor is free before they leave, so no consultation is booked. Book one from their card.'}</p> : null
        ) : (
          <div className="mt-3 rounded-xl border p-3">
            <div className="flex items-center justify-between gap-3">
              <span className="min-w-0"><b className="block">First consultation</b>
                <span className={`block ${noteText}`}>{consult === 'later' ? 'Later, from their card' : `${dayText(slots[consult].date)} · ${slots[consult].start_time} · ${slots[consult].staff_name}`}</span></span>
              <span className="flex flex-none text-sm font-semibold text-primary">
                {consult === 'later' ? <Btn kind="quiet" inline onClick={() => setConsult(0)}>Book</Btn> : (<>
                  <Btn kind="quiet" inline aria-expanded={changing} onClick={() => setChanging(!changing)}>Change</Btn>
                  <Btn kind="quiet" inline onClick={() => { setConsult('later'); setChanging(false); }}>Later</Btn>
                </>)}
              </span>
            </div>
            {changing ? <div className="mt-2"><Picker value={String(consult)} onChange={(id) => { setConsult(Number(id)); setChanging(false); }}
              options={slots.map((x, i) => ({ id: String(i), name: `${dayText(x.date)} · ${x.start_time}`, note: `${x.staff_name} · ${x.room_name}`, fact: i === 0 ? 'soonest' : undefined }))} /></div> : null}
          </div>
        )}
        <More hint="phone, passport… (optional)">
          <Text label="Food limits (optional)" placeholder="No dairy, diabetic, Jain…" autoComplete="off" value={newPatient.foodLimits} onChange={(e) => setNewPatient({ ...newPatient, foodLimits: e.target.value })} />
          <Text label="Phone (optional)" type="tel" inputMode="tel" autoComplete="off" value={newPatient.phone} onChange={(e) => setNewPatient({ ...newPatient, phone: e.target.value })} />
          <Text label="Emergency contact (optional)" {...properNoun} autoComplete="off" value={newPatient.emergencyContact} onChange={(e) => setNewPatient({ ...newPatient, emergencyContact: e.target.value })} />
          <Text label="Emergency phone (optional)" type="tel" inputMode="tel" autoComplete="off" value={newPatient.emergencyPhone} onChange={(e) => setNewPatient({ ...newPatient, emergencyPhone: e.target.value })} />
          <Text label="Address (optional)" {...properNoun} autoComplete="off" value={newPatient.address} onChange={(e) => setNewPatient({ ...newPatient, address: e.target.value })} />
          <Text label="Country (optional)" {...properNoun} autoComplete="off" value={newPatient.country} onChange={(e) => setNewPatient({ ...newPatient, country: e.target.value })} />
          <Text label="Passport or ID (optional)" {...properNoun} autoCapitalize="characters" autoComplete="off" value={newPatient.idNumber} onChange={(e) => setNewPatient({ ...newPatient, idNumber: e.target.value })} />
          <BirthField ahead label="Passport valid until (optional)" today={today} value={newPatient.passportUntil} onChange={(passportUntil) => setNewPatient({ ...newPatient, passportUntil })} />
          <BirthField label="Date of birth (optional)" today={today} value={newPatient.dob} onChange={(dob) => setNewPatient({ ...newPatient, dob })} />
          <Text label="Registration number (optional)" autoComplete="off" value={newPatient.registrationNumber} onChange={(e) => setNewPatient({ ...newPatient, registrationNumber: e.target.value })} />
        </More>
      </BottomSheet>
      {/* Filled over time (story 4): every field is editable at once, one Save, and the history of treatments and stays under it. */}
      <BottomSheet open={!!infoPatient} onOpenChange={(open) => { if (!open) { closeDetails(); toCard(); } }} title={infoPatient?.name ?? ''} note="Nothing here is required. Fill in what you have."
        foot={<Foot label={infoPatient ? `Save ${infoPatient.name.split(' ')[0]}'s details` : 'Save'} save={saveDetails} ok={birthOk(infoDraft?.dob || '') && birthOk(infoDraft?.passportUntil || '')} />}>
        {infoPatient && infoDraft ? (<>
          <Text label="Name" {...properNoun} value={infoDraft.name} onChange={(e) => setInfoDraft({ ...infoDraft, name: e.target.value })} />
          <Text label="Phone (optional)" type="tel" inputMode="tel" value={infoDraft.phone || ''} onChange={(e) => setInfoDraft({ ...infoDraft, phone: e.target.value })} />
          <Text label="Emergency contact (optional)" {...properNoun} value={infoDraft.emergencyContact || ''} onChange={(e) => setInfoDraft({ ...infoDraft, emergencyContact: e.target.value })} />
          <Text label="Emergency phone (optional)" type="tel" inputMode="tel" value={infoDraft.emergencyPhone || ''} onChange={(e) => setInfoDraft({ ...infoDraft, emergencyPhone: e.target.value })} />
          <Text label="Address (optional)" {...properNoun} value={infoDraft.address || ''} onChange={(e) => setInfoDraft({ ...infoDraft, address: e.target.value })} />
          <Text label="Country (optional)" {...properNoun} value={infoDraft.country || ''} onChange={(e) => setInfoDraft({ ...infoDraft, country: e.target.value })} />
          {/* The number is typed from the kept photo, so the photo sits beside it (#610). */}
          <PhotoImg id={String(infoPatient.id)} kept="details" small quiet />
          <Text label="Passport or ID (optional)" {...properNoun} autoCapitalize="characters" value={infoDraft.idNumber || ''} onChange={(e) => setInfoDraft({ ...infoDraft, idNumber: e.target.value })} />
          {/* For Form C (#415): asked only of a guest from outside India. */}
          {infoDraft.country?.trim() && !/^(india|indian|bharat|in)$/i.test(infoDraft.country.trim()) ? (<>
            <BirthField ahead label="Passport valid until (optional)" today={today} value={infoDraft.passportUntil || ''} onChange={(passportUntil) => setInfoDraft({ ...infoDraft, passportUntil })} />
            <Text label="Visa number (optional)" value={infoDraft.visaNumber || ''} onChange={(e) => setInfoDraft({ ...infoDraft, visaNumber: e.target.value })} />
            <DateRow label="Visa valid until (optional)" value={infoDraft.visaValidUntil || ''} onChange={(v) => setInfoDraft({ ...infoDraft, visaValidUntil: v })} />
          </>) : null}
          <Text label="Registration number (optional)" value={infoDraft.registrationNumber || ''} onChange={(e) => setInfoDraft({ ...infoDraft, registrationNumber: e.target.value })} />
          <BirthField label="Date of birth (optional)" today={today} value={infoDraft.dob || ''} onChange={(dob) => setInfoDraft({ ...infoDraft, dob })} />
          <Text label="Email (optional)" type="email" inputMode="email" value={infoDraft.email || ''} onChange={(e) => setInfoDraft({ ...infoDraft, email: e.target.value })} />
          <Text label="Medical notes (optional)" value={infoDraft.medicalNotes || ''} onChange={(e) => setInfoDraft({ ...infoDraft, medicalNotes: e.target.value })} />
          <ListGroup title="Stays" count={infoStays?.length}>
            {infoStays === null ? <Loading rows={1} /> : infoStays.length ? infoStays.map((st) => <Row key={st.id} title={`${stayDay(st.start_date)} to ${stayDay(st.end_date)}`} facts={`${st.duration_days} days`} onClick={() => { setStayFor({ patient: infoPatient, target: { id: st.id, start: st.start_date.slice(0, 10), end: st.end_date.slice(0, 10), package: null, accommodation: null } }); closeDetails(); }} />) : <Empty text="No stays yet." />}
          </ListGroup>
          {/* Nearest to today first: that is what is asked about; the rest is one tap away. */}
          <ListGroup title="Treatments" count={infoAppointments?.length}>
            {infoAppointments === null ? <Loading rows={2} /> : infoAppointments.length ? [...infoAppointments].sort(byNearest(today)).slice(0, allTx ? undefined : 8).map((a) => <Row key={a.id} title={`${a.scheduled_date.slice(0, 4) === today.slice(0, 4) ? dayText(a.scheduled_date) : dayYear(a.scheduled_date)} · ${a.start_time}`} facts={[therapyNameById[String(a.therapy_id)] || 'Treatment', recordLine(a)].filter(Boolean).join(' · ')} flag={a.status === 'cancelled' ? `Cancelled${a.cancel_reason ? `: ${a.cancel_reason}` : ''}` : undefined} />) : <Empty text="No treatments yet." />}
          </ListGroup>
          {infoAppointments && infoAppointments.length > 8 && !allTx ? <Btn kind="quiet" inline className="-ml-1 mt-2" onClick={() => setAllTx(true)}>Show all {infoAppointments.length} ›</Btn> : null}
        </>) : null}
      </BottomSheet>
    </>
  );

  return { tab, dialogs, openResident: setCardId, openFollowUp: (id: string) => { setStartOn('followup'); setCardId(id); }, openWeek: (id: string) => { setStartOn('week'); setCardId(id); }, openMeals: setDietFor, openAdd: (from?: { name?: string; arriving: string; leaving?: string; room?: string; done?: (p: { id: string; name: string }) => void }) => {
    if (from) {
      if (passportSays === 'reading') stopReading();
      const dates = { arriving: from.arriving, leaving: from.leaving ?? addDays(from.arriving, 13) };
      // The same person, half typed: carry on with them. Anyone else starts clean, and the first one waits.
      if (typed(newPatient) && (!from.name || from.name === newPatient.name)) setNewPatient({ ...newPatient, ...dates });
      else { if (typed(newPatient)) setWaiting([...waiting, newPatient]); setNewPatient({ ...blankNew(), seed: from.name?.trim() ?? '', name: from.name ?? '', ...dates }); }
      if (from.done) setInline(() => from.done);
    }
    // From Guest rooms (#456): the room tapped stays chosen while it is free for the dates.
    if (from?.room) setGuestRoom(from.room);
    setShowAddPatient(true);
  }, query, setQuery, searching, setSearching };
}

/** What the links recorded on a treatment (#219), in a line: records only, beside the therapy. */
const recordLine = (a: ApiAppointment) => {
  const r = a.record;
  if (!r) return '';
  const checks = Object.values(r.checklist || {});
  return [
    Object.entries(r.vitals || {}).filter(([, v]) => v).map(([k, v]) => `${k === 'bp' ? 'BP' : k} ${v}`).join(', '),
    checks.length ? `${checks.filter(Boolean).length} checks ticked` : '',
    r.feedback ? `${r.feedback === 'up' ? '👍' : '👎'}${r.feedback_note ? ` ${r.feedback_note}` : ''}` : '',
  ].filter(Boolean).join(' · ');
};
