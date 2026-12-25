/**
 * The discharge summary form (#194), the same on the resident card (admin) and
 * the doctor's private link. The server fills what the app knows; this edits
 * the rest. The admin can mark it final, which closes it to the doctor's link.
 */
import { useEffect, useState } from "react";
import { keepDraft, readDraft } from "@/lib/draft";
import { Area, ChangeLine, Dropdown, LineDate, ListGroup, Row, Text, dayText, noteText, Btn, plural } from "@/components/kit";
import { inWords, example } from '@/lib/words';

export type Med = { name: string; dose: string; timing: string; from: string; days: string };
export type DischargeDraft = { meds_stay: Med[]; meds_home: Med[]; no: string; final: boolean; [k: string]: unknown };
export type DischargeView = {
  stay_id: string; patient_id: string; name: string; from: string; to: string; days: number; saved: boolean; dosha?: boolean;
  draft: DischargeDraft; doctor: { name: string } | null; card_medication?: string;
};

const LINES: [string, string, string?][][] = [
  [["admitted_time", "Arrived at", "09:00"], ["discharged_time", "Leaves at", "11:00"], ["registration_no", "Registration no."]],
  [["address", "Address"], ["country", "Country"], ["passport", "Passport no."]],
  [["weight", "Weight"], ["bp", "BP"], ["bowel", "Bowel"], ["appetite", "Appetite"], ["sleep", "Sleep"], ["menstrual", "Menstrual cycle"], ["dosha", "Doshic dominance"], ["discharge_type", inWords("Type of discharge")]],
  [["payment_amount", "Total payment"], ["payment_mode", "Mode"], ["payment_date", "Date of payment"]],
];
const PARAS: [string, string][] = [["condition", inWords("Condition at discharge")], ["diagnosis", "Final diagnosis"], ["reason", "Reason for admission"], ["investigations", "Investigations"]];
const AFTER: [string, string][] = [["instructions", "Special instructions"], ["follow_up", "Follow-up"], ["urgent_when", "When to obtain urgent care"], ["urgent_how", "How to obtain urgent care"]];
const blank = (): Med => ({ name: "", dose: "", timing: "", from: "", days: "" });

/** A caption over a group of fields, the kit's group header. */
const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section aria-label={title} className="mt-5">
    <div className="pb-1 text-xs font-semibold uppercase tracking-[0.05em] text-muted-foreground">{title}</div>
    {children}
  </section>
);

