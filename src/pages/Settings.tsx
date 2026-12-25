/**
 * Settings, the front door (#285 session 7, #288): groups of rows that say their
 * own state, and one sheet each. The setup card above them counts what the admin
 * has looked at; everything works on the defaults from minute one, so nothing
 * here blocks.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { API_BASE } from "@/lib/apiBase";
import { KindPick, useKinds } from "@/components/KindPick";
import { useTrial } from "@/lib/centreName";
import { ZoneOptions } from "@/pages/SetupWizard";
import { AssistantSection } from "@/components/AssistantSection";
import { AccommodationEditor, PackagesEditor } from "@/components/Catalogues";
import { BackupsSheet, HelpSheet, PrintedSheet, ago, type Backups } from "@/components/SettingsMore";
import { AccountCard, UsersSection } from "@/components/UsersSection";
import PageHead from "@/components/PageHead";
import { fetchJsonWithTimeout } from "@/pages/tabs/shared";
import { needCount, type Attention } from "@/lib/attention";
import { pair,
  Area, BottomSheet, ChecklistBar, Days, Dropdown, ErrorLine, Group, ListGroup, Loading, PickPhoto, Row, Seg, SectionHead, SheetFoot, Switch, Text, TimeList, WEEK, noteText, timesBetween, Btn, Callout, dayText, setCurrency } from "@/components/kit";
import { inWords, syncWords, example } from '@/lib/words';

const DAY_TIMES = timesBetween("00:00", "23:30", 30);
const SLOT_OPTIONS = [15, 20, 30, 60];
const MAX_LOGO_BYTES = 500 * 1024;

type Letterhead = { seal_logo: string; name_local: string; registration_line: string; accreditation_line: string; phones: string; email: string; website: string; footer_line: string; discharge_format: string };
type Settings = {
  centre_name: string; centre_kind?: string; own_treatments?: boolean; doctor_sees_guests?: boolean; morning_check?: boolean; word_patient?: string; word_therapist?: string; word_leaving?: string; address: string | null; currency?: string; timezone: string; opening_time: string; closing_time: string; slot_minutes: number; working_days: string[];
  logo: string | null; demo_data: boolean; support_whatsapp: string | null; patient_support_whatsapp: string | null; before_treatment?: string | null; setup_complete: boolean;
  enforce_gender_match: boolean; max_treatments_per_day?: number; letterhead: Letterhead | null; plan: string | null; show_footer: boolean; setup_reviewed: string[];
};
type Doc = { id: string; name: string; role: string; qualification: string | null; reg_no: string | null; signature: string | null };

const LETTERHEAD: [keyof Letterhead, string, string][] = [
  ["name_local", "Name in a second language", "हिमालय आयुर्वेद रिट्रीट"],
  ["registration_line", "Registration line", "Registered under the Societies Registration Act…"],
  ["accreditation_line", "Accreditation line", "NABH Accreditation No. …"],
  ["phones", "Phones", "+91 5966 000000, +91 90000 00000"],
  ["email", "Email", "care@yourcentre.in"],
  ["website", "Website", "yourcentre.in"],
  ["footer_line", "Footer line", "Corporate office: …"],
  ["discharge_format", inWords("Discharge number"), "DS/{YYYY}/{N}: the year, then the count"],
];
const SHORT = (d: string) => d[0].toUpperCase() + d.slice(1, 3);
/** "Mon–Sat", or the days named when they are not one run. */
export const daysText = (days: string[]) => {
  const on = WEEK.filter((d) => days.includes(d));
  const first = WEEK.indexOf(on[0]);
  const run = on.length > 2 && on.every((d, i) => WEEK[first + i] === d);
  return run ? `${SHORT(on[0])}–${SHORT(on[on.length - 1])}` : on.map(SHORT).join(", ") || "Closed";
};

