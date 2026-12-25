import { z } from 'zod';

/** A stay is whole days: arriving and leaving dates, no times. */
export const staySchema = z.object({
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).refine((s) => s.end_date >= s.start_date, 'Leaving must be on or after arriving');

/** A new patient, as `POST /patients` takes one and as an imported row is checked (#741, #778). */
export const patientSchema = z.object({
  name: z.string().max(80, 'A name can be at most 80 characters'),
  gender: z.enum(['male','female','other']),
  phone: z.string().optional(),
  email: z.string().optional(),
  date_of_birth: z.string().optional(),
  emergency_contact: z.string().optional(),
  emergency_phone: z.string().optional(),
  address: z.string().optional(),
  country: z.string().optional(),
  id_number: z.string().optional(),
  visa_number: z.string().max(100).nullable().optional(),
  visa_valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).nullable().optional(),
  passport_valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).nullable().optional(),
  registration_number: z.string().optional(),
  medical_notes: z.string().optional(),
  medication: z.string().max(2000).nullable().optional(),
  food_limits: z.string().max(500).nullable().optional(),
  before_treatment: z.string().max(2000).nullable().optional(),
  after_treatment: z.string().max(2000).nullable().optional(),
  preferred_staff_id: z.string().uuid().nullable().optional(),
  /** False for a day patient. */
  on_site: z.boolean().default(true),
  /** A companion: sleeps and eats here, takes no treatments (#1195). */
  companion: z.boolean().optional(),
  /** The group they came with (#1196). */
  group_name: z.string().trim().max(60).optional(),
  /** The consultation to book with them, as `/consultations/next` offered it; none if left out. */
  consultation: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), start_time: z.string().regex(/^\d\d:\d\d$/), staff_id: z.string().uuid(), room_id: z.string().uuid() }).optional(),
  /** Arriving and leaving. Without a stay a resident is never "in house" and never on the day sheet (#142). */
  stay: staySchema.optional(),
  /** The diet plan they follow for the whole stay. */
  template_id: z.string().uuid().optional(),
  /** The guest room the sheet preselected or the admin chose (#456); its type is their accommodation. */
  guest_room_id: z.string().uuid().nullable().optional(),
});

/**
 * Residents from a spreadsheet (#741, decision 2026-10-13-bulk-residents): a CSV
 * saved from Excel or Google Sheets, or rows copied and pasted (tab-separated).
 * Each row comes back ready or with what stops it, checked by the same rules as
 * one patient saved by hand; nothing is saved here and no row is dropped.
 */
export type RowProblem = 'no_name' | 'no_gender' | 'bad_date' | 'leaving_past' | 'leaving_before_arriving' | 'invalid';
export type CheckedRow = { line: number; name: string; gender: 'male' | 'female' | 'other' | null; arriving: string | null; leaving: string | null; phone: string; problems: RowProblem[]; /** Nothing in the row could be a date, so a screen may offer its usual stay. */ undated: boolean };

const COLUMNS: Record<'name' | 'gender' | 'arriving' | 'leaving' | 'phone', RegExp> = {
  name: /name|guest|resident|patient/,
  gender: /gender|sex/,
  arriving: /arriv|check.?in|from|start/,
  leaving: /leav|depart|check.?out|until|^to$|^end/,
  phone: /phone|mobile|tel|whats|contact/,
};

// Quoted fields may hold the delimiter or a line break, as Excel writes them.
function parseTable(text: string): string[][] {
  const first = text.split(/\r?\n/, 1)[0];
  const sep = first.includes('\t') ? '\t' : first.split(';').length > first.split(',').length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  row.push(cell); rows.push(row);
  return rows.map((r) => r.map((c) => c.trim()));
}

