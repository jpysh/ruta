/**
 * Adding and changing guest rooms (#559): the one place, opened from the Guest rooms screen (its +
 * adds, its "Guest rooms" line lists) and from an accommodation type in Settings. "T1–T6" adds six.
 * A room with past stays is retired, never deleted, so their cards keep it.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { API_BASE } from "@/lib/apiBase";
import { fetchJsonWithTimeout } from "@/pages/tabs/shared";
import { BottomSheet, Btn, ChangeLine, Chips, Empty, ErrorLine, Foot, Group, ItemRow, ListGroup, LinkRow, Loading, Row, Seg, Text, dayText, noteText, toastUndo, undoWrite } from "@/components/kit";
import { confirmSheet } from "@/components/ConfirmSheet";
import { inWords } from '@/lib/words';

type Type = { id: string; name: string; is_active: boolean; price_per_day?: number };
type Room = { id: string; name: string; accommodation_id: string; beds: number; is_active: boolean; tags: string[] };
const TAGS = ["ground floor", "quiet", "step-free", "near the treatment rooms"];
/** A guest with nights in the room from today on (#1187), and the room the server suggests. */
type Ahead = { stay_id: string; patient_id: string; name: string; from: string; to: string; move_from: string; move_to: { id: string; name: string; type: string } | null };
const BEDS: [number, string][] = [[1, "1"], [2, "2"], [3, "3"], [4, "4"]];
const bedsText = (n: number) => `${n} bed${n === 1 ? "" : "s"}`;
const typesNow = () => fetchJsonWithTimeout<Type[]>(`${API_BASE}/accommodations`, 6000, true).then((r) => r.filter((t) => t.is_active));

async function send(method: string, path: string, body?: unknown) {
  const res = await fetch(`${API_BASE}/guest-rooms${path}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) { toast.error(out.error ? `${out.error}.` : "The guest room was not saved. Try again."); return null; }
  return out;
}

/**
 * Guests booked in a room on some nights, each with a free room and one tap to move them from the first
 * of those nights: before retiring a room (#1187) and when it is out of use (#1188). The admin decides; the app searches.
 */
export function GuestsToMove({ roomId, from, to, title, onList, onChanged }: { roomId: string; from?: string; to?: string; title: string; onList?: (a: Ahead[]) => void; onChanged: () => void }) {
  const [ahead, setAhead] = useState<Ahead[] | null>(null);
  const load = () => fetchJsonWithTimeout<Ahead[]>(`${API_BASE}/guest-rooms/${roomId}/ahead${from ? `?from=${from}${to ? `&to=${to}` : ""}` : ""}`).then((r) => { const a = Array.isArray(r) ? r : []; setAhead(a); onList?.(a); });
  useEffect(() => { setAhead(null); load(); }, [roomId, from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  const move = async (g: Ahead) => {
    if (!g.move_to) return;
    const res = await fetch(`${API_BASE}/patients/${g.patient_id}/stays/${g.stay_id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ guest_room_id: g.move_to.id, move_from: g.move_from }) });
    const out = await res.json().catch(() => ({}));
    if (res.ok) toast.success(`${g.name} moves to ${g.move_to.name} from ${dayText(g.move_from)}`); else toast.error(out.message ?? "The move was not saved. Try again.");
    load(); onChanged();
  };
  return ahead?.length ? <ListGroup title={title} count={ahead.length}>
    {ahead.map((g) => <ItemRow key={g.stay_id} title={g.name} facts={`${dayText(g.from)} to ${dayText(g.to)}`}>
      {g.move_to ? <Btn inline onClick={() => move(g)}>Move to {g.move_to.name}</Btn> : <span className={noteText}>No room free for these nights</span>}
    </ItemRow>)}
  </ListGroup> : null;
}