export default function DischargeForm({ view, admin, onSave, onPdf, doctors }: {
  view: DischargeView; admin: boolean;
  /** The admin chooses who signs; from a doctor's link it is that doctor. */
  doctors?: { id: string; name: string }[];
  onSave: (body: Record<string, unknown>) => Promise<DischargeView | null>;
  /** `tab` is already open when there was something to save first: a phone blocks one opened after that. */
  onPdf: (tab?: Window | null) => void;
}) {
  // Typed and not saved outlives a closed sheet and a reload, as a doctor's plan does. Only what differs from the saved
  // summary is kept, so an old draft never puts back a line changed since; a final summary is shown as the centre left it.
  const key = `discharge:${view.stay_id}`;
  const [saved, setSaved] = useState(view.draft);
  const [d, setD] = useState<DischargeDraft>(() => ({ ...view.draft, ...(view.draft.final ? {} : readDraft<Partial<DischargeDraft>>(key)) }));
  useEffect(() => {
    const typed = Object.entries(d).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(saved[k]));
    keepDraft(key, typed.length ? Object.fromEntries(typed) : null);
  }, [key, d, saved]);
  const [busy, setBusy] = useState(false);
  const [office, setOffice] = useState(false);
  const locked = !admin && view.draft.final;
  const asTyped = !/^(\d{4}-\d\d-\d\d( \d\d:\d\d)?)?$/.test(String(saved.signed_at ?? ""));
  const set = (k: string, v: unknown) => setD((x) => ({ ...x, [k]: v }));
  const str = (k: string) => String(d[k] ?? "");
  const [signedDay, signedTime = ""] = str("signed_at").split(" ");
  const one = (k: string, t: string, hint?: string) => <Text key={k} label={`${t} (optional)`} placeholder={hint} value={str(k)} disabled={locked} onChange={(e) => set(k, e.target.value)} />;

  // What prints as a heading over empty lines, said before it is printed. It stops nothing.
  const blankLines = [
    ["condition", str("condition")], ["diagnosis", str("diagnosis")], ["medicines to take home", d.meds_home.map((m) => m.name).join("")],
    ["follow-up", str("follow_up") + str("follow_up_date")], ["urgent care", str("urgent_when") && str("urgent_how")],
  ].flatMap(([name, value]) => (value.trim() ? [] : [name]));

  const save = async (extra: Record<string, unknown> = {}) => {
    setBusy(true);
    const { no: _no, final: _final, ...rest } = d;
    const clean = (list: Med[]) => list.filter((m) => m.name.trim());
    const next = await onSave({ ...rest, meds_stay: clean(d.meds_stay), meds_home: clean(d.meds_home), ...extra });
    setBusy(false);
    if (next) { setSaved(next.draft); setD(next.draft); keepDraft(key, null); }
    return next;
  };

  const meds = (key: "meds_stay" | "meds_home", title: string) => (
    <Section title={title}>
      <div className="grid gap-2">
        {d[key].map((m, i) => {
          const put = (k: keyof Med, v: string) => set(key, d[key].map((x, j) => (j === i ? { ...x, [k]: v } : x)));
          return (
            <div key={i} className="rounded-xl border p-3">
              <Text label="Medicine" placeholder={example("medicine", "Tab. Yograj Guggulu")} value={m.name} disabled={locked} onChange={(e) => put("name", e.target.value)} />
              <div className="grid grid-cols-2 gap-x-3">
                <Text label="Dose (optional)" placeholder="1-X-1" value={m.dose} disabled={locked} onChange={(e) => put("dose", e.target.value)} />
                <Text label="When (optional)" placeholder="after food" value={m.timing} disabled={locked} onChange={(e) => put("timing", e.target.value)} />
                <Text label="From (optional)" type="date" value={m.from} disabled={locked} onChange={(e) => put("from", e.target.value)} />
                <Text label="Days (optional)" inputMode="numeric" placeholder="10" value={m.days} disabled={locked} onChange={(e) => put("days", e.target.value)} />
              </div>
              {locked ? null : <Btn kind="destructive" inline className="-ml-2 mt-2" onClick={() => set(key, d[key].filter((_, j) => j !== i))}>Remove {m.name || "this medicine"}</Btn>}
            </div>
          );
        })}
        {locked ? null : (
          <div className="flex flex-wrap gap-2">
            <Btn kind="secondary" onClick={() => set(key, [...d[key], blank()])}>Add a medicine</Btn>
            {key === "meds_stay" && !d.meds_stay.length && view.card_medication ? (
              <Btn kind="quiet" onClick={() => set("meds_stay", [{ ...blank(), name: view.card_medication! }])}>Add from their card: {view.card_medication.length > 40 ? `${view.card_medication.slice(0, 40)}…` : view.card_medication}</Btn>
            ) : null}
            {key === "meds_stay" && d.meds_stay.length ? (
              <Btn kind="quiet"
                onClick={() => set("meds_home", [...d.meds_home, ...d.meds_stay.filter((m) => m.name.trim() && !d.meds_home.some((h) => h.name === m.name)).map((m) => ({ ...m, from: "", days: "" }))])}>Copy to take-home</Btn>
            ) : null}
          </div>
        )}
      </div>
    </Section>
  );

  const group = (g: number) => (
    <Section key={g} title={["The stay", "Where from", "On leaving", "Payment"][g]}>
      <div className="grid grid-cols-2 gap-x-3">
        {LINES[g].filter(([k]) => k !== "dosha" || view.dosha !== false).map(([k, t, hint]) => <div key={k} className={k === "address" ? "col-span-2" : ""}>{one(k, t, hint)}</div>)}
      </div>
    </Section>
  );
  const clinical = (
    <>
      <Section title="Condition and diagnosis">{PARAS.map(([k, t]) => <Area key={k} label={`${t} (optional)`} rows={2} value={str(k)} disabled={locked} onChange={(e) => set(k, e.target.value)} />)}</Section>
      {meds("meds_stay", "Medication during the stay")}
      {meds("meds_home", "Medicines to take home")}
      {one("meds_home_for", "Take-home medicines for", "1 month")}
      <Section title="After they leave">
        {AFTER.map(([k, t]) => <Area key={k} label={`${t} (optional)`} rows={2} value={str(k)} disabled={locked} onChange={(e) => set(k, e.target.value)} />)}
        {/* The day What needs you raises the follow-up (#487). */}
        <ChangeLine faint={!str("follow_up_date")} label="Follow-up on (optional)" value={str("follow_up_date") ? dayText(str("follow_up_date")) : "Not set"}
          select={locked ? undefined : <LineDate label="Follow-up on" value={str("follow_up_date")} min={view.to} onChange={(v) => set("follow_up_date", v)} />} />
      </Section>
    </>
  );

  return (
    <div>
      <p className={noteText}>{d.no ? `No. ${d.no} · ` : ""}{plural(view.days, 'day')}{view.doctor ? ` · ${view.doctor.name}` : ""}{d.final ? " · final" : admin ? " · draft" : " · draft, the centre makes it final"}. Nothing here is required; what is blank prints as a line to fill in by hand.</p>
      {locked ? <p className="mt-3 rounded-xl bg-secondary px-3 py-2 text-sm font-semibold">The centre has made this summary final. Ask them if something needs changing.</p> : null}
      {/* A doctor writes the diagnosis and the medicines; the address and the payment are the desk's, one tap away at the end. */}
      {admin ? <>{[0, 1, 2, 3].map(group)}{clinical}</> : <>{clinical}{group(2)}</>}
      <Section title="Signed">
        {doctors?.length ? (
          <Dropdown label="Signed by" value={str("doctor_id")} disabled={locked} onChange={(e) => set("doctor_id", e.target.value || null)}>
            <option value="">No doctor</option>
            {doctors.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </Dropdown>
        ) : null}
        {/* Pickers where the saved words are a date they can read, one across in large text; anything else stays as typed, never blanked. */}
        {asTyped ? one("signed_at", "Signed on") : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,9rem),1fr))] gap-x-3">
            <Text label="Signed on (optional)" type="date" disabled={locked} value={signedDay} onChange={(e) => set("signed_at", e.target.value ? `${e.target.value} ${signedTime}`.trim() : "")} />
            <Text label="Signed at (optional)" type="time" disabled={locked || !signedDay} value={signedTime} onChange={(e) => set("signed_at", `${signedDay} ${e.target.value}`.trim())} />
          </div>
        )}
      </Section>
      {admin ? null : <div className="mt-5">{office ? [0, 1, 3].map(group) : (
        <ListGroup><Row title="Stay, address and payment" facts="The centre usually fills these" trailing="Open ›" onClick={() => setOffice(true)} /></ListGroup>
      )}</div>}
      {/* At large text a pinned foot left two lines to type in: from 125% it scrolls with the form (the kit's bar-band sum). */}
      <div className="sticky bottom-[min(0px,calc((19px-1rem)*1000))] -mx-4 -mb-4 mt-4 grid gap-1 border-t bg-card px-4 pb-3 pt-3">
        {locked ? null : <Btn kind="primary" disabled={busy} onClick={() => save()}>{busy ? "Saving…" : "Save the summary"}</Btn>}
        {locked || !blankLines.length ? null : <p className={noteText}>Still blank: {blankLines.join(", ")}.</p>}
        <div className="grid grid-cols-2 gap-2">
          <Btn kind="quiet" disabled={busy} onClick={async () => {
            // Only the doctor's page opens a tab; the admin's fetches the paper itself.
            const tab = locked || admin ? null : window.open("", "_blank");
            if (locked || (await save())) onPdf(tab); else tab?.close();
          }}>Print summary</Btn>
          {admin ? <Btn kind="quiet" disabled={busy} onClick={() => save({ final: !d.final })}>{d.final ? "Reopen for the doctor" : "Make final"}</Btn> : <span />}
        </div>
      </div>
    </div>
  );
}