const GENDERS: Record<string, CheckedRow['gender']> = { f: 'female', female: 'female', woman: 'female', w: 'female', lady: 'female', mrs: 'female', ms: 'female', m: 'male', male: 'male', man: 'male', mr: 'male', other: 'other', o: 'other' };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A date as centres type it: 2026-10-13, 13/10/2026 (day first, as in India and Europe), 13 Oct 2026. Null when it cannot be read. */
export function readDate(s: string): string | null {
  let y: number, m: number, d: number;
  let p: RegExpMatchArray | null;
  if ((p = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) [y, m, d] = [+p[1], +p[2], +p[3]];
  else if ((p = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/))) [d, m, y] = [+p[1], +p[2], +p[3]];
  else if ((p = s.match(/^(\d{1,2})[\s-]+([a-z]{3})[a-z]*[\s,-]+(\d{2}|\d{4})$/i)) && MONTHS.includes(p[2].toLowerCase())) [d, m, y] = [+p[1], MONTHS.indexOf(p[2].toLowerCase()) + 1, +p[3]];
  else return null;
  if (y < 100) y += 2000;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date.toISOString().slice(0, 10) : null;
}

// Dates as they stand in a sentence: 2030-01-02, 2/1/2030, 2/1, 2 Jan 2030, 2nd January, Jan 2, and "2 to 16 Jan" or "2-16 Jan".
// A month is its own name, short or whole, and no other word: "Novak 27 Dec" must leave the 27 to December.
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])\\.?';
const YEAR = "(?:,?[\\s-]+'?(\\d{4}|\\d{2})(?![\\d:/.-]|\\s*(?:st|nd|rd|th)?[\\s-]+(?:[a-z]{3}|to\\b)))?";
const DATE = new RegExp([
  '(?<![\\d/.-])(\\d{4})-(\\d{1,2})-(\\d{1,2})(?!\\d)',
  '(?<![\\d/.+-])(\\d{1,2})([/.-])(\\d{1,2})\\5(\\d{4}|\\d{2})(?!\\d)',
  '(?<![\\d/.+-])(\\d{1,2})/(\\d{1,2})(?![\\d/])',
  `(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:-|–|to|till|until)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH}${YEAR}(?![a-z])`,
  `(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?[\\s-]*${MONTH}${YEAR}(?![a-z])`,
  `(?<![a-z])${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?(?![\\d:])`,
].join('|'), 'gi');
type Said = { d: number; m: number; y: number | null };

/** The dates in a line, in order, and the line with each taken out. */
function takeDates(line: string): { said: Said[]; rest: string } {
  const said: Said[] = [];
  const month = (w: string) => MONTHS.indexOf(w.slice(0, 3).toLowerCase()) + 1;
  const year = (y?: string) => (y ? (+y < 100 ? +y + 2000 : +y) : null);
  const rest = line.replace(DATE, (_all, ...g: string[]) => {
    if (g[0]) said.push({ y: +g[0], m: +g[1], d: +g[2] });
    else if (g[3]) said.push({ d: +g[3], m: +g[5], y: year(g[6]) });
    else if (g[7]) said.push({ d: +g[7], m: +g[8], y: null });
    else if (g[9]) said.push({ d: +g[9], m: month(g[11]), y: year(g[12]) }, { d: +g[10], m: month(g[11]), y: year(g[12]) });
    else if (g[13]) said.push({ d: +g[13], m: month(g[14]), y: year(g[15]) });
    else said.push({ d: +g[17], m: month(g[16]), y: year(g[18]) });
    return ' | ';
  });
  return { said, rest };
}

const PHONE = /(?:\+|\b)\(?\d[\d\s().-]{6,}\d/g;
/** Words that say when without a figure: a row with one is asked about, never filled in. */
const WHEN = new RegExp(`\\b(?:today|tomorrow|tonight|week|month|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\\b|\\b${MONTH}\\s*(?:to|-|–|$)`, 'i');
/** No figure left but a phone, an age or the list's own number, and no word for a day. */
const noDate = (row: string) => !/\d/.test(row.replace(PHONE, ' ').replace(/^\s*\d{1,3}(?:[.)]|\s)\s*/, '').replace(/\b\d{1,3}\s*(?:yrs?|years?|y)\b/gi, ' ')) && !WHEN.test(row);

const isoOf = (x: Said, y: number) => readDate(`${y}-${x.m}-${x.d}`);

/**
 * Arriving and leaving from what was said, a missing year filled in: the first stay that has not been over for a month,
 * so in December "2 Jan to 16 Jan" is next month's, and one that ended last week still says "Already left".
 */