const SHEETS = ["centre", "letterhead", "hours", "catalogues", "people", "account", "backups", "printed", "help", "checklist"] as const;
type Sheet = (typeof SHEETS)[number];
/** Opening a sheet counts as looking at its setup items; one sheet can cover two. */
const REVIEWS: Partial<Record<Sheet, string>> = { centre: "centre", hours: "hours", catalogues: "catalogues", people: "people" };

const Settings = ({ signOut, openLog, openScreen, initialSheet, sheetOpened, attention, openRules, openHolidays, accountChanged }: {
  signOut?: () => void; openLog?: () => void; openScreen?: (screen: string) => void;
  /** A sheet to open at once, from a link on another screen ("Edit the list") or from Search. */
  initialSheet?: string | null; sheetOpened?: () => void;
  /** So the demo-password line over every screen goes the moment the password changes (#1173). */
  accountChanged?: () => void;
  attention: Attention; openRules: () => void; openHolidays: () => void;
}) => {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);
  // The server's refusal, kept beside the box it is about (#949); the toast alone is gone before it is read.
  const [refused, setRefused] = useState<{ field: string; error: string } | null>(null);
  const why = (field: string) => (refused?.field === field ? refused.error : undefined);
  const [sheet, setSheet] = useState<Sheet | null>(initialSheet === "packages" || initialSheet === "accommodation" ? "catalogues" : SHEETS.find((s) => s === initialSheet) ?? null);
  useEffect(() => { if (initialSheet) sheetOpened?.(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // The demo-password line can be tapped while Settings is already open (#1173).
  useEffect(() => { if (initialSheet === "account") { setSheet("account"); sheetOpened?.(); } }, [initialSheet]); // eslint-disable-line react-hooks/exhaustive-deps
  const trial = useTrial();
  const kinds = useKinds();
  const isAdmin = typeof window !== "undefined" && localStorage.getItem("authRole") === "Admin";

  const [account, setAccount] = useState<{ email: string; demo_password: boolean } | null>(null);
  const loadAccount = useCallback(() => { fetch(`${API_BASE}/account`).then((r) => (r.ok ? r.json() : null)).then(setAccount).catch(() => setAccount(null)).finally(accountChanged); }, [accountChanged]);
  useEffect(loadAccount, [loadAccount]);
  // A refused read must not be taken for the settings: the screen went blank on it.
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    fetchJsonWithTimeout<Settings>(`${API_BASE}/settings`, 6000, true).then((s) => { setSettings(s); saved.current = s; }).catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);
  // Only what was typed since the last save, so a sheet put away unsaved neither shows as saved nor goes out with another sheet's Save.
  const saved = useRef<Settings | null>(null);
  const typed = useRef<Partial<Settings>>({});
  const update = <K extends keyof Settings>(key: K, value: Settings[K]) => { typed.current = { ...typed.current, [key]: value }; setSettings((s) => (s ? { ...s, [key]: value } : s)); };
  const putAway = (which: Sheet) => {
    setSheet(null);
    const was = saved.current, mine = typed.current;
    typed.current = {};
    if (!was || !Object.entries(mine).some(([k, v]) => JSON.stringify(v ?? "") !== JSON.stringify(was[k as keyof Settings] ?? ""))) return;
    const before = Object.fromEntries(Object.keys(mine).map((k) => [k, was[k as keyof Settings]]));
    setSettings((s) => (s ? { ...s, ...before } : s));
    setCurrency(was.currency ?? "Rs");
    toast("Your changes are not saved", { action: { label: "Open", onClick: () => { typed.current = mine; setSettings((s) => (s ? { ...s, ...mine } : s)); setSheet(which); } } });
  };

  const [backups, setBackups] = useState<Backups | null>(null);
  const [newVersion, setNewVersion] = useState<{ latest: string; line: string } | null>(null);
  const [people, setPeople] = useState<number | null>(null);
  const [lastPrint, setLastPrint] = useState<string | null>(null);
  const [lastChange, setLastChange] = useState<string | null>(null);
  useEffect(() => {
    fetch(`${API_BASE}/log`).then((r) => (r.ok ? r.json() : { entries: [] })).then((d: { entries?: { at: string }[] }) => setLastChange(d.entries?.[0]?.at ?? null)).catch(() => setLastChange(null));
  }, []);
  useEffect(() => {
    if (!isAdmin) return;
    fetch(`${API_BASE}/settings/backups`).then((r) => (r.ok ? r.json() : null)).then(setBackups).catch(() => setBackups(null));
    fetch(`${API_BASE}/settings/update`).then((r) => (r.ok ? r.json() : null)).then((d) => setNewVersion(d?.update ?? null)).catch(() => setNewVersion(null));
    fetch(`${API_BASE}/printed-sheets`).then((r) => (r.ok ? r.json() : [])).then((l: { date: string }[]) => setLastPrint(l[0]?.date ?? null)).catch(() => setLastPrint(null));
  }, [isAdmin]);

  // Told to the server once per item: each PUT is a logged write, and opening a sheet again changes nothing (#550).
  const told = useRef<string[]>([]);
  const reviewed = useCallback((item: string) => {
    if (!isAdmin || told.current.includes(item)) return;
    told.current.push(item);
    setSettings((s) => (s && !s.setup_reviewed.includes(item) ? { ...s, setup_reviewed: [...s.setup_reviewed, item] } : s));
    fetch(`${API_BASE}/settings/setup-reviewed`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ item }) }).catch(() => { told.current = told.current.filter((x) => x !== item); /* counted again next time */ });
  }, [isAdmin]);
  useEffect(() => { if (settings) told.current = [...new Set([...told.current, ...settings.setup_reviewed])]; }, [settings]);
  const show = (s: Sheet) => { setSheet(s); const item = REVIEWS[s]; if (item) reviewed(item); };
  const showRules = () => { reviewed("rules"); openRules(); };

  const save = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      const res = await fetch(`${API_BASE}/settings`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          centre_name: settings.centre_name, centre_kind: settings.centre_kind, own_treatments: settings.own_treatments, doctor_sees_guests: settings.doctor_sees_guests, morning_check: settings.morning_check, word_patient: settings.word_patient, word_therapist: settings.word_therapist, word_leaving: settings.word_leaving, address: settings.address, currency: settings.currency || "Rs", timezone: settings.timezone, opening_time: settings.opening_time, closing_time: settings.closing_time,
          slot_minutes: settings.slot_minutes, working_days: settings.working_days, logo: settings.logo,
          support_whatsapp: settings.support_whatsapp ?? "", patient_support_whatsapp: settings.patient_support_whatsapp ?? "", before_treatment: settings.before_treatment ?? "",
          enforce_gender_match: settings.enforce_gender_match !== false, max_treatments_per_day: settings.max_treatments_per_day ?? 4, show_footer: settings.show_footer !== false,
          ...(settings.letterhead ? { letterhead: settings.letterhead } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setRefused(data?.field ? { field: data.field, error: data.error } : null); toast.error(data?.error || "Could not save settings"); return; }
      setRefused(null);
      setSettings(data);
      saved.current = data; typed.current = {};
      await syncWords(); // other words: the page is loaded again in them
      // The schedule grid is built from opening hours, so reload to apply them.
      const apply = () => window.location.reload();
      const out = data.outside_hours as { count: number; first_date: string | null } | undefined;
      // Shorter hours leave bookings outside them (#1326): say how many and open the day check on the first such day.
      if (out?.count && out.first_date) {
        const first = out.first_date;
        toast.warning(`Settings saved. ${out.count} booked treatment${out.count === 1 ? " falls" : "s fall"} outside the new hours.`, { duration: 15000, action: { label: "Fix them", onClick: (e) => { e.preventDefault(); window.location.assign(`/admin/schedule?date=${first}&check=1`); } }, onDismiss: apply, onAutoClose: apply });
        return;
      }
      toast.success("Settings saved");
      setTimeout(apply, 600);
    } finally { setSaving(false); }
  };

  const pick = (max: number, what: string, then: (data: string) => void) => (file: File | undefined) => {
    if (!file) return;
    if (file.size > max) { toast.error(`${what} must be under ${Math.round(max / 1024)}KB`); return; }
    const reader = new FileReader();
    reader.onload = () => then(String(reader.result));
    reader.readAsDataURL(file);
  };
  const lh = (settings?.letterhead || {}) as Partial<Letterhead>;
  const setLh = (k: keyof Letterhead, v: string) => update("letterhead", { ...lh, [k]: v } as Letterhead);

  // The doctors' own lines under their signature: kept on each staff record, saved as each box is left.
  const [doctors, setDoctors] = useState<Doc[]>([]);
  useEffect(() => {
    if (sheet !== "letterhead") return;
    fetch(`${API_BASE}/staff`).then((r) => r.json()).then((all: Doc[]) => setDoctors(all.filter((x) => x.role === "doctor"))).catch(() => setDoctors([]));
  }, [sheet]);
  const saveDoctor = async (d: Doc, patch: Partial<Doc>) => {
    setDoctors((all) => all.map((x) => (x.id === d.id ? { ...x, ...patch } : x)));
    const res = await fetch(`${API_BASE}/staff/${d.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
    if (!res.ok) toast.error(`${d.name} was not saved`);
  };

  if (!settings) return failed ? <div><PageHead title="Settings" /><ErrorLine text="The settings could not be read." retry={load} /></div> : <Loading rows={6} />;

  const rules = attention.rules;
  // What the Menu says: one row a patient (#370), so five patients with three things each are five, not fifteen (#526).
  const raised = needCount(attention.items) + (rules.find((r) => r.id === "day")?.count ?? 0);
  const rulesFact = rules.length ? `${rules.filter((r) => r.on).length} of ${rules.length} on · ${raised ? `the Menu number shows ${raised} today` : "nothing on the Menu number today"}` : "What shows on the Menu number";
  const hoursFact = `${daysText(settings.working_days)} · ${settings.opening_time}–${settings.closing_time}`;
  const SETUP: { key: string; sheet: () => void; title: string; now: string }[] = [
    { key: "hours", title: "Opening hours", now: hoursFact, sheet: () => show("hours") },
    { key: "rules", title: "What needs you", now: rulesFact, sheet: showRules },
    { key: "centre", title: "Centre details", now: settings.centre_name, sheet: () => show("centre") },
    { key: "catalogues", title: "Packages and room prices", now: inWords("The lists a patient's card picks from"), sheet: () => show("catalogues") },
    { key: "people", title: "People with access", now: "Who can sign in", sheet: () => show("people") },
  ];
  const done = SETUP.filter((x) => settings.setup_reviewed.includes(x.key)).length;

  return (
    <div>
      <PageHead title="Settings" />
      {isAdmin && done < SETUP.length ? <div className="mb-1"><ChecklistBar label="Set up your centre" unit="reviewed" done={done} total={SETUP.length} onClick={() => setSheet("checklist")} /></div> : null}

      {isAdmin ? (
        <ListGroup title="Every day">
          <Row title="What needs you" facts={rulesFact} trailing="›" onClick={showRules} />
          <Row title="Printed sheets" facts={lastPrint ? `Last printed for ${dayText(lastPrint)}` : "Nothing printed yet"} trailing="›" onClick={() => setSheet("printed")} />
          <Row title="People with access" facts={people === null ? "Who can sign in" : `${people} ${people === 1 ? "person" : "people"} can sign in`} trailing="›" onClick={() => show("people")} />
        </ListGroup>
      ) : null}

      {newVersion ? (
        <div className="mb-3">
          <Callout tone="notice" title="A new version is ready" actions={<Btn kind="quiet" inline onClick={() => navigator.clipboard.writeText(newVersion.line).then(() => toast.success("Copied"), () => toast.error("Could not copy. Press and hold the line instead."))}>Copy the line</Btn>}>
            Version {newVersion.latest}. Take a backup, then run this on the computer the app runs on:
            <code className="mt-1 block select-all break-all rounded bg-background px-2 py-1 text-xs">{newVersion.line}</code>
          </Callout>
        </div>
      ) : null}

      <ListGroup title="Your centre">
        <Row title="Centre details" facts={settings.centre_name} trailing="›" onClick={() => show("centre")} />
        <Row title="Summary header" facts={inWords("On discharge summaries")} trailing="›" onClick={() => show("letterhead")} />
        <Row title="Opening hours and holidays" facts={hoursFact} trailing="›" onClick={() => show("hours")} />
        {openScreen ? <Row title="Therapies" facts="What the centre offers" trailing="›" onClick={() => openScreen("therapies")} /> : null}
        {openScreen ? <Row title="Classes and events" facts="The daily round" trailing="›" onClick={() => openScreen("events")} /> : null}
        {isAdmin ? <Row title="Packages and room prices" facts={inWords("The lists a patient's card picks from")} trailing="›" onClick={() => show("catalogues")} /> : null}
      </ListGroup>

      <ListGroup title="Safety">
        {isAdmin ? <Row title="Backups" facts={backups?.latest ? `Last backup ${ago(backups.latest.at)}` : "No backup yet"} trailing="›" onClick={() => setSheet("backups")} /> : null}
        {openLog ? <Row title="Log" facts={lastChange ? `Last change ${ago(lastChange)}` : "Everything that changed, and who changed it"} trailing="›" onClick={openLog} /> : null}
      </ListGroup>

      <ListGroup title="You and the app">
        <Row title="Your account" facts="Email and password" flag={account?.demo_password ? "Change the demo password" : undefined} trailing="›" onClick={() => setSheet("account")} />
        <Row title="Security" facts="How your centre's data is kept safe" trailing="›" onClick={() => window.open("https://github.com/jpysh/ruta/blob/main/SECURITY.md", "_blank", "noopener")} />
        <Row title={trial && isAdmin ? "Help and plan" : "Help"} facts={trial && isAdmin ? "Report a problem, your plan" : "Report a problem"} trailing="›" onClick={() => setSheet("help")} />
      </ListGroup>
      {signOut ? <Btn kind="secondary" className="mt-4" onClick={signOut}>Sign out</Btn> : null}
      {!isAdmin ? <p className={`mt-3 ${noteText}`}>Settings are read-only for staff accounts. Ask an administrator to make changes.</p> : null}

      <BottomSheet open={sheet === "checklist"} onOpenChange={(o) => { if (!o) setSheet(null); }} title="Set up your centre" note={`${done} of ${SETUP.length} reviewed. Everything works on the defaults below; review each at your own pace.`}>
        <ListGroup>
          {SETUP.map((x) => (
            <Row key={x.key} title={x.title} facts={`Now: ${x.now}`} trailing={settings.setup_reviewed.includes(x.key) ? "✓ Reviewed" : "Review ›"} onClick={() => { setSheet(null); x.sheet(); }} />
          ))}
        </ListGroup>
      </BottomSheet>

      {/* The centre and the support numbers; the letterhead has its own sheet, or this one ran to 3.4 screens. */}
      <BottomSheet open={sheet === "centre"} onOpenChange={(o) => { if (!o) putAway("centre"); }} title="Centre details" note={inWords("Printed at the top of every sheet, and on each discharge summary.")}
        foot={isAdmin ? <SheetFoot busy={saving} save={save} label="Save" /> : undefined}>
        <fieldset disabled={!isAdmin} className="m-0 min-w-0 border-0 p-0">
          <Text label="Centre name" id="centre_name" error={why("centre_name")} value={settings.centre_name} onChange={(e) => update("centre_name", e.target.value)} />
          {kinds.length ? <KindPick kinds={kinds} value={settings.centre_kind ?? "ayurveda"} onChange={(k) => {
            const pick = kinds.find((x) => x.id === k)!;
            update("centre_kind", k); update("own_treatments", pick.own_treatments); update("doctor_sees_guests", pick.doctor_sees_guests); update("morning_check", pick.morning_check);
            update("word_patient", pick.word_patient); update("word_therapist", pick.word_therapist); update("word_leaving", pick.word_leaving);
          }} note="Chooses the diets, packages, starter courses and therapy library on offer. Your therapies, rooms, bookings and anything you have changed stay." /> : null}
          <Switch label="Guests have their own treatments" note="Off: nobody is listed for having nothing booked." on={settings.own_treatments !== false} set={(v) => update("own_treatments", v)} />
          <Switch label="A doctor sees guests" note={inWords("Off: reminders for reviews, diets, arrival notes and discharge summaries start off.")} on={settings.doctor_sees_guests !== false} set={(v) => update("doctor_sees_guests", v)} />
          <Switch label="Guests are checked every morning" note="On: a doctor's link, and that of anyone marked in Staff, lists every guest for BP, pulse, weight and how they feel." on={!!settings.morning_check} set={(v) => update("morning_check", v)} />
          <Group label="Your words" note="What screens, printed sheets, links and messages call them.">
            {([["word_patient", "Patient", "Guest"], ["word_therapist", "Therapist", "Teacher"], ["word_leaving", "Discharge", "Departure"]] as const).map(([key, one, other]) => (
              <Seg<string> key={key} options={[[one, one], [other, other]]} value={settings[key] ?? one} onChange={(v) => update(key, v)} />
            ))}
          </Group>
          <Text label="Currency symbol" id="currency" error={why("currency")} note="Shown before the prices of packages and rooms, for reference. For example Rs, $, €." value={settings.currency ?? "Rs"} onChange={(e) => { update("currency", e.target.value); setCurrency(e.target.value); }} />
          <Area label="Address (optional)" id="address" error={why("address")} rows={2} value={settings.address ?? ""} onChange={(e) => update("address", e.target.value)} />
          <Group label="Logo (optional)" note="PNG or JPG, under 500KB.">
            <div className="flex items-center gap-3">
              {settings.logo ? <img src={settings.logo} alt="Centre logo" className="h-10 w-auto rounded border" /> : null}
              <PickPhoto id="logo" has={!!settings.logo} disabled={!isAdmin} onPick={pick(MAX_LOGO_BYTES, "The logo", (d) => update("logo", d))} />
              {settings.logo && isAdmin ? <Btn kind="destructive" inline onClick={() => update("logo", null)}>Remove</Btn> : null}
            </div>
          </Group>

          <SectionHead>Support contacts</SectionHead>
          <p className={`mb-1 ${noteText}`}>WhatsApp numbers shown as a button in the corner. International format, no plus sign or leading zero; empty hides the button.</p>
          <Text label="Help with this app, for you and your staff (optional)" id="support_whatsapp" inputMode="tel" placeholder="420777558262" note="Whoever supports the software itself. Set to the project maintainer by default." value={settings.support_whatsapp ?? ""} onChange={(e) => update("support_whatsapp", e.target.value)} />
          <Text label={inWords("Contact for patients, your reception (optional)")} id="patient_support_whatsapp" inputMode="tel" placeholder="420777558262" note={inWords("Shown on each patient's own link as WhatsApp reception. Hidden while it is the same as the number above.")} value={settings.patient_support_whatsapp ?? ""} onChange={(e) => update("patient_support_whatsapp", e.target.value)} />
          {settings.own_treatments !== false ? <Area label="Before a treatment (optional)" id="before_treatment" rows={2} maxLength={200} placeholder="Wear loose, comfortable clothes and come 10 minutes early." error={why("before_treatment")} note={inWords("Shown on each patient's own link on a treatment day, unless you wrote something for that patient.")} value={settings.before_treatment ?? ""} onChange={(e) => update("before_treatment", e.target.value)} /> : null}
        </fieldset>
      </BottomSheet>

      <BottomSheet open={sheet === "letterhead"} onOpenChange={(o) => { if (!o) putAway("letterhead"); }} title="Summary header" note={inWords("Printed on each discharge summary, under the centre's name and logo.")}
        foot={isAdmin ? <SheetFoot busy={saving} save={save} label="Save" /> : undefined}>
        <fieldset disabled={!isAdmin} className="m-0 min-w-0 border-0 p-0">
          <p className={`mb-1 ${noteText}`}>A summary is numbered like {(lh.discharge_format || "DS/{YYYY}/{N}").replace("{YYYY}", String(new Date().getFullYear())).replace("{N}", "0014")}. All optional.</p>
          <Group label="Right-hand logo or seal (optional)">
            <div className="flex items-center gap-3">
              {lh.seal_logo ? <img src={lh.seal_logo} alt="Seal" className="h-10 w-auto rounded border" /> : null}
              <PickPhoto id="seal_logo" has={!!lh.seal_logo} disabled={!isAdmin} onPick={pick(MAX_LOGO_BYTES, "The seal", (d) => setLh("seal_logo", d))} />
              {lh.seal_logo && isAdmin ? <Btn kind="destructive" inline onClick={() => setLh("seal_logo", "")}>Remove</Btn> : null}
            </div>
          </Group>
          {LETTERHEAD.map(([k, label, hint]) => <Text key={k} label={`${label} (optional)`} id={`lh_${k}`} error={why(`letterhead.${k}`)} placeholder={example(k, hint)} value={lh[k] ?? ""} onChange={(e) => setLh(k, e.target.value)} />)}

          {doctors.length ? <SectionHead>Doctors under their signature</SectionHead> : null}
          {doctors.map((d) => (
            <div key={d.id} role="group" aria-label={`Doctor ${d.name}`} className="mb-2 rounded-xl border px-3 pb-3 pt-2">
              <div className="text-base font-semibold">{d.name}</div>
              <Text label="Qualification (optional)" id={`q_${d.id}`} placeholder={example("qualification", "BAMS, MD (Panchakarma)")} defaultValue={d.qualification ?? ""} onBlur={(e) => e.target.value !== (d.qualification ?? "") && saveDoctor(d, { qualification: e.target.value })} />
              <Text label="Registration number (optional)" id={`r_${d.id}`} defaultValue={d.reg_no ?? ""} onBlur={(e) => e.target.value !== (d.reg_no ?? "") && saveDoctor(d, { reg_no: e.target.value })} />
              <Group label="Signature, a photo (optional)">
                <div className="flex items-center gap-3">
                  {d.signature ? <img src={d.signature} alt={`${d.name}'s signature`} className="h-10 w-auto rounded border bg-white" /> : null}
                  <PickPhoto id={`s_${d.id}`} has={!!d.signature} disabled={!isAdmin} onPick={pick(250 * 1024, "The signature", (s) => saveDoctor(d, { signature: s }))} />
                  {d.signature && isAdmin ? <Btn kind="destructive" inline onClick={() => saveDoctor(d, { signature: null })}>Remove</Btn> : null}
                </div>
              </Group>
              <p className={`mt-1 ${noteText}`}>Saved as you leave each box.</p>
            </div>
          ))}
        </fieldset>
      </BottomSheet>

      <BottomSheet open={sheet === "hours"} onOpenChange={(o) => { if (!o) putAway("hours"); }} title="Opening hours and holidays" note="The times the day shows, and the days that can be booked."
        foot={isAdmin ? <SheetFoot busy={saving} save={save} /> : undefined}>
        <fieldset disabled={!isAdmin} className="m-0 min-w-0 border-0 p-0">
          <div className={pair}>
            <TimeList label="Opens" times={DAY_TIMES} value={settings.opening_time} onChange={(t) => update("opening_time", t)} />
            <TimeList label="Closes" times={DAY_TIMES} after={settings.opening_time} value={settings.closing_time} onChange={(t) => update("closing_time", t)} />
          </div>
          <Group label="Open on"><Days value={settings.working_days} onChange={(d) => update("working_days", d)} /></Group>
          <Group label="Treatments can start every">
            <Seg options={[...new Set([...SLOT_OPTIONS, settings.slot_minutes])].sort((a, b) => a - b).map((m) => [m, `${m} min`] as [number, string])} value={settings.slot_minutes} onChange={(m) => update("slot_minutes", m)} />
          </Group>
          <Dropdown label="Timezone" id="timezone" value={settings.timezone} onChange={(e) => update("timezone", e.target.value)}>
            <ZoneOptions also={settings.timezone} />
          </Dropdown>
          <Group label={inWords("Most treatments for one patient in a day")}>
            <Seg options={[2, 3, 4, 5, 6, 8].map((n) => [n, String(n)] as [number, string])} value={settings.max_treatments_per_day ?? 4} onChange={(n) => update("max_treatments_per_day", n)} />
          </Group>
          <Switch label={inWords("Match the therapist's gender")} note="Only for therapies that ask for it." on={settings.enforce_gender_match !== false} set={(v) => update("enforce_gender_match", v)} />
        </fieldset>
        {isAdmin ? <div className="mt-3"><ListGroup><Row title="Centre closed days" facts="Public holidays and the centre's own days" trailing="›" onClick={() => { setSheet(null); openHolidays(); }} /></ListGroup></div> : null}
      </BottomSheet>

      <BottomSheet open={sheet === "catalogues"} onOpenChange={(o) => { if (!o) setSheet(null); }} title="Packages and room prices" note={inWords("The lists a patient's card picks from. Reference only: nothing here bills.")}>
        <SectionHead>Packages</SectionHead>
        <PackagesEditor />
        <SectionHead>Accommodation</SectionHead>
        <AccommodationEditor />
      </BottomSheet>

      <BottomSheet open={sheet === "people"} onOpenChange={(o) => { if (!o) setSheet(null); }} title="People with access">
        {isAdmin ? <UsersSection onCount={setPeople} /> : null}
      </BottomSheet>

      <BottomSheet open={sheet === "account"} onOpenChange={(o) => { if (!o) setSheet(null); }} title="Your account">
        {account?.demo_password ? <div className="mt-2"><Callout tone="alert" title="Change the demo password">Anyone who has seen the demo knows demo1234. Choose your own below.</Callout></div> : null}
        <AccountCard email={account?.email ?? ""} onChanged={loadAccount} />
        {isAdmin ? <><SectionHead>Your AI assistant</SectionHead><AssistantSection /></> : null}
      </BottomSheet>

      <BackupsSheet open={sheet === "backups"} onOpenChange={(o) => { if (!o) setSheet(null); }} backups={backups} />
      <PrintedSheet open={sheet === "printed"} onOpenChange={(o) => { if (!o) setSheet(null); }} />
      <HelpSheet open={sheet === "help"} onOpenChange={(o) => { if (!o) putAway("help"); }} centre={settings.centre_name} supportWhatsapp={settings.support_whatsapp} trial={trial} demo={settings.demo_data} admin={isAdmin}
        showFooter={settings.show_footer !== false} setShowFooter={(v) => update("show_footer", v)} saveFooter={save} />
    </div>
  );
};

export default Settings;
