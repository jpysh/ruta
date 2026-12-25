/**
 * The patient card's sheets (#285 stories 7 to 12): meals by date, package,
 * accommodation, the stay, and what the discharge summary still lacks. Each is
 * built from the kit and opens from a row on the card. The server decides
 * everything (server/src/patientDiet.ts, discharge.ts, the stay route); these
 * only show the choice and its consequence before the tap.
 */
import { useEffect, useRef, useState } from "react";
import { PaperImg, type Paper } from "@/components/Prescription";
import type { PaperRead } from "@/lib/readPhoto";
import { toast } from "sonner";
import { API_BASE } from "@/lib/apiBase";
import { fetchJsonWithTimeout } from "@/pages/tabs/shared";
import {
  Area, BottomSheet, ChangeLine, Consequence, Empty, Foot, Group, ListGroup, Loading, LineDate, LineSelect, Picker, QuickDates, Row, Seg, Switch, SwitchRow, Text, TextRow, Timeline, TimeList, timesBetween,
  dayText, datePair, DateRow, noteText, money, NightChips, toastUndo, Btn, saveError, undoWrite, EXAMPLE_PRICE, ownNote } from "@/components/kit";
import { inWords } from '@/lib/words';

const DAY_MS = 86400000;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const between = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
const first = (name: string) => name.split(" ")[0];
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${inWords(n === 1 ? one : many)}`;
const json = { "Content-Type": "application/json" };

/** What the card holds about the stay it is showing (residentDay). */
export type CardStay = {
  id: string; start_date: string; end_date: string; day: number; days: number; on_site?: boolean; whole_room?: boolean; leaving_time?: string | null; arriving_time?: string | null;
  package: { id: string; name: string; days: number; price: number } | null;
  accommodation: { id: string; name: string; price_per_day: number; room: { id: string; name: string } | null } | null;
  discharge: { total: number; done: number; missing: { key: string; label: string; where: "details" | "summary" }[] } | null;
};
type Who = { id: string; name: string };

/* ------------------------------ Story 7: meals by date ------------------------------ */

export type Plan = { id: string; name: string; description?: string | null; is_active: boolean; patients: number } & Record<string, unknown>;
type DietLine = { id: string; from: string; to: string; template_id: string | null; name: string; patients: number; changed_for_patient: boolean };
type Own = { food_limits: string | null; medication: string | null; before_treatment: string | null; after_treatment: string | null };
type Line = { stay: { id: string; start: string; end: string }; entries: DietLine[]; own?: Own | null; course?: { parts: { from: string; template_id: string; name: string }[] } | null };
const OWN: [keyof Own, string][] = [["food_limits", "Food limits"], ["medication", "Medication"], ["before_treatment", "Before treatment"], ["after_treatment", "After treatment"]];

const MEALS: [string, string][] = [["breakfast", "Breakfast"], ["lunch", "Lunch"], ["dinner", "Dinner"], ["snacks", "Snacks"]];

export function DietSheet({ patient, today, onClose, onChanged, onDayMeals }: { patient: Who | null; today: string; onClose: () => void; onChanged: () => void; onDayMeals: (p: Who) => void }) {
  const [line, setLine] = useState<Line | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [from, setFrom] = useState(today);
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Plan | null>(null);
  // Medication and the treatment notes are the patient's own (#355, decided 6 Oct): a second page of this sheet.
  const [own, setOwn] = useState<Record<keyof Own, string> | null>(null);
  // Today's meals live here, not on the card (#353): the kitchen's question is asked from the Diet line.
  const [meals, setMeals] = useState<{ meal: string; text: string }[]>([]);
  const load = () => Promise.all([
    fetchJsonWithTimeout<Line | { error: string }>(`${API_BASE}/patients/${patient!.id}/diet?date=${today}`),
    fetchJsonWithTimeout<Plan[]>(`${API_BASE}/diet-templates`),
  ]).then(([l, p]) => { const ok = l && "entries" in l ? l : null; setLine(ok); setPlans(Array.isArray(p) ? p : []); if (ok) setFrom((f) => (f < ok.stay.start ? ok.stay.start : f > ok.stay.end ? ok.stay.end : f)); });
  useEffect(() => {
    if (!patient) return;
    setLine(null); setChosen(""); setFrom(today); setEditing(null); setMeals([]); setOwn(null);
    load();
    fetchJsonWithTimeout<{ meals?: { meal: string; text: string }[] }>(`${API_BASE}/patients/${patient.id}/day?date=${today}`).then((d) => setMeals(d.meals || [])).catch(() => setMeals([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patient?.id, today]);
  const plan = plans.find((p) => p.id === chosen);
  const start = async () => {
    if (!patient || !plan) return;
    setBusy(true);
    const res = await fetch(`${API_BASE}/patients/${patient.id}/diet`, { method: "POST", headers: json, body: JSON.stringify({ from, template_id: plan.id }) });
    setBusy(false);
    if (!res.ok) { toast.error("The diet was not changed. Try again."); return; }
    toast.success(`${plan.name} from ${dayText(from)}`);
    onChanged();
    onClose();
  };
  const running = line?.entries.find((e) => e.template_id === chosen);
  // A purification course booked (#986): its three diets, dated from its own sessions, in one tap.
  const followCourse = async () => {
    if (!patient) return;
    setBusy(true);
    const res = await fetch(`${API_BASE}/patients/${patient.id}/diet/course`, { method: "POST", headers: json, body: JSON.stringify({ date: today }) });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { toast.error(body.error || "The diets were not changed. Try again."); return; }
    toast(`${first(patient.name)}'s diet now follows the course`, { action: { label: "Undo", onClick: async () => {
      await fetch(`${API_BASE}/patients/${patient.id}/diet/course/undo`, { method: "POST", headers: json, body: JSON.stringify({ date: today, previous: body.previous }) });
      load(); onChanged();
    } } });
    load(); onChanged();
  };
  const saveOwn = async () => {
    if (!patient || !own) return;
    setBusy(true);
    const res = await fetch(`${API_BASE}/patients/${patient.id}`, { method: "PUT", headers: json, body: JSON.stringify(Object.fromEntries(OWN.map(([k]) => [k, own[k].trim() || null]))) });
    setBusy(false);
    if (!res.ok) { toast.error("That was not saved. Try again."); return; }
    toast.success(`Saved for ${first(patient.name)}`);
    setOwn(null); load(); onChanged();
  };
  const ownText = line?.own ? OWN.map(([k]) => line.own![k]).filter(Boolean).join(" · ") : "";
  if (own && patient) return (
    <BottomSheet open onOpenChange={(o) => { if (!o) onClose(); }} onBack={() => setOwn(null)} title={`${first(patient.name)}'s food limits and medication`}
      note="Food limits print bold on the day sheet and by name on the kitchen sheet. The two treatment notes print only on a day they have treatment."
      foot={<Foot label={`Save for ${first(patient.name)}`} busy={busy} save={saveOwn} />}>
      <div className="grid gap-4">{OWN.map(([k, t]) => <Area key={k} label={`${t} (optional)`} rows={2} maxLength={2000} value={own[k]} onChange={(e) => setOwn({ ...own, [k]: e.target.value })} />)}</div>
    </BottomSheet>
  );
  return (
    <BottomSheet open={!!patient} onOpenChange={(o) => { if (!o) onClose(); }} title={patient ? `Diet for ${first(patient.name)}` : "Diet"}
      note={line ? `Runs to the leaving date, ${dayText(line.stay.end)}. Each change starts where the last ended.` : undefined}
      foot={line ? <Foot label={plan ? `Start this plan on ${dayText(from)}` : "Pick a plan first"} ok={!!plan} busy={busy} save={start} /> : undefined}>
      {line === null ? <Loading rows={3} /> : (<>
        <Timeline items={line.entries.map((e) => {
          return {
            key: e.id || "gap", from: dayText(e.from), title: e.name,
            note: e.id ? [e.changed_for_patient ? inWords("Changed for this patient") : "", e.patients > 1 ? inWords(`Used by ${e.patients} patients`) : ""].filter(Boolean).join(" · ") : "Choose a plan below",
          };
        })} />
        {/* Under what runs now, not below four plans and the day's meals: a change for one day needs no plan. */}
        <Btn kind="quiet" inline className="-ml-2 mt-2" onClick={() => patient && onDayMeals(patient)}>Change meals for some days</Btn>
        {line.course ? <>
          <Consequence>{`The purification course asks for ${line.course.parts.map((p) => `${p.name} from ${dayText(p.from)}`).join(", then ")}.`}</Consequence>
          <Btn kind="primary" className="mt-2" disabled={busy} onClick={followCourse}>Follow the course</Btn>
        </> : null}
        <div className="mt-4 text-xs font-semibold uppercase tracking-[0.05em] text-muted-foreground">Change to</div>
        <div className="mt-2">
          <Picker value={chosen} onChange={setChosen}
            options={plans.filter((p) => p.is_active || p.id === chosen).map((p) => ({ id: p.id, name: p.name, note: p.id === chosen && p.description ? String(p.description) : undefined, fact: p.patients ? plural(p.patients, "patient") : undefined }))} />
        </div>
        <QuickDates label="Starts" value={from} today={today} min={line.stay.start} max={line.stay.end} onChange={setFrom} />
        {plan && patient ? <Consequence>{`${first(patient.name)} eats ${plan.name} from ${dayText(from)} to ${dayText(line.stay.end)}. What ran before ends the day before.`}</Consequence> : null}
        {plan ? <ChangeLine label="Edit this plan" value={running ? `${plural(plan.patients, "patient")} on it` : plan.name} onClick={() => setEditing(plan)} /> : null}
        <div className="mt-3"><TextRow label="Food limits and medication" faint={!ownText} onClick={() => setOwn(Object.fromEntries(OWN.map(([k]) => [k, line.own?.[k] ?? ""])) as Record<keyof Own, string>)}>{ownText || "None yet"}</TextRow></div>
        {meals.length ? <ListGroup title="Meals today">{meals.map((m) => <TextRow key={m.meal} label={m.meal}>{m.text}</TextRow>)}</ListGroup> : null}
      </>)}
      {editing && patient ? <PlanEditor plan={editing} patient={patient} segmentId={line?.entries.find((e) => e.template_id === editing.id && e.id)?.id || ""} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); onChanged(); }} /> : null}
    </BottomSheet>
  );
}

export const BLANK_PLAN: Plan = { id: "new", name: "", description: "", is_active: true, patients: 0 };
// Treatment-day meals first, then rest-day meals: the admin plans one kind of day at a time (#338).
const PLAN_FIELDS = ["therapy", "rest"].flatMap((kind) => MEALS.map(([k]) => `${kind}_${k}` as const));

/**
 * A plan's meals: for everyone on it, or a copy for this patient alone (the segment's overrides win over the plan).
 * With no patient it is the Diet plans screen's editor: the whole plan, new or existing, always for everyone.
 */
