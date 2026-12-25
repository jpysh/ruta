/**
 * A private link's page (#219): a therapist's, doctor's or patient's own day,
 * opened from a URL with no sign-in. Everything recorded here lands on the
 * treatment as a record for the patient's log; nothing here changes the plan.
 */
import { cloneElement, useCallback, useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { API_BASE } from "@/lib/apiBase";
import { keepDraft, readDraft } from "@/lib/draft";
import { useCentreName, useMadeWith, useReception } from "@/lib/centreName";
import { Area, BottomSheet, Btn, Callout, Dropdown, Empty, ErrorLine, Foot, FullPage, ItemRow, LinkBtn, ListGroup, Loading, QuietLink, Row, Seg, Text, TextRow, Tick, dayText, plural, toastUndo } from "@/components/kit";
import { checkReading, notDoneYet } from "../../server/src/readings";
import { MorningCheck } from "@/components/MorningCheck";
import DischargeForm, { type DischargeView } from "@/components/DischargeForm";
import { inWords } from '@/lib/words';

type Check = { text: string; required: boolean; done: boolean };
type Item = {
  id: string; start_time: string; duration_minutes: number; status: string; therapy: string; description: string | null; room: string | null;
  with: string[]; patient?: string; products?: string[]; amenities?: string[]; checklist?: Check[];
  vitals?: { field: string; value: string }[]; room_ready?: boolean; done?: string | null; note?: string | null;
  feedback?: "up" | "down" | null; feedback_note?: string | null;
  /** The time this page showed before it moved, while the page stays open. */
  was?: string;
  /** What another therapist said about this guest today. */
  told?: Told[];
};
type Details = { phone: string | null; email: string | null; date_of_birth: string | null; address: string | null; country: string | null; id_number: string | null; emergency_contact: string | null; emergency_phone: string | null; visa_number: string | null; visa_valid_until: string | null };
// What a patient fills before arriving (#489), the card's More details in their words.
const ASK: [keyof Details, string, string?][] = [["phone", "Your phone", "tel"], ["email", "Email (optional)", "email"], ["date_of_birth", "Date of birth", "date"], ["country", "Nationality"], ["id_number", "Passport or ID number"], ["address", "Home address"], ["emergency_contact", "Someone to call in an emergency"], ["emergency_phone", "Their phone", "tel"], ["visa_number", "Visa number"], ["visa_valid_until", "Visa valid until", "date"]];
// Only a foreign guest is asked for a visa (#576); the server's isForeign says the same.
const foreign = (c: string | null | undefined) => !!c?.trim() && !/^(india|indian|bharat|in)$/i.test(c.trim());
const asked = (d: Details) => ASK.filter(([k]) => !k.startsWith("visa") || foreign(d.country));
/** One thing said about a guest: unwell, or an unusual reading the therapist confirmed. */
type Told = { kind: string; by: string; at: string; yesterday: boolean; note: string | null };
type Said = { kind: string; note?: string | null; appointment_id: string | null; seen: boolean; at: string };
type Day = { own_treatments?: boolean; morning_check?: boolean; said?: Said[]; phone?: string | null; details?: Details; who: { kind: "therapist" | "doctor" | "patient"; name: string }; centre: string; date: string; today: string; now: string; arrives?: string | null; feedback?: { given: { rating: string; note: string } | null; visit?: boolean } | null; off?: string | null; away?: string[]; meals?: { meal: string; text: string }[]; classes?: { name: string; start_time: string; end_time: string; room: string | null; guests?: number }[]; stay_day?: { n: number; of: number } | null; items: Item[] };

const VITAL: Record<string, string> = { bp: "BP", pulse: "Pulse", weight: "Weight (kg)", temp: "Temperature", spo2: "SpO₂", sugar: "Blood sugar" };
const ISSUES: [string, string][] = [["room", "Room not usable"], ["co_therapist", inWords("Co-therapist not here")], ["patient_absent", inWords("Patient not here")], ["unwell", "Guest unwell"], ["missing", "Something is missing"], ["permission", "Need permission"], ["note", "A note for the admin"], ["sos", "SOS: need help now"]];
// So a phone offers what it already knows (WCAG 1.3.5). Someone else's number is never the guest's own.
const AUTOFILL: Partial<Record<keyof Details, string>> = { phone: "tel", email: "email", date_of_birth: "bday", country: "country-name", address: "street-address" };
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
/** A guest's own page: when they leave, told before they arrive, and what the centre wrote for them around a treatment. */
type GuestDay = Day & { leaving?: string | null; leaves?: string | null; advice?: { before: string | null; after: string | null } | null };
const longDay = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const shift = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

const ends = (i: Item) => hm(toMin(i.start_time) + i.duration_minutes);
/** Which of a therapist's treatments stand open: the one now or next, and the last one over but not ticked. The rest are a row each, so the day is read at a glance. */
const inHand = (d: Day) => {
  const left = d.items.filter((i) => !i.done && i.status !== "no_show");
  if (left.length < 2) return left.map((i) => i.id);
  if (d.date !== d.today) return [];
  return [left.filter((i) => ends(i) <= d.now).pop(), left.find((i) => ends(i) > d.now)].flatMap((i) => (i ? [i.id] : []));
};

/** One reading: saved on leaving the box when it can be, asked about when it is unusual, refused in words when it cannot be. */
function Reading({ field, value, save }: { field: string; value: string; save: (value: string, sure?: boolean) => void }) {
  const [typed, setTyped] = useState(value);
  const [left, setLeft] = useState(false);
  useEffect(() => { setTyped(value); }, [value]);
  const c = checkReading(field, typed);
  const open = left && typed !== value;
  const leave = () => { setLeft(true); if (!c.error && !c.ask && c.value !== value) { setTyped(c.value); save(c.value); } };
  return (
    // The whole row while there is something to read: the words do not fit half a phone.
    <div className={open && (c.error || c.ask) ? "col-span-full" : ""}>
      <Text label={VITAL[field] || field} inputMode={field === "bp" ? "text" : "decimal"} value={typed} error={open && c.error ? `Not saved. ${c.error}` : undefined}
        onChange={(e) => { setTyped(e.target.value); setLeft(false); }} onBlur={leave} />
      {open && c.ask ? <div role="alert" className="mt-2"><Callout tone="notice" title={c.ask} actions={<Btn inline onClick={() => { setTyped(c.value); save(c.value, true); }}>Yes, save it</Btn>}>Not saved yet. Change it above, or save it as it is.</Callout></div> : null}
    </div>
  );
}

export default function LinkView() {
  const made = useMadeWith();
  const reception = useReception();
  const { token = "" } = useParams();
  // A forwarded link can name its day: /l/<token>?date=2030-03-04.
  const [params] = useSearchParams();
  const [date, setDate] = useState<string | null>(() => (/^\d{4}-\d{2}-\d{2}$/.test(params.get("date") ?? "") ? params.get("date") : null));
  const centreName = useCentreName("");
  const [day, setDay] = useState<GuestDay | null>(null);
  const [unfolded, setUnfolded] = useState<string[]>([]);
  // What has stood open stays open until it is done: folding it as the clock moves on would lose a note half typed in it.
  const [opened, setOpened] = useState<string[]>([]);
  useEffect(() => { if (day) setOpened((o) => [...new Set([...o, ...inHand(day)])]); }, [day]);
  const [gone, setGone] = useState(false);
  const [raise, setRaise] = useState<{ appointment_id?: string; /** A guest on the doctor's round, named without a treatment. */ patient_id?: string; name?: string } | null>(null);
  const [issueNote, setIssueNote] = useState("");
  // A doctor writes the discharge summaries of patients leaving around today (#194).
  const [leaving, setLeaving] = useState<{ stay_id: string; name: string; to: string; saved: boolean; final: boolean }[]>([]);
  const [discharge, setDischarge] = useState<DischargeView | null>(null);
  const summaries = useRef<HTMLElement>(null);
  const isDoctor = day?.who.kind === "doctor";
  // The morning round (#423, #1436): everyone in house, reviews due first; the plan written here is what the admin books from.
  type RoundRow = { patient_id: string; name: string; room?: string | null; day: number; days: number; due: boolean; seen: { by: string; at: string; changed: boolean; mine: boolean } | null; booked: { start_time: string; doctor: string | null } | null; last: { date: string; note: string } | null; plan: string | null; booked_plan: { on: string; text: string } | null; unwell?: (Told & { also?: Told[]; looked?: boolean }) | null; choices: { same: string | null; plans: { name: string; text: string }[]; example: boolean } | null; facts?: { about?: string[]; readings: string[]; treatments: string; diet: string | null } };
  // null until read; false when it could not be: an unread round must never say nobody is in house.
  const [round, setRound] = useState<RoundRow[] | null | false>(null);
  const [seeing, setSeeing] = useState<(RoundRow & { facts?: { meals?: string[] } }) | null>(null);
  const [plan, setPlan] = useState("");
  const [newer, setNewer] = useState(false);
  // The choice last put in the plan (#1436): another replaces it, and what the doctor typed beside it stays.
  const [picked, setPicked] = useState("");
  const choose = (text: string) => {
    const old = seeing!.plan || "";
    // Last week's words go, in plain sight and before any save; the line saying what the desk has booked stays.
    const rest = plan === old ? old.match(/^Booked plan: .*$/m)?.[0] ?? "" : (picked ? plan.replace(picked, "") : plan).trim();
    setPlan([text, rest].filter(Boolean).join("\n")); setPicked(text);
  };
  // Brought on screen once: a save that did nothing visible would be tapped again.
  const newerNote = useRef<HTMLDivElement>(null);
  useEffect(() => { if (newer) newerNote.current?.scrollIntoView({ block: "center" }); }, [newer]);
  const [busy, setBusy] = useState(false);
  const loadRound = useCallback(() => { fetch(`${API_BASE}/public/link/${token}/round`).then((r) => (r.ok ? r.json() : false)).catch(() => false as const)
    // Read again on coming back: with no signal, the list on screen stays.
    .then((next: RoundRow[] | false) => setRound((old) => next || old || false)); }, [token]);
  useEffect(() => { if (isDoctor) loadRound(); }, [isDoctor, loadRound]);
  // One visit, saved or taken back. The row changes where it stands: a list that jumped would put the next tap on the wrong patient.
  const visit = async (r: RoundRow, body: { seen: boolean } | { plan: string; was: string | null }) => {
    const res = await fetch(`${API_BASE}/public/link/${token}/round/${r.patient_id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    if (!res?.ok) {
      const no = await res?.json().catch(() => null);
      // Someone wrote a newer plan: theirs is shown, what the doctor typed stays, and the next save is over the newer one knowingly.
      if (res?.status === 409 && no && "plan" in no) { setSeeing((x) => x && { ...x, plan: no.plan }); setNewer(true); setRound((l) => l && l.map((x) => (x.patient_id === r.patient_id ? { ...x, plan: no.plan } : x))); return false; }
      toast.error((res?.status === 409 || res?.status === 404) && no?.error ? no.error : "Not saved. Check the connection and try again."); return false;
    }
    const now = (await res.json()) as Pick<RoundRow, "plan" | "seen">;
    setRound((l) => l && l.map((x) => (x.patient_id === r.patient_id ? { ...x, plan: now.plan, seen: now.seen, booked_plan: null, unwell: x.unwell && { ...x.unwell, looked: true } } : x)));
    // Taken back: what the desk booked is new again, and only the server knows.
    if ("seen" in body && !body.seen) loadRound();
    return true;
  };
  const undoVisit = async (r: RoundRow) => { if (await visit(r, { seen: false })) setSeeing(null); };
  const seen = async (r: RoundRow) => { if (await visit(r, { seen: true })) { setSeeing(null); toastUndo(`${r.name}: seen, no change`, () => undoVisit(r)); } };
  const planChanged = !!seeing && plan.trim() !== (seeing.plan || "").trim();
  // A half-written plan outlives a closed sheet and a reload, on this phone only, until it is sent.
  const draftOf = (r: { patient_id: string }) => `${token}:plan:${r.patient_id}`;
  useEffect(() => {
    if (seeing) keepDraft(`${token}:plan:${seeing.patient_id}`, planChanged ? { plan, was: seeing.plan, newer } : null);
  }, [token, seeing, plan, planChanged, newer]);
  const openReview = (r: RoundRow) => {
    const d = readDraft<{ plan: string; was: string | null; newer: boolean }>(draftOf(r));
    // Someone may have written a plan since: said before the doctor saves over it, as when it happens with the sheet open.
    setSeeing(r); setPlan(d?.plan ?? (r.plan || "")); setNewer(!!d && (d.newer || (d.was || "") !== (r.plan || ""))); setPicked("");
  };
  const notSent = (open: () => void) => toast("Not sent yet. What you typed is kept on this phone.", { duration: 8000, action: { label: "Open", onClick: open } });
  const saveVisit = async () => {
    setBusy(true);
    if (!planChanged) await seen(seeing!);
    else if (await visit(seeing!, { plan, was: seeing!.plan })) { keepDraft(draftOf(seeing!), null); setSeeing(null); toastUndo("Plan saved. The centre books from it.", () => undoVisit(seeing!)); }
    setBusy(false);
  };
  useEffect(() => {
    if (isDoctor) fetch(`${API_BASE}/public/link/${token}/discharges`).then((r) => r.json()).then((l: typeof leaving) => setLeaving([...l].sort((a, b) => Number(a.final) - Number(b.final) || a.to.localeCompare(b.to)))).catch(() => setLeaving([]));
  }, [isDoctor, token, discharge]);
  const openDischarge = async (stayId: string) => {
    const res = await fetch(`${API_BASE}/public/link/${token}/discharges/${stayId}`).catch(() => null);
    if (res?.ok) setDischarge(await res.json()); else toast.error("Could not open it. Check the connection.");
  };
  const saveDischarge = async (body: Record<string, unknown>) => {
    const res = await fetch(`${API_BASE}/public/link/${token}/discharges/${discharge!.stay_id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    if (!res?.ok) { toast.error(res?.status === 409 ? "The centre has made this final." : "Not saved. Check the connection and try again."); return null; }
    const next = (await res.json()) as DischargeView;
    toast.success("Saved");
    return next;
  };

  // The centre's time (#529), kept running from when the page was loaded; never the phone's own zone.
  const loadedAt = useRef(Date.now());
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const res = await fetch(`${API_BASE}/public/link/${token}${date ? `?date=${date}` : ""}`).catch(() => null);
    if (res?.status === 404) { setGone(true); return; }
    // No signal, or the server restarting: the link is not dead, and what is on the page stays.
    if (!res?.ok) { setFailed(true); return; }
    const next = (await res.json()) as Day;
    setFailed(false);
    // A treatment moved while the page was open says so.
    setDay((old) => (old?.date !== next.date ? next : { ...next, items: next.items.map((x) => { const o = old.items.find((y) => y.id === x.id), was = o?.was ?? o?.start_time; return was && was !== x.start_time ? { ...x, was } : x; }) }));
    loadedAt.current = Date.now();
  }, [token, date]);
  useEffect(() => { load(); }, [load]);
  // Read again on coming back to it: a phone keeps the page open for days, with the old times.
  useEffect(() => {
    const again = () => { if (document.visibilityState === "visible" && Date.now() - loadedAt.current > 5000) { load(); if (isDoctor) loadRound(); } };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => { window.removeEventListener("focus", again); document.removeEventListener("visibilitychange", again); };
  }, [load, loadRound, isDoctor]);

  const save = async (item: Item, body: Record<string, unknown>, patch: Partial<Item>) => {
    setDay((d) => d && { ...d, items: d.items.map((x) => (x.id === item.id ? { ...x, ...patch } : x)) });
    const res = await fetch(`${API_BASE}/public/link/${token}/appointments/${item.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    if (!res?.ok) { toast.error((res && [400, 409].includes(res.status) && (await res.json().catch(() => null))?.error) || "Not saved. Check the connection and try again."); load(); }
    // The admin and the doctor have been told: the card says so.
    else if (body.vitals) load();
  };
  // Why Done was not taken, under the box that was tapped, until the treatment is right.
  const [stopped, setStopped] = useState<string | null>(null);
  const [mine, setMine] = useState<Details | null>(null);
  // One question on the leaving day (#509).
  const [rating, setRating] = useState("");
  const [rated, setRated] = useState("");
  const sendRating = async () => {
    setBusy(true);
    const res = await fetch(`${API_BASE}/public/link/${token}/feedback`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rating, note: rated }) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { toast.error("Not sent. Check the connection and try again."); return; }
    toast.success("Thank you."); load();
  };
  // Only what differs from what the centre holds, so an old draft never puts back a detail changed since.
  const detailsDraft = `${token}:details`;
  const typeDetail = (next: Details) => {
    const typed = Object.entries(next).filter(([k, v]) => (v ?? "") !== (day?.details?.[k as keyof Details] ?? ""));
    setMine(next); keepDraft(detailsDraft, typed.length ? Object.fromEntries(typed) : null);
  };
  const openDetails = () => setMine({ ...day!.details!, ...readDraft<Partial<Details>>(detailsDraft) });
  const saveDetails = async () => {
    setBusy(true);
    const body = Object.fromEntries(asked(mine!).map(([k]) => [k, mine![k] ?? ""]));
    const res = await fetch(`${API_BASE}/public/link/${token}/details`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      const bad = res ? ((await res.json().catch(() => null))?.details as { path: string }[] | undefined)?.map((d) => ASK.find(([k]) => k === d.path)?.[1]).find(Boolean) : null;
      toast.error(bad ? `Not saved. Check "${bad}" and try again.` : "Not saved. Check the connection and try again.");
      return;
    }
    keepDraft(detailsDraft, null); toast.success("Thank you. The centre has your details."); setMine(null); load();
  };
  const [kind, setKind] = useState("");
  // Only what is true: it shows on a screen, and nobody's phone rings (#1474).
  const ifUrgent = day?.phone ? `If it is urgent, call ${day.phone}.` : "If it is urgent, call the centre.";
  const sendIssue = async () => {
    const res = await fetch(`${API_BASE}/public/link/${token}/issues`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, note: issueNote || undefined, appointment_id: raise?.appointment_id, patient_id: raise?.patient_id }) }).catch(() => null);
    if (res?.ok) { toast.success(["sos", "unwell"].includes(kind) ? `It is on the admin's screen. ${ifUrgent}` : "Sent to the centre", { duration: 10000 }); setRaise(null); setIssueNote(""); setKind(""); load(); }
    else toast.error("Not sent. Phone the centre.");
  };

  if (gone) return (
    <FullPage title={centreName || undefined}>
      <div className="mt-3"><ListGroup><Empty text="This link is no longer valid. Ask the centre for a new one." /></ListGroup></div>
      <div className="mt-4">{reception ? <LinkBtn href={`https://wa.me/${reception}`}>WhatsApp the centre</LinkBtn> : <p className="text-center text-sm text-muted-foreground">Phone or message the centre for a new link.</p>}</div>
    </FullPage>
  );
  if (!day) return <FullPage>{failed ? <ErrorLine text="Your page could not be read." retry={load} /> : <Loading rows={3} />}</FullPage>;

  const staff = day.who.kind !== "patient";
  const toldLine = (u: Told) => (u.kind === "reading" ? `${u.note}${u.yesterday ? " yesterday" : ""} at ${u.at}, saved by ${u.by}` : `Unwell ${u.yesterday ? "yesterday" : "today"}, said by ${u.by} at ${u.at}`);
  // What they told the centre stays on the page, with whether anyone has seen it (#1474).
  const said = (appointment: string | null) => (day.said ?? []).filter((i) => i.appointment_id === appointment).map((i) => {
    const alert = ["sos", "unwell", "reading"].includes(i.kind) && !i.seen;
    const what = i.kind === "sos" ? "SOS" : i.kind === "reading" ? `Unusual reading, ${i.note}` : ISSUES.find(([k]) => k === i.kind)?.[1] ?? i.kind;
    return (
      <Callout key={`${i.kind}${i.note}${i.at}`} tone={alert ? "alert" : "plain"} title={`${what} · sent ${i.at}`}
        actions={alert && day.phone ? <LinkBtn inline kind="destructive" target={undefined} href={`tel:${day.phone.replace(/[^+\d]/g, "")}`}>Call the centre</LinkBtn> : null}>
        {i.seen ? "The centre has seen it." : alert ? `On the admin's screen, not marked seen yet. ${ifUrgent}` : "On the admin's list, not marked seen yet."}
      </Callout>
    );
  });
  // A centre often keeps Breakfast as an event: its time goes beside the meal, so the guest reads it once (#1452).
  const mealEvent = (meal: string) => day.classes?.find((c) => c.name.trim().toLowerCase() === meal.toLowerCase());
  const mealTime = (meal: string) => { const e = mealEvent(meal); return e ? `${e.start_time}–${e.end_time}` : ""; };
  const classes = (day.classes ?? []).filter((c) => !day.meals?.some((m) => mealEvent(m.meal) === c));
  const theirs = (r: RoundRow) => !!r.booked?.doctor && r.booked.doctor !== day.who.name;
  // A plan the desk booked after today's visit is still to be seen.
  const settled = (r: RoundRow) => !!r.seen && !r.booked_plan && !sick(r);
  // Said to be unwell and no doctor since: opened before it can be "no change".
  const sick = (r: RoundRow) => !!r.unwell && !r.unwell.looked;
  const toldAll = (r: RoundRow) => [r.unwell!, ...(r.unwell!.also ?? [])];
  // What "no change" keeps, read before it is tapped. A long plan is cut at a word, the same at any text size.
  const planLine = (r: RoundRow) => { const t = r.plan?.replace(/\s+/g, " ").trim(); return !t ? "No plan yet" : `Plan: ${t.length > 140 ? `${t.slice(0, 140).replace(/\s\S*$/, "")}…` : t}`; };
  const roomOf = (r: RoundRow) => (r.room ? `Room ${r.room.replace(/^room\s+/i, "")} · ` : "");
  const quickSeen = (r: RoundRow) => !(settled(r) || theirs(r) || sick(r));
  const roundRow = (r: RoundRow) => (
    <Row key={r.patient_id} title={<span className={theirs(r) ? "text-muted-foreground" : ""}>{r.name}</span>} onClick={() => { setSeeing(r); setPlan(r.plan || ""); setNewer(false); setPicked(""); }}
      facts={<>{sick(r) ? toldAll(r).map((u, i) => <span key={i} className="block font-semibold text-destructive">{toldLine(u)}{u.kind !== "reading" && u.note ? ` · ${u.note}` : ""}</span>) : null}{roomOf(r)}{r.seen ? <span className="font-semibold text-primary">✓ {r.seen.changed ? "Plan changed" : "Seen"} {r.seen.at}{r.seen.mine ? "" : ` · ${r.seen.by}`}</span>
        : `Day ${r.day} of ${r.days}${r.booked ? ` · ${r.booked.start_time}${theirs(r) ? ` · ${r.booked.doctor}'s guest` : ""}` : ""}`}{r.booked_plan ? <span className="block font-semibold text-notice">New: plan booked {dayText(r.booked_plan.on)}</span> : null}{quickSeen(r) ? null : <span className="block">{planLine(r)}</span>}</>}
      trailing={quickSeen(r) ? undefined : "›"}
      action={quickSeen(r) ? <><Btn inline className="mb-1 mt-1 px-3 text-sm" aria-label={`Seen, no change: ${r.name}`} onClick={() => seen(r)}>Seen, no change</Btn>
        {/* The full width under the name and the button: beside the button it would be a few words a line. */}
        <span className="-mt-1 basis-full pb-2 pl-3 text-sm text-muted-foreground">{planLine(r)}</span></> : undefined} />
  );
  const roundGroup = (title: string, list: RoundRow[]) => (list.length ? <ListGroup title={title} count={`${list.filter((r) => r.seen).length} of ${list.length} seen`}>{list.map(draftRow)}</ListGroup> : null);
  // The same row with a plan typed and not sent: it says so, and opens on those words instead of offering "no change".
  const draftRow = (r: RoundRow) => {
    const row = roundRow(r);
    return readDraft(draftOf(r)) ? cloneElement(row, { onClick: () => openReview(r), action: undefined, trailing: "›", facts: <>{row.props.facts}<span className="block font-semibold text-notice">Your plan is not sent yet</span></> }) : row;
  };
  // Monday to Sunday around the day shown: seven days, one tap each.
  const mondayOffset = (new Date(`${day.date}T00:00:00Z`).getUTCDay() + 6) % 7;
  const week = Array.from({ length: 7 }, (_, i) => shift(day.date, i - mondayOffset));
  // Leaving today or tomorrow, or gone, and nothing written yet.
  const toWrite = isDoctor ? leaving.filter((l) => !l.saved && !l.final && l.to <= shift(day.today, 1)) : [];
  // Their meals in the order of the clock; one with no time kept as an event takes the usual hour.
  const usual: Record<string, string> = { Breakfast: "08:00", Lunch: "13:00", Snacks: "16:30", Dinner: "19:30" };
  const mealAt = (meal: string) => mealEvent(meal)?.start_time ?? usual[meal] ?? "";
  const mealList = day.meals?.length ? <ListGroup title="Meals">{[...day.meals].sort((a, b) => mealAt(a.meal).localeCompare(mealAt(b.meal))).map((m) => <TextRow key={m.meal} label={[m.meal, mealTime(m.meal)].filter(Boolean).join(" · ")}>{m.text}</TextRow>)}</ListGroup> : null;
  const leavingOn = day.leaving ? (day.leaving === day.today ? "today" : day.leaving === shift(day.today, 1) ? "tomorrow" : longDay(day.leaving)) : null;
  const feedback = day.feedback ? (
    <div className="mt-3"><ListGroup title={day.feedback.visit ? "How was your visit?" : "How was your stay?"}>
      {day.feedback.given ? <TextRow label="Thank you">The centre has your answer.</TextRow> : (
        <div className="p-3">
          <Seg options={[["good", "Very good"], ["fine", "Fine"], ["poor", "Not good"]]} value={rating} onChange={(v) => setRating(String(v))} />
          <Area label="Anything you would like us to know (optional)" rows={3} value={rated} onChange={(e) => setRated(e.target.value)} />
          <Btn kind="primary" className="mt-3" disabled={!rating || busy} onClick={sendRating}>Send</Btn>
        </div>
      )}
    </ListGroup></div>
  ) : null;
  const classList = classes.length ? (
    <ListGroup title={staff ? "Classes you run" : "Classes and events"}>
      {classes.map((c) => <Row key={`${c.start_time}${c.name}`} title={`${c.start_time}–${c.end_time} · ${c.name}`} facts={[c.room, c.guests === undefined ? null : plural(c.guests, "patient")].filter(Boolean).join(" · ") || undefined} />)}
    </ListGroup>
  ) : null;

  return (
    <FullPage title={day.who.name} note={day.centre}>
      <div className="mt-2 grid grid-cols-[auto_1fr_auto] items-center gap-2 print:grid-cols-1">
        <Btn inline className="print:hidden" aria-label="Day before" onClick={() => setDate(shift(day.date, -1))}>‹</Btn>
        <div className="text-center"><div className="font-semibold">{dayText(day.date)}</div>{day.stay_day ? <div className="text-sm">Day {day.stay_day.n} of {day.stay_day.of}</div> : null}{day.date === day.today ? <div className="text-sm font-semibold text-primary">Today</div> : <Btn kind="quiet" inline className="min-h-0 whitespace-nowrap !px-0 py-1 text-sm" onClick={() => setDate(day.today)}>Back to today</Btn>}</div>
        <Btn inline className="print:hidden" aria-label="Day after" onClick={() => setDate(shift(day.date, 1))}>›</Btn>
      </div>

      {/* Seven across on any phone: the figures stop growing where two would touch (#1418), as the admin's week does. */}
      <div className="mt-2 grid grid-cols-7 gap-[4px] print:hidden" role="group" aria-label="Week">
        {week.map((d) => (
          <Btn key={d} inline kind={d === day.date ? "primary" : "secondary"} className="min-h-11 !min-w-0 flex-col !px-0 text-[min(0.875rem,5vw)] leading-tight" aria-current={d === day.date ? "date" : undefined} aria-label={dayText(d)} onClick={() => setDate(d)}>
            <span>{new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "narrow", timeZone: "UTC" })}</span>
            <span className={d === day.today ? "underline" : ""}>{Number(d.slice(8))}</span>
          </Btn>
        ))}
      </div>

      {/* Before arrival the dates are what a guest opens this for; their details come next, above the classes. */}
      {day.arrives ? <div className="mt-3"><ListGroup title={day.leaves ? "Your stay" : "Your visit"}>
        <TextRow label={day.leaves ? "You arrive" : "You come"}>{longDay(day.arrives)}</TextRow>
        {day.leaves ? <TextRow label="You leave">{longDay(day.leaves)}</TextRow> : null}
      </ListGroup></div> : null}

      {/* The summaries sit under the whole round: one row reaches them, only while one is still to be written. */}
      {toWrite.length && day.date === day.today ? <div className="mt-3"><ListGroup><Row title={inWords(`${toWrite.length} discharge ${toWrite.length === 1 ? "summary" : "summaries"} to write`)} facts={toWrite.map((l) => l.name).join(", ")} trailing="›" onClick={() => summaries.current?.scrollIntoView({ block: "start" })} /></ListGroup></div> : null}

      {isDoctor && day.date === day.today ? (
        <section className="mt-3" aria-label="Round">
          {/* What needs the doctor's decision comes first (#990); another doctor's guest is muted, there to know, not to see. */}
          {round ? (<>
            {roundGroup("See first", round.filter((r) => r.unwell))}
            {roundGroup("Reviews due, not booked", round.filter((r) => r.due && !r.unwell))}
            {roundGroup("Reviews booked today", round.filter((r) => r.booked && !r.unwell))}
            {roundGroup("Everyone else in house", round.filter((r) => !r.due && !r.booked && !r.unwell))}
            {round.length ? null : <ListGroup title="Round"><Empty text="Nobody in house today." /></ListGroup>}
          </>) : round === false ? <ErrorLine text="The round could not be read." retry={loadRound} /> : <Loading rows={3} />}
        </section>
      ) : null}

      {day.morning_check && day.date === day.today ? <MorningCheck token={token} folded={isDoctor} /> : null}

      {day.feedback && !day.feedback.given ? feedback : null}

      {said(null).length ? <div className="mt-3 grid gap-2">{said(null)}</div> : null}
      {day.away?.length ? <div className="mt-3"><ListGroup>{day.away.map((a) => <Row key={a} title={a} />)}</ListGroup></div> : null}
      {/* Read before the first treatment, not found under the last one. */}
      {day.advice?.before ? <div className="mt-3"><ListGroup title="From the centre, for you"><TextRow label="Before treatment">{day.advice.before}</TextRow></ListGroup></div> : null}
      <div className="mt-3">
        {day.items.length === 0 && day.own_treatments === false && !day.off ? (classes.length ? null : <ListGroup><Empty text="No classes on this day." /></ListGroup>) : day.items.length === 0 && day.morning_check && day.date === day.today && !day.off ? null : day.items.length === 0 ? <ListGroup><Empty text={day.off ? `Day off${/day off/i.test(day.off) ? "" : ` · ${day.off}`}.` : day.arrives ? (day.date < day.arrives ? "Your stay has not started." : "Your treatments show here once the centre has planned them.") : "Nothing booked."} /></ListGroup> : <ListGroup>{day.items.map((it) => {
          const end = ends(it);
          const over = day.date < day.today || (day.date === day.today && end <= hm((toMin(day.now) + Math.floor((Date.now() - loadedAt.current) / 60000)) % 1440));
          const facts = [staff ? it.patient : null, it.room && !staff ? `in ${it.room}` : it.room, it.with.length ? `with ${it.with.join(" & ")}` : null].filter(Boolean).join(" · ");
          // A finished treatment folds to one row, so the next one is on the first screen (#640).
          if (staff && it.done && !unfolded.includes(it.id) && !said(it.id).length) {
            return <Row key={it.id} title={`${it.start_time}–${end} · ${it.therapy}`} facts={`Done · ${facts}`} trailing="Open ›" onClick={() => setUnfolded([...unfolded, it.id])} />;
          }
          if (staff && !it.done && !opened.includes(it.id) && !inHand(day).includes(it.id) && !said(it.id).length) {
            return <Row key={it.id} title={`${it.start_time}–${end} · ${it.therapy}`} trailing="Open ›" onClick={() => setOpened([...opened, it.id])}
              facts={<>{facts}{it.products?.length ? <span className="block">{it.products.join(", ")}</span> : null}
                {it.was ? <span className="block font-semibold text-notice">Moved, it was {it.was}</span> : null}
                {it.told?.map((u, i) => <span key={i} className="block font-semibold text-destructive">{toldLine(u)}{u.kind !== "reading" && u.note ? ` · ${u.note}` : ""}</span>)}
                {it.status === "no_show" ? <span className="block">Didn't come</span> : over ? <span className="block font-semibold text-notice">Not ticked as done</span> : null}</>} />;
          }
          return (
            <ItemRow key={it.id} form
              title={<span aria-label={`${it.start_time} ${it.therapy}`}>{it.start_time}–{end} · {it.therapy}</span>}
              facts={it.was ? <>{facts}<span className="block font-semibold text-notice">Moved, it was {it.was}</span></> : facts}>
              {it.told?.map((u, i) => <p key={i} className="text-sm font-semibold text-destructive">{toldLine(u)}{u.kind !== "reading" && u.note ? ` · ${u.note}` : ""}</p>)}
              {!staff && it.description ? <p className="text-sm">{it.description}</p> : null}
              {staff && (it.products?.length || it.amenities?.length) ? <p className="text-sm">{[...(it.amenities || []), ...(it.products || [])].join(", ")}</p> : null}

              {staff ? (
                <>
                  {it.checklist?.map((c) => (
                    <Tick key={c.text} label={<>{c.text}{c.required ? <>{" "}<span className="ml-1 text-sm text-muted-foreground">required</span></> : null}</>} on={c.done}
                      set={(on) => save(it, { checklist: { [c.text]: on } }, { checklist: it.checklist!.map((x) => (x.text === c.text ? { ...x, done: on } : x)) })} />
                  ))}
                  {it.vitals?.length ? (
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,8rem),1fr))] gap-x-2">{/* one across in large text, or 85/50 reads as 85/5 */}
                      {it.vitals.map((v) => (
                        <Reading key={v.field} field={v.field} value={v.value}
                          save={(value, sure) => save(it, { vitals: { [v.field]: value }, ...(sure ? { sure } : {}) }, { vitals: it.vitals!.map((x) => (x.field === v.field ? { ...x, value } : x)) })} />
                      ))}
                    </div>
                  ) : null}
                  {day.who.kind === "doctor" ? (
                    <Area label="Consultation note (optional)" defaultValue={it.note || ""} onBlur={(e) => e.target.value !== (it.note || "") && save(it, { note: e.target.value }, { note: e.target.value })} />
                  ) : null}
                  {/* Tomorrow's treatments look like today's, so the box is not there to tick by habit. */}
                  {day.date > day.today && !it.done ? <p className="py-2 text-sm text-muted-foreground">Done can be ticked on {dayText(day.date)}.</p> : <>
                    <Tick label="Done" on={!!it.done} set={(on) => { const why = on ? notDoneYet(it.checklist ?? []) : null; setStopped(why ? it.id : null); /* The boxes go with it: a tick sent a moment ago may land after this one. */ if (!why) save(it, { done: on, ...(on && it.checklist?.length ? { checklist: Object.fromEntries(it.checklist.map((c) => [c.text, c.done])) } : {}) }, { done: on ? "now" : null }); }} />
                    {stopped === it.id && notDoneYet(it.checklist ?? []) ? <p role="alert" className="text-sm font-semibold text-destructive">Not done yet. {notDoneYet(it.checklist ?? [])}</p> : null}
                  </>}
                  <Tick label="Room ready" on={!!it.room_ready} set={(on) => save(it, { room_ready: on }, { room_ready: on })} />
                  <Btn kind="secondary" onClick={() => setRaise({ appointment_id: it.id })}>Raise an issue</Btn>
                  {said(it.id)}
                </>
              ) : over ? (
                <>
                  <span className="mt-1 text-sm font-semibold">How was it?</span>
                  <Seg<string> options={[["up", "Good"], ["down", "Not good"]]} value={it.feedback || ""} onChange={(f) => { const next = it.feedback === f ? null : (f as "up" | "down"); save(it, { feedback: next }, { feedback: next }); }} />
                  {it.feedback ? <Text label="A few words, if you like (optional)" defaultValue={it.feedback_note || ""} onBlur={(e) => e.target.value !== (it.feedback_note || "") && save(it, { feedback_note: e.target.value }, { feedback_note: e.target.value })} /> : null}
                </>
              ) : null}
            </ItemRow>
          );
        })}</ListGroup>}
      </div>
      {day.advice?.after ? <ListGroup title="From the centre, for you"><TextRow label="After treatment">{day.advice.after}</TextRow></ListGroup> : null}
      {/* A guest who feels unwell has one thing to do from here: ring, or tell someone near. Only once they are here. */}
      {!staff && !day.arrives ? <div className="mt-3">{day.phone
        ? <LinkBtn className="!h-auto py-2 text-center" target={undefined} href={`tel:${day.phone.replace(/[^+\d]/g, "")}`}>Feeling unwell? Call the centre</LinkBtn>
        : <p className="px-1 text-sm">Feeling unwell? Tell the nearest member of staff, or reception.</p>}</div> : null}
      {leavingOn ? <div className="mt-3"><ListGroup><Row title={`You leave ${leavingOn}`} /></ListGroup></div> : null}
      {day.arrives ? null : <>{mealList}{classList}</>}
      {day.details ? (() => {
        const filled = asked(day.details).filter(([k]) => k !== "email" && day.details![k]).length, need = asked(day.details).length - 1;
        return <div className="mt-3"><ListGroup><Row title="Your details" facts={readDraft(detailsDraft) ? <span className="font-semibold text-notice">Not sent yet. Open and save.</span> : filled === need ? "All filled in. Thank you." : `${filled} of ${need} filled in. ${day.arrives ? "Please add them before you arrive." : "Please add the rest."}`} trailing="›" onClick={openDetails} /></ListGroup></div>;
      })() : null}
      {day.arrives ? <>{classList}{mealList}</> : null}
      {day.feedback?.given ? feedback : null}
      <BottomSheet open={!!mine} onOpenChange={(o) => { if (!o) { setMine(null); if (readDraft(detailsDraft)) notSent(openDetails); } }} title="Your details" note="The centre needs these for your stay. Only the centre sees them." foot={<Foot label="Save my details" busy={busy} save={saveDetails} />}>
        {mine ? asked(mine).map(([k, label, type]) => <Text key={k} label={label} type={type} autoComplete={AUTOFILL[k] ?? "off"} value={mine[k] ?? ""} onChange={(e) => typeDetail({ ...mine, [k]: e.target.value })} />) : null}
      </BottomSheet>

      {isDoctor && leaving.length ? (
        <section ref={summaries} className="mt-2" aria-label={inWords("Discharge summaries")}>
          <ListGroup title={inWords("Discharge summaries")} count={leaving.length}>
            {leaving.map((l) => <Row key={l.stay_id} title={l.name} facts={`Leaves ${dayText(l.to)}${l.saved && !l.final ? " · the centre makes it final" : ""}`} trailing={l.final ? "Final" : l.saved ? "Saved" : "To write"} onClick={() => openDischarge(l.stay_id)} />)}
          </ListGroup>
        </section>
      ) : null}

      <BottomSheet open={!!seeing} onOpenChange={(o) => { if (!o) { const r = seeing!; setSeeing(null); if (planChanged) notSent(() => openReview(r)); } }} title={seeing ? `Review · ${seeing.name}` : "Review"}
        note={seeing ? `${roomOf(seeing)}Day ${seeing.day} of ${seeing.days}` : undefined} foot={<Foot label={planChanged ? "Save the plan" : seeing && settled(seeing) ? "Close" : "Seen, no change"} busy={busy} save={!planChanged && seeing && settled(seeing) ? () => setSeeing(null) : saveVisit} />}>
        {seeing ? (<>
          {seeing.seen ? <Callout title={`${seeing.seen.changed ? "Plan changed" : "Seen"} today at ${seeing.seen.at} by ${seeing.seen.by}`} actions={seeing.seen.mine ? <Btn kind="quiet" inline onClick={() => undoVisit(seeing)}>Undo</Btn> : null} /> : null}
          {sick(seeing) ? <div className="grid gap-2">{toldAll(seeing).map((u, i) => <Callout key={i} tone="alert" title={toldLine(u)}>{u.kind === "reading" ? inWords("Unusual. The therapist confirmed it.") : u.note}</Callout>)}</div> : null}
          {seeing.booked_plan ? <Callout tone="notice" title={`Booked by the centre ${dayText(seeing.booked_plan.on)}, since a doctor last saw them`}>{seeing.booked_plan.text.replace(/^Booked plan: /, "")}</Callout> : null}
          <ListGroup>
            {seeing.facts?.about?.length ? <TextRow label="About them">{seeing.facts.about.join("\n")}</TextRow> : null}
            <TextRow label="Plan now" faint={!seeing.plan}>{seeing.plan || "No plan yet"}</TextRow>
            {seeing.last && seeing.last.note.trim() === seeing.plan?.trim() ? null : <TextRow label={seeing.last ? `Last note · ${dayText(seeing.last.date)}` : "Last note"} faint={!seeing.last}>{seeing.last?.note || "No note yet: a first review."}</TextRow>}
          </ListGroup>
          {seeing.facts ? (
            <ListGroup title="This week">
              <TextRow label="Readings" faint={!seeing.facts.readings.length}>{seeing.facts.readings.length ? seeing.facts.readings.join("  ·  ") : "None recorded yet"}</TextRow>
              <TextRow label="Treatments, last 7 days" faint={!seeing.facts.treatments}>{seeing.facts.treatments || "None yet"}</TextRow>
              <TextRow label="Diet" faint={!seeing.facts.diet}>{seeing.facts.diet || "No plan chosen"}</TextRow>
            </ListGroup>
          ) : null}
          {newer ? <div ref={newerNote} className="mt-3" role="alert"><Callout tone="notice" title="Not saved: the plan changed while you were writing">Now: {seeing.plan || "no plan"}<br />Yours is below. Add what you need from the newer plan, then save.</Callout></div> : null}
          {seeing.choices?.same || seeing.choices?.plans.length ? (
            <div className="mt-4 grid gap-3">
              {seeing.choices.same ? <Btn onClick={() => choose(seeing.choices!.same!)}>Same again</Btn> : null}
              {seeing.choices.plans.length ? <Dropdown label="Or a standard plan" note={seeing.choices.example ? "Examples: check the days." : undefined} value="" onChange={(e) => choose(seeing.choices!.plans[Number(e.target.value)].text)}>
                <option value="" disabled>Choose a plan</option>
                {seeing.choices.plans.map((c, i) => <option key={c.name} value={i}>{c.name}</option>)}
              </Dropdown> : null}
            </div>
          ) : null}
          <Area label="Plan for the coming week" note="The centre books the week from this." rows={5} value={plan} onChange={(e) => setPlan(e.target.value)} />
          <Btn className="mt-3" onClick={() => { setKind("unwell"); setRaise({ patient_id: seeing.patient_id, name: seeing.name }); }}>Tell the admin: {inWords("Guest unwell")}</Btn>
          {seeing.facts ? <div className="mt-4"><ListGroup><TextRow label="Food today" faint={!seeing.facts.meals?.length}>{seeing.facts.meals?.join("\n") || "The centre's usual food"}</TextRow></ListGroup></div> : null}
        </>) : null}
      </BottomSheet>

      <BottomSheet open={!!discharge} onOpenChange={(o) => { if (!o && discharge) { const id = discharge.stay_id; setDischarge(null); if (readDraft(`discharge:${id}`)) notSent(() => openDischarge(id)); } }} title={inWords(`Discharge · ${discharge?.name.split(" ")[0] ?? ""}`)}>
        {discharge ? <DischargeForm view={discharge} admin={false} onSave={saveDischarge} onPdf={(tab) => { const url = `${API_BASE}/public/link/${token}/discharges/${discharge.stay_id}/pdf`; if (tab) tab.location.href = url; else window.open(url, "_blank"); }} /> : null}
      </BottomSheet>

      <div className={staff ? "sticky bottom-0 -mx-4 mt-4 border-t border-border bg-background px-[calc(20px-0.25rem)] py-2 print:hidden" : "mt-4 grid gap-1"}>
        {staff ? <Btn kind="destructive" className="border-[1.5px] border-destructive !px-0" onClick={() => setRaise({})}>Raise an issue or SOS</Btn> : null}
        {/* A patient's way to the centre (#273 M1): reception on WhatsApp, once the centre has set its own number. */}
        {!staff && reception ? <LinkBtn href={`https://wa.me/${reception}?text=${encodeURIComponent(`${day.who.name}: `)}`}>WhatsApp reception</LinkBtn> : null}
      </div>

      <BottomSheet open={!!raise} onOpenChange={(o) => { if (!o) { setRaise(null); setKind(""); } }} title={raise?.name ? `Tell the centre · ${raise.name}` : "Tell the centre"} note={raise?.name ? "It goes on the admin's screen in red." : "Pick what fits, add a few words, then send."}>
        <Text label="A few words (optional)" value={issueNote} onChange={(e) => setIssueNote(e.target.value)} />
        <div className="mt-3">
          <ListGroup>
            {ISSUES.filter(([k]) => raise?.patient_id ? k === "unwell" : raise?.appointment_id || !["room", "co_therapist", "patient_absent", "unwell"].includes(k)).map(([k, t]) => (
              <Row key={k} title={<span className={k === "sos" ? "text-destructive" : ""}>{t}</span>} trailing={kind === k ? "✓" : undefined} onClick={() => setKind(k)} />
            ))}
          </ListGroup>
        </div>
        <Btn kind={kind === "sos" ? "destructive" : "primary"} className="mt-3" disabled={!kind || (kind === "note" && !issueNote.trim())} onClick={sendIssue}>{kind === "sos" ? "Send SOS now" : kind === "note" && !issueNote.trim() ? "Type your note first" : "Send to the centre"}</Btn>
      </BottomSheet>
      {made && <p className="mt-6 text-center"><QuietLink href="https://ruta.jains.es">{made}</QuietLink></p>}
    </FullPage>
  );
}
