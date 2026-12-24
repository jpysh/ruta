// The three words a centre chooses (Patient or Guest, Therapist or Teacher, Discharge or Departure).
// Wording is written in the first of each pair and passed through inWords(), which changes nothing for a
// centre that uses them. Only fixed wording goes through it, never a name or a note.
import { API_BASE } from "@/lib/apiBase";

type Words = { word_patient: string; word_therapist: string; word_leaving: string; examples: Record<string, string> };
const DEFAULTS: Words = { word_patient: "Patient", word_therapist: "Therapist", word_leaving: "Discharge", examples: {} };
// Kept in the browser so the words are there before anything is drawn, lists written outside a screen included.
const KEY = "centreWords";
const stored = (): Words => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { return DEFAULTS; }
};
const words = stored();
/** Setup only: the words of the kind being picked, before it is saved. */
export const previewWords = (k: Pick<Words, "word_patient" | "word_therapist" | "word_leaving">) => Object.assign(words, { word_patient: k.word_patient, word_therapist: k.word_therapist, word_leaving: k.word_leaving });
/** A greyed example for an empty field: the kind's own, or what the screen has. */
export const example = (key: string, ours: string) => words.examples[key] ?? ours;

/** Reads the centre's words; when they have changed, the page is loaded again in them. */
export async function syncWords() {
  try {
    const r = await fetch(`${API_BASE}/public/words`);
    if (!r.ok) return;
    const next = { ...DEFAULTS, ...(await r.json()) } as Words;
    // An empty set of examples is the screens' own, which are Ayurveda's.
    const same = (k: keyof Words) => JSON.stringify(next[k]) === JSON.stringify(words[k]);
    if (same("word_patient") && same("word_therapist") && same("word_leaving") && (same("examples") || (!Object.keys(words.examples).length && next.examples.therapy === "Abhyanga"))) return;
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
