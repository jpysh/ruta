/**
 * A printed prescription's words turned into therapies and days (#1428). Pure, so its rules are tested without a photo.
 * The rule under all of them: a wrong line is worse than a blank one. A line is filled only when every word on it is
 * understood; anything else is handed back as it was printed, for a person. Medicines, doses and amounts are never read.
 */
export type PaperTherapy = { id: string; name: string; /** Vamana, Virechana and what prepares for them: the doctor sets their days. */ by_doctor?: boolean };
export type PaperDiet = { id: string; name: string };
export type Paper = {
  /** Days the plan runs: what the paper says, else its longest line. */
  days: number | null;
  lines: { therapy_id: string; sessions: number; text: string }[];
  diet_template_id: string | null;
  /** Lines that ask for something and were left for a person, as printed. */
  unread: string[];
  /** The patient's name on the paper, to be held against the card's. */
  named: string | null;
};

/** One spelling for the ways a Sanskrit name is written: Sirodhara, Shirodharam; Basti, Vasthi; Udwarthanam, Udvartana. */
export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^a-z]+/).filter(Boolean).map((w) => w
  .replace(/sh/g, 's').replace(/zh/g, 'z').replace(/([tdbkgcp])h/g, '$1').replace(/ph/g, 'p').replace(/[vw]/g, 'b').replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/^nj/, 'n')
  .replace(/(.)\1+/g, '$1').replace(/^(.{4,}a)m$/, '$1').replace(/^sbedana$/, 'sbeda')).join('');

/** Words that turn a line into its opposite, or into something the app cannot book as "so many days". */
const TURNS = /\b(no|not|avoid|stop|stopped|without|except|contra\w*|never|nil|hold|if|unless|until|till|sos|prn|after|before|from|then|alternate|alt|every|twice|thrice|bd|bid|tds|tid|weekly|optional|or|previous|past|earlier|last)\b/i;
/** Of those, the ones that change the therapy printed above them when they stand on a line of their own. */
const CHANGES = /\b(if|unless|until|till|sos|prn|alternate|alt|every|twice|thrice|bd|bid|tds|tid|weekly|optional|only|gap)\b/i;
/** Words that say nothing the app needs: which oil, how long, once a day. */
const HARMLESS = [
  /\(?\bwith\s+[a-z][a-z -]{2,40}?\s(oil|thailam|tailam|taila|powder|choornam|churna)\b\)?/gi,
  /\(?\b\d{2,3}\s*(minutes|minute|mins|min)\b\.?\)?/gi,
  /\b(once\s+(a\s+day|daily)|once|one\s+session\s+(a\s+day|daily)|per\s+day|for|full\s+body|whole\s+body|morning|evening|sessions?\s+daily)\b/gi,
];
const PAST = /^(past|previous|earlier|history|medic|drug|internal|tablet|rx medic|at home|home|advice|follow|on discharge|after discharge|avoid|contra|do not|not to|stop|allerg|investigat|complaint|diagnos)/i;
const NOW = /^(treatment|therap|panchakarma|procedure|plan\b|course|schedule|prescri|external|rx$|advised)/i;