function stayOf(all: Said[], today: string): { arriving: string | null; leaving: string | null } {
  const now = +today.slice(0, 4);
  // A year long gone is a date of birth.
  const [a, b] = all.filter((x) => x.y === null || x.y >= now - 1);
  if (!a) return { arriving: null, leaving: null };
  const lately = new Date(Date.parse(`${today}T00:00:00Z`) - 30 * 86400000).toISOString().slice(0, 10);
  for (const y of [now - 1, now, now + 1]) {
    let from: string | null, to: string | null;
    if (!b) { from = isoOf(a, a.y ?? y); to = null; }
    else if (a.y === null && b.y !== null) { to = isoOf(b, b.y); from = isoOf(a, b.y); if (from && to && from > to) from = isoOf(a, b.y - 1); }
    else { const start = a.y ?? y; from = isoOf(a, start); to = isoOf(b, b.y ?? start); if (b.y === null && from && to && to < from) to = isoOf(b, start + 1); }
    const settled = a.y !== null || !!b?.y;
    if (settled || ((to ?? from) ?? '9') >= lately) return { arriving: from, leaving: to };
  }
  return { arriving: null, leaving: null };
}

const FILLER = /^(?:[\s,;:|/()\-–—•*.]|\b(?:to|till|until|from|for|on|arriv(?:es|ing|al|e)|leav(?:es|ing|e)|depart(?:s|ing|ure)?|check[ -]?(?:in|out)|dates?|stay(?:ing)?|coming|phone|mobile|mob|tel|ph|whatsapp|contact|gender|sex|name|guest|patient|dob|born|nights?|days?)\b)+/i;
const FILLER_END = new RegExp(`${FILLER.source.slice(1)}$`, 'i');

/**
 * One line as a person writes it (#1426): 'Maria Lopez F 2 Jan to 16 Jan +34 612 345 678', or a row of a printed list read
 * from a photo. Dates, gender and phone are found wherever they stand; the words before them are the name. A line with
 * none of them is all name, as it always was.
 */
export function readLine(line: string, today: string): { name: string; gender: CheckedRow['gender']; arriving: string | null; leaving: string | null; phone: string } {
  // "[24/12/26, 10:15] Reception:" is how WhatsApp copies a message; "3." or "-" is a list's own mark.
  const bare = line.slice(0, 300).trim().replace(/^\[[^\]]*\d:\d\d[^\]]*\]\s*[^:]*:\s*/, '').replace(/^(?:\d{1,3}[.)]\s*|[-•*]\s+)/, '');
  const { said, rest } = takeDates(bare);
  let phone = '';
  let left = rest.replace(/\S+@\S+\.\S+/g, ' | ').replace(PHONE, (p) => { if (p.replace(/\D/g, '').length < 8) return p; phone ||= p.trim(); return ' | '; });
  let gender: CheckedRow['gender'] = null;
  const take = (re: RegExp) => { if (!gender) left = left.replace(re, (all, w: string) => { gender = GENDERS[w.toLowerCase()] ?? null; return gender ? ' | ' : all; }); };
  take(/\b(female|male|woman|man|lady)\b/i);
  take(/^\s*(mrs|mr|ms)\b\.?/i);
  // A lone F or M is a gender only beside dates or a phone, or in brackets: "Ramesh K M" is a name.
  if (said.length || phone) take(/(?<![\p{L}.'-])([FM])(?![\p{L}.'-])(?:\s*\/?\s*\d{1,3}\b)?(?!.*(?<![\p{L}.'-])[FM](?![\p{L}.'-]))/iu);
  else take(/[(/]\s*([FM])\s*\)?\s*$/i);
  if (!said.length && !phone && !gender) return { name: bare, gender, arriving: null, leaving: null, phone };
  left = left.replace(/\b\d{1,3}\s*(?:yrs?|years?|y)\b(?:\s*old)?/gi, ' | ');
  const words = left.split('|').map((w) => w.replace(/^\s*\d{1,3}\s+(?=\p{L})/u, '').replace(FILLER, '').replace(FILLER_END, '').replace(/[\s,;:(/\-–]+\d*$/, '').trim());
  const name = words.find((w) => /\p{L}{2}/u.test(w)) ?? '';
  return { name: name.replace(/\s+/g, ' '), gender, phone, ...stayOf(said, today) };
}

