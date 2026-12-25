/**
 * Search, as a phone's calendar does it (#165, docs/design/DESIGN.md): every
 * treatment past and future, grouped by day, Upcoming / Past / All, the words
 * that matched marked. Empty, it opens on who arrives and who leaves today, the
 * people the desk is asked about, then recent searches and the therapists.
 */
import { useEffect, useState, type ReactNode } from "react";
import { API_BASE } from "@/lib/apiBase";
import type { CardAppt } from "@/components/TreatmentCard";
import { Btn, Empty, ListGroup, Loading, Row, SectionHead, dayText, Seg, chip, say } from "@/components/kit";
import { dayLine, type Week } from "@/components/TeamRooms";
import { daysOf } from "@/pages/tabs/EventsTab";
import { fetchJsonWithTimeout, type ApiProgramEvent, type UiStaff } from "@/pages/tabs/shared";
import { inWords } from '@/lib/words';

export type Hit = CardAppt & { date: string; patient_name: string; therapy_name: string; room_name: string | null; staff_names: string[] };
type Scope = "upcoming" | "past" | "all";
type PatientHit = { id: string; name: string; when: "in" | "arriving" | "past" | "none"; start: string | null; end: string | null; room: string | null; diet: string | null };

type Here = { id: string; name: string; Stays: { start_date: string; end_date: string; on_site: boolean; arriving_time: string | null; leaving_time: string | null; GuestRoom: { name: string } | null }[] };

const DAY_MS = 86400000;
// ponytail: a fixed window either side of today; widen it, or page, if a centre searches further back.
const WINDOW_DAYS = 120;
const RECENT_KEY = "recentSearches";
const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const toM = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const fmt = (iso: string) => dayText(iso);

const readRecent = (): string[] => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"); } catch { return []; } };
const remember = (q: string) => {
  const next = [q, ...readRecent().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 5);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* private window */ }
};

/** A screen or a Settings sheet Search can open, with the everyday words people type for it. `admin`: only an administrator has it. */
type Place = { title: string; facts: string; words: string[]; to: string; admin?: boolean };
const PLACES: Place[] = [
  { title: inWords("Patients"), facts: "Who is staying", words: ["guests", "residents"], to: "patients" },
  { title: "Guest rooms", facts: "Who sleeps where, and what is free", words: ["beds", "accommodation", "vacant"], to: "guestrooms" },
  { title: "Staff", facts: "Who is in, their hours and links", words: ["team", "therapists", "teachers", "doctors", "hours", "shifts"], to: "team" },
  { title: "Rooms", facts: "Where treatments happen", words: ["treatment rooms"], to: "rooms" },
  { title: "Availability", facts: "Leave, and anything not available", words: ["leave", "absent", "day off", "sick"], to: "timeoff" },
  { title: "Centre closed days", facts: "Public holidays and the centre's own days", words: ["holidays", "closed", "festivals"], to: "holidays" },
  { title: "Diet plans", facts: "Meals by plan", words: ["meals", "food", "menu", "kitchen"], to: "diet" },
  { title: "Therapies", facts: "What the centre offers", words: ["treatments", "massages"], to: "therapies" },
  { title: "Classes and events", facts: "The daily round", words: ["class", "timetable", "yoga"], to: "events" },
  { title: "What needs you", facts: "What the Menu number counts", words: ["rules", "reminders", "alerts", "notifications"], to: "rules", admin: true },
  { title: "Centre details", facts: "Name, logo, address, your words, WhatsApp", words: ["logo", "address", "currency", "whatsapp", "name"], to: "settings:centre" },
  { title: "Opening hours and holidays", facts: "Hours, open days, timezone", words: ["closing time", "timezone", "working days"], to: "settings:hours" },
  { title: "Summary header", facts: inWords("On discharge summaries"), words: ["letterhead", "discharge", "signature", "registration"], to: "settings:letterhead" },
  { title: "Packages and room prices", facts: inWords("The lists a patient's card picks from"), words: ["rates", "costs", "tariff"], to: "settings:catalogues", admin: true },
  { title: "Printed sheets", facts: "Past copies, and records for a month", words: ["copies", "records"], to: "settings:printed", admin: true },
  { title: "People with access", facts: "Who can sign in", words: ["users", "login", "accounts"], to: "settings:people", admin: true },
  { title: "Backups", facts: "Download a copy, or move the centre", words: ["export", "import", "download"], to: "settings:backups", admin: true },
  { title: "Your account", facts: "Email and password", words: ["login"], to: "settings:account" },
  { title: "Log", facts: "Everything that changed, and who changed it", words: ["history", "changes"], to: "log" },
  { title: "Help", facts: "Report a problem", words: ["support", "problem", "plan", "trial"], to: "settings:help" },
];
/** Any word of the title, or one of its everyday words, starting as typed; from three letters, or a name's first two bring half of Settings. */
const placesFor = (q: string, admin: boolean, treats: boolean) => {
  const t = q.toLowerCase();
  return t.length < 3 ? [] : PLACES.filter((p) => (admin || !p.admin) && (treats || p.to !== "therapies")
    && (p.title.toLowerCase().includes(` ${t}`) || p.title.toLowerCase().startsWith(t) || p.words.some((w) => w.startsWith(t))));
};
/** A class still to come: a past one-off or one that has ended is not what is asked for. */
const stillOn = (e: ApiProgramEvent, today: string) => {
  const last = e.end_date || (e.weekdays?.length || e.from_day ? null : e.date || e.start_date);
  return !last || last.slice(0, 10) >= today;
};