export function AddGuestRooms({ open, onOpenChange, typeId, onChanged, openTypes }: {
  open: boolean; onOpenChange: (o: boolean) => void;
  /** Preselected type, when asked from one. */
  typeId?: string;
  onChanged: () => void;
  /** Settings → Packages and room prices, for a centre with no type yet. */
  openTypes: () => void;
}) {
  const [types, setTypes] = useState<Type[] | null | false>(null);
  const [type, setType] = useState("");
  const [names, setNames] = useState("");
  const [beds, setBeds] = useState(1);
  const [busy, setBusy] = useState(false);
  const readTypes = () => { setTypes(null); typesNow().then((t) => { setTypes(t); setType(t.find((x) => x.id === typeId)?.id ?? t[0]?.id ?? ""); }).catch(() => setTypes(false)); };
  useEffect(() => { if (open) { setNames(""); setBeds(1); readTypes(); } }, [open, typeId]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = async () => {
    setBusy(true);
    const out = await send("POST", "", { name: names.trim(), accommodation_id: type, beds });
    setBusy(false);
    if (!out) return;
    toast.success(out.added.length === 1 ? `${out.added[0]} added` : `${out.added.length} guest rooms added: ${out.added[0]} to ${out.added[out.added.length - 1]}`);
    onChanged();
    onOpenChange(false);
  };
  const noTypes = !!types && !types.length;
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title="Add guest rooms" note={inWords("The rooms patients sleep in. One name, or a range: T1–T6 adds six.")}
      foot={noTypes || types === false ? undefined : <Foot label="Add the guest rooms" ok={!!names.trim() && !!type} busy={busy} save={add} />}>
      {types === false ? <ErrorLine text="The types of accommodation could not be read." retry={readTypes} /> : types === null ? <Loading rows={2} /> : noTypes ? (
        <Empty text="A guest room belongs to a type of accommodation, and there is none yet." action={<Btn kind="primary" inline onClick={() => { onOpenChange(false); openTypes(); }}>Add an accommodation type</Btn>} />
      ) : (
        <div className="grid gap-3">
          <Text label="Names" placeholder="T1–T6" autoComplete="off" maxLength={80} value={names} onChange={(e) => setNames(e.target.value)} />
          {types.length > 1 ? (
            <ChangeLine label="Type" value={types.find((t) => t.id === type)?.name ?? ""} select={
              <select aria-label="Type" value={type} onChange={(e) => setType(e.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0">
                {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>} />
          ) : <p className={noteText}>In {types[0].name}.</p>}
          <Group label="Beds in each" note={inWords("How many patients may share one.")}><Seg<number> options={BEDS} value={beds} onChange={setBeds} /></Group>
        </div>
      )}
    </BottomSheet>
  );
}

/** Every guest room by type, a tap to change one; `typeId` keeps one type's. */
export function ManageGuestRooms({ open, onOpenChange, typeId, onChanged, openTypes, out }: {
  open: boolean; onOpenChange: (o: boolean) => void; typeId?: string; onChanged: () => void; openTypes: () => void;
  /** Where a room is taken out of use for some days (Leave); not offered from Settings. */
  out?: (roomId: string) => React.ReactNode;
}) {
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [types, setTypes] = useState<Type[]>([]);
  const [edit, setEdit] = useState<Room | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ahead, setAhead] = useState<Ahead[] | null>(null);
  useEffect(() => { setAhead(null); }, [edit?.id]);
  const load = () => { setFailed(false); return Promise.all([fetchJsonWithTimeout<Room[]>(`${API_BASE}/guest-rooms`, 6000, true), typesNow()]).then(([r, t]) => { setRooms(r.filter((x) => x.is_active)); setTypes(t); }).catch(() => setFailed(true)); };
  useEffect(() => { if (open) load(); }, [open]);
  const changed = () => { load(); onChanged(); };
  const typeName = (id: string) => types.find((t) => t.id === id)?.name ?? "";
  const shown = (rooms ?? []).filter((r) => !typeId || r.accommodation_id === typeId);
  // Types cheapest first, as the Guest rooms screen and the sheet order them (#1212).
  const price = (id: string) => types.find((t) => t.id === id)?.price_per_day ?? 0;
  const groups = [...new Set(shown.map((r) => r.accommodation_id))].sort((a, b) => price(a) - price(b) || typeName(a).localeCompare(typeName(b))).map((id) => ({ id, rooms: shown.filter((r) => r.accommodation_id === id) }));
  const save = async () => {
    if (!edit) return;
    setBusy(true);
    const out = await send("PUT", `/${edit.id}`, { name: edit.name.trim(), beds: edit.beds, tags: edit.tags });
    setBusy(false);
    if (out) { toast.success(`${edit.name.trim()} saved`); setEdit(null); changed(); }
  };
  const remove = async () => {
    // The room as it is saved, not as the open form has it.
    const was = rooms?.find((r) => r.id === edit?.id);
    if (!was) return;
    // Its days out of use are deleted with it, and a name like "T1–T6" would come back as six rooms: neither can be undone, so those ask.
    const off = await fetchJsonWithTimeout<{ entity_type: string; entity_id: string | null }[]>(`${API_BASE}/timeoff`, 6000, true).catch(() => null);
    const days = off?.some((t) => t.entity_type === "guest_room" && t.entity_id === was.id);
    const undoable = !!off && !days && !/[,–—-]/.test(was.name);
    if (!undoable && !await confirmSheet(`Remove guest room ${was.name}?\n\n${days ? "The days it is marked out of use go with it. " : ""}This cannot be undone.`, "Remove")) return;
    setBusy(true);
    const out = await send("DELETE", `/${was.id}`);
    setBusy(false);
    if (!out) return;
    const said = out.retired ? `${was.name} retired: it is no longer offered, and its past stays keep it` : `${was.name} removed`;
    const write = (method: string, path: string, body: object) => fetch(`${API_BASE}/guest-rooms${path}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (undoable) toastUndo(said, () => undoWrite(async () => {
      if (out.retired) return write("PUT", `/${was.id}`, { is_active: true });
      const res = await write("POST", "", { name: was.name, accommodation_id: was.accommodation_id, beds: was.beds });
      if (!res.ok || !was.tags?.length) return res;
      const back = (await fetchJsonWithTimeout<Room[]>(`${API_BASE}/guest-rooms`, 6000, true)).find((r) => r.name === was.name);
      return back ? write("PUT", `/${back.id}`, { tags: was.tags }) : null;
    }, changed)); else toast.success(said);
    setEdit(null); changed();
  };
  return (
    <>
      <BottomSheet open={open} onOpenChange={onOpenChange} title="Guest rooms" note={typeId ? `In ${typeName(typeId)}. A tap changes one.` : inWords("The rooms patients sleep in, by type. A tap changes one.")}>
        <ListGroup><LinkRow label="Add guest rooms" value="T1–T6 adds six" onClick={() => setAdding(true)} /></ListGroup>
        {failed ? <ErrorLine text="The guest rooms could not be read." retry={load} /> : rooms === null ? <Loading rows={4} /> : groups.length ? groups.map((g) => (
          <ListGroup key={g.id} title={typeName(g.id)} count={g.rooms.length}>
            {g.rooms.map((r) => <Row key={r.id} title={r.name} facts={[bedsText(r.beds), ...(r.tags ?? [])].join(" · ")} trailing="›" onClick={() => setEdit({ ...r })} />)}
          </ListGroup>
        )) : <Empty text="No guest rooms yet. Add the first." />}
      </BottomSheet>
      <AddGuestRooms open={adding} onOpenChange={setAdding} typeId={typeId} onChanged={changed} openTypes={() => { onOpenChange(false); openTypes(); }} />
      <BottomSheet open={!!edit} onOpenChange={(o) => { if (!o) setEdit(null); }} title={edit ? `Guest room ${edit.name}` : ""} note={edit ? inWords(`${typeName(edit.accommodation_id)}. Beds is how many patients may share it.`) : undefined}
        foot={<Foot label="Save changes" ok={!!edit?.name.trim()} busy={busy} save={save} remove={ahead && !ahead.length ? remove : undefined} removeLabel={edit ? `Remove ${edit.name}` : "Remove"} />}>
        {edit ? <div className="grid gap-3">
          <Text label="Name" autoComplete="off" maxLength={20} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
          <Group label="Beds"><Seg<number> options={BEDS} value={edit.beds} onChange={(n) => setEdit({ ...edit, beds: n })} /></Group>
          <Group label="For guests who need" note="Shown wherever a room is chosen."><Chips options={[...new Set([...TAGS, ...(rooms ?? []).flatMap((r) => r.tags ?? [])])]} value={edit.tags ?? []} onChange={(tags) => setEdit({ ...edit, tags })} addLabel="Another" /></Group>
          {out ? out(edit.id) : null}
          <GuestsToMove roomId={edit.id} title="Move these guests to remove it" onList={setAhead} onChanged={onChanged} />
        </div> : null}
      </BottomSheet>
    </>
  );
}