/** `today` is the centre's date (Settings.timezone), YYYY-MM-DD. */
export function checkResidentRows(text: string, today: string): { columns: Record<keyof typeof COLUMNS, boolean>; rows: CheckedRow[] } {
  const table = parseTable(text.replace(/^﻿/, ''));
  const headings = (r: string[]) => Object.fromEntries(Object.entries(COLUMNS).map(([k, re]) => [k, r.findIndex((h) => re.test(h.toLowerCase()))])) as Record<keyof typeof COLUMNS, number>;
  // A spreadsheet often has its title above the headings: the first row naming three columns or more is the headings.
  const under = table.slice(0, 10).findIndex((r) => new Set(Object.values(headings(r)).filter((i) => i >= 0)).size >= 3 && !takeDates(r.join(' ')).said.length);
  const top = Math.max(under, 0);
  const col = headings(table[top]);
  // A paste without a header row is read as name, gender, arriving, leaving, phone. "Patient Maria Lopez F 2 Jan" is a patient, not a heading.
  const headed = col.name >= 0 && !takeDates(table[top].join(' ')).said.length;
  const at = headed ? col : { name: 0, gender: 1, arriving: 2, leaving: 3, phone: 4 };
  // "First name" and "Surname" are one name.
  const surname = headed && /first|given/i.test(table[top][col.name]) ? table[top].findIndex((h) => /surname|last|family/i.test(h)) : -1;
  const cell = (r: string[], i: number) => (i >= 0 ? r[i] ?? '' : '');
  const rows: CheckedRow[] = [];
  table.forEach((r, i) => {
    if ((headed && i <= top) || r.every((c) => !c)) return;
    let name = [cell(r, at.name), cell(r, surname)].filter(Boolean).join(' '), phone = cell(r, at.phone);
    const rawArriving = cell(r, at.arriving), rawLeaving = cell(r, at.leaving);
    let gender = GENDERS[cell(r, at.gender).toLowerCase().replace(/\./g, '')] ?? null;
    let arriving = rawArriving ? readDate(rawArriving) : null, leaving = rawLeaving ? readDate(rawLeaving) : null;
    if (!arriving || !leaving) {
      const full = r.filter(Boolean);
      if (full.length === 1 || !headed) {
        // One line of words, or commas in no order we know: read it as a sentence, and keep that only if it says more.
        const line = full.join(', ');
        // The headings of a printed list, read as one line.
        if (full.length === 1 && !/\d/.test(line) && Object.values(COLUMNS).filter((re) => re.test(line.toLowerCase())).length >= 3) return;
        const said = readLine(line, today);
        if (full.length === 1 || (said.arriving && said.leaving)) ({ name, gender, arriving, leaving, phone } = said);
      } else {
        // Dates without a year, under their headings.
        const said = stayOf(takeDates(`${rawArriving} | ${rawLeaving}`).said, today);
        if (said.arriving && said.leaving) ({ arriving, leaving } = said);
      }
    }
    const problems: RowProblem[] = [];
    if (!name) problems.push('no_name');
    if (!gender) problems.push('no_gender');
    if (!arriving || !leaving) problems.push('bad_date');
    else if (leaving < today) problems.push('leaving_past');
    const row = { line: i + 1, name, gender, arriving, leaving, phone, problems, undated: !arriving && !leaving && noDate(r.filter((_, j) => !headed || j !== at.phone).join(' ')) };
    if (!problems.length) {
      const check = patientSchema.safeParse({ name, gender, phone: row.phone || undefined, stay: { start_date: arriving, end_date: leaving } });
      if (!check.success) problems.push(check.error.issues.some((x) => x.path.includes('stay')) ? 'leaving_before_arriving' : 'invalid');
    }
    rows.push(row);
  });
  return { columns: Object.fromEntries(Object.entries(col).map(([k, v]) => [k, !headed || v >= 0])) as Record<keyof typeof COLUMNS, boolean>, rows };
}
