import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Area, Btn, Callout, FullPage, Group, Loading, Seg, Text, Tick, TimeList, dayText, noteText, pair, plural, properNoun, saveError, timesBetween } from "@/components/kit";
import { API_BASE } from "@/lib/apiBase";
import { KindPick, loadKinds, type Kind } from "@/components/KindPick";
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

/** What most such centres give comes first and ticked; the rest follows by name. */
const tickedFirst = (a: Item, b: Item) => Number(b.on) - Number(a.on) || a.name.localeCompare(b.name);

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
 * What has been typed so far, for this tab only: it holds guests' names, so it never goes to localStorage. The phone's
 * Back and a reload find it again; finishing or Not now clears it.
 */
const DRAFT = "makeItMine";
type Draft = { reached: number; kind: string; centre: string; opens: string; closes: string; doctorsText: string; therapistsText: string; doctors: Named[]; therapists: Named[]; rooms: Item[]; opd: string; therapies: Item[]; classes: string[]; otherText: string; residentsText: string; residents: Named[]; sheet: Resident[] };
const readDraft = (): Partial<Draft> => {
  try {
    const d = JSON.parse(sessionStorage.getItem(DRAFT) || "{}");
    return ["doctors", "therapists", "rooms", "therapies", "classes", "residents", "sheet"].every((k) => Array.isArray(d[k])) ? d : {};
  } catch { return {}; }
};
const clearDraft = () => { try { sessionStorage.removeItem(DRAFT); } catch { /* nothing was kept */ } };

type Arrival = Pick<Resident, "name" | "gender" | "arriving" | "leaving" | "phone">;
/** How it went: who was added, whose consultation did not fit, and who was not added and why. */
type Done = { added: Arrival[]; unseen: string[]; failed: { who: Arrival; why: string }[] };

/**
 * Make it mine (#729): three steps from the example centre to tomorrow's day.
 * The team, the rooms and therapies they give, and tomorrow's residents, each
 * booked a consultation. Prices and the rest stay as the example has
 * them and are changed in Settings when the centre wants.
 */
