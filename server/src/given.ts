/**
 * Given against promised (roadmap, #1428): for each therapy a plan booked in this
 * stay, how many were promised, given, are still booked, and are owed before they
 * leave. Read fresh from the treatments, so nothing is kept that could drift.
 *
 * Promised is what Book all wrote. Plans whose days overlap are one promise, the
 * larger count of each therapy: the second makes good or changes the first. A plan
 * for later days adds to it. A course booked by hand counts where no plan names its
 * therapy. Anything else given or booked of that therapy counts towards it.
 */
import type { PrismaClient } from '@prisma/client';

export type Owed = { therapy: string; promised: number; given: number; booked: number; owed: number };

const ymd = (d: Date) => d.toISOString().slice(0, 10);

export async function givenOfPlan(patientId: string, stay: { start_date: Date; end_date: Date }, today: string, prisma: PrismaClient): Promise<Owed[]> {
  const [rows, plans] = await Promise.all([
    prisma.appointment.findMany({
      where: { patient_id: patientId, scheduled_date: { gte: stay.start_date, lte: stay.end_date }, Therapy: { is_consultation: false } },
      select: { id: true, therapy_id: true, scheduled_date: true, status: true, total_sessions: true, Therapy: { select: { name: true } } },
    }),
    prisma.auditLog.findMany({ where: { action: 'stay_plan', entity_type: 'patient', entity_id: patientId }, select: { old_value: true } }),
  ]);
  const booked = plans.map((p) => p.old_value as unknown as { ids?: string[]; date?: string; to?: string });
  const therapyOf = new Map(rows.map((r) => [r.id, r.therapy_id]));

  const promised = new Map<string, number>();
  let open: { to: string; counts: Map<string, number> } | null = null;
  const close = () => { for (const [t, n] of open?.counts ?? []) promised.set(t, (promised.get(t) ?? 0) + n); };
  for (const p of booked.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))) {
    const counts = new Map<string, number>();
    for (const id of p.ids ?? []) { const t = therapyOf.get(id); if (t) counts.set(t, (counts.get(t) ?? 0) + 1); }
    if (!counts.size) continue;
    const from = p.date ?? '', to = p.to ?? from;
    if (open && from <= open.to) {
      for (const [t, n] of counts) open.counts.set(t, Math.max(n, open.counts.get(t) ?? 0));
      if (to > open.to) open.to = to;
    } else { close(); open = { to, counts }; }
  }
  close();
  const named = new Set(promised.keys());
  for (const r of rows) if (r.total_sessions > 1 && !named.has(r.therapy_id)) promised.set(r.therapy_id, (promised.get(r.therapy_id) ?? 0) + 1);
  const names = new Map(rows.map((r) => [r.therapy_id, r.Therapy.name]));

  return [...promised].map(([t, n]) => {
    const those = rows.filter((r) => r.therapy_id === t && r.status !== 'cancelled' && r.status !== 'no_show');
    // An unticked treatment of a past day was given, as the discharge summary counts it.
    const given = those.filter((r) => r.status === 'completed' || ymd(r.scheduled_date) < today).length;
    const total = Math.max(n, those.length);
    return { therapy: names.get(t)!, promised: total, given, booked: those.length - given, owed: total - those.length };
  }).sort((a, b) => b.promised - a.promised || a.therapy.localeCompare(b.therapy));
}
