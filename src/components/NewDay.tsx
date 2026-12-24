/**
 * After a fix (#1427): who is still without cover and why, then each therapist
 * whose day changed with one tap to WhatsApp and their private link. The app
 * sends nothing itself. With nobody to tell and nobody uncovered it is the plain
 * toast it always was.
 */
import { useState } from "react";
import { toast } from "sonner";
import { API_BASE } from "@/lib/apiBase";
import { waHref } from "@/components/ShareLink";
import { BottomSheet, Btn, dayText, ListGroup, Row } from "@/components/kit";
import { inWords } from '@/lib/words';

type Tell = {
  people: { id: string; name: string; phone: string | null; token: string; dates: string[] }[];
  uncovered: { date: string; start_time: string | null; who: string; why: string }[];
};
/** What was done, its Undo, and where the server looks: the fixes just written, and any day that may still lack cover. */
export type Fixed = { text: string; undo?: () => unknown; batches: string[]; dates?: string[]; duration?: number };

export function useNewDay() {
  const [shown, setShown] = useState<(Tell & Fixed) | null>(null);
  const [opened, setOpened] = useState<string[]>([]);
  const tell = async (f: Fixed) => {
    const news: Tell | null = f.batches.length || f.dates?.length
      ? await fetch(`${API_BASE}/replan/tell`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ batches: f.batches, dates: (f.dates ?? []).slice(0, 31) }) })
        .then((r) => (r.ok ? r.json() : null)).catch(() => null)
      : null;
    if (news?.people?.length || news?.uncovered?.length) { setOpened([]); setShown({ ...f, ...news }); return; }
    toast(f.text, { duration: f.duration, action: f.undo ? { label: "Undo", onClick: () => { void f.undo!(); } } : undefined });
  };
  const href = (p: Tell["people"][number]) => waHref(p.phone, `${p.name.split(" ")[0]}, your day has changed (${p.dates.map(dayText).join(", ")}). Your new day: ${window.location.origin}/l/${p.token}?date=${p.dates[0]}`);
  const undo = shown?.undo;
  const sheet = (
    <BottomSheet open={!!shown} onOpenChange={(o) => { if (!o) setShown(null); }} title={shown?.people.length ? "Send the new day" : inWords("Still without a therapist")}
      foot={<Btn onClick={() => setShown(null)}>Done</Btn>}>
      {shown ? <>
        <div role="status" className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-secondary px-3 py-2 text-sm font-semibold text-primary">
          <span>✓ {shown.text}</span>
          {undo ? <Btn kind="quiet" inline onClick={() => { setShown(null); return undo(); }}>Undo</Btn> : null}
        </div>
        {shown.uncovered.length ? <ListGroup title={inWords("Still without a therapist")} count={shown.uncovered.length}>
          {shown.uncovered.map((u, i) => <Row key={i} title={[u.start_time, u.who].filter(Boolean).join(" · ")} facts={`${dayText(u.date)} · ${u.why}`} />)}
        </ListGroup> : null}
        {shown.people.length ? <ListGroup title="Their day changed" count={shown.people.length}>
          {shown.people.map((p) => <Row key={p.id} title={p.name} href={href(p)} onClick={() => setOpened((o) => [...o, p.id])}
            facts={`${p.dates.map(dayText).join(", ")}${p.phone ? "" : " · no phone saved, WhatsApp asks who"}`}
            trailing={<span className="font-semibold text-primary">{opened.includes(p.id) ? "✓ Opened" : "WhatsApp ›"}</span>} />)}
        </ListGroup> : null}
      </> : null}
    </BottomSheet>
  );
  return { tell, sheet };
}
