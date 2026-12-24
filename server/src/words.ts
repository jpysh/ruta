// The three words a centre chooses (Patient or Guest, Therapist or Teacher, Discharge or Departure).
// Wording is written in the first of each pair and passed through inWords(), which changes nothing for a
// centre that uses them. Only fixed wording goes through it, never a name or a note.
export type Words = { word_patient: string; word_therapist: string; word_leaving: string };
const DEFAULTS: Words = { word_patient: 'Patient', word_therapist: 'Therapist', word_leaving: 'Discharge' };
/** One centre per install, so one set of words for the process. */
let kind = 'ayurveda';
export const centreKind = () => kind;
let words = DEFAULTS;
export const setWords = (w: Partial<Words> & { centre_kind?: string } | null | undefined) => {
  kind = w?.centre_kind || 'ayurveda';
  words = { word_patient: w?.word_patient || DEFAULTS.word_patient, word_therapist: w?.word_therapist || DEFAULTS.word_therapist, word_leaving: w?.word_leaving || DEFAULTS.word_leaving };
};
export const getWords = () => words;

const like = (was: string, word: string) => (was === was.toUpperCase() ? word.toUpperCase() : was[0] === was[0].toUpperCase() ? word : word.toLowerCase());
export const inWords = (text: string) => text.replace(/\b(patient|therapist|discharged|discharge)(s?)\b/gi, (m, noun: string, s: string) => {
  const n = noun.toLowerCase();
  if (n === 'patient') return like(noun, words.word_patient) + s;
  if (n === 'therapist') return like(noun, words.word_therapist) + s;
  return words.word_leaving === 'Departure' ? like(noun, n === 'discharged' ? 'Departed' : 'Departure') + s : m;
});