/** The text with every case-insensitive match of q marked, as React nodes: no HTML is built from what was typed. */
export function marked(text: string, q: string): ReactNode {
  if (!q) return text;
  const out: ReactNode[] = [];
  const lower = text.toLowerCase(), ql = q.toLowerCase();
  let at = 0;
  for (let i = lower.indexOf(ql); i !== -1; i = lower.indexOf(ql, at)) {
    out.push(text.slice(at, i), <mark key={i} className="rounded-sm bg-notice-bg px-px font-semibold text-notice">{text.slice(i, i + q.length)}</mark>);
    at = i + q.length;
  }
  out.push(text.slice(at));
  return out;
}

export function SearchScreen({ query, setQuery, today, nowMinutes, residents, therapists, treats, staff, events, onOpen, onOpenPatient, onOpenOut, onOpenPerson, onOpenEvent, onAdd, onGo }: {
  query: string;
  setQuery: (q: string) => void;
  /** YYYY-MM-DD and minutes past midnight, on the centre's clock. */
  today: string;
  nowMinutes: number;
  residents: string[];
  therapists: string[];
  /** Guests have treatments of their own (Settings). */
  treats: boolean;
  staff: UiStaff[];
  events: ApiProgramEvent[];
  onOpen: (hit: Hit) => void;
  onOpenPerson: (id: string) => void;
  onOpenEvent: (id: string) => void;
  /** New patient, with the name typed. */
  onAdd: (name: string) => void;
  /** A screen, or "settings:" and the sheet. */
  onGo: (to: string) => void;
  /** Opens the patient's card, past guests included (#412). */
  onOpenPatient?: (id: string) => void;
  /** A thing not available (#695): opens its entry on Availability. */
  onOpenOut?: (timeOffId: string) => void;
}) {
  const [scope, setScope] = useState<Scope>("upcoming");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [people, setPeople] = useState<PatientHit[]>([]);
  const [out, setOut] = useState<{ id: string; name: string; kind: string; when: string }[]>([]);
  const [failed, setFailed] = useState(false);
  const q = query.trim();
  // What a typed word may also name: who is in today, as the server says it, and the diet plans. Unread, the names still show.
  const [week, setWeek] = useState<Week | null>(null);
  const [diets, setDiets] = useState<{ id: string; name: string; is_active: boolean; patients?: number }[]>([]);
  const typing = !!q;
  useEffect(() => {
    if (!typing) return;
    let live = true;
    fetchJsonWithTimeout<Week>(`${API_BASE}/staff-week?start=${today}`, 6000, true).then((w) => { if (live) setWeek(w); }).catch(() => {});
    fetchJsonWithTimeout<typeof diets>(`${API_BASE}/diet-templates`, 6000, true).then((d) => { if (live) setDiets(d.filter((x) => x.is_active)); }).catch(() => {});
    return () => { live = false; };
  }, [typing, today]);
  // Read when Search opens, so a guest added a minute ago is there. Unread, the rest still helps.
  const [here, setHere] = useState<Here[] | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`${API_BASE}/patients?resident_on=${today}`).then((r) => (r.ok ? r.json() : [])).catch(() => []).then((d) => { if (live) setHere(Array.isArray(d) ? d : []); });
    return () => { live = false; };
  }, [today]);

  useEffect(() => {
    if (!q) { setHits(null); setPeople([]); setOut([]); return; }
    // Typed, not submitted: wait for a pause so each letter is not a request.
    const t = setTimeout(() => {
      fetch(`${API_BASE}/appointments/search?q=${encodeURIComponent(q)}&from=${shift(today, -WINDOW_DAYS)}&to=${shift(today, WINDOW_DAYS)}`)
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d) => { setFailed(false); setHits(Array.isArray(d.hits) ? d.hits : []); setPeople(Array.isArray(d.patients) ? d.patients : []); setOut(Array.isArray(d.out) ? d.out : []); })
        .catch(() => { setFailed(true); setHits([]); setPeople([]); setOut([]); });
    }, 250);
    return () => clearTimeout(t);
  }, [q, today]);

  if (!q) {
    const chips = (title: string, list: string[]) => list.length ? (
      <>
        <SectionHead>{title}</SectionHead>
        <div className="flex flex-wrap gap-1.5">{list.map((x) => <button key={x} type="button" className={chip} onClick={() => setQuery(x)}>{x}</button>)}</div>
      </>
    ) : null;
    if (here === null) return <Loading rows={3} />;
    const day = (iso: string) => iso.slice(0, 10);
    const stays = here.flatMap((p) => p.Stays.filter((s) => day(s.start_date) <= today && day(s.end_date) >= today).map((s) => ({ p, s }))).sort((a, b) => a.p.name.localeCompare(b.p.name));
    // A visit within the day arrives; it is not listed again as leaving.
    const arriving = stays.filter(({ s }) => day(s.start_date) === today), leaving = stays.filter(({ s }) => day(s.end_date) === today && day(s.start_date) !== today);
    const people = (title: string, list: typeof stays, fact: (s: Here["Stays"][number]) => string) => list.length && onOpenPatient ? (
      <ListGroup title={title} count={list.length}>
        {list.map(({ p, s }) => <Row key={p.id} title={p.name} facts={[s.GuestRoom?.name, fact(s)].filter(Boolean).join(" · ") || undefined} trailing="›" onClick={() => onOpenPatient(p.id)} />)}
      </ListGroup>
    ) : null;
    return <div>
      {people("Arriving today", arriving, (s) => [s.arriving_time && `arrives ${s.arriving_time}`, day(s.end_date) === today ? (s.on_site ? "leaves today" : inWords("Day patient")) : `leaves ${fmt(day(s.end_date))}`].filter(Boolean).join(" · "))}
      {people("Leaving today", leaving, (s) => (s.leaving_time ? `leaves ${s.leaving_time}` : ""))}
      {chips("Recent", readRecent())}{arriving.length || leaving.length ? null : chips(inWords("Patients"), residents.slice(0, 6))}{chips(inWords("Therapists"), therapists)}
    </div>;
  }

  const isPast = (h: Hit) => h.date < today || (h.date === today && toM(h.start_time) + h.duration_minutes <= nowMinutes);
  const all = hits || [];
  let shown = all.filter((h) => scope === "all" || (scope === "past") === isPast(h));
  if (scope === "past") shown = [...shown].reverse();
  shown = shown.slice(0, 50);
  const days: [string, Hit[]][] = [];
  for (const h of shown) {
    if (days.length && days[days.length - 1][0] === h.date) days[days.length - 1][1].push(h);
    else days.push([h.date, [h]]);
  }
  const heading = (iso: string) => iso === today ? "Today" : iso === shift(today, 1) ? "Tomorrow" : iso === shift(today, -1) ? "Yesterday" : fmt(iso);

  const stayLine = (p: PatientHit) => p.when === "in" ? ["In house", p.room, p.diet].filter(Boolean).join(" · ")
    : p.when === "arriving" ? `Arrives ${fmt(p.start!)}` : p.when === "past" ? `Stayed until ${fmt(p.end!)}` : "No stay yet";

  const has = (name: string) => name.toLowerCase().includes(q.toLowerCase());
  const team = staff.filter((s) => has(s.name));
  // The day the staff fact is about is the first of the week asked for: the centre's today.
  const inToday = (s: UiStaff) => {
    if (s.status !== "Active") return "Not working here now";
    const line = dayLine(week?.rows.find((r) => r.id === String(s.id))?.days[0]);
    return [s.role === "doctor" ? "Doctor" : inWords("Therapist"), line && `Today: ${line}`].filter(Boolean).join(" · ");
  };
  // A group's own classes are on the group's sheet, as on Classes and events.
  const classes = events.filter((e) => has(e.activity_name) && stillOn(e, today) && (e as ApiProgramEvent & { patients_scope?: string | null }).patients_scope !== "group");
  const plans = diets.filter((d) => has(d.name));
  const places = placesFor(q, localStorage.getItem("authRole") === "Admin", treats);
  const others = people.length + out.length + team.length + classes.length + plans.length + places.length;
  const tap = (run: () => void) => () => { remember(q); run(); };

  return (
    <div>
      {onOpenPatient && people.length ? (
        <ListGroup title={inWords("Patients")} count={Math.min(people.length, 5)}>
          {people.slice(0, 5).map((p) => (
            <Row key={p.id} onClick={() => { remember(q); onOpenPatient(p.id); }} title={marked(p.name, q)} facts={stayLine(p)} />
          ))}
        </ListGroup>
      ) : null}
      {team.length ? (
        <ListGroup title="Staff" count={team.length}>
          {team.map((s) => <Row key={s.id} title={marked(s.name, q)} facts={inToday(s)} trailing="›" onClick={tap(() => onOpenPerson(String(s.id)))} />)}
        </ListGroup>
      ) : null}
      {classes.length ? (
        <ListGroup title="Classes and events" count={classes.length}>
          {classes.map((e) => <Row key={e.id} title={marked(e.activity_name, q)} facts={[daysOf(e), staff.find((s) => String(s.id) === String(e.staff_id))?.name].filter(Boolean).join(" · ")} trailing={`${e.start_time}–${e.end_time}`} onClick={tap(() => onOpenEvent(String(e.id)))} />)}
        </ListGroup>
      ) : null}
      {out.length ? (
        <ListGroup title="Not available" count={out.length}>
          {out.map((o) => <Row key={o.id} title={marked(o.name, q)} facts={`${o.kind} · ${o.when}`} trailing={onOpenOut ? "›" : undefined} onClick={onOpenOut ? () => { remember(q); onOpenOut(o.id); } : undefined} />)}
        </ListGroup>
      ) : null}
      {plans.length || places.length ? (
        <ListGroup title="Screens and settings" count={plans.length + places.length}>
          {plans.map((d) => <Row key={d.id} title={marked(d.name, q)} facts={`Diet plan${d.patients ? ` · ${d.patients} now or coming` : ""}`} trailing="›" onClick={tap(() => onGo("diet"))} />)}
          {places.map((x) => <Row key={x.to} title={marked(x.title, q)} facts={x.facts} trailing="›" onClick={tap(() => onGo(x.to))} />)}
        </ListGroup>
      ) : null}
      {/* Upcoming and Past sort bookings: with none there is nothing to sort, and "none match" under what was found reads as a miss. */}
      {all.length || (hits === null && !others) ? <div className="pt-3"><Seg<Scope> options={[["upcoming", "Upcoming"], ["past", "Past"], ["all", "All"]]} value={scope} onChange={setScope} /></div> : null}
      {hits === null ? (others ? null : <Loading rows={3} />)
        : failed ? <Empty text="Search needs a connection. Try again when the signal is back." />
        : !all.length ? (others ? null : <Empty text={`Nothing matches “${q}”. Try a name, a room, a class or a setting.`} action={<Btn inline onClick={() => onAdd(q)}>{inWords("New patient")}: {q}</Btn>} />)
        : shown.length === 0 ? <Empty text={`No ${scope === "all" ? "" : `${scope} `}${treats ? "treatments" : "bookings"} match “${q}”.`} action={<Btn inline onClick={() => setScope("all")}>Show all {all.length}</Btn>} />
        : days.map(([iso, list]) => (
          <ListGroup key={iso} title={heading(iso) === fmt(iso) ? heading(iso) : `${heading(iso)} · ${fmt(iso)}`} count={list.length}>
            {list.map((h) => {
              const p = isPast(h);
              const others = h.staff_names.filter(Boolean);
              return (
                <Row key={h.id} onClick={() => { remember(q); onOpen(h); }}
                  title={<span className={p ? "font-medium text-muted-foreground" : ""}>{h.status === "no_show" ? <s>{marked(h.patient_name, q)}</s> : marked(h.patient_name, q)}</span>}
                  facts={<>{marked(say(h.therapy_name), q)} · {others.length ? <>with {others.map((n, i) => <span key={i}>{i ? " & " : ""}{marked(n, q)}</span>)}</> : inWords("no therapist")} · {marked(h.room_name || "No room", q)}</>}
                  trailing={<span className="tabular-nums">{h.start_time}<small className="block text-sm">{hm(toM(h.start_time) + h.duration_minutes)}</small></span>} />
              );
            })}
          </ListGroup>
        ))}
    </div>
  );
}