export default function MakeItMine() {
  const navigate = useNavigate();
  const [draft] = useState(readDraft);
  // The step is in the address, so the phone's Back goes one step back; never past what this tab has filled in.
  const [params, setParams] = useSearchParams();
  const [reached, setReached] = useState(draft.reached ?? 1);
  const step = Math.min(Number(params.get("step")) || 1, reached);
  const go = (to: number) => { setReached(Math.max(reached, to)); setParams({ step: String(to) }); };
  const [ready, setReady] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [busy, setBusy] = useState(false);
  const [centre, setCentre] = useState(draft.centre ?? "");
  // The example is Ayurveda, and its rooms and therapies are kept by id. Another kind (#1453) brings its own, by name.
  const [kinds, setKinds] = useState<Kind[]>([]);
  const [kind, setKind] = useState(draft.kind ?? "ayurveda");
  const [example, setExample] = useState<{ rooms: Item[]; therapies: Item[] }>({ rooms: [], therapies: [] });
  const [classes, setClasses] = useState<string[]>(draft.classes ?? []);
  const pickKind = (id: string) => {
    const k = kinds.find((x) => x.id === id);
    if (!k) return;
    setKind(id); setClasses([]); previewWords(k);
    setRooms(id === "ayurveda" ? example.rooms : k.rooms.map((name) => ({ id: name, name, on: true })));
    setTherapies(id === "ayurveda" ? example.therapies : k.therapies.map((t) => ({ id: t.name, name: t.name, on: t.common })).sort(tickedFirst));
  };
  const [tz, setTz] = useState("Asia/Kolkata");
  // Asked, not assumed: treatments are only offered inside these (#1418).
  const [opens, setOpens] = useState(draft.opens ?? "09:00");
  const [closes, setCloses] = useState(draft.closes ?? "20:00");
  const [whatsapp, setWhatsapp] = useState("");
  const [doctorsText, setDoctorsText] = useState(draft.doctorsText ?? "");
  const [therapistsText, setTherapistsText] = useState(draft.therapistsText ?? "");
  const [doctors, setDoctors] = useState<Named[]>(draft.doctors ?? []);
  const [therapists, setTherapists] = useState<Named[]>(draft.therapists ?? []);
  const [rooms, setRooms] = useState<Item[]>(draft.rooms ?? []);
  const [opd, setOpd] = useState(draft.opd ?? "OPD");
  const [therapies, setTherapies] = useState<Item[]>(draft.therapies ?? []);
  const [residentsText, setResidentsText] = useState(draft.residentsText ?? "");
  const [otherText, setOtherText] = useState(draft.otherText ?? "");
  const [residents, setResidents] = useState<Named[]>(draft.residents ?? []);
  // Which steps ask what follows the two facts the kind starts with, never its name.
  const { own_treatments: treats = true, doctor_sees_guests: seen = true } = kinds.find((k) => k.id === kind) ?? {};
  /** The stay of a patient whose line gives no dates. */
  const tomorrow = centreDay(tz, 1), usualLeaving = centreDay(tz, treats ? 14 : 7);
  // Rows pasted from a spreadsheet, read from a file or written with their dates carry their own dates (#741); names alone arrive tomorrow.
  const [sheet, setSheet] = useState<Resident[]>(draft.sheet ?? []);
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
    if (!ready || done) return;
    try { sessionStorage.setItem(DRAFT, JSON.stringify({ reached, kind, centre, opens, closes, doctorsText, therapistsText, doctors, therapists, rooms, opd, therapies, classes, otherText, residentsText, residents, sheet } satisfies Draft)); } catch { /* not kept: the page still works */ }
  }, [ready, done, reached, kind, centre, opens, closes, doctorsText, therapistsText, doctors, therapists, rooms, opd, therapies, classes, otherText, residentsText, residents, sheet]);
  const over = !!done;
  // Each step starts at its top: step 2 opened past its rooms, at the depth of step 1's button.
  useEffect(() => { window.scrollTo(0, 0); }, [step, over]);
  // The example is still in the app's memory; leaving by the phone's Back must clear it as the buttons do.
  useEffect(() => (over ? () => window.location.reload() : undefined), [over]);
  // A kind kept in the draft brings its own words back.
  useEffect(() => { const k = kinds.find((x) => x.id === draft.kind); if (k) previewWords(k); }, [kinds, draft.kind]);

  useEffect(() => {
    const settings = fetch(`${API_BASE}/settings`).then((r) => r.json()).then((s) => {
      // An old link to this page opens the app: setup is for the example only.
      if (s?.demo_data === false) { clearDraft(); navigate("/admin/schedule", { replace: true }); return false; }
      // The example's own name is not the centre's; a trial's sign-up already gave the real one.
      if (!draft.centre && s?.centre_name && s.centre_name !== "Himalaya Ayurveda Retreat") setCentre(s.centre_name);
      if (s?.timezone) setTz(s.timezone);
      if (!draft.opens && s?.opening_time && s?.closing_time) { setOpens(s.opening_time); setCloses(s.closing_time); }
      setWhatsapp(s?.support_whatsapp || "");
      return true;
    }).catch(() => true);
    // The consultation room is asked for on its own (#1147), so the treatment rooms leave out any a consultation fits.
    const lists = Promise.all([fetch(`${API_BASE}/rooms`).then((r) => r.json()), fetch(`${API_BASE}/therapies`).then((r) => r.json()), loadKinds()]).then(([rl, tl, kl]) => {
      setKinds(kl);
      const usual = kl.find((k) => k.id === "ayurveda")?.therapies.filter((t) => t.common).map((t) => t.name);
      const list: { id: string; name: string; is_active?: boolean; is_consultation?: boolean; required_amenities?: string[] }[] = Array.isArray(tl) ? tl : [];
      const needs = list.find((t) => t.is_consultation)?.required_amenities ?? [];
      const isOpd = (r: { amenities?: string[] }) => needs.length > 0 && needs.every((a) => r.amenities?.includes(a));
      const mine = (Array.isArray(rl) ? rl : []).filter((r) => r.is_active !== false && !isOpd(r)).map((r) => ({ id: r.id, name: r.name, on: true }));
      const given = (list.filter((t) => t.is_active !== false && !t.is_consultation).map((t) => ({ id: t.id, name: t.name, on: !usual || usual.includes(t.name) })).sort(tickedFirst));
      setExample({ rooms: mine, therapies: given });
      if (!draft.rooms?.length) setRooms(mine);
      if (!draft.therapies?.length) setTherapies(given);
    }).catch(() => {});
    // Shown once both are in: an answer that came late wrote over what was already typed.
    void Promise.all([settings, lists]).then(([ours]) => { if (ours) setReady(true); });
  }, [navigate, draft]);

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

  /** Each resident through the same door as one added by hand, so the consultation passes the same checks. */
  const add = async (list: Arrival[], before: Done) => {
    const out: Done = { added: [...before.added], unseen: [...before.unseen], failed: [] };
    for (const p of list) {
      const { slots = [] } = !seen ? {} : await fetch(`${API_BASE}/consultations/next?date=${p.arriving}`).then((r) => r.json()).catch(() => ({}));
      const visit = slots.find((s: { date: string }) => s.date === p.arriving);
      const r = await fetch(`${API_BASE}/patients`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: p.name, gender: p.gender, phone: p.phone || undefined, on_site: true, stay: { start_date: p.arriving, end_date: p.leaving },
          consultation: visit ? { date: visit.date, start_time: visit.start_time, staff_id: visit.staff_id, room_id: visit.room_id } : undefined }),
      });
      if (!r.ok) { out.failed.push({ who: p, why: await saveError(r) }); continue; }
      out.added.push(p);
      if (seen && !visit) out.unseen.push(p.name);
    }
    // The box below says it by name; the app's own "No signal" toast would cover the button at large text.
    if (out.failed.length) toast.dismiss("not-saved");
    setDone(out);
  };
  const again = async (d: Done) => { setBusy(true); try { await add(d.failed.map((f) => f.who), d); } finally { setBusy(false); } };

  const print = async (day: string) => {
    // Opened before the wait: a phone blocks a window opened after one.
    const tab = window.open("", "_blank");
    setBusy(true);
    try {
      const res = await fetch(`${API_BASE}/daily-schedule-pdf?date=${day}&view=all`);
      if (!res.ok) throw new Error("no sheet");
      const url = URL.createObjectURL(await res.blob());
      if (tab) { tab.location.href = url; return; }
      const a = document.createElement("a");
      a.href = url; a.download = `ayurcalm-all-sheets-${day}.pdf`; a.click();
    } catch { tab?.close(); toast.error("The PDF could not be made. Try again."); } finally { setBusy(false); }
  };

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
      clearDraft();
      await add(sheet.length ? sheet : residents.map((p) => ({ ...p, arriving: tomorrow, leaving: usualLeaving, phone: "" })), { added: [], unseen: [], failed: [] });
    } finally { setBusy(false); }
  };

  // A greyed button says what it waits for (#841).
  const foot = (ok: boolean, label: string, back?: number, why?: string) => (
    <div className="mt-5 grid gap-1">
      {!ok && why && !busy ? <p className={`${noteText} text-center`}>{why}</p> : null}
      <Btn kind="primary" type="submit" disabled={!ok || busy}>{label}</Btn>
      {back ? <Btn kind="quiet" disabled={busy} onClick={() => navigate(-1)}>Back</Btn> : <Btn kind="quiet" disabled={busy} onClick={() => { clearDraft(); navigate("/admin/schedule"); }}>Not now</Btn>}
    </div>
  );
  const TITLES = ["", "Who works here?", treats ? "Your rooms and therapies" : "Your rooms and classes", "Who arrives tomorrow?"];

  if (!ready) return <FullPage><Loading /></FullPage>;

  if (done) {
    // The first day someone is here, tomorrow at the earliest: a list may be for next month.
    const first = done.added.map((p) => (p.arriving < tomorrow ? tomorrow : p.arriving)).sort()[0] ?? tomorrow;
    const soon = first === tomorrow;
    const allTomorrow = done.added.every((p) => p.arriving === tomorrow);
    const n = done.added.length, seenAll = seen && !done.unseen.length;
    return (
      <FullPage title={`${centre.trim()} is ready`} note={n ? `${plural(n, "patient")} ${allTomorrow ? (n === 1 ? "arrives" : "arrive") + " tomorrow" : "added"}${seenAll ? `, ${n === 1 ? "" : "each "}with a consultation${allTomorrow ? "" : " on arrival"}` : ""}.` : inWords("No patients yet. Add them from Patients.")}>
        {done.unseen.length ? <div className="mt-4"><Callout tone="notice" title={`${plural(done.unseen.length, "patient")} without a consultation`}>{done.unseen.join(", ")}: no time was free on the day they arrive. Book {done.unseen.length === 1 ? "it from their card" : "each from their card"}.</Callout></div> : null}
        {done.failed.length ? (
          <div className="mt-4">
            <Callout tone="alert" title={`${plural(done.failed.length, "patient")} not added`} actions={<Btn inline disabled={busy} onClick={() => void again(done)}>{busy ? "Adding…" : "Try again"}</Btn>}>
              {done.failed.map((f, i) => <span key={i} className="mt-1 block break-words"><b>{f.who.name}</b>: {f.why}</span>)}
              <span className="mt-1 block">{inWords("They can also be added later from Patients.")}</span>
            </Callout>
          </div>
        ) : null}
        <div className="mt-5 grid gap-1">
          {n ? <Btn kind="primary" disabled={busy} onClick={() => void print(first)}>{soon ? "Print tomorrow's sheets" : `Print the sheets for ${dayText(first)}`}</Btn> : null}
          {/* A full load: the app still holds the example. */}
          <Btn kind={n ? "quiet" : "primary"} disabled={busy} onClick={() => window.location.replace(`/admin/schedule?date=${encodeURIComponent(first)}`)}>{soon ? "Open tomorrow" : `Open ${dayText(first)}`}</Btn>
        </div>
      </FullPage>
    );
  }

  return (
    <FullPage title={step === 3 && sheet.length ? "Who is arriving?" : TITLES[step]} note={`Step ${step} of 3. The example goes when you finish; the rest is in Settings.`}>
      {step === 1 && (
        <form onSubmit={(e) => { e.preventDefault(); go(2); }}>
          {/* The link's padding makes it 44 high to a thumb without spacing out the sentence's lines. */}
          {whatsapp ? <p className={`mt-3 ${noteText}`}>Rather we set it up? <a className="py-3.5 font-semibold underline" href={`https://wa.me/${whatsapp.replace(/\D/g, "")}`}>Send us your list on WhatsApp</a>, free during the trial.</p> : null}
          {kinds.length ? <KindPick kinds={kinds} value={kind} onChange={pickKind} note="Which therapies, rooms, diets and packages you start from. All of it can be changed." /> : null}
          <Text label="Centre name" value={centre} onChange={(e) => setCentre(e.target.value)} note="On the app and the printed day sheet." />
          <div className={pair}>
            <TimeList label="Opens" value={opens} onChange={(t) => { setOpens(t); if (closes <= t) setCloses("23:30"); }} times={timesBetween("04:00", "14:00", 30)} />
            <TimeList label="Closes" value={closes} onChange={setCloses} times={timesBetween("12:00", "23:30", 30)} after={opens} />
          </div>
          {seen ? <>
            <Area label="Doctors" rows={3} {...properNoun} value={doctorsText} placeholder={"One name per line"} note={inWords("They see each new patient first.")}
              onChange={(e) => { setDoctorsText(e.target.value); setDoctors(names(e.target.value, doctors)); }} />
            <WhoIs people={doctors} set={setDoctors} />
          </> : null}
          <Area label={treats ? inWords("Therapists") : inWords("Therapists (optional)")} rows={10} {...properNoun} value={therapistsText} placeholder={"One name per line, or Asha, Ravi, Meera"}
            note="Each name below gets its own Woman or Man choice."
            onChange={(e) => { setTherapistsText(e.target.value); setTherapists(names(e.target.value, therapists)); }} />
          <WhoIs people={therapists} set={setTherapists} />
          {foot(teamOk, "Continue", undefined, !centre.trim() ? "Add the centre's name." : seen && !doctors.length ? "Add at least one doctor." : treats && !therapists.length ? inWords("Add at least one therapist.") : "Choose Woman or Man for each person.")}
        </form>
      )}

      {step === 2 && (
        <form onSubmit={(e) => { e.preventDefault(); go(3); }}>
          {rooms.length ? <Group label={treats ? "Treatment rooms" : "Rooms for classes"} note="Rename them as your centre calls them; untick any you do not have.">
            {rooms.map((r, i) => (
              <div key={r.id} className="grid grid-cols-[auto_1fr] items-center gap-3">
                <Tick label="" on={r.on} set={(on) => setRooms((all) => all.map((x, j) => (j === i ? { ...x, on } : x)))} />
                <input aria-label={`Room ${i + 1}`} className="h-11 rounded-xl border border-input bg-background px-3 text-base" value={r.name} disabled={!r.on}
                  onChange={(e) => { const name = e.target.value; setRooms((all) => all.map((x, j) => (j === i ? { ...x, name } : x))); }} />
              </div>
            ))}
          </Group> : null}
          {seen ? <Group label="Consultation room" note={inWords("Where the doctor sees patients. Rename it as your centre calls it.")}>
            <input aria-label="Consultation room" className="h-11 w-full rounded-xl border border-input bg-background px-3 text-base" value={opd} onChange={(e) => setOpd(e.target.value)} />
          </Group> : null}
          {treats ? <>
          <Group label="Therapies you give" note={`${therapies.filter((t) => t.on).length} of ${therapies.length} ticked, starting with what most centres give. Tick the others you give; any can be added later from Therapies.`}>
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
          <Area label={inWords("Patients")} rows={8} {...properNoun} value={residentsText} placeholder={"One name per line, or paste a list"}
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
