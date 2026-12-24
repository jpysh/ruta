// The three words a centre chooses (Patient or Guest, Therapist or Teacher, Discharge or Departure).
// Wording is written in the first of each pair and passed through inWords(), which changes nothing for a
// centre that uses them. Only fixed wording goes through it, never a name or a note.
import { API_BASE } from "@/lib/apiBase";

type Words = { word_patient: string; word_therapist: string; word_leaving: string };
const DEFAULTS: Words = { word_patient: "Patient", word_therapist: "Therapist", word_leaving: "Discharge" };
// Kept in the browser so the words are there before anything is drawn, lists written outside a screen included.
const KEY = "centreWords";
const stored = (): Words => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { return DEFAULTS; }
};
const words = stored();

/** Reads the centre's words; when they have changed, the page is loaded again in them. */
export async function syncWords() {
  try {
    const r = await fetch(`${API_BASE}/public/words`);
    if (!r.ok) return;
    const next = { ...DEFAULTS, ...(await r.json()) } as Words;
    if ((Object.keys(DEFAULTS) as (keyof Words)[]).every((k) => next[k] === words[k])) return;
    localStorage.setItem(KEY, JSON.stringify(next));
    window.location.reload();
  } catch { /* offline: the words already kept are used */ }
}

const like = (was: string, word: string) => (was === was.toUpperCase() ? word.toUpperCase() : was[0] === was[0].toUpperCase() ? word : word.toLowerCase());
export const inWords = (text: string) => text.replace(/\b(patient|therapist|discharged|discharge)(s?)\b/gi, (m, noun: string, s: string) => {
  const n = noun.toLowerCase();
  if (n === "patient") return like(noun, words.word_patient) + s;
  if (n === "therapist") return like(noun, words.word_therapist) + s;
  return words.word_leaving === "Departure" ? like(noun, n === "discharged" ? "Departed" : "Departure") + s : m;
});
