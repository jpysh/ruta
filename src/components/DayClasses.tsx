/** The day as a centre without treatments of its own runs it: its classes by time, who leads each, where, and for how many. */
import { useEffect, useState } from "react";
import { API_BASE } from "@/lib/apiBase";
import { Empty, ErrorLine, ListGroup, Loading, plural, Row } from "@/components/kit";
import type { ApiProgramEvent } from "@/pages/tabs/shared";

type Named = { id: string | number; name: string };
type DayClass = ApiProgramEvent & { patients_scope?: string | null; patient_ids?: string[]; group_name?: string | null; staff_ids?: string[]; is_optional?: boolean };

export default function DayClasses({ day, stamp, staff, rooms, open }: { day: string; stamp: unknown; staff: Named[]; rooms: Named[]; open: (id: string) => void }) {
  const [list, setList] = useState<DayClass[] | null | false>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let stale = false;
    setList(null);
    fetch(`${API_BASE}/program-events?date=${day}`).then((r) => (r.ok ? r.json() : Promise.reject())).then((l) => { if (!stale) setList(l); }).catch(() => { if (!stale) setList(false); });
    return () => { stale = true; };
  }, [day, stamp, again]);
  const name = (from: Named[], id?: string | null) => from.find((x) => String(x.id) === String(id))?.name;
  const whom = (c: DayClass) => (c.patients_scope === "custom" ? plural(c.patient_ids?.length ?? 0, "patient") : c.patients_scope === "group" ? c.group_name : null);
  if (list === false) return <ErrorLine text="The day's classes could not be read." retry={() => setAgain((n) => n + 1)} />;
  return (
    <ListGroup title="Classes and events">
      {list === null ? <Loading rows={4} /> : list.length ? list.map((c) => (
        <Row key={c.id} title={`${c.start_time}–${c.end_time} · ${c.activity_name}`} onClick={() => open(String(c.id))}
          facts={[...(c.staff_ids?.length ? c.staff_ids : [c.staff_id]).map((id) => name(staff, id)), name(rooms, c.room_id), whom(c), c.is_optional ? "optional" : null].filter(Boolean).join(" · ") || undefined} />
      )) : <Empty text="No classes on this day. Add them in Classes and events." />}
    </ListGroup>
  );
}
