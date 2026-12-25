/** What more than one screen of the dashboard reads: the shapes it holds and the helpers they share. */
import { dayText } from "@/components/kit";

export type UiStaff = { id: string | number; name: string; role?: "therapist" | "doctor"; gender: "Male" | "Female" | "Other"; specializations: string[]; /** Does the morning check, where the centre has one. */ morningCheck?: boolean; phone: string; schedule: string; /** The weekly pattern, as stored; {} when never set. */ hours?: Record<string, { start: string; end: string } | null>; status: "Active" | "Inactive" };
export type UiRoom = { id: string | number; name: string; amenities: string[]; schedule: string; status: "Active" | "Maintenance" };
export type UiTherapy = { id: string | number; name: string; duration: number; amenities: string[]; genderMatch: boolean; staffRequired?: number; once?: boolean; purification?: boolean; before?: boolean; checklist?: { text: string; required: boolean }[]; vitals?: string[]; consultation?: boolean };
export type UiTimeOff = { id: string; date?: string; startDate?: string; endDate?: string; startTime?: string; endTime?: string; type: "Center" | "Staff" | "Room" | "GuestRoom" | "Therapy" | "Patient"; entity: string; description: string };
export type Patient = {
  id: string; name: string; phone: string; email: string; gender: string; dob: string;
  emergencyContact: string; emergencyPhone: string; address: string; country: string; idNumber: string; visaNumber?: string; passportUntil?: string; visaValidUntil?: string; registrationNumber: string; medicalNotes: string;
  actualStart: string; actualEnd: string; preferredStaffId?: string | null;
  /** Every stay, newest first; actualStart/actualEnd are only the newest. */
  stays?: { start_date: string; end_date: string }[];
};
export type ApiAppointment = { id: string; patient_id: string; therapy_id: string; staff_id: string | null; room_id: string | null; scheduled_date: string; start_time: string; duration_minutes: number; status?: 'pending' | 'confirmed' | 'completed' | 'cancelled' | 'rescheduled'; notes?: string | null; cancel_reason?: string | null;
  /** What the private links recorded (#219). */
  record?: { checklist?: Record<string, boolean>; vitals?: Record<string, string>; room_ready?: boolean; done?: string; feedback?: "up" | "down"; feedback_note?: string } | null };
export type ApiProgramEvent = { id: string; from_day?: number | null; to_day?: number | null; date?: string | null; start_date?: string | null; end_date?: string | null; start_time: string; end_time: string; activity_name: string; room_id?: string | null; staff_id?: string | null; required_amenities?: string[]; notes?: string | null; recurrence?: string | null; weekdays: string[]; audience?: string | null };
export type ApiStay = { id: string; patient_id: string; start_date: string; end_date: string; duration_days: number };

/**
 * When a leave line applies, as the admin would say it: "Sun 27 Sept, 14:00–20:00".
 * Dates are the stored calendar day and times the stored HH:MM, never passed
 * through a clock: UTC midnight in India read as 05:30 (#189).
 */
export function leaveWhen(h: Pick<UiTimeOff, 'date' | 'startDate' | 'endDate' | 'startTime' | 'endTime'>, fullDay: boolean): string {
  const day = (iso?: string) => iso ? dayText(iso) : '';
  const from = day(h.startDate || h.date), to = day(h.endDate || h.startDate || h.date);
  const hours = !fullDay && h.startTime && h.endTime ? `${h.startTime}–${h.endTime}` : '';
  if (from === to) return [from, hours].filter(Boolean).join(', ');
  return hours ? `${from} ${h.startTime} to ${to} ${h.endTime}` : `${from} to ${to}`;
}

export const blankPatient = (): Patient => ({ id: '', name: '', phone: '', email: '', gender: 'Male', dob: '', emergencyContact: '', emergencyPhone: '', address: '', country: '', idNumber: '', registrationNumber: '', medicalNotes: '', actualStart: '', actualEnd: '' });

export const API_TOKEN = (import.meta as any).env?.VITE_API_TOKEN || '';

export const fetchJsonWithTimeout = async <T = unknown>(url: string, ms = 6000, strict = false): Promise<T> => {
  const attempt = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    try {
      const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
      // A refusal's body ({ error }) is not the list asked for: strict callers say the read failed. The others keep
      // getting the body, as some read it ("no stay" on the diet sheet is a 404).
      if (strict && !res.ok) throw new Error(String(res.status));
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    return await attempt();
  } catch {
    await new Promise((r) => setTimeout(r, 300));
    try {
      return await attempt();
    } catch (e) {
      // strict: a screen keeps what it has, or says the read failed, rather than being handed an empty list (#931).
      if (strict) throw e;
      return [] as T;
    }
  }
};



/** A day of the stay in words: 1 is arrival, -1 the last day. */
export const stayDay = (n: number) => (n === 1 ? "Day 1, arrival" : n === -1 ? "Last day" : n === -2 ? "Last but one" : n < 0 ? `${-n - 1} days before the last` : `Day ${n}`);
export const stayDays = (from: number, to?: number | null) => to && to !== from ? `${from === 1 ? "Day 1" : stayDay(from)} to ${stayDay(to).replace(/^Last/, "the last")}` : stayDay(from);
/** Where a day of the stay falls, for order: the ones counted from the end come after. */
export const place = (n: number) => (n > 0 ? n : 1000 + n);