export function readPaper(text: string, therapies: PaperTherapy[], diets: PaperDiet[]): Paper {
  // Two names that fold alike cannot be told apart, so neither is read.
  const known = therapies.map((t) => ({ ...t, key: fold(t.name) })).filter((t, _i, all) => t.key && all.filter((x) => x.key === t.key).length === 1);
  /** The therapy a line starts with, and how many of its words the name took. The longest name wins. */
  const starts = (words: string[]) => {
    for (let n = Math.min(words.length, 6); n > 0; n--) {
      const key = fold(words.slice(0, n).join(' '));
      // A bare number is not part of a name: "Abhyanga 7".
      if (!/[a-z]/i.test(words[n - 1]) || /\d/.test(words.slice(0, n).join(''))) continue;
      const t = known.find((x) => x.key === key);
      if (t) return { t, n };
    }
    return null;
  };
  const mentions = (line: string) => { const w = line.split(/[^\p{L}]+/u).filter(Boolean); return w.some((_, i) => starts(w.slice(i))); };

  const out: Paper = { days: null, lines: [], diet_template_id: null, unread: [], named: null };
  const totals = new Set<number>();
  const dietLines: string[] = [];
  let reading = true, tableOfDays = false;
  /** How many therapies the line just above filled, so that "on alternate days" printed under it can take them back. */
  let above = 0, seen = false;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/[|[\]{}_~*•●▪—–]+/g, ' ').replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+/u, '').trim();
    if (!/\p{L}{2}/u.test(line)) continue;
    const name = /^(?:patient(?:'s)?(?:\s*name)?|name(?:\s+of\s+(?:the\s+)?patient)?)\s*[:.-]\s*(?:(?:mr|mrs|ms|miss)\b\.?\s*)?([\p{L}][\p{L} .'-]{1,60})/iu.exec(line);
    const filled = above; above = 0;
    if (name) { out.named ??= name[1].replace(/\s+(age|sex|gender|date|room|uhid|reg|dob)\b.*$/i, '').trim(); continue; }
    if (/^diet\b/i.test(line)) { dietLines.push(line.replace(/^diet(\s+(plan|advised|advice))?\s*[:.-]?\s*/i, '')); continue; }
    const total = /^(?:(?:total|course|plan|treatment|stay)\s+)?(?:duration|course|plan|stay|total)\s*(?:of\s+(?:treatment|stay|course)\s*)?[:.-]?\s*(\d{1,2})\s*days?\.?$/i.exec(line);
    if (total) { totals.add(+total[1]); continue; }

    const words = line.replace(/^\(?\d{1,2}(\s*[.)]\s*|\s+(?=\p{L}))/u, '').split(' ');
    const first = starts(words);
    // "On alternate days" or "stop if fever" under a therapy changes it: neither is filled, and both are shown.
    if (!first && reading && seen && CHANGES.test(line) && (/\b(if|unless|until|till)\b/i.test(line) || !PAST.test(line))) {
      out.unread.push(...new Set(out.lines.splice(out.lines.length - filled, filled).map((l) => l.text)), line);
      continue;
    }
    if (!first) {
      // A heading says whether what follows is to be booked. "Past treatments" comes before "treatments".
      if (words.length <= 6 && !/\d/.test(line)) {
        if (PAST.test(line)) reading = false;
        else if (NOW.test(line)) { reading = true; tableOfDays = /\b(days|sessions)\b/i.test(line) && !/\b(min|mins|minutes|time|per|week|weekly|month)\b/i.test(line); }
        if (!mentions(line)) continue;
      }
      if (mentions(line) || /\d\s*(days?|sessions?|sittings?)\b/i.test(line) || (reading && /[x×]\s*\d{1,2}\b/i.test(line))) out.unread.push(line);
      continue;
    }
    seen = true;
    if (!reading) { out.unread.push(line); continue; }
    // "Abhyanga + Bashpa Sweda 7 days": each named in full, or none is read.
    const given = [first.t];
    let rest = words.slice(first.n).join(' ');
    let joined = true;
    for (let j; (j = /^\s*(?:\+|&|and\b|,|\/)\s*(?=\p{L})/iu.exec(rest));) {
      const after = rest.slice(j[0].length).split(' '), next = starts(after);
      if (!next) { joined = false; break; }
      given.push(next.t); rest = after.slice(next.n).join(' ');
    }
    let left = rest;
    for (const h of HARMLESS) left = left.replace(h, ' ');
    const clear = joined && !TURNS.test(rest) && !given.some((t) => t.by_doctor);
    const said = /^[\s:.,x×-]*(?:daily\s*[:.,x×-]*\s*)?(\d{1,2})\s*(?:days?|sessions?|sittings?)[\s.,;:'"-]*(?:daily)?[\s.,;:'"-]*$/i.exec(left) ?? /^[\s:.,-]*[x×]\s*(\d{1,2})[\s.,]*$/i.exec(left) ?? (tableOfDays ? /^\s*(\d{1,2})\s*$/.exec(left) : null);
    const n = said ? +said[1] : 0;
    if (!clear || n < 1 || n > 28) {
      // "Daily" is every day of the plan, once the paper says how long that is.
      if (clear && /^[\s:.,-]*daily[\s.,]*$/i.test(left)) { for (const t of given) out.lines.push({ therapy_id: t.id, sessions: 0, text: line }); above = given.length; }
      else out.unread.push(line);
      continue;
    }
    for (const t of given) out.lines.push({ therapy_id: t.id, sessions: n, text: line });
    above = given.length;
  }
  const days = totals.size === 1 ? [...totals][0] : null;
  if (days && days >= 1 && days <= 28) out.days = days;
  // The same therapy twice, a count longer than the plan, "daily" of an unknown length: for a person.
  const twice = (id: string) => out.lines.filter((l) => l.therapy_id === id).length > 1;
  const kept: Paper['lines'] = [];
  for (const l of out.lines) {
    const sessions = l.sessions || out.days || 0;
    if (twice(l.therapy_id) || !sessions || (out.days && sessions > out.days)) { if (!out.unread.includes(l.text)) out.unread.push(l.text); } else kept.push({ ...l, sessions });
  }
  // Half of a line that names two is as unsure as the other half.
  out.lines = kept.filter((l) => !out.unread.includes(l.text));
  out.days ??= out.lines.length ? Math.max(...out.lines.map((l) => l.sessions)) : null;
  // The diet by its own name, or the name in brackets; "light, no dairy" is for a person.
  const plain = (s: string) => fold(s.replace(/\b(diet|plan|general|the)\b/gi, ' '));
  const names = diets.flatMap((d) => [d.name, d.name.replace(/\(.*?\)/g, ''), /\((.*?)\)/.exec(d.name)?.[1] ?? ''].map((x) => ({ id: d.id, key: plain(x) })).filter((x) => x.key));
  if (dietLines.length === 1) {
    const hits = new Set(names.filter((x) => x.key === plain(dietLines[0])).map((x) => x.id));
    if (hits.size === 1) out.diet_template_id = [...hits][0];
  }
  if (!out.diet_template_id) out.unread.push(...dietLines.filter(Boolean).map((d) => `Diet: ${d}`));
  return out;
}

