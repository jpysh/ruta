import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Area, Btn, FullPage, Group, Seg, Text, Tick, TimeList, noteText, pair, plural, timesBetween } from "@/components/kit";
import { API_BASE } from "@/lib/apiBase";
import { KindPick, useKinds } from "@/components/KindPick";
import { FromFile, ResidentRows, checkWithStay, redFirst, type Resident } from "@/components/ResidentImport";
import { previewWords, inWords } from '@/lib/words';
import { stayDays } from '@/pages/tabs/shared';

type Sex = "" | "female" | "male";
type Named = { name: string; gender: Sex };
type Item = { id: string; name: string; on: boolean };

/** One name per line, or between commas for the team (#952; a patient may be written "Surname, First"), as typed or pasted from WhatsApp or a spreadsheet; a gender already chosen survives an edit. */
const names = (text: string, before: Named[], commas = true): Named[] =>
  [...new Set(text.split(commas ? /[\r\n,]+/ : /\r?\n/).map((l) => l.replace(/^[\s\d.)-]+/, "").trim()).filter(Boolean))]
    .map((name) => ({ name, gender: before.find((b) => b.name === name)?.gender ?? "" }));

const centreDay = (tz: string, plusDays = 0) => {
  const d = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  return new Date(Date.parse(`${d}T00:00:00Z`) + plusDays * 86400000).toISOString().slice(0, 10);
};

/** A woman or a man for each name: therapists are matched by it, so it is asked, never guessed. */
function WhoIs({ people, set }: { people: Named[]; set: Dispatch<SetStateAction<Named[]>> }) {
  return (
    <div className="mt-2 grid gap-2">
      {people.map((p, i) => (
        <div key={p.name} className="grid grid-cols-[1fr_auto] items-center gap-3">
          <span className="min-w-0 truncate text-base">{p.name}</span>
          <Seg<Sex> options={[["female", "Woman"], ["male", "Man"]]} value={p.gender} onChange={(g) => set((all) => all.map((x, j) => (j === i ? { ...x, gender: g } : x)))} />
        </div>
      ))}
    </div>
  );
}

/**
 * Make it mine (#729): three steps from the example centre to tomorrow's day.
 * The team, the rooms and therapies they give, and tomorrow's residents, each
 * booked a consultation. Prices and the rest stay as the example has
 * them and are changed in Settings when the centre wants.
 */
