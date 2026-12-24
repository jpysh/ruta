/** The doctor's paper, kept with the stay (#1428): photographed or chosen, shrunk on the phone, opened and removed. */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { API_BASE } from "@/lib/apiBase";
import { fetchJsonWithTimeout } from "@/pages/tabs/shared";
import { turned } from "@/lib/readPhoto";
import { BottomSheet, Btn, Empty, Loading, dayText, noteText, saveError, toastUndo } from "@/components/kit";
import { PhotoChoice, useKept } from "@/components/PassportPhoto";

export type PaperPage = { id: string; stay_id: string; added_by: string; created_at: string };
const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);

/** Kept as the server keeps it: about 1600 px, readable, about 300 kb. Drawn afresh, so the place it was taken does not leave the phone. */
export async function keepPaper(patientId: string, stayId: string, file: File | Blob): Promise<string | null> {
  const body = file instanceof File ? (isPdf(file) ? new Blob([file], { type: "application/pdf" }) : await createImageBitmap(file).then((b) => turned(b, 0, 1600, 0.7)).catch(() => null)) : file;
  if (!body) return "That picture could not be opened. Try another.";
  const res = await fetch(`${API_BASE}/patients/${patientId}/prescriptions?stay=${stayId}`, { method: "POST", headers: { "Content-Type": body.type }, body }).catch(() => null);
  if (!res) return "Not kept: no connection. Try again.";
  return res.ok ? null : res.status === 413 ? "That file is too large: 8 MB at most." : saveError(res, "The prescription was not kept. Try again.");
}

/** One page as it was photographed. */
export function PaperImg({ patientId, page, alt = "Prescription" }: { patientId: string; page: string; alt?: string }) {
  const { src, none } = useKept(`/patients/${patientId}/prescriptions/${page}`, page);
  if (none) return <p className={noteText}>This page could not be opened.</p>;
  return src ? <img src={src} alt={alt} className="w-full rounded-xl border" /> : <Loading rows={2} />;
}

export function PrescriptionSheet({ open, patient, stayId, onClose, onChanged }: { open: boolean; patient: { id: string; name: string }; stayId: string; onClose: () => void; onChanged: () => void }) {
  const [pages, setPages] = useState<PaperPage[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => fetchJsonWithTimeout<PaperPage[]>(`${API_BASE}/patients/${patient.id}/prescriptions`).then(setPages).catch(() => { setPages([]); toast.error("The prescriptions could not be read."); }), [patient.id]);
  useEffect(() => { if (open) { setPages(null); void load(); } }, [open, load]);
  const keep = async (file: File | Blob, stay = stayId) => {
    setBusy(true);
    const wrong = await keepPaper(patient.id, stay, file);
    setBusy(false);
    if (wrong) { toast.error(wrong); return false; }
    await load(); onChanged();
    return true;
  };
  const drop = async (p: PaperPage) => {
    const url = `${API_BASE}/patients/${patient.id}/prescriptions/${p.id}`;
    // Without the picture in hand there is no Undo, so it is not removed.
    const was = await fetch(url).then((r) => (r.ok ? r.blob() : null)).catch(() => null);
    const res = was && await fetch(url, { method: "DELETE" }).catch(() => null);
    if (!was || !res?.ok) { toast.error("The page could not be removed. Try again."); return; }
    await load(); onChanged();
    toastUndo("Page removed", () => keep(was, p.stay_id));
  };
  // This stay's paper first; an earlier stay's is below it, never mixed in.
  const now = pages?.filter((p) => p.stay_id === stayId) ?? [], before = pages?.filter((p) => p.stay_id !== stayId) ?? [];
  const show = (list: PaperPage[], title: string) => list.map((p, i) => (
    <figure key={p.id} className="mb-4">
      <PaperImg patientId={patient.id} page={p.id} alt={`${title}, page ${i + 1}`} />
      <figcaption className="flex items-center justify-between gap-2"><span className={noteText}>{title}, page {i + 1} · {dayText(p.created_at)} · added by {p.added_by}</span><Btn kind="quiet" inline onClick={() => void drop(p)}>Remove</Btn></figcaption>
    </figure>
  ));
  return (
    <BottomSheet open={open} onOpenChange={(o) => { if (!o) onClose(); }} title={`Prescription · ${patient.name.split(" ")[0]}`} note="The doctor's paper, kept with this stay. Only admins see it."
      foot={<PhotoChoice primary pdf disabled={busy} onPick={(f) => void keep(f).then((ok) => { if (ok) toast.success("Prescription kept"); })} />}>
      {busy ? <p role="status" className={`pb-2 ${noteText}`}>Keeping it…</p> : null}
      {pages === null ? <Loading rows={3} /> : (<>
        {now.length ? show(now, "This stay") : <Empty text="No prescription kept for this stay yet." />}
        {show(before, "An earlier stay")}
      </>)}
    </BottomSheet>
  );
}
