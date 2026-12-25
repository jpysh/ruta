import { useEffect, useState } from "react";
import { API_BASE } from "@/lib/apiBase";
import { Dropdown } from "@/components/kit";

/** A kind of centre and what Make it mine lists for it (#1453). */
export type Kind = { id: string; label: string; own_treatments: boolean; doctor_sees_guests: boolean; morning_check: boolean; word_patient: string; word_therapist: string; word_leaving: string; rooms: string[]; therapies: { name: string; common: boolean }[]; classes: { stay?: [number, number]; name: string; start: string; end: string }[] };

export const loadKinds = (): Promise<Kind[]> => fetch(`${API_BASE}/settings/kinds`).then((r) => r.json()).then((k) => (Array.isArray(k) ? k : [])).catch(() => []);

export function useKinds() {
  const [kinds, setKinds] = useState<Kind[]>([]);
  useEffect(() => { void loadKinds().then(setKinds); }, []);
  return kinds;
}

/** What kind of centre this is: which starting lists it is offered. */
export function KindPick({ kinds, value, onChange, note }: { kinds: Kind[]; value: string; onChange: (id: string) => void; note: string }) {
  return (
    <Dropdown label="Kind of centre" id="centre_kind" value={value} onChange={(e) => onChange(e.target.value)} note={note}>
      {kinds.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
    </Dropdown>
  );
}
