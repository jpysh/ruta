import { useCallback, useEffect, useState } from "react";
import { API_BASE } from "@/lib/apiBase";

export type Rule = {
  id: string; section: "Day" | "Patients" | "Team"; name: string; kind: "action" | "information"; on: boolean; locked?: boolean;
  hours?: number; from?: string; waiting?: string; default_on: boolean; default_hours?: number; count: number;
};
export type AttentionItem = {
  id: string; rule: string; section: "Patients" | "Team"; kind: "action" | "information"; who: string; what: string;
  patient_id?: string; /** The doctor, on a plan changed on the round (#1436). */ by?: string; action?: "card" | "diet" | "summary" | "followup" | "move" | "week";
  /** action "move" (#695): a free room for the nights left, applied only when tapped. */
  move?: { patient_id: string; stay_id: string; room_id: string; room_name: string; from_room_id: string };
};
/** Three or more guests with no room are one job, done on one screen, so they are one row and count once (#1418). */
export const noRoomGrouped = (items: AttentionItem[]) => items.filter((i) => i.rule === "no_room" && i.kind === "action").length >= 3;
/** The Menu number's share for patients and staff: one a patient (#370), with those only waiting for a room counted together. */
export const needCount = (items: AttentionItem[]) => {
  const one = noRoomGrouped(items);
  return new Set(items.filter((i) => i.kind === "action").map((i) => (one && i.rule === "no_room" ? "no_room" : i.patient_id ?? i.id))).size;
};
export type Attention = { rules: Rule[]; items: AttentionItem[] };

/** What needs the admin beyond the day's own problems (#288): the rules, the day's counts and the patient and team items. */
export function useAttention(/** Empty until the day is known: nothing is asked. */ date: string) {
  const [data, setData] = useState<Attention>({ rules: [], items: [] });
  const reload = useCallback(() => {
    if (!date) return;
    fetch(`${API_BASE}/attention?date=${date}`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (d) setData(d); }).catch(() => { /* the pill still shows the day's own */ });
  }, [date]);
  useEffect(() => { reload(); }, [reload]);
  return { ...data, reload };
}

/** The changes to keep: only what differs from a rule's default. */
export const changesOf = (rules: Rule[]) => Object.fromEntries(rules.flatMap((r) => {
  const c = { ...(!r.locked && r.on !== r.default_on ? { on: r.on } : {}), ...(r.hours !== undefined && r.hours !== r.default_hours ? { hours: r.hours } : {}) };
  return Object.keys(c).length ? [[r.id, c]] : [];
}));

/** A fix's button says what it does: "Give to Meera Nair, same time", "Move to Fri 25 Dec, 12:30 with Raj Das". */
export const fixAction = (f: { label: string; cancel?: boolean }) =>
  f.cancel || /^(Move|Cancel)/.test(f.label) ? f.label : `${/^(\d\d:|\w{3},? \d)/.test(f.label) ? "Move" : "Give"} to ${f.label}`;