export function PlanEditor({ plan, patient, segmentId = "", onClose, onSaved }: { plan: Plan; patient?: Who; segmentId?: string; onClose: () => void; onSaved: () => void }) {
  const [over, setOver] = useState<Record<string, string> | null>(null);
  const [text, setText] = useState<Record<string, string> | null>(null);
  const [steps, setSteps] = useState<Record<string, string>[]>([]);
  const isNew = plan.id === "new";
  const [scope, setScope] = useState<"me" | "all">(segmentId ? "me" : "all");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    (async () => {
      const segs = segmentId && patient ? await fetchJsonWithTimeout<{ id: string; overrides: Record<string, string> | null }[]>(`${API_BASE}/dietplans/segments?patient_id=${patient.id}`) : [];
      const o = (Array.isArray(segs) ? segs.find((s) => s.id === segmentId)?.overrides : null) || {};
      setOver(o);
      const all = [...PLAN_FIELDS, ...(patient ? [] : ["name", "description"])];
      setText(Object.fromEntries(all.map((k) => [k, String(o[k] ?? plan[k] ?? "")])));
      setSteps(Array.isArray(plan.steps) ? (plan.steps as Record<string, string>[]) : []);
    })();
  }, [plan, patient?.id, segmentId]);
  const save = async () => {
    if (!text) return;
    setBusy(true);
    if (!patient && !text.name.trim()) { toast.error("Give the plan a name."); setBusy(false); return; }
    const res = scope === "all"
      ? await fetch(`${API_BASE}/diet-templates${isNew ? "" : `/${plan.id}`}`, { method: isNew ? "POST" : "PUT", headers: json, body: JSON.stringify(patient ? text : { ...text, steps: steps.map((d) => Object.fromEntries(Object.entries(d).filter(([, v]) => v.trim()))) }) })
      // Only what differs from the plan is kept as this patient's own wording.
      : await fetch(`${API_BASE}/dietplans/segments/${segmentId}`, { method: "PUT", headers: json, body: JSON.stringify({ overrides: Object.fromEntries(Object.entries(text).filter(([k, v]) => v !== String(plan[k] ?? "") || (over && k in over))) }) });
    setBusy(false);
    if (!res.ok) { toast.error(res.status === 409 ? "A plan with that name already exists." : res.status === 403 ? "Only an administrator can change a plan for everyone." : "The plan was not saved."); return; }
    if (!patient) toast.success(isNew ? `${text.name.trim()} added` : `${text.name.trim()} saved`);
    else toast.success(scope === "all" ? `${plan.name} changed for ${plural(plan.patients, "patient")}` : `${plan.name} changed for ${first(patient.name)} only`);
    onSaved();
  };
  const retire = async () => {
    const res = await fetch(`${API_BASE}/diet-templates/${plan.id}`, { method: "DELETE" });
    if (!res.ok) { toast.error("The plan was not retired."); return; }
    const out = await res.json().catch(() => ({}));
    toast.success(out.retired ? `Retired. ${plural(out.patients, "patient")} still on it, and their sheets still print.` : "Plan removed");
    onSaved();
  };
  return (
    <BottomSheet open onOpenChange={(o) => { if (!o) onClose(); }} title={isNew ? "New diet plan" : plan.name} note={patient ? "Type in a meal to change it. Leave a box empty for no meal." : "The meals for a day with treatment, then for a rest day."}
      foot={<Foot label={patient ? "Save the meals" : isNew ? "Add this plan" : "Save the plan"} busy={busy} ok={!!text} save={save} remove={!patient && !isNew ? retire : undefined} removeLabel="Retire this plan" />}>
      {text === null ? <Loading rows={3} /> : (<>
        {segmentId && patient ? (<>
          <Group label="Change it for"><Seg<"me" | "all"> value={scope} onChange={setScope} options={[["me", `Only ${first(patient.name)}`], ["all", "Everyone on it"]]} /></Group>
          <Consequence>{scope === "all" ? `${plural(plan.patients, "patient")} eat this plan, so it changes for all of them.` : `Only ${first(patient.name)}'s copy changes; the plan stays as it is.`}</Consequence>
        </>) : plan.patients ? <Consequence>{`${plural(plan.patients, "patient")} eat this plan, so it changes for all of them.`}</Consequence> : null}
        {!patient ? (<>
          <Text label="Plan name" maxLength={120} autoComplete="off" value={text.name} onChange={(e) => setText({ ...text, name: e.target.value })} />
          <Text label="Description (optional)" maxLength={2000} value={text.description} onChange={(e) => setText({ ...text, description: e.target.value })} />
        </>) : null}
        {([["therapy", "On treatment days", undefined], ["rest", "On rest days", patient ? undefined : "A meal left empty repeats the treatment-day one."]] as const).map(([kind, title, note]) => (
          <Group key={kind} label={title} note={note}>
            <div className="grid gap-4">{MEALS.map(([m, t]) => <Area key={m} label={`${t} (optional)`} rows={2} maxLength={2000} value={text[`${kind}_${m}`]} onChange={(e) => setText({ ...text, [`${kind}_${m}`]: e.target.value })} />)}</div>
          </Group>
        ))}
        {!patient ? (
          // Day 1 is the day a patient starts the plan; a meal a day leaves empty comes from the plan's own (#1082).
          <Group label="Day by day (optional)" note={inWords("For a plan that changes each day. A meal left empty is the plan's own; after the last day the patient moves to the everyday plan.")}>
            <div className="grid gap-6">
              {steps.map((d, i) => (
                <div key={i} className="grid gap-4">
                  <p className="text-sm font-semibold">Day {i + 1}</p>
                  {MEALS.map(([m, t]) => <Area key={m} label={`${t} (optional)`} rows={2} maxLength={2000} value={d[m] ?? ""} onChange={(e) => setSteps(steps.map((x, j) => j === i ? { ...x, [m]: e.target.value } : x))} />)}
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                {steps.length < 60 ? <Btn kind="quiet" inline onClick={() => setSteps([...steps, {}])}>Add day {steps.length + 1}</Btn> : null}
                {steps.length ? <Btn kind="quiet" inline onClick={() => setSteps(steps.slice(0, -1))}>Remove day {steps.length}</Btn> : null}
              </div>
            </div>
          </Group>
        ) : null}
      </>)}
    </BottomSheet>
  );
}

/* ------------------------- Stories 11 and 12: package and accommodation ------------------------- */

type Pack = { id: string; name: string; days: number; price: number; notes: string | null; is_active: boolean };
type House = { id: string; name: string; price_per_day: number; notes: string | null; is_active: boolean };

const saveStay = (patientId: string, stayId: string, body: Record<string, unknown>) =>
  fetch(`${API_BASE}/patients/${patientId}/stays/${stayId}`, { method: "PUT", headers: json, body: JSON.stringify(body) });

export function PackageSheet({ patient, stay, onClose, onSaved, editList, matchStay }: { patient: Who | null; stay: CardStay | null; onClose: () => void; onSaved: () => void; editList: () => void; matchStay: (end: string) => void }) {
  const [list, setList] = useState<Pack[] | null>(null);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!patient || !stay) return;
    setList(null); setPick(stay.package?.id ?? "");
    fetchJsonWithTimeout<Pack[]>(`${API_BASE}/packages`).then((r) => {
      const all = Array.isArray(r) ? r : [];
      setList(all);
      // Nothing chosen yet: the package closest to the stay's length is ready, one tap from done.
      if (!stay.package) {
        const near = all.filter((p) => p.is_active).sort((a, b) => Math.abs(a.days - stay.days) - Math.abs(b.days - stay.days))[0];
        if (near) setPick(near.id);
      }
    });
  }, [patient?.id, stay?.id, stay?.package?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!patient || !stay) return null;
  const chosen = list?.find((p) => p.id === pick);
  const days = stay.days;
  const ends = chosen ? addDays(stay.start_date, chosen.days - 1) : "";
  const save = async () => {
    setBusy(true);
    const before = stay.package?.id ?? null;
    const next = pick === "none" || !chosen ? null : chosen.id;
    const res = await saveStay(patient.id, stay.id, { package_id: next });
    setBusy(false);
    if (!res.ok) { toast.error("The package was not saved. Try again."); return; }
    toastUndo(chosen ? `${first(patient.name)}: ${chosen.name}` : `${first(patient.name)}: no package yet`, () => undoWrite((anyway) => saveStay(patient.id, stay.id, { package_id: before, ...(anyway ? {} : { if_still: { package_id: next } }) }), onSaved));
    onSaved();
    onClose();
  };
  return (
    <BottomSheet open onOpenChange={(o) => { if (!o) onClose(); }} title={`Package for ${first(patient.name)}`} note={`Stay ${dayText(stay.start_date)} to ${dayText(stay.end_date)} · ${plural(days, "day")}. Change it whenever they decide.`}
      foot={<Foot label={chosen ? `Use ${chosen.days} days` : pick === "none" ? "Not decided yet" : "Choose a package"} ok={!!pick} busy={busy} save={save} />}>
      {list === null ? <Loading rows={3} /> : (<>
        {chosen ? (
          <Consequence>
            {chosen.days === days ? `${chosen.days} days ends ${dayText(ends)}, the same as the stay. Nothing to match.` : `${chosen.days} days ends ${dayText(ends)}; the stay ends ${dayText(stay.end_date)}.`}
            {chosen.days !== days ? <button type="button" className="ml-2 min-h-11 font-semibold underline" onClick={() => matchStay(ends)}>Match the stay</button> : null}
          </Consequence>
        ) : null}
        <div className="mt-3">
        <Picker value={pick} onChange={setPick} onEdit={editList}
          options={[{ id: "none", name: "Not decided yet" }, ...list.filter((p) => p.is_active || p.id === stay.package?.id).map((p) => ({ id: p.id, name: p.name, note: ownNote(p.notes) || undefined, fact: money(p.price) }))]} />
        </div>
        <p className={`mt-2 ${noteText}`}>{list?.some((p) => p.notes === EXAMPLE_PRICE) ? `${EXAMPLE_PRICE}. ` : ""}The price includes the registration charge. For reference, not an invoice.</p>
      </>)}
    </BottomSheet>
  );
}

/** A guest room for some nights (#456), as `/guest-rooms/free` gives it. */
export type GuestRoomNight = { id: string; name: string; beds: number; /** Ground floor, quiet (#1201). */ tags?: string[]; accommodation_id: string; type: string; price_per_day?: number; free: boolean; /** The day it was last made up (#1199). */ ready_on?: string | null; full_on: { date: string; names: string[] } | null; out: { date: string; until: string; reason: string | null } | null; /** Held for a group not yet named in it (#1196). */ held?: { date: string; group: string } | null };
/** Taken rooms say by whom and from when, so a clash is never picked by accident. */
export const takenBy = (r: GuestRoomNight) => r.out ? `Out of use${r.out.reason ? `: ${r.out.reason}` : ""} · ${dayText(r.out.date)}` : r.full_on ? `${r.full_on.names.join(" & ")} · taken from ${dayText(r.full_on.date)}` : r.held ? `Held for ${r.held.group} from ${dayText(r.held.date)}` : "";