export default function MakeItMine() {
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [centre, setCentre] = useState("");
  // The example is Ayurveda, and its rooms and therapies are kept by id. Another kind (#1453) brings its own, by name.
  const kinds = useKinds();
  const [kind, setKind] = useState("ayurveda");
  const [example, setExample] = useState<{ rooms: Item[]; therapies: Item[] }>({ rooms: [], therapies: [] });
  const [classes, setClasses] = useState<string[]>([]);
  const pickKind = (id: string) => {
    const k = kinds.find((x) => x.id === id);
    if (!k) return;
    setKind(id); setClasses([]); previewWords(k);
    setRooms(id === "ayurveda" ? example.rooms : k.rooms.map((name) => ({ id: name, name, on: true })));
    setTherapies(id === "ayurveda" ? example.therapies : k.therapies.map((t) => ({ id: t.name, name: t.name, on: t.common })).sort((a, b) => a.name.localeCompare(b.name)));
  };
  const [tz, setTz] = useState("Asia/Kolkata");
  // Asked, not assumed: treatments are only offered inside these (#1418).
  const [opens, setOpens] = useState("09:00");
  const [closes, setCloses] = useState("20:00");
  const [whatsapp, setWhatsapp] = useState("");
  const [doctorsText, setDoctorsText] = useState("");
  const [therapistsText, setTherapistsText] = useState("");
  const [doctors, setDoctors] = useState<Named[]>([]);
  const [therapists, setTherapists] = useState<Named[]>([]);
  const [rooms, setRooms] = useState<Item[]>([]);
  const [opd, setOpd] = useState("OPD");
  const [therapies, setTherapies] = useState<Item[]>([]);
  const [residentsText, setResidentsText] = useState("");
  const [otherText, setOtherText] = useState("");
  const [residents, setResidents] = useState<Named[]>([]);
  // Which steps ask what follows the two facts the kind starts with, never its name.
  const { own_treatments: treats = true, doctor_sees_guests: seen = true } = kinds.find((k) => k.id === kind) ?? {};
  /** The stay of a patient whose line gives no dates. */
  const tomorrow = centreDay(tz, 1), usualLeaving = centreDay(tz, treats ? 14 : 7);
  // Rows pasted from a spreadsheet, read from a file or written with their dates carry their own dates (#741); names alone arrive tomorrow.
  const [sheet, setSheet] = useState<Resident[]>([]);
  // Typing sends each letter; only the answer to the newest counts.
  const asked = useRef(0);
  const readResidents = async (text: string, file = false) => {
    const mine = ++asked.current;
    setResidentsText(text);
    if (file || text.includes("\t") || /\d\s*(?:st|nd|rd|th)?\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\d[/.-]\d/i.test(text)) {
      const got = await checkWithStay(text, tomorrow, usualLeaving);
      if (mine !== asked.current) return;
      setResidents([]); setSheet(redFirst(got));
    } else { setSheet([]); setResidents(names(text, residents, false)); }
  };

  useEffect(() => {
    fetch(`${API_BASE}/settings`).then((r) => r.json()).then((s) => {
      // An old link to this page opens the app: setup is for the example only.
      if (s?.demo_data === false) { navigate("/admin/schedule", { replace: true }); return; }
      // The example's own name is not the centre's; a trial's sign-up already gave the real one.
      if (s?.centre_name && s.centre_name !== "Himalaya Ayurveda Retreat") setCentre(s.centre_name);
      if (s?.timezone) setTz(s.timezone);
      if (s?.opening_time && s?.closing_time) { setOpens(s.opening_time); setCloses(s.closing_time); }
      setWhatsapp(s?.support_whatsapp || "");
    }).catch(() => {});
    // The consultation room is asked for on its own (#1147), so the treatment rooms leave out any a consultation fits.
    Promise.all([fetch(`${API_BASE}/rooms`).then((r) => r.json()), fetch(`${API_BASE}/therapies`).then((r) => r.json())]).then(([rl, tl]) => {
      const list: { id: string; name: string; is_active?: boolean; is_consultation?: boolean; required_amenities?: string[] }[] = Array.isArray(tl) ? tl : [];
      const needs = list.find((t) => t.is_consultation)?.required_amenities ?? [];
      const isOpd = (r: { amenities?: string[] }) => needs.length > 0 && needs.every((a) => r.amenities?.includes(a));
      const mine = (Array.isArray(rl) ? rl : []).filter((r) => r.is_active !== false && !isOpd(r)).map((r) => ({ id: r.id, name: r.name, on: true }));
      const given = (list.filter((t) => t.is_active !== false && !t.is_consultation).map((t) => ({ id: t.id, name: t.name, on: true })).sort((a, b) => a.name.localeCompare(b.name)));
      setExample({ rooms: mine, therapies: given }); setRooms(mine); setTherapies(given);
    }).catch(() => {});
  }, [navigate]);

  const team = [...(seen ? doctors : []).map((p) => ({ ...p, doctor: true })), ...therapists.map((p) => ({ ...p, doctor: false }))];
  const teamOk = !!centre.trim() && (!seen || doctors.length > 0) && (!treats || therapists.length > 0) && team.every((p) => p.gender);
  // Pasted therapies (#1308): a name the example already has is ticked, never made twice.
  const pasted = names(otherText, []).map((p) => p.name);
  const known = (n: string) => therapies.find((t) => t.name.toLowerCase() === n.toLowerCase());
  const fresh = pasted.filter((n) => !known(n));
  const kept = therapies.filter((t) => t.on || pasted.some((n) => known(n) === t));
  const offered = kinds.find((k) => k.id === kind)?.classes ?? [];
  const kitOk = (!seen || !!opd.trim()) && (!treats || (rooms.some((r) => r.on && r.name.trim()) && kept.length + fresh.length > 0));
  const residentsOk = sheet.length ? sheet.every((p) => !p.problems.length) : residents.every((p) => p.gender);
  const arriving = sheet.length ? sheet.length : residents.length;

  const finish = async () => {
    setBusy(true);
    try {
      const res = await fetch(`${API_BASE}/settings/make-it-mine`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          centre_name: centre.trim(), kind, classes, team, opening_time: opens, closing_time: closes,
          rooms: rooms.filter((r) => r.on && r.name.trim()).map((r) => ({ id: r.id, name: r.name.trim() })),
          consult_room: opd.trim() || undefined,
          therapy_ids: treats ? kept.map((t) => t.id) : [], new_therapies: treats ? fresh : [],
        }),
      });
      if (!res.ok) { toast.error((await res.json().catch(() => ({})))?.error || "Your centre was not saved. Try again."); return; }
      // Each resident through the same door as one added by hand, so the consultation passes the same checks.
      let booked = 0, added = 0;
      const list = sheet.length ? sheet : residents.map((p) => ({ ...p, arriving: tomorrow, leaving: usualLeaving, phone: "" }));
      for (const p of list) {
        const { slots = [] } = !seen ? {} : await fetch(`${API_BASE}/consultations/next?date=${p.arriving}`).then((r) => r.json()).catch(() => ({}));
        const visit = slots.find((s: { date: string }) => s.date === p.arriving);
        const r = await fetch(`${API_BASE}/patients`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: p.name, gender: p.gender, phone: p.phone || undefined, on_site: true, stay: { start_date: p.arriving, end_date: p.leaving },
            consultation: visit ? { date: visit.date, start_time: visit.start_time, staff_id: visit.staff_id, room_id: visit.room_id } : undefined }),
        });
        if (r.ok) { added++; if (visit) booked++; }
      }
      toast.success(list.length === 0 ? `Welcome, ${centre.trim()}`
        : added < list.length ? inWords(`${added} of ${list.length} patients added. Add the rest from Patients.`)
        : !seen ? `${plural(added, "patient")} added.`
        : booked < added ? `${plural(added, "patient")} added; ${booked} consultations fit tomorrow. Book the rest from each card.`
        : sheet.length ? `${plural(added, "patient")} added, each with a consultation on arrival.`
        : `${plural(added, "patient")} arrive tomorrow, each with a consultation.`);
      navigate(`/admin/schedule?date=${tomorrow}`);
      setTimeout(() => window.location.reload(), 400);
    } finally { setBusy(false); }
  };

  // A greyed button says what it waits for (#841).
  const foot = (ok: boolean, label: string, back?: number, why?: string) => (
    <div className="mt-5 grid gap-1">
      {!ok && why && !busy ? <p className={`${noteText} text-center`}>{why}</p> : null}
      <Btn kind="primary" type="submit" disabled={!ok || busy}>{label}</Btn>
      {back ? <Btn kind="quiet" disabled={busy} onClick={() => setStep(back)}>Back</Btn> : <Btn kind="quiet" disabled={busy} onClick={() => navigate("/admin/schedule")}>Not now</Btn>}
    </div>
  );
  const TITLES = ["", "Who works here?", treats ? "Your rooms and therapies" : "Your rooms and classes", "Who arrives tomorrow?"];

  return (
    <FullPage title={step === 3 && sheet.length ? "Who is arriving?" : TITLES[step]} note={`Step ${step} of 3. The example goes when you finish; the rest is in Settings.`}>
      {step === 1 && (
        <form onSubmit={(e) => { e.preventDefault(); setStep(2); }}>
          {/* The link's padding makes it 44 high to a thumb without spacing out the sentence's lines. */}
          {whatsapp ? <p className={`mt-3 ${noteText}`}>Rather we set it up? <a className="py-3.5 font-semibold underline" href={`https://wa.me/${whatsapp.replace(/\D/g, "")}`}>Send us your list on WhatsApp</a>, free during the trial.</p> : null}
          {kinds.length ? <KindPick kinds={kinds} value={kind} onChange={pickKind} note="Which therapies, rooms, diets and packages you start from. All of it can be changed." /> : null}
          <Text label="Centre name" value={centre} onChange={(e) => setCentre(e.target.value)} note="On the app and the printed day sheet." />
          <div className={pair}>
            <TimeList label="Opens" value={opens} onChange={(t) => { setOpens(t); if (closes <= t) setCloses("23:30"); }} times={timesBetween("04:00", "14:00", 30)} />
            <TimeList label="Closes" value={closes} onChange={setCloses} times={timesBetween("12:00", "23:30", 30)} after={opens} />
          </div>
          {seen ? <>
            <Area label="Doctors" rows={3} value={doctorsText} placeholder={"One name per line"} note={inWords("They see each new patient first.")}
              onChange={(e) => { setDoctorsText(e.target.value); setDoctors(names(e.target.value, doctors)); }} />
            <WhoIs people={doctors} set={setDoctors} />
          </> : null}
          <Area label={treats ? inWords("Therapists") : inWords("Therapists (optional)")} rows={10} value={therapistsText} placeholder={"One name per line, or Asha, Ravi, Meera"}
            note="Each name below gets its own Woman or Man choice."
            onChange={(e) => { setTherapistsText(e.target.value); setTherapists(names(e.target.value, therapists)); }} />
          <WhoIs people={therapists} set={setTherapists} />
          {foot(teamOk, "Continue", undefined, !centre.trim() ? "Add the centre's name." : seen && !doctors.length ? "Add at least one doctor." : treats && !therapists.length ? inWords("Add at least one therapist.") : "Choose Woman or Man for each person.")}
        </form>
      )}

      {step === 2 && (
        <form onSubmit={(e) => { e.preventDefault(); setStep(3); }}>
          {rooms.length ? <Group label={treats ? "Treatment rooms" : "Rooms for classes"} note="Rename them as your centre calls them; untick any you do not have.">
            {rooms.map((r, i) => (
              <div key={r.id} className="grid grid-cols-[auto_1fr] items-center gap-3">
                <Tick label="" on={r.on} set={(on) => setRooms((all) => all.map((x, j) => (j === i ? { ...x, on } : x)))} />
                <input aria-label={`Room ${i + 1}`} className="h-11 rounded-xl border border-input bg-background px-3 text-base" value={r.name} disabled={!r.on}
                  onChange={(e) => { const name = e.target.value; setRooms((all) => all.map((x, j) => (j === i ? { ...x, name } : x))); }} />
              </div>
            ))}
          </Group> : null}
          {seen ? <Group label="Consultation room" note="Where the doctor sees residents. Rename it as your centre calls it.">
            <input aria-label="Consultation room" className="h-11 rounded-xl border border-input bg-background px-3 text-base" value={opd} onChange={(e) => setOpd(e.target.value)} />
          </Group> : null}
          {treats ? <>
          <Group label="Therapies you give" note={`${therapies.filter((t) => t.on).length} of ${therapies.length}. Tick what you give; lengths and prices are in Settings.`}>
            {therapies.map((t, i) => <Tick key={t.id} label={t.name} on={t.on} set={(on) => setTherapies((all) => all.map((x, j) => (j === i ? { ...x, on } : x)))} />)}
          </Group>
          <Area label="Other therapies you give" rows={4} value={otherText} placeholder={"One per line, or paste a list"} onChange={(e) => setOtherText(e.target.value)}
            note={fresh.length ? `Adds ${fresh.join(", ")}: an hour each, in any room. Change either in Therapies.` : "Copied from WhatsApp or a spreadsheet."} />
          </> : null}
          {offered.length ? <Group label="Classes and meals you run (optional)" note="Tick what your day has. The hours and who leads them are in Classes and events.">
            {offered.map((c) => <Tick key={c.name} label={`${c.name}, ${c.start} to ${c.end}${c.stay ? ` · ${stayDays(...c.stay).replace(/^[LD]/, (x) => x.toLowerCase())}` : ""}`} on={classes.includes(c.name)} set={(on) => setClasses((all) => (on ? [...all, c.name] : all.filter((n) => n !== c.name)))} />)}
          </Group> : null}
          {foot(kitOk, "Continue", 1, !treats ? "Name the consultation room." : seen ? "Name the consultation room, and keep at least one treatment room and one therapy." : "Keep at least one treatment room and one therapy.")}
        </form>
      )}

      {step === 3 && (
        <form onSubmit={(e) => { e.preventDefault(); void finish(); }}>
          <Area label={inWords("Patients")} rows={8} value={residentsText} placeholder={"One name per line, or paste a list"}
            note={`Each gets ${seen ? "a consultation tomorrow and " : ""}a ${treats ? "two-week" : "week's"} stay; change ${seen ? "either" : "it"} on their card. Lines with dates keep their own.`}
            onChange={(e) => void readResidents(e.target.value)} />
          <FromFile onText={(t) => readResidents(t, true)} />
          {sheet.length ? <ResidentRows rows={sheet} set={setSheet} /> : <WhoIs people={residents} set={setResidents} />}
          {foot(residentsOk && !busy, busy ? "Setting up…" : arriving ? `Plan ${sheet.length ? "arrivals" : "tomorrow"} for ${plural(arriving, "patient")}` : inWords("Finish without patients"), 2, sheet.length ? "Fix the rows in red first." : inWords("Choose Woman or Man for each patient."))}
        </form>
      )}
    </FullPage>
  );
}