/** What two readings of the same photo agree on. A 7 read once as a 1 is caught here: nothing on the paper checks a number. */
export function agree(a: Paper, b: Paper): Paper {
  const same = (l: Paper['lines'][number]) => b.lines.some((x) => x.therapy_id === l.therapy_id && x.sessions === l.sessions);
  const lines = a.lines.filter(same);
  const unsure = [...a.lines, ...b.lines].filter((l) => !lines.some((x) => x.therapy_id === l.therapy_id));
  const shown = new Set(unsure.map((l) => l.therapy_id));
  return {
    days: a.days === b.days ? a.days : lines.length ? Math.max(...lines.map((l) => l.sessions)) : null, lines,
    diet_template_id: a.diet_template_id === b.diet_template_id ? a.diet_template_id : null,
    unread: [...new Set([...a.unread, ...[...shown].map((id) => unsure.find((l) => l.therapy_id === id)!.text)])],
    // Only a question to the admin, so one clear reading is enough; two that differ are noise.
    named: !a.named || !b.named || fold(a.named) === fold(b.named) ? a.named ?? b.named : null,
  };
}

/** Whether a name on the paper could be this patient's: every word of it is one of their names, or its initial ("I. Berg", "Ida"). One shared surname is another guest. */
export const couldBe = (paper: string, patient: string) => {
  const of = (s: string) => s.split(/[\s.,-]+/).map(fold).filter(Boolean);
  const names = of(patient);
  // A title is not a name.
  return of(paper.replace(/\b(mr|mrs|ms|miss|mx|dr|prof|shri|sri|smt|kum|kumari|master|mstr|baby)\b/gi, ' ')).every((w) => names.some((n) => (w.length === 1 ? n.startsWith(w) : n === w)));
};