export function AccommodationSheet({ patient, stay, today, onClose, onSaved, editList }: { patient: Who | null; stay: CardStay | null; today: string; onClose: () => void; onSaved: () => void; editList: () => void }) {
  const [list, setList] = useState<House[] | null>(null);
  const [rooms, setRooms] = useState<GuestRoomNight[]>([]);
  const [pick, setPick] = useState("");
  const [room, setRoom] = useState("");
  // A double let as a single (#1253): nobody is put in with them.
  const [whole, setWhole] = useState(false);
  useEffect(() => setWhole(!!stay?.whole_room), [stay?.id, stay?.whole_room]);
  const [busy, setBusy] = useState(false);
  // A stay under way moves from tonight, so only the nights from today on are asked (#1207), as the server checks them.
  const from = stay && stay.start_date < today && today < stay.end_date ? today : stay?.start_date;
  useEffect(() => {
    if (!patient || !stay) return;
    setList(null); setPick(stay.accommodation?.id ?? ""); setRoom(stay.accommodation?.room?.id ?? "");
    Promise.all([
      fetchJsonWithTimeout<House[]>(`${API_BASE}/accommodations`),
      fetchJsonWithTimeout<GuestRoomNight[]>(`${API_BASE}/guest-rooms/free?from=${from}&to=${stay.end_date}&stay=${stay.id}`),
    ]).then(([h, r]) => {
      const list = Array.isArray(r) ? r : [];
      setRooms(list); setList(Array.isArray(h) ? h : []);
      // No room yet: the first free for every night, as New patient chooses (#1211).
      if (!stay.accommodation?.room) { const r0 = list.find((x) => x.free && (!stay.accommodation || x.accommodation_id === stay.accommodation.id)) ?? list.find((x) => x.free); if (r0) { setPick(r0.accommodation_id); setRoom(r0.id); } }
    });
  }, [patient?.id, stay?.id, stay?.accommodation?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!patient || !stay) return null;
  const nights = between(stay.start_date, stay.end_date);
  const chosen = list?.find((h) => h.id === pick);
  const ofType = rooms.filter((r) => r.accommodation_id === pick);
  const freeOf = (id: string) => rooms.filter((r) => r.free && r.accommodation_id === id);
  // Choosing a type chooses its first room free for every night; the admin can change it.
  const choose = (id: string) => { setPick(id); setRoom(freeOf(id)[0]?.id ?? ""); };
  const chosenRoom = rooms.find((r) => r.id === room);
  const elsewhere = rooms.filter((r) => r.free && r.accommodation_id !== pick);
  const save = async () => {
    setBusy(true);
    const before = { accommodation_id: stay.accommodation?.id ?? null, guest_room_id: stay.accommodation?.room?.id ?? null };
    const res = await saveStay(patient.id, stay.id, chosen ? { accommodation_id: chosen.id, guest_room_id: room || null, whole_room: !!room && whole && (chosenRoom?.beds ?? 1) > 1 } : { accommodation_id: null, guest_room_id: null, whole_room: false });
    setBusy(false);
    if (!res.ok) { const why = await res.json().catch(() => ({})); toast.error(why.message || "The accommodation was not saved. Try again."); return; }
    const answer = await res.json().catch(() => ({}));
    const saved = answer.stay;
    const still = saved ? { if_still: { accommodation_id: saved.accommodation_id, guest_room_id: saved.guest_room_id } } : {};
    // Roommates moved too (#1191): the toast names them, and Undo (moving this guest back) brings them back with them.
    const mates: string[] = (answer.moved_with ?? []).map((m: { name: string }) => first(m.name));
    if (answer.warning) toast.warning(answer.warning);
    toastUndo(chosen ? `${[first(patient.name), ...mates].join(" and ")}: ${chosen.name}${chosenRoom ? ` · ${chosenRoom.name}` : ""}` : `${first(patient.name)}: no accommodation`, () => undoWrite((anyway) => saveStay(patient.id, stay.id, { ...before, ...(anyway ? {} : still) }), onSaved));
    onSaved();
    onClose();
  };
  return (
    <BottomSheet open onOpenChange={(o) => { if (!o) onClose(); }} title={`Accommodation for ${first(patient.name)}`} note={`${plural(nights, "night")}, ${dayText(stay.start_date)} to ${dayText(stay.end_date)}.`}
      foot={<Foot label={chosen ? `Use ${chosen.name}${chosenRoom ? ` · ${chosenRoom.name}` : ""}` : pick === "none" ? "No accommodation" : "Choose a type"} ok={!!pick} busy={busy} save={save} />}>
      {list === null ? <Loading rows={3} /> : (<>
        {chosen ? <Consequence>{`${plural(nights, "night")} × ${money(chosen.price_per_day)} = ${money(chosen.price_per_day * nights)}. For reference, not an invoice.`}</Consequence> : null}
        {chosen && ofType.length ? (
          <div className="mt-3 border-t border-border">
            <ChangeLine label="Guest room" value={chosenRoom ? chosenRoom.name : "Not chosen"} faint={!chosenRoom}
              select={<LineSelect label="Guest room" busyLabel="Taken" value={room} onChange={setRoom}
                free={[...freeOf(pick).map((r) => ({ id: r.id, name: r.name, tag: [r.beds > 1 ? plural(r.beds, "bed") : "", ...(r.tags ?? [])].filter(Boolean).join(" · ") || undefined })), { id: "", name: "Not chosen yet" }]}
                busy={ofType.filter((r) => !r.free).map((r) => ({ id: r.id, name: r.name, why: takenBy(r) }))} />} />
            {chosenRoom && chosenRoom.beds > 1 ? <div className="mt-2"><Switch label="The whole room for them" note={`${plural(chosenRoom.beds, "bed")}; nobody else is put in ${chosenRoom.name} while they are here.`} on={whole} set={setWhole} /></div> : null}
            {!freeOf(pick).length ? <p className={`mt-1 ${noteText}`}>{`No ${chosen.name} guest room is free for all ${plural(nights, "night")}.${elsewhere.length ? ` Free: ${elsewhere.slice(0, 4).map((r) => `${r.name} (${r.type})`).join(", ")}.` : ""}`}</p> : null}
          </div>
        ) : null}
        <div className="mt-3">
        <Picker value={pick} onChange={(id) => (id === "none" ? (setPick("none"), setRoom("")) : choose(id))} onEdit={editList}
          options={[{ id: "none", name: "No accommodation" }, ...list.filter((h) => h.is_active || h.id === stay.accommodation?.id).map((h) => ({ id: h.id, name: h.name,
            note: [`${money(h.price_per_day)} a day`, rooms.some((r) => r.accommodation_id === h.id) ? `${freeOf(h.id).length} free` : "", ownNote(h.notes)].filter(Boolean).join(" · "), fact: money(h.price_per_day * nights) }))]} />
        </div>
      </>)}
    </BottomSheet>
  );
}

/* ------------------------------ Story 10: change a stay ------------------------------ */

export type StayTarget = { id: string | null; start: string; end: string; package: CardStay["package"]; accommodation: CardStay["accommodation"]; leaving_time?: string | null; arriving_time?: string | null };

/** `cover` is a day the stay should reach (a booking asked for it): the dates open already stretched to it. */
export function StaySheet({ patient, target, today, now, cover, onClose, onSaved }: { patient: Who | null; target: StayTarget | null; today: string; now?: string; cover?: string; onClose: () => void; onSaved: () => void }) {
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [cancels, setCancels] = useState(0);
  // Arriving days later (#1193): what is booked before the new arrival, and whether it is cancelled or the whole stay pushed later.
  const [missed, setMissed] = useState(0);
  const [late, setLate] = useState<"cancel" | "shift">("cancel");
  const [busy, setBusy] = useState(false);
  // A new stay starts, like a new patient, in the next free doctor time (#575); Later leaves it to the card.
  const [slots, setSlots] = useState<{ date: string; start_time: string; staff_id: string; staff_name: string; room_id: string }[]>([]);
  const [later, setLater] = useState(false);
  useEffect(() => {
    if (!patient || !target || target.id || !start) { setSlots([]); return; }
    let stale = false;
    setLater(false);
    fetchJsonWithTimeout<{ slots?: typeof slots }>(`${API_BASE}/consultations/next?date=${start}${start === today && now ? `&now=${now}` : ""}`)
      .then((r) => { if (!stale) setSlots((r?.slots ?? []).filter((x) => x.date <= end)); }).catch(() => { if (!stale) setSlots([]); });
    return () => { stale = true; };
  }, [patient?.id, target?.id, start, end]); // eslint-disable-line react-hooks/exhaustive-deps
  const visit = !target?.id && !later ? slots[0] : undefined;
  // A New stay takes its guest room in the same save (#1190): the first free for every night, unless the admin chose another still free.
  const [freeRooms, setFreeRooms] = useState<GuestRoomNight[]>([]);
  const [guestRoom, setGuestRoom] = useState("");
  useEffect(() => {
    if (!target || target.id || !start || end < start) { setFreeRooms([]); return; }
    let stale = false;
    fetchJsonWithTimeout<GuestRoomNight[]>(`${API_BASE}/guest-rooms/free?from=${start}&to=${end}`).then((r) => {
      if (stale) return;
      const list = Array.isArray(r) ? r : [];
      setFreeRooms(list);
      setGuestRoom((was) => (list.some((x) => x.id === was && x.free) ? was : list.find((x) => x.free)?.id ?? ""));
    });
    return () => { stale = true; };
  }, [target?.id, start, end]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (target) { setStart(cover && target.id && cover < target.start ? cover : target.start); setEnd(cover && target.id && cover > target.end ? cover : target.end); setCancels(0); } }, [target?.id, target?.start, target?.end, cover]); // eslint-disable-line react-hooks/exhaustive-deps
  // What a shorter stay would cancel, asked of the server before the tap.
  // New dates re-check the guest room (#456): taken on a night, the save moves them to the room the server names.
  const [room, setRoom] = useState<{ taken: string; move_to: { id: string; name: string; type: string } | null; move_from?: string } | null>(null);
  useEffect(() => {
    const moved = !!target && (start !== target.start || end !== target.end);
    if (!patient || !target?.id || !end || !moved) { setCancels(0); setRoom(null); setMissed(0); return; }
    let stale = false;
    fetchJsonWithTimeout<{ cancels: unknown[]; room: typeof room; missed?: number }>(`${API_BASE}/patients/${patient.id}/stays/${target.id}/preview?start_date=${start}&end_date=${end}`)
      .then((r) => { if (!stale) { setCancels(end < target.end ? r?.cancels?.length ?? 0 : 0); setRoom(r?.room ?? null); setMissed(start > target.start ? r?.missed ?? 0 : 0); } });
    return () => { stale = true; };
  }, [patient?.id, target?.id, target?.start, target?.end, start, end]); // eslint-disable-line react-hooks/exhaustive-deps
  const [noShow, setNoShow] = useState<number | null>(null);
  useEffect(() => setNoShow(null), [target?.id]);
  // A pause in treatments (#1194): those days dropped, or the rest of the programme pushed later with the stay.
  const [pause, setPause] = useState<{ from: string; to: string; mode: "drop" | "push"; reason: string } | null>(null);
  useEffect(() => setPause(null), [target?.id]);
  // Arrived some hours late (#1240): away until then today, and the server moves the earlier treatments later that day in one pass.
  const [arrivedAt, setArrivedAt] = useState<string | null>(null);
  useEffect(() => setArrivedAt(null), [target?.id]);
  // Late checkout (#1200): the time they leave on the leaving day, so Guest rooms does not send housekeeping in before it.
  const [leaveAt, setLeaveAt] = useState<string | null>(null);
  useEffect(() => setLeaveAt(target?.leaving_time ?? null), [target?.id, target?.leaving_time]);
  // A late arrival (#1255): the kitchen leaves out the meals served before it; dinner is kept.
  const [arriveAt, setArriveAt] = useState<string | null>(null);
  useEffect(() => setArriveAt(target?.arriving_time ?? null), [target?.id, target?.arriving_time]);
  // The dates arrive from the effect above, a frame late: nothing is drawn from empty ones, which threw and blanked the app.
  if (!patient || !target || !start) return null;
  const oldDays = between(target.start, target.end) + 1;
  const days = between(start, end) + 1;
  const delta = days - oldDays;
  const timeChanged = leaveAt !== (target.leaving_time ?? null) || arriveAt !== (target.arriving_time ?? null);
  const changed = start !== target.start || end !== target.end || timeChanged;
  const lines = [
    missed ? (late === "cancel" ? `${plural(missed, "treatment")} before ${dayText(start)} ${missed === 1 ? "is" : "are"} cancelled, "arrived late"; the leaving day stays.` : inWords(`Every treatment moves ${plural(Math.round((Date.parse(start) - Date.parse(target.start)) / DAY_MS), "day")} later with the same therapist, room and time; where one clashes, the day's check offers the fix.`)) : "",
    delta < 0 ? `${plural(-delta, "day")} shorter.${cancels ? ` ${plural(cancels, "treatment")} after ${dayText(end)} will be marked cancelled (stay shortened) and stay in the record.` : ""} ${end < target.end ? `Meals stop that day.${target.accommodation?.room ? ` ${target.accommodation.room.name} is free from ${dayText(end)}.` : ""}` : `Meals start on ${dayText(start)}.`}` : "",
    delta > 0 ? `${plural(delta, "day")} longer. Meals carry on to ${dayText(end)}.` : "",
    changed && target.accommodation ? `Accommodation: ${plural(between(start, end), "night")}, ${money(between(start, end) * target.accommodation.price_per_day)}.` : "",
    changed && target.package && target.package.days !== days ? `Package: ${target.package.days} days; the stay is now ${days}.` : "",
    room ? `${room.taken} ${room.move_to ? `They stay in ${room.move_to.name}${room.move_to.type !== target.accommodation?.name ? ` (${room.move_to.type})` : ""} from ${room.move_from ? dayText(room.move_from) : "tonight"}; the nights before keep their room.` : "No guest room is free for those nights, so saving leaves them without one from then."}` : "",
  ].filter(Boolean);
  const save = async (anyway = false) => {
    setBusy(true);
    const res = target.id
      ? await saveStay(patient.id, target.id, { start_date: start, end_date: end, cancel_after: cancels > 0, ...(timeChanged ? { leaving_time: leaveAt, arriving_time: arriveAt } : {}), ...(missed ? { late } : {}), ...(room ? { guest_room_id: room.move_to?.id ?? null, ...(room.move_from ? { move_from: room.move_from } : {}) } : {}) })
      : await fetch(`${API_BASE}/patients/${patient.id}/stays`, { method: "POST", headers: json, body: JSON.stringify({ start_date: start, end_date: end, package_id: target.package?.id ?? null, guest_room_id: guestRoom || null, ...(visit ? { consultation: { date: visit.date, start_time: visit.start_time, staff_id: visit.staff_id, room_id: visit.room_id } } : {}), confirm: anyway }) });
    setBusy(false);
    if (!res.ok) {
      const why = await res.json().catch(() => ({}));
      // In the past (#1252): asked once, saved on the second tap.
      if (why.soft) { toast.warning(why.message, { duration: 10000, action: { label: why.actions?.[0]?.label ?? "Save anyway", onClick: () => void save(true) } }); return; }
      toast.error(why.message || "The stay was not saved. Try again.");
      return;
    }
    const out = await res.json().catch(() => ({}));
    const undo = target.id ? () => undoWrite(async (anyway) => {
      const back = await saveStay(patient.id, target.id!, { start_date: target.start, end_date: target.end, ...(out.rooms_before ? { restore_rooms: out.rooms_before } : {}), ...(anyway ? {} : { if_still: { start_date: start, end_date: end } }) });
      return back.ok && out.batch_id ? fetch(`${API_BASE}/replan/undo`, { method: "POST", headers: json, body: JSON.stringify({ batch_id: out.batch_id, anyway }) }) : back;
    }, onSaved) : null;
    const text = target.id
      ? `${first(patient.name)}: ${dayText(start)} to ${dayText(end)}${room?.move_to ? `, in ${room.move_to.name} from ${room.move_from ? dayText(room.move_from) : "tonight"}` : ""}${out.cancelled ? `, ${plural(out.cancelled, "treatment")} cancelled` : ""}${out.shifted ? `, ${plural(out.shifted, "treatment")} moved later` : ""}`
      : `Stay added for ${first(patient.name)}: ${dayText(start)} to ${dayText(end)}${guestRoom ? `, ${freeRooms.find((x) => x.id === guestRoom)?.name}` : ""}${visit ? `, consultation ${dayText(visit.date)} ${visit.start_time}` : ""}`;
    if (undo) toastUndo(text, undo); else toast.success(text);
    // Pushed treatments that now clash wait for the day's check, which plans them in one pass.
    if (out.clashes?.length) toast.warning(`${plural(out.clashes.length, "moved treatment")} now clash${out.clashes.length === 1 ? "es" : ""}: the day's check offers the fix.`, { description: out.clashes.slice(0, 3).join(" · ") });
    if (out.warning) toast.warning(out.warning);
    onSaved();
    onClose();
  };
  const doPause = async () => {
    if (!pause || !target.id) return;
    setBusy(true);
    const res = await fetch(`${API_BASE}/patients/${patient.id}/stays/${target.id}/pause`, { method: "POST", headers: json, body: JSON.stringify({ ...pause, reason: pause.reason || undefined }) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { const why = await res?.json().catch(() => ({})); toast.error(why?.message || "That was not saved. Try again."); return; }
    const out = await res.json();
    toastUndo(`${first(patient.name)}: treatments paused ${dayText(pause.from)} to ${dayText(pause.to)}${pause.mode === "push" ? `, the rest ${plural(out.days, "day")} later, leaving ${dayText(out.end_date)}` : `, ${plural(out.changed, "treatment")} cancelled`}`,
      () => undoWrite(async (anyway) => {
        const back = pause.mode === "push" ? await saveStay(patient.id, target.id!, { start_date: target.start, end_date: out.end_before }) : null;
        return out.batch_id ? fetch(`${API_BASE}/replan/undo`, { method: "POST", headers: json, body: JSON.stringify({ batch_id: out.batch_id, anyway }) }) : back!;
      }, onSaved));
    if (out.clashes?.length) toast.warning(`${plural(out.clashes.length, "moved treatment")} now clash${out.clashes.length === 1 ? "es" : ""}: the day's check offers the fix.`, { description: out.clashes.slice(0, 3).join(" · ") });
    onSaved();
    onClose();
  };
  // A guest who never came (#980): the stay goes, with its room, meals and treatments, and Undo brings it all back.
  // Asked first (#1208): what goes, said before the tap that removes it.
  const askNoShow = () => fetchJsonWithTimeout<{ treatments: number }>(`${API_BASE}/timeoff/impact?type=patient&ids=${patient.id}&from=${target.start}&to=${target.end}`).then((r) => setNoShow(r?.treatments ?? 0)).catch(() => setNoShow(0));
  const didNotArrive = async () => {
    setNoShow(null);
    setBusy(true);
    const res = await fetch(`${API_BASE}/patients/${patient.id}/stays/${target.id}/did-not-arrive`, { method: "POST", headers: json }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { const why = await res?.json().catch(() => ({})); toast.error(why?.message || "That was not saved. Try again."); return; }
    const out = await res.json();
    toastUndo(`${first(patient.name)} did not arrive: stay removed${out.cancelled ? `, ${plural(out.cancelled, "treatment")} cancelled` : ""}`,
      () => undoWrite(() => fetch(`${API_BASE}/stays/did-not-arrive/undo`, { method: "POST", headers: json, body: JSON.stringify({ undo_id: out.undo_id }) }), onSaved));
    onSaved();
    onClose();
  };
  const arrivedLate = async () => {
    if (!arrivedAt) return;
    setBusy(true);
    const res = await fetch(`${API_BASE}/timeoff`, { method: "POST", headers: json, body: JSON.stringify({ entity_type: "patient", entity_id: patient.id, date: today, start_date: today, end_date: today, start_time: "00:00", end_time: arrivedAt, description: "arrived late" }) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { toast.error("That was not saved. Try again."); return; }
    const out = await res.json();
    const r = out.replan?.[0];
    const waiting = (r?.proposed.length ?? 0) + (r?.unplaced.length ?? 0);
    toastUndo(`${first(patient.name)} arrived at ${arrivedAt}${r?.moved.length ? `: ${plural(r.moved.length, "treatment")} moved later` : ""}${waiting ? `; ${waiting} wait${waiting === 1 ? "s" : ""} under "need you"` : ""}`,
      () => undoWrite(() => fetch(`${API_BASE}/timeoff/${out.id}`, { method: "DELETE", headers: json }), onSaved));
    onSaved();
    onClose();
  };
  const label = !target.id ? "Add the stay" : !changed ? "Change a date to save" : missed && late === "shift" ? `Push to ${dayText(start)}–${dayText(end)}` : timeChanged && start === target.start && end === target.end ? (arriveAt !== (target.arriving_time ?? null) && arriveAt ? `Arriving at ${arriveAt}` : leaveAt && leaveAt !== (target.leaving_time ?? null) ? `Leaving at ${leaveAt}` : "Save the stay") : start !== target.start && end === target.end ? `Arrive on ${dayText(start)}` : delta < 0 ? `Leave on ${dayText(end)}` : delta > 0 ? `Stay until ${dayText(end)}${room?.move_to ? ` in ${room.move_to.name}` : ""}` : "Save the stay";
  return (
    <BottomSheet open onOpenChange={(o) => { if (!o) onClose(); }} title={target.id ? `Stay for ${first(patient.name)}` : "New stay"}
      note={target.id ? `Now ${dayText(target.start)} to ${dayText(target.end)} · ${plural(oldDays, "day")}` : "Arriving, leaving, and the rest follows."}
      foot={<Foot label={label} ok={end >= start && (changed || !target.id)} busy={busy} save={() => void save()} />}>
      <div className="border-t border-border">
        <ChangeLine label={start > today || !target.id ? "Arriving" : "Arrived"} value={dayText(start)} select={<LineDate label={start > today || !target.id ? "Arriving" : "Arrived"} value={start} onChange={(v) => { setStart(v); if (end < v) setEnd(v); }} />} />
        <ChangeLine label="Leaving" value={dayText(end)} select={<LineDate label="Leaving" value={end} min={start} onChange={setEnd} />} />
        {!missed ? <NightChips from={target.id ? target.end : start} value={end} steps={target.id ? [1, 3, 7] : [7, 14, 21]} plus={!!target.id} onChange={setEnd} /> : null}
        {missed ? (() => {
          const by = Math.round((Date.parse(start) - Date.parse(target.start)) / DAY_MS);
          return <div className="px-1 py-3"><Seg<"cancel" | "shift"> value={late} onChange={(v) => { setLate(v); setEnd(v === "shift" ? addDays(target.end, by) : target.end); }}
            options={[["cancel", "Cancel missed days"], ["shift", `Push ${plural(by, "day")} later`]]} /></div>;
        })() : null}
      </div>
      {target.id && start <= today && end > today ? <Btn kind="quiet" inline className="-ml-2 mt-1" onClick={() => setEnd(today)}>Leaves today</Btn> : null}
      {target.id && start >= today && arriveAt === null ? <Btn kind="quiet" inline className="-ml-2 mt-1" onClick={() => setArriveAt("20:00")}>Arriving late…</Btn> : null}
      {target.id && arriveAt !== null ? <div className="mt-3 rounded-xl border p-3">
        <TimeList label={`Arriving ${dayText(start)} at`} value={arriveAt} onChange={setArriveAt} times={timesBetween("06:00", "23:30", 30)} />
        <Consequence>{`The kitchen sheet leaves out the meals served before ${arriveAt} that day. Dinner is kept for them.`}</Consequence>
        <Btn kind="quiet" inline className="-ml-2 mt-1" onClick={() => setArriveAt(null)}>Not arriving late</Btn>
      </div> : null}
      {target.id && end >= today && leaveAt === null ? <Btn kind="quiet" inline className="-ml-2 mt-1" onClick={() => setLeaveAt("14:00")}>Late checkout…</Btn> : null}
      {target.id && leaveAt !== null ? <div className="mt-3 rounded-xl border p-3">
        <TimeList label={`Leaving ${dayText(end)} at`} value={leaveAt} onChange={setLeaveAt} times={timesBetween("09:00", "21:00", 30)} />
        <Consequence>{`Guest rooms shows the room taken until ${leaveAt} that day, so it is not made up before.`}</Consequence>
        <Btn kind="quiet" inline className="-ml-2 mt-1" onClick={() => setLeaveAt(null)}>No late checkout</Btn>
      </div> : null}
      {target.id && target.start <= today && target.end >= today && noShow === null ? <Btn kind="quiet" inline className="-ml-2 mt-1" disabled={busy} onClick={askNoShow}>Did not arrive</Btn> : null}
      {target.id && target.start === today && arrivedAt === null && noShow === null ? <Btn kind="quiet" inline className="-ml-2 mt-1" disabled={busy} onClick={() => setArrivedAt("14:00")}>Arrived late today…</Btn> : null}
      {arrivedAt !== null ? <div className="mt-3 rounded-xl border p-3">
        <TimeList label="Arrived at" value={arrivedAt} onChange={setArrivedAt} times={timesBetween("07:00", "20:00", 30)} />
        <Consequence>{`Today's treatments before ${arrivedAt} move later today, in one pass. Undo puts them back.`}</Consequence>
        <div className="mt-2 flex gap-2"><Btn inline disabled={busy} onClick={arrivedLate}>Move them</Btn><Btn kind="quiet" inline onClick={() => setArrivedAt(null)}>Not now</Btn></div>
      </div> : null}
      {target.id && target.end > today && !pause && noShow === null ? <Btn kind="quiet" inline className="-ml-2 mt-1" disabled={busy} onClick={() => { const f = target.start > today ? target.start : today; setPause({ from: f, to: addDays(f, 2) > target.end ? target.end : addDays(f, 2), mode: "drop", reason: "" }); }}>Pause treatments…</Btn> : null}
      {pause ? <div className="mt-3 rounded-xl border p-3">
        <b className="block">Pause treatments</b>
        <div className={`${datePair} mt-2`}>
          <DateRow label="From" value={pause.from} min={target.start > today ? target.start : today} max={target.end} onChange={(v) => setPause({ ...pause, from: v, to: pause.to < v ? v : pause.to })} />
          <DateRow label="Until" value={pause.to} min={pause.from} max={target.end} onChange={(v) => setPause({ ...pause, to: v })} />
        </div>
        <div className="py-2"><Seg<"drop" | "push"> value={pause.mode} onChange={(mode) => setPause({ ...pause, mode })} options={[["drop", "Drop those days"], ["push", "Push the rest later"]]} /></div>
        <Text label="Why (optional)" value={pause.reason} maxLength={80} onChange={(e) => setPause({ ...pause, reason: e.target.value })} />
        <Consequence>{pause.mode === "drop" ? `Treatments ${dayText(pause.from)} to ${dayText(pause.to)} are cancelled, "paused". The room and meals stay.` : `Every treatment from ${dayText(pause.from)} moves ${plural(Math.round((Date.parse(pause.to) - Date.parse(pause.from)) / DAY_MS) + 1, "day")} later, and so does the leaving day.`}</Consequence>
        <div className="mt-2 flex gap-2"><Btn inline disabled={busy} onClick={doPause}>Pause</Btn><Btn kind="quiet" inline onClick={() => setPause(null)}>Not now</Btn></div>
      </div> : null}
      {noShow !== null ? <div className="mt-2">
        <Consequence>{`The stay goes, with ${target.accommodation?.room ? `${target.accommodation.room.name} and ` : ""}the meals${noShow ? `, and ${plural(noShow, "treatment")} ${noShow === 1 ? "is" : "are"} cancelled` : ""}. Undo puts it all back.`}</Consequence>
        <div className="mt-2 flex gap-2"><Btn inline disabled={busy} onClick={didNotArrive}>Remove the stay</Btn><Btn kind="quiet" inline onClick={() => setNoShow(null)}>Keep it</Btn></div>
      </div> : null}
      {!target.id && freeRooms.length ? (() => {
        const r = freeRooms.find((x) => x.id === guestRoom);
        return (
          <div className="border-t border-border">
            <ChangeLine label="Guest room" value={r ? `${r.name} · ${r.type}` : freeRooms.some((x) => x.free) ? "Not yet" : "None free for these nights"} faint={!r}
              select={<LineSelect label="Guest room" busyLabel="Taken" value={guestRoom} onChange={setGuestRoom}
                free={[{ id: "", name: "Not chosen yet" }, ...freeRooms.filter((x) => x.free).map((x) => ({ id: x.id, name: x.name, tag: [x.type, ...(x.tags ?? [])].join(" · ") }))]}
                busy={freeRooms.filter((x) => !x.free).map((x) => ({ id: x.id, name: x.name, why: takenBy(x) }))} />} />
          </div>
        );
      })() : null}
      {!target.id && slots.length ? (
        <div className="mt-3 rounded-xl border p-3">
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0"><b className="block">First consultation</b>
              <span className={`block ${noteText}`}>{later ? "Later, from their card" : `${dayText(slots[0].date)} · ${slots[0].start_time} · ${slots[0].staff_name}`}</span></span>
            <Btn kind="quiet" inline onClick={() => setLater(!later)}>{later ? "Book" : "Later"}</Btn>
          </div>
        </div>
      ) : null}
      {lines.length ? <Consequence>{lines.join(" ")}</Consequence> : null}
    </BottomSheet>
  );
}

/* ------------------------------ Story 8: the discharge summary ------------------------------ */

/** What the summary lacks, item by item, and the print that never waits for it. */
export function DischargeSheet({ patient, stay, onClose, openField, write, print }: {
  patient: Who | null; stay: CardStay | null; onClose: () => void;
  openField: (where: "details" | "summary") => void; write: () => void; print: () => void;
}) {
  if (!patient || !stay?.discharge) return null;
  const { done, total, missing } = stay.discharge;
  return (
    <BottomSheet open onOpenChange={(o) => { if (!o) onClose(); }} title={inWords(`Discharge summary · ${first(patient.name)}`)} note={`${done} of ${total} ready. It prints either way.`}
      foot={<div className="grid gap-1"><Btn kind="primary" onClick={print}>Print summary</Btn><p className={`text-center ${noteText}`}>Missing items print as blank lines to fill in by hand.</p></div>}>
      {missing.length ? (
        <ListGroup title="Still missing" count={missing.length}>
          {missing.map((m) => <Row key={m.key} title={m.label} trailing="Add ›" onClick={() => openField(m.where)} />)}
        </ListGroup>
      ) : <Empty text="Everything the summary asks for is filled in." />}
      <div className="mt-3 border-t border-border"><ChangeLine label="Summary" value="Write or edit it" onClick={write} /></div>
    </BottomSheet>
  );
}

/* ------------------------------ Story 14: plan next week (#354) ------------------------------ */

type WeekLine = { from_therapy_id: string; therapy_id: string; therapy_name: string; start_time: string; staff_name: string; sessions: { date: string }[]; missing: { date: string; why: string }[]; skipped?: { date: string; why: string }[]; moved?: { from: string; to: string }[] };
type NamedDay = { date: string; why: string };
type Starter = { name: string; days: number; diet_template_id: string | null; example?: boolean; lines: { therapy_id: string; sessions: number }[]; blocked?: string[]; /** The doctor who chose it on their round, and any words of theirs that match nothing (#1428). */ by?: string; date?: string; unread?: string | null };
type WeekPlan = {
  from: string; to: string; brief: string | null; lines: WeekLine[]; review: { date: string; start_time: string; staff_name: string } | null; review_missing?: string;
  reviews: { date: string; start_time: string; staff_name: string }[]; reviews_missing: (NamedDay & { therapy_id: string })[];
  starts_why?: string; chosen?: Starter | null; booked: { therapy_name: string; count: number }[];
  consulted: boolean; days_left: number; days_off: NamedDay[]; not_for: { therapy_id: string; why?: string }[];
  doctors: { id: string; name: string }[]; prescriber_id: string | null; diet: { from: string; now: string | null; purification: boolean; food_limits: string | null };
};
type Gap = NamedDay & { therapy_id: string; name: string };
const EMPTY_PLAN: Omit<WeekPlan, "from" | "to"> = { brief: null, lines: [], review: null, reviews: [], reviews_missing: [], consulted: true, days_left: 0, days_off: [], not_for: [], booked: [], doctors: [], prescriber_id: null, diet: { from: "", now: null, purification: false, food_limits: null } };
const LENGTHS = [7, 14, 21, 28];
/** "3 sessions moved to Sat 1, Sun 2 and Mon 3 Jan: those days had no free time". */
const movedLine = (moved: { to: string }[]) => {
  const to = moved.map((m) => m.to).sort().map(dayText);
  return `${plural(to.length, "session")} moved to ${to.length > 1 ? `${to.slice(0, -1).join(", ")} and ` : ""}${to[to.length - 1]}: ${to.length > 1 ? "those days" : "that day"} had no free time`;
};
/** Days with the same reason on one line: "Sun 9, Sun 16 Jun: the centre is closed on Sundays". */
const namedDays = (list: NamedDay[]) => [...new Set(list.map((x) => x.why))].map((why) => `${list.filter((x) => x.why === why).map((x) => dayText(x.date)).join(", ")}: ${/^(The|A|No|Not|Given|Away)\b/.test(why) ? why[0].toLowerCase() + why.slice(1) : why}`);

/** This week, a week on, or with a length up to the whole stay (#1428): each line ticked and swappable, the next review ticked; Book all books everything or nothing (the server decides the times). */
export function NextWeekSheet({ paper = null, patient, review: asked, onClose, onBooked, firstDay, bookDay }: { /** The prescription this plan is made from (#1428). */ paper?: Paper | null; patient: Who | null; review: string; onClose: () => void; onBooked: () => void; firstDay: string; bookDay: (date: string) => void }) {
  const [plan, setPlan] = useState<WeekPlan | null>(null);
  const [therapies, setTherapies] = useState<{ id: string; name: string; once_per_course?: boolean }[]>([]);
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [swaps, setSwaps] = useState<Record<string, string>>({});
  const [withReview, setWithReview] = useState(true);
  const [busy, setBusy] = useState(false);
  // A patient's first days: nothing to repeat, so the therapies are ticked from the centre's own list (#611).
  const [starts, setStarts] = useState<Record<string, boolean>>({});
  // How many of the week's days each starts on (#984), and the centre's starter courses that fill both.
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [starters, setStarters] = useState<Starter[]>([]);
  const [naming, setNaming] = useState("");
  const [pruning, setPruning] = useState(false);
  // How long the plan is; the diet that starts with it; who prescribed it; the starter used; the days with no free time a try to book named (#1428).
  const [days, setDays] = useState(7);
  const [reading, setReading] = useState(false);
  const [diets, setDiets] = useState<{ id: string; name: string }[]>([]);
  const [diet, setDiet] = useState("");
  const [prescriber, setPrescriber] = useState("");
  const [used, setUsed] = useState<Starter | null>(null);
  // Mid-stay, a standard plan in place of repeating this week: chosen by the doctor on their round, or by the admin here.
  const [fresh, setFresh] = useState(false);
  const filled = useRef(false);
  // What the doctor chose starts the day after their round, whichever review the card opened this from.
  const [chosenOn, setChosenOn] = useState<string | null>(null);
  const review = chosenOn ?? asked;
  const [gaps, setGaps] = useState<{ missing: Gap[]; others: number } | null>(null);
  useEffect(() => {
    if (!patient) return;
    setPlan(null); setSwaps({}); setStarts({}); setCounts({}); setNaming(""); setPruning(false); setDays(7); setDiet(""); setPrescriber(""); setUsed(null); setFresh(false); setChosenOn(null); filled.current = false;
    fetchJsonWithTimeout<{ id: string; name: string; is_active?: boolean }[]>(`${API_BASE}/diet-templates`).then((x) => setDiets(x.filter((t) => t.is_active !== false))).catch(() => setDiets([]));
    fetchJsonWithTimeout<Starter[]>(`${API_BASE}/starter-courses`).then((x) => setStarters(Array.isArray(x) ? x : [])).catch(() => setStarters([]));
    fetchJsonWithTimeout<{ id: string; name: string; is_consultation?: boolean; is_active?: boolean; once_per_course?: boolean }[]>(`${API_BASE}/therapies`)
      .then((t) => setTherapies(t.filter((x) => !x.is_consultation && x.is_active !== false).sort((a, b) => a.name.localeCompare(b.name)))).catch(() => setTherapies([]));
    // From a paper it is a plan of its own, never this week again, and nothing the doctor chose before it.
    if (paper) { setFresh(true); filled.current = true; }
  }, [patient?.id, asked, paper]);
  // Undefined while the paper is being read, null when nothing on it could be.
  const [paperRead, setPaperRead] = useState<PaperRead | null | undefined>(undefined);
  const onPaper = useRef(true);
  useEffect(() => {
    setPaperRead(undefined); onPaper.current = true;
    let gone = false;
    void paper?.read.then((r) => { if (!gone) setPaperRead(r); });
    return () => { gone = true; };
  }, [paper]);
  // The plan of the chosen length; what is ticked stays while another length is read.
  useEffect(() => {
    if (!patient) return;
    let gone = false;
    setReading(true);
    fetchJsonWithTimeout<WeekPlan>(`${API_BASE}/patients/${patient.id}/next-week?date=${review}&days=${days}`).then((p) => {
      if (gone) return;
      setPlan(p); setWithReview(!!p.reviews.length);
      setPrescriber((was) => was || p.prescriber_id || "");
      // A line with nothing left to book starts unticked. In a week, so does one with a day that has no free time, so Book all works as it opens; in a longer plan that day is named and left out.
      setOff(Object.fromEntries(p.lines.map((l) => [l.from_therapy_id, !l.sessions.length || (days <= 7 && l.missing.length > 0)])));
    }).catch(() => { if (!gone) setPlan({ from: review, to: review, ...EMPTY_PLAN }); }).finally(() => { if (!gone) setReading(false); });
    return () => { gone = true; };
  }, [patient?.id, review, days]);
  // A changed plan is a new question: the days named before no longer answer it.
  useEffect(() => { setGaps(null); }, [patient?.id, review, days, off, swaps, starts, counts, withReview, fresh]);
  const ticked = plan?.lines.filter((l) => !off[l.from_therapy_id]) || [];
  // Booked means the server lists it and no day of the line was left out: a closed day also leaves nothing to book.
  const isBooked = (l: WeekLine) => !l.sessions.length && !l.missing.length && !l.skipped?.length && !!plan?.booked.some((x) => x.therapy_name === l.therapy_name);
  const starting = !!plan && (fresh || !plan.lines.length);
  // In the starter's own order, which is the order the courses follow each other in; anything added by hand comes after.
  const place = (id: string) => { const i = used?.lines.findIndex((l) => l.therapy_id === id) ?? -1; return i < 0 ? Infinity : i; };
  const startIds = starting ? therapies.filter((t) => starts[t.id]).map((t) => t.id).sort((a, b) => (place(a) === place(b) ? 0 : place(a) - place(b))) : [];
  const weekDays = plan ? Math.round((Date.parse(plan.to) - Date.parse(plan.from)) / 86400000) + 1 : 0;
  const openDays = Math.max(weekDays - (plan?.days_off.length ?? 0), 0);
  const isOnce = (id: string) => !!therapies.find((t) => t.id === id)?.once_per_course;
  const sessionsOf = (id: string) => (isOnce(id) ? Math.min(1, openDays) : Math.min(counts[id] || openDays, openDays));
  const long = days > 7;
  // Where Book all would put a first plan: the server places it, and only the moves are said (#1441).
  const startKey = startIds.filter((id) => sessionsOf(id)).map((id) => `${id}:${sessionsOf(id)}`).join(",");
  const [moves, setMoves] = useState<{ key: string; lines: WeekLine[] }>({ key: "", lines: [] });
  const movesKey = patient && startKey ? `${patient.id}/next-week?date=${review}&days=${days}&review=${withReview}&fresh=${fresh}&start=${startKey}` : "";
  useEffect(() => {
    if (!movesKey) return;
    let gone = false;
    fetchJsonWithTimeout<WeekPlan>(`${API_BASE}/patients/${movesKey}`).then((p) => { if (!gone) setMoves({ key: movesKey, lines: p.lines }); }).catch(() => {});
    return () => { gone = true; };
  }, [movesKey]);
  const movedOf = (id: string) => { const m = moves.key === movesKey ? moves.lines.find((l) => l.from_therapy_id === id)?.moved : undefined; return m?.length ? movedLine(m) : undefined; };
  // What the sheet already names as left out of a longer plan; a swapped line has not been placed yet, so nothing of it is known.
  const shownGaps: Gap[] = long && !starting ? ticked.filter((l) => !swaps[l.from_therapy_id]).flatMap((l) => l.missing.map((m) => ({ ...m, therapy_id: l.therapy_id, name: l.therapy_name }))) : [];
  const reviewGaps: Gap[] = long && withReview && plan ? plan.reviews_missing.map((m) => ({ ...m, name: "Review" })) : [];
  const reviewCount = withReview ? plan?.reviews.length ?? 0 : 0;
  // Days that already hold a therapy are not booked twice, so once the server has placed the plan its own count is shown.
  const placed = moves.key === movesKey ? moves.lines : null;
  const count = gaps ? gaps.others : (starting ? (placed ? placed.reduce((n, l) => n + l.sessions.length + l.missing.length, 0) : startIds.reduce((n, id) => n + sessionsOf(id), 0)) : ticked.reduce((n, l) => n + l.sessions.length + l.missing.length, 0) - shownGaps.length) + (starting && !startIds.length ? 0 : reviewCount);
  const treatments = starting ? startIds.length : ticked.length;
  // 7, 14, 21, then all that is left: one tap for the whole stay, never past 28 days.
  const left = plan?.days_left ?? 0;
  const lengths: [number, string][] = left > 7 ? [[7, "7 days"], ...[14, 21].filter((n) => n < left).map((n): [number, string] => [n, `${n} days`]), [28, left <= 28 ? "Whole stay" : "28 days"]] : [];
  // The shortest length that holds a plan of n days.
  const lengthFor = (n: number) => (n <= 7 || left <= 7 ? 7 : n < left && n < 28 ? n : 28);
  // A starter's counts for another length: its pattern repeats, or is cut, in proportion. Inside one week they stay as saved.
  const scaled = (sessions: number, from: number, to: number) => (from <= 7 && to <= 7 ? sessions : Math.max(1, Math.round((sessions * to) / from)));
  const lengthOf = (d: number) => (d > 7 ? Math.min(d, left) : Math.min(7, left || 7));
  const bookAll = async () => {
    if (!patient || !plan) return;
    setBusy(true);
    const res = await fetch(`${API_BASE}/patients/${patient.id}/next-week`, { method: "POST", headers: json, body: JSON.stringify({
      date: review, days, review: withReview, fresh, name: (starting && used?.name) || undefined, diet_template_id: treatments && diet ? diet : null, prescriber_id: treatments && prescriber ? prescriber : null,
      leave_out: [...shownGaps, ...reviewGaps, ...(gaps?.missing ?? [])].map((g) => ({ therapy_id: g.therapy_id, date: g.date })),
      lines: starting ? startIds.map((id) => ({ from_therapy_id: id, therapy_id: id, sessions: sessionsOf(id) || undefined })) : ticked.map((l) => ({ from_therapy_id: l.from_therapy_id, therapy_id: swaps[l.from_therapy_id] || l.therapy_id })),
    }) }).catch(() => null);
    const body = await res?.json().catch(() => ({})) ?? {};
    setBusy(false);
    if (!res?.ok) {
      // The days that could not be placed stay on the sheet, each with its reason; a toast alone is gone before it is read.
      if (body.missing?.length && body.others > 0) setGaps({ missing: body.missing, others: body.others });
      else toast.error(body.message || "Nothing was booked. Try again.");
      return;
    }
    toastUndo(`Booked ${plural(body.count, "treatment")} for ${first(patient.name)}, ${dayText(plan.from)} to ${dayText(plan.to)}${body.diet ? `, on ${body.diet}` : ""}`, () =>
      undoWrite(() => fetch(`${API_BASE}/patients/${patient.id}/next-week/undo`, { method: "POST", headers: json, body: JSON.stringify({ undo_id: body.undo_id }) }), onBooked));
    onBooked();
    onClose();
  };
  // One row a name: the one made for this length, else the nearest longer, else the longest, repeated.
  const offered = starters.filter((c) => {
    const same = starters.filter((x) => x.name === c.name).sort((a, b) => a.days - b.days);
    return c === (same.find((x) => x.days >= lengthOf(days)) ?? same[same.length - 1]);
  });
  const ruledOut = (id: string) => plan?.not_for.find((n) => n.therapy_id === id);
  // A paper's own numbers are never scaled: they are what the doctor wrote, or fewer when fewer days are left.
  const fill = (c: Starter, d: number) => setCounts(Object.fromEntries(c.lines.map((l) => [l.therapy_id, c.by === "paper" ? l.sessions : scaled(l.sessions, c.days, lengthOf(d))])));
  const applyStarter = (c: Starter) => {
    // A starter longer than the plan lengthens it, as far as the stay goes.
    const d = c.days > lengthOf(days) ? lengthFor(c.days) : days;
    setDays(d); setUsed(c); setDiet(plan?.diet.purification ? "" : c.diet_template_id ?? "");
    setStarts(Object.fromEntries(c.lines.filter((l) => !ruledOut(l.therapy_id)).map((l) => [l.therapy_id, true])));
    fill(c, d);
    // Changing a count and saving updates this starter (#1016): its name is already there.
    setNaming(c.name);
  };
  const changeLength = (d: number) => {
    setDays(d);
    if (!used) return;
    // The doctor's own counts are repeated or cut, never swapped for the saved ones.
    const same = starters.filter((x) => !used.by && x.name === used.name).sort((a, b) => a.days - b.days);
    fill(same.find((x) => x.days >= lengthOf(d)) ?? used, d);
  };
  const repeatWeek = () => { setFresh(false); setChosenOn(null); setUsed(null); setStarts({}); setDiet(""); setNaming(""); };
  useEffect(() => {
    if (filled.current || !plan?.chosen?.lines.length || !therapies.length) return;
    if (plan.chosen.date && plan.chosen.date !== review) { setChosenOn(plan.chosen.date); return; }
    filled.current = true;
    setFresh(plan.lines.length > 0); applyStarter(plan.chosen);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when what the doctor chose first arrives
  }, [plan, therapies]);
  // Filled once, when the paper has been read; whatever the admin has picked by then stands.
  useEffect(() => {
    if (!paper || paperRead === undefined || !onPaper.current || !plan || !therapies.length || reading) return;
    onPaper.current = false;
    if (!paperRead?.lines.length || startIds.length) return;
    applyStarter({ name: "", days: paperRead.days ?? 7, diet_template_id: paperRead.diet_template_id, lines: paperRead.lines, by: "paper" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once a paper
  }, [paper, paperRead, plan, therapies, reading]);
  // Saved for the standard length this plan fills: 13 days left of a fortnight is a fortnight's starter.
  const savedDays = LENGTHS.find((n) => n >= weekDays) ?? 28;
  const updating = starters.some((c) => c.name === naming.trim() && c.days === savedDays);
  // Saved under a name already there, it replaces that starter.
  const saveStarter = async () => {
    const course: Starter = { name: naming.trim(), days: savedDays, diet_template_id: diet || null, lines: startIds.map((id) => ({ therapy_id: id, sessions: Math.min(savedDays, isOnce(id) ? 1 : scaled(sessionsOf(id), weekDays, savedDays)) })) };
    const next = [...starters.filter((c) => c.name !== course.name || c.days !== savedDays), course].map((c) => ({ ...c, example: false }));
    const res = await fetch(`${API_BASE}/starter-courses`, { method: "PUT", headers: json, body: JSON.stringify(next) });
    if (!res.ok) { toast.error(await saveError(res, "The starter was not saved.")); return; }
    setStarters(next); setNaming("");
    toast(updating ? `Updated "${course.name}"` : `Saved "${course.name}" as a starter`);
  };
  const removeStarter = async (gone: Starter) => {
    const next = starters.filter((c) => c !== gone).map((c) => ({ ...c, example: false }));
    const res = await fetch(`${API_BASE}/starter-courses`, { method: "PUT", headers: json, body: JSON.stringify(next) });
    if (res.ok) setStarters(next);
  };
  // What a starter ticked comes first, so a 40-therapy list does not hide it.
  const listed = [...therapies].sort((a, b) => Number(!!starts[b.id]) - Number(!!starts[a.id]));
  const dayChoices = Array.from({ length: openDays }, (_, i) => ({ id: String(i + 1), name: `${i + 1} of ${openDays} days` }));
  const span = days <= 7 ? "Next week" : left <= 28 && days === 28 ? "Whole stay" : `${days} days`;
  const doctor = plan?.doctors.find((d) => d.id === prescriber);
  return (
    <BottomSheet open={!!patient} onOpenChange={(o) => { if (!o) onClose(); }} title={patient ? `${span} · ${first(patient.name)}` : span}
      note={plan?.lines.length && !starting ? `${dayText(plan.from)} to ${dayText(plan.to)}, as this week. Untick or swap a line; ${shownGaps.length ? "the days named below are left out." : "all of it is booked or none."}` : starting && weekDays > 0 ? `${used?.by ? "Check what is filled in" : "Pick a starter or tick what they start with"}, ${dayText(plan!.from)} to ${dayText(plan!.to)}; all of it is booked or none.` : undefined}>
      {plan === null ? <Loading rows={3} /> : (<>
        {gaps ? (
          <div ref={(el) => el?.scrollIntoView({ block: "center" })} role="alert">
            <ListGroup title="Nothing is booked yet: no free time" count={plural(gaps.missing.length, "day")}>
              {[...new Set(gaps.missing.map((g) => g.name))].map((name) => <Row key={name} title={name} flag={namedDays(gaps.missing.filter((g) => g.name === name)).join(". ")} />)}
            </ListGroup>
            <p className={`px-1 pt-1.5 ${noteText}`}>Book the other {gaps.others} without {gaps.missing.length === 1 ? "it" : "them"}, or change the plan below.</p>
          </div>
        ) : null}
        {lengths.length ? <Seg options={lengths} value={days} onChange={changeLength} /> : null}
        {plan.starts_why ? <p className={`px-1 pt-2 ${noteText}`}>{plan.starts_why}</p> : null}
        {plan.days_off.length ? <p className={`px-1 pt-2 ${noteText}`}>No treatments on {namedDays(plan.days_off).join(". ")}.</p> : null}
        {plan.brief ? <ListGroup title="Doctor's plan"><TextRow label={long ? "The brief" : "The brief for this week"}>{plan.brief}</TextRow></ListGroup> : null}
        {paper ? (<>
          <div className="max-h-[40vh] space-y-2 overflow-y-auto rounded-xl" tabIndex={0} role="group" aria-label="The prescription">{paper.pages.map((id, i) => <PaperImg key={id} patientId={patient!.id} page={id} alt={`Prescription, page ${i + 1}`} />)}</div>
          <p role="status" className={`px-1 pt-1.5 ${noteText}`}>{paperRead === undefined ? "Reading the paper…" : paperRead?.lines.length ? "Printed lines are filled in below. Medicines and doses are not read." : paperRead?.unread.length ? "Nothing could be filled in for certain. Pick a plan below, or tick the therapies." : "This paper could not be read, as with handwriting. Pick a plan below, or tick the therapies."}</p>
          {paperRead?.not_theirs ? <p role="alert" className="px-1 pt-1.5 font-semibold text-destructive">The paper names {paperRead.not_theirs}. Is it {first(patient!.name)}'s?</p> : null}
        </>) : null}
        {used?.by || paperRead?.unread.length ? (
          <ListGroup title={paper ? "From the paper" : `${used!.by} chose`}>
            {used?.by ? <Row title={[used.name, paper ? used.lines.map((l) => `${therapies.find((t) => t.id === l.therapy_id)?.name} ×${l.sessions}`).join(", ") : "", `${used.days} days`].filter(Boolean).join(", ")} facts={paper ? "Check each against the paper, then Book all." : "Filled in below. Check it, then Book all."}
              flag={[used.unread ? `Not matched to a therapy or diet: ${used.unread}. Add it by hand.` : "", used.lines.some((l) => ruledOut(l.therapy_id)) ? `Without ${used.lines.filter((l) => ruledOut(l.therapy_id)).map((l) => therapies.find((t) => t.id === l.therapy_id)?.name).join(" and ")}: the doctor ruled it out.` : "", paper && used.days > openDays ? `The paper says ${plural(used.days, "day")}; ${openDays} can be booked.` : ""].filter(Boolean).join(" ") || undefined} /> : null}
            {paperRead?.unread.map((x) => <Row key={x} title={x} flag="Not filled in: add it by hand if it is a treatment" />)}
            {used?.by && starters.length ? <Row title={paper ? "A standard plan instead" : "Another standard plan"} trailing="›" onClick={() => setUsed({ ...used, by: undefined })} /> : null}
            {used?.by && !paper && plan.lines.length ? <Row title="Repeat this week instead" trailing="›" onClick={repeatWeek} /> : null}
          </ListGroup>
        ) : null}
        {starting && plan.booked.length ? <p className={`px-1 pt-2 ${noteText}`}>Already booked in these days, and kept: {plan.booked.map((b) => `${b.therapy_name} ×${b.count}`).join(", ")}.</p> : null}
        {!starting && starters.length && therapies.length ? <ListGroup><Row title="Use a standard plan instead" trailing="›" onClick={() => setFresh(true)} /></ListGroup> : null}
        {starting && !used?.by && starters.length && therapies.length ? (
          <ListGroup title="Starters">
            {plan.lines.length && !paper ? <Row title="Repeat this week instead" trailing="›" onClick={repeatWeek} /> : null}
            {offered.map((c) => {
              if (c.blocked?.length) return <Row key={c.name} faint title={c.name} facts={c.blocked.join(" · ")} />;
              const d = lengthOf(c.days > lengthOf(days) ? lengthFor(c.days) : days);
              const without = c.lines.filter((l) => ruledOut(l.therapy_id));
              return <Row key={c.name} title={d > 7 ? `${c.name}, ${d} days` : c.name} trailing={used?.name === c.name ? "✓" : "Use ›"} onClick={() => applyStarter(c)}
                facts={[...c.lines.filter((l) => !without.includes(l)).map((l) => `${therapies.find((t) => t.id === l.therapy_id)?.name ?? "?"} ×${Math.min(scaled(l.sessions, c.days, d), d)}`), ...(c.diet_template_id && !plan.diet.purification ? [diets.find((x) => x.id === c.diet_template_id)?.name ?? "diet"] : [])].join(" · ")}
                flag={without.length ? `Without ${without.map((l) => therapies.find((t) => t.id === l.therapy_id)?.name).join(" and ")}: the doctor ruled it out` : undefined} />;
            })}
            {starters.every((c) => c.blocked?.length) ? <TextRow label="None of these can be given yet" faint>{[...new Set(starters.flatMap((c) => c.blocked!))].join(" · ")}. Add it in Staff or Rooms.</TextRow> : null}
          </ListGroup>
        ) : null}
        {starting && !used?.by && therapies.length && starters.some((c) => c.example) ? <p className={`px-1 pt-1.5 ${noteText}`}>These are examples. Change the days below and save them as your own.</p> : null}
        {treatments ? (
          <ListGroup title={plan.doctors.length ? "Prescription" : "Diet"}>
            {plan.doctors.length ? <ChangeLine label="Prescribed by" faint={!doctor} value={doctor?.name ?? "Not said"} select={<LineSelect label="Prescribed by" value={prescriber} onChange={setPrescriber} free={[{ id: "", name: "Not said" }, ...plan.doctors]} />} /> : null}
            {plan.diet.purification ? <TextRow label="Diet">Their purification diet stays as it is.</TextRow>
              : diets.length ? <ChangeLine label={`Diet from ${dayText(plan.diet.from || plan.from)}`} faint={!diet} value={diets.find((x) => x.id === diet)?.name ?? (plan.diet.now ? `Stays on ${plan.diet.now}` : "Not changed")} select={<LineSelect label="Diet" value={diet} onChange={setDiet} free={[{ id: "", name: plan.diet.now ? `Stays on ${plan.diet.now}` : "Not changed" }, ...diets]} />} /> : null}
            {diet && plan.diet.food_limits ? <TextRow label="Food limits still come first">{plan.diet.food_limits}</TextRow> : null}
            {doctor ? <TextRow label="Kept in the doctor's plan" faint>Prescribed by {doctor.name}, entered by you. The doctor sees it on their round.</TextRow> : null}
          </ListGroup>
        ) : null}
        <ListGroup title="Therapies">
          {!starting ? plan.lines.map((l) => {
            // A swap is a choice to book the replacement, so it switches the line on: a line left off hid its flag and was skipped (#1133).
            const swapped = swaps[l.from_therapy_id];
            const name = swapped ? therapies.find((t) => t.id === swapped)?.name || l.therapy_name : l.therapy_name;
            const done = !l.sessions.length && !l.missing.length;
            return (
              <SwitchRow key={l.from_therapy_id} title={name} on={!off[l.from_therapy_id]} set={(v) => setOff({ ...off, [l.from_therapy_id]: !v })}
                facts={done ? (isBooked(l) ? (long ? "Already booked" : "Already booked next week") : l.skipped?.length ? `Not booked: ${namedDays(l.skipped).join(". ")}` : "Nothing to book in these days") : swapped ? `Instead of ${l.therapy_name} · ${plural(l.sessions.length + l.missing.length, "day")}` : `${l.start_time} · ${l.staff_name} · ${plural(l.sessions.length + (long ? 0 : l.missing.length), "day")}`}
                flag={!swapped && long && l.missing.length ? `Left out: ${namedDays(l.missing).join(". ")}` : !swapped && l.missing.length ? `${l.missing.map((m) => (m.why.startsWith("The centre is") ? `${m.why} on ${dayText(m.date)}` : `No free time on ${dayText(m.date)}`)).join(". ")}. Swap it, or book its days from Next days` : !done && !long && l.skipped?.length ? `Skips ${l.skipped.map((m) => dayText(m.date)).join(", ")}: ${l.skipped[0].why.replace("The centre is", "the centre is")}` : undefined}>
                {done ? null : <ChangeLine label="Swap" value="For another therapy" select={<LineSelect label={`Swap ${l.therapy_name}`} value={swapped || l.therapy_id} onChange={(v) => { setSwaps({ ...swaps, [l.from_therapy_id]: v }); setOff({ ...off, [l.from_therapy_id]: false }); }} free={therapies} />} />}
              </SwitchRow>
            );
          }) : therapies.length ? <>
            {listed.map((t) => ruledOut(t.id) ? <Row key={t.id} faint title={t.name} facts={`The doctor ruled it out${ruledOut(t.id)!.why ? `: ${ruledOut(t.id)!.why}` : ""}`} /> : (
              <SwitchRow key={t.id} title={t.name} on={!!starts[t.id]} set={(v) => setStarts({ ...starts, [t.id]: v })} facts={starts[t.id] ? (t.once_per_course ? "Once a stay" : `${sessionsOf(t.id)} of ${plural(openDays, "day")}`) : undefined} flag={starts[t.id] ? movedOf(t.id) : undefined}>
                {starts[t.id] && openDays > 1 && !t.once_per_course ? <ChangeLine label="Sessions" value={`${sessionsOf(t.id)} of ${openDays} days`} select={<LineSelect label={`Sessions of ${t.name}`} value={String(sessionsOf(t.id))} onChange={(v) => setCounts({ ...counts, [t.id]: Number(v) })} free={dayChoices} />} /> : null}
              </SwitchRow>
            ))}
            <Row title="Book one by hand" trailing="›" onClick={() => bookDay(firstDay)} />
          </> : <Empty text="Nothing given yet to repeat. Book their first days; after the review, this repeats them." action={<Btn kind="primary" onClick={() => bookDay(firstDay)}>Book {dayText(firstDay)}</Btn>} help="s5-plan-next-week" />}
        </ListGroup>
        {starting && startIds.length ? (
          <div className="mt-3 grid grid-cols-[1fr_auto] items-end gap-2">
            <Text label={updating ? `Update the starter ${naming.trim()}, or type a new name` : "Save these as a starter"} value={naming} maxLength={60} placeholder={starters.length ? "A name, e.g. Shoulder pain" : "A name, e.g. Back pain"} onChange={(e) => setNaming(e.target.value)} />
            <Btn inline disabled={!naming.trim()} onClick={saveStarter}>{updating ? `Update` : "Save"}</Btn>
          </div>
        ) : null}
        {starting && starters.length ? (pruning
          ? <ListGroup title="Remove a starter">{starters.map((c) => <Row key={`${c.name} ${c.days}`} title={`${c.name}, ${c.days} days`} trailing="Remove" onClick={() => removeStarter(c)} />)}</ListGroup>
          : <Btn kind="quiet" inline className="-ml-2 mt-2" onClick={() => setPruning(true)}>Remove a starter</Btn>) : null}
        {plan.reviews.length || plan.reviews_missing.length ? (
          <ListGroup title={long ? "Weekly reviews" : "Next review"}>
            {plan.reviews.length ? <SwitchRow title={plan.reviews.length === 1 ? `${dayText(plan.reviews[0].date)} · ${plan.reviews[0].start_time}` : plan.reviews.map((x) => dayText(x.date)).join(", ")} facts={[...new Set(plan.reviews.map((x) => x.staff_name))].join(", ")} on={withReview} set={setWithReview} /> : null}
            {plan.reviews_missing.map((m) => <Row key={m.date} title={long ? `Review ${dayText(m.date)}` : "A week on"} flag={`${m.why}: book it from Next days`} />)}
          </ListGroup>
        ) : long && !plan.consulted ? <ListGroup title="Weekly reviews"><Row title="None planned" flag="They have not seen a doctor this week: book a consultation first, or add the reviews from Next days" /></ListGroup> : null}
        {/* Pinned, but from 125% text it scrolls with the plan, or it leaves a few lines to read (the discharge form's sum). */}
        {plan && (plan.lines.length || plan.review || (starting && therapies.length)) ? <div className="sticky bottom-[min(-1rem,calc((19px-1rem)*1000))] -mx-4 -mb-4 mt-4 grid gap-1 border-t bg-card px-4 pb-3 pt-1">
        {/* Said beside the button, so neither the doctor's name nor a changed diet is booked unseen further down the sheet. */}
        {treatments && (doctor || diet) ? <p className={`pt-2 text-center ${noteText}`}>{[doctor ? `Prescribed by ${doctor.name}` : "", diet ? `Diet: ${diets.find((x) => x.id === diet)?.name ?? ""}` : ""].filter(Boolean).join(" · ")}</p> : null}
        {/* What the paper asked for and nobody has booked is said where the tap is. */}
        {paper && treatments && (paperRead?.not_theirs || paperRead?.unread.length) ? <p className="pt-1 text-center font-semibold text-destructive">{[paperRead.not_theirs ? `The paper names ${paperRead.not_theirs}` : "", paperRead.unread.length ? `${plural(paperRead.unread.length, "line")} on the paper not filled in` : ""].filter(Boolean).join(" · ")}</p> : null}
        <Btn kind="primary" disabled={busy || reading || !count} onClick={bookAll}>{busy ? "Saving…" : gaps ? `Book the other ${count}` : count > 1 ? `Book all ${count}` : count ? "Book it" : !starting && plan.lines.length && plan.lines.every(isBooked) ? "All booked already" : "Nothing ticked"}</Btn>
        </div> : null}
      </>)}
    </BottomSheet>
  );
}
