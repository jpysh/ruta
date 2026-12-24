/**
 * An SOS, a guest a therapist says is unwell, or an unusual reading they confirmed (#1474): red on the admin's screen, on every tab, until
 * someone marks it seen. Read again every 30 seconds, so a screen left open on the desk shows it by itself.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { API_BASE } from "@/lib/apiBase";
import { Btn, Callout, LinkBtn } from "@/components/kit";

type Alert = { id: string; kind: "sos" | "unwell" | "reading"; note: string | null; by: string; phone: string | null; guest: string | null; room: string | null; treatment: string | null; likely: boolean; at: string; on: string | null };

export function LinkAlerts({ onSeen }: { onSeen: () => void }) {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  // A failed read keeps what is on screen: an alert must never vanish because the signal dropped.
  const load = useCallback(() => { fetch(`${API_BASE}/link-alerts`).then((r) => (r.ok ? r.json() : null)).then((l) => { if (Array.isArray(l)) setAlerts(l); }).catch(() => {}); }, []);
  useEffect(() => {
    load();
    const again = () => { if (document.visibilityState === "visible") load(); };
    const id = setInterval(again, 30000);
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => { clearInterval(id); window.removeEventListener("focus", again); document.removeEventListener("visibilitychange", again); };
  }, [load]);
  const seen = async (a: Alert) => {
    const res = await fetch(`${API_BASE}/link-issues/${a.id}/seen`, { method: "POST" }).catch(() => null);
    if (!res?.ok) { toast.error("Not saved. Check the connection and try again."); return; }
    setAlerts((l) => l.filter((x) => x.id !== a.id));
    onSeen();
  };
  return (
    <div role="alert" className="grid gap-2 empty:hidden [&:not(:empty)]:mt-2">
      {alerts.map((a) => {
        const where = a.room ? `Room ${a.room}` : "Room not given";
        const since = `since ${a.on ? `${a.on}, ` : ""}${a.at}`;
        return (
          // A full red edge: the plain tint is also what "change your password" wears.
          <div key={a.id} className="rounded-xl border-2 border-destructive">
          <Callout tone="alert" title={a.kind === "sos" ? `SOS: ${a.by} needs help now` : a.kind === "reading" ? `${a.guest ?? "A guest"}: ${a.note}` : `${a.guest ?? "A guest"} is unwell`}
            actions={<>
              {a.phone ? <LinkBtn inline kind="destructive" target={undefined} href={`tel:${a.phone.replace(/[^+\d]/g, "")}`}>Call {a.by.split(" ").slice(0, a.by.startsWith("Dr ") ? 2 : 1).join(" ")}</LinkBtn> : null}
              <Btn inline onClick={() => seen(a)}>Mark seen</Btn>
            </>}>
            <span className="block text-base">{a.kind === "sos" ? `${a.likely ? "Probably " : ""}${a.likely ? where.replace(/^R/, "r") : where}${a.guest ? `, with ${a.guest}` : ""}` : where} · {since}</span>
            <span className="block">{[a.kind === "unwell" ? `Said by ${a.by}` : a.kind === "reading" ? `Unusual reading, saved by ${a.by}` : null, a.treatment, a.kind === "reading" ? null : a.note].filter(Boolean).join(" · ")}</span>
          </Callout>
          </div>
        );
      })}
    </div>
  );
}
