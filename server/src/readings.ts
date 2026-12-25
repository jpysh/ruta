/**
 * Is a reading possible, and is it usual? One file, read by the server and by the phone
 * (src/pages/LinkView.tsx), so the two never disagree. No imports: it is bundled for the browser.
 *
 * Impossible is refused. The upper limits are the valid range MIMIC-Extract uses for hospital data:
 * https://github.com/MLforHealth/MIMIC_Extract/blob/master/resources/variable_ranges.csv
 * (pressure 375, heart rate 350, oxygen 100, temperature 26 to 45 °C, glucose 2000). Weight is not from there:
 * people over its 250 kg live, so only 700 kg and more is refused.
 *
 * Unusual is asked about, never refused: the values that alone call for an urgent look in NEWS2
 * (Royal College of Physicians, https://www.rcp.ac.uk/media/a4ibkkbf/news2-final-report_0_0.pdf): systolic 90 or less
 * or 220 or more, pulse 40 or less or 131 or more, oxygen 91 or less, temperature 35.0 or less or 39.1 or more.
 * NEWS2 has no diastolic or weight score; 120 or more, under 30 kg and over 250 kg are our own.
 */
export type Checked = { value: string; error?: string; ask?: string };

type Range = { low: number; high: number; askLow?: number; askHigh?: number; says: string };
const RANGES: Record<string, Range> = {
  pulse: { low: 1, high: 350, askLow: 40, askHigh: 131, says: 'Pulse is beats in a minute, like 72.' },
  spo2: { low: 1, high: 100, askLow: 91, says: 'SpO₂ is a percentage up to 100, like 97.' },
  temp: { low: 26, high: 45, askLow: 35, askHigh: 39.1, says: 'Temperature is like 36.8 (°C) or 98.2 (°F).' },
  weight: { low: 1, high: 699, askLow: 29.9, askHigh: 250.1, says: 'Weight is in kg, like 64.' },
  // mmol/L and mg/dL are both in use, so nothing can be called unusual here.
  sugar: { low: 1, high: 2000, says: 'Blood sugar is one number, like 95.' },
};
/** What a reading is called in a sentence: "BP 85/50". */
export const READING: Record<string, string> = { bp: 'BP', pulse: 'Pulse', weight: 'Weight', temp: 'Temperature', spo2: 'SpO₂', sugar: 'Blood sugar' };
const BP = 'Blood pressure is two numbers, like 120/80.';

/** The morning check (server/src/morningCheck.ts, src/components/MorningCheck.tsx): what is read, and how a guest may say they feel. */
export const CHECK_FIELDS = ['bp', 'pulse', 'weight'] as const;
export type CheckField = (typeof CHECK_FIELDS)[number];
export const FEELINGS = { well: 'Well', so_so: 'So-so', unwell: 'Unwell' } as const;
export type Feeling = keyof typeof FEELINGS;

/**
 * `morning` also asks at the two limits where the medical guideline on fasting stops a fast and that are stricter than
 * NEWS2 here: pulse under 45 and lower pressure under 40 (https://karger.com/fok/article/20/6/434/353210).
 * `value` is the reading tidied up ("130 80" is 130/80). An empty one clears the reading. A field the centre made up is kept as typed. */
export function checkReading(field: string, typed: string, morning = false): Checked {
  const value = typed.trim();
  if (!value) return { value };
  if (field === 'bp') {
    const m = /^(\d{1,3})\s*[/\\,.\- ]\s*(\d{1,3})$/.exec(value);
    if (!m) return { value, error: BP };
    const [top, bottom] = [Number(m[1]), Number(m[2])];
    if (top > 375 || bottom < 1 || bottom >= top) return { value, error: top > 375 || bottom < 1 ? `${value} is not possible. ${BP}` : 'The first number must be the higher one, like 120/80.' };
    const tidy = `${top}/${bottom}`;
    return { value: tidy, ...(top <= 90 || top >= 220 || bottom >= 120 || (morning && bottom < 40) ? { ask: `${tidy} is unusual. Is this right?` } : {}) };
  }
  const r = Object.prototype.hasOwnProperty.call(RANGES, field) ? RANGES[field] : undefined;
  if (!r) return { value };
  const tidy = value.replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(tidy)) return { value, error: r.says };
  const n = Number(tidy);
  // India reads a thermometer in Fahrenheit as often as in Celsius; the two ranges never meet.
  const v = field === 'temp' && n > 50 ? (n - 32) / 1.8 : n;
  if (v < r.low || v > r.high) return { value, error: `${value} is not possible. ${r.says}` };
  const odd = (r.askLow !== undefined && v <= r.askLow) || (morning && field === 'pulse' && v < 45) || (r.askHigh !== undefined && v >= r.askHigh - 0.001);
  return { value: tidy, ...(odd ? { ask: `${tidy} is unusual. Is this right?` } : {}) };
}

/** Why Done cannot be ticked, or null: a required box still empty is named. */
export const notDoneYet = (list: { text: string; required: boolean; done: boolean }[]): string | null => {
  const left = list.filter((c) => c.required && !c.done).map((c) => `"${c.text}"`);
  return left.length ? `First tick ${left.join(' and ')}.` : null;
};

/** A reading is news on the day of the treatment and the day after, by the centre's own days; written up later it is history. */
export const isNews = (treatment: Date, today: string) => treatment.getTime() >= Date.parse(`${today}T00:00:00.000Z`) - 86400000;
