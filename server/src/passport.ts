/**
 * The two lines of letters at the foot of a passport (ICAO 9303, TD3), as Tesseract read them (#1426). Pure: text in,
 * fields out. The number, date of birth and expiry are given only when the passport's own check digits agree; the name
 * has none, so it is always for the admin to check.
 */
export type Passport = { name: string; gender: 'female' | 'male' | null; number: string; date_of_birth: string; valid_until: string; country: string | null };

const value = (c: string) => (c === '<' ? 0 : /\d/.test(c) ? Number(c) : c.charCodeAt(0) - 55);
const checks = (s: string, digit: string) => String([...s].reduce((n, c, i) => n + value(c) * [7, 3, 1][i % 3], 0) % 10) === digit;

const SWAP: Record<string, string> = { O: '0', I: '1', B: '8', S: '5', 0: 'O', 1: 'I', 8: 'B', 5: 'S' };
const digits = (s: string) => s.replace(/[OIBS]/g, (c) => SWAP[c]);

/**
 * The number as read, else with one look-alike swapped (O/0, I/1, B/8, S/5) when its check digit agrees and no other swap
 * fits as well. Never two: with several to choose from, some mix agrees with nearly any digit and a wrong number would pass.
 */
function numberOf(raw: string, digit: string): string | null {
  if (checks(raw, digit)) return raw;
  const fits = [...raw].flatMap((c, i) => (SWAP[c] ? [raw.slice(0, i) + SWAP[c] + raw.slice(i + 1)] : [])).filter((tried) => checks(tried, digit));
  return fits.length === 1 ? fits[0] : null;
}

const day = (yymmdd: string, century: number) => {
  const iso = `${century + Number(yymmdd.slice(0, 2))}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4)}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
};

// The passport's three letters to the two Intl knows a country's name by.
const TWO: Record<string, string> = Object.fromEntries((
  'AFGAF ALBAL DZADZ ANDAD AGOAO ATGAG ARGAR ARMAM AUSAU AUTAT AZEAZ BHSBS BHRBH BGDBD BRBBB BLRBY BELBE BLZBZ BENBJ BTNBT BOLBO BIHBA BWABW BRABR BRNBN BGRBG BFABF BDIBI CPVCV KHMKH CMRCM CANCA CAFCF TCDTD CHLCL CHNCN COLCO COMKM COGCG CODCD CRICR CIVCI HRVHR CUBCU CYPCY CZECZ DNKDK DJIDJ DMADM DOMDO ECUEC EGYEG SLVSV GNQGQ ERIER ESTEE SWZSZ ETHET FJIFJ FINFI FRAFR GABGA GMBGM GEOGE DEUDE GHAGH GRCGR GRDGD GTMGT GINGN GNBGW GUYGY HTIHT HNDHN HKGHK HUNHU ISLIS INDIN IDNID IRNIR IRQIQ IRLIE ISRIL ITAIT JAMJM JPNJP JORJO KAZKZ KENKE KIRKI PRKKP KORKR KWTKW KGZKG LAOLA LVALV LBNLB LSOLS LBRLR LBYLY LIELI LTULT LUXLU MACMO MDGMG MWIMW MYSMY MDVMV MLIML MLTMT MHLMH MRTMR MUSMU MEXMX FSMFM MDAMD MCOMC MNGMN MNEME MARMA MOZMZ MMRMM NAMNA NRUNR NPLNP NLDNL NZLNZ NICNI NERNE NGANG MKDMK NORNO OMNOM PAKPK PLWPW PSEPS PANPA PNGPG PRYPY PERPE PHLPH POLPL PRTPT QATQA ROURO RUSRU RWARW KNAKN LCALC VCTVC WSMWS SMRSM STPST SAUSA SENSN SRBRS SYCSC SLESL SGPSG SVKSK SVNSI SLBSB SOMSO ZAFZA SSDSS ESPES LKALK SDNSD SURSR SWESE CHECH SYRSY TWNTW TJKTJ TZATZ THATH TLSTL TGOTG TONTO TTOTT TUNTN TURTR TKMTM TUVTV UGAUG UKRUA AREAE GBRGB USAUS URYUY UZBUZ VUTVU VATVA VENVE VNMVN YEMYE ZMBZM ZWEZW'
).split(' ').map((x) => [x.slice(0, 3), x.slice(3)]));
const countryOf = (three: string) => {
  const two = TWO[three.replace(/^D(<<|KK|CC)$/, 'DEU')] ?? TWO[three.replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B').replace(/5/g, 'S')];
  return two ? new Intl.DisplayNames('en', { type: 'region' }).of(two) ?? null : null;
};

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();

/**
 * 'ANNAKMARIA' as Tesseract gives it for ANNA<MARIA: '<' is taken for one of these letters, or dropped. Cut where both
 * sides are words printed on the page. An empty piece stands for '<<', the mark after the surname.
 */
const LIKE = 'KSXCEL';
function cut(run: string, words: Set<string>): string[] {
  if (!run || words.has(run)) return [run];
  const like = (t: string) => [...t].every((c) => LIKE.includes(c));
  // A leftover of '<<' stuck to one word.
  for (const n of [1, 2]) {
    if (like(run.slice(0, n)) && words.has(run.slice(n))) return ['', run.slice(n)];
    if (like(run.slice(-n)) && words.has(run.slice(0, -n))) return [run.slice(0, -n), ''];
    if (like(run[0]) && like(run.slice(-n)) && words.has(run.slice(1, -n))) return ['', run.slice(1, -n), ''];
  }
  for (let i = run.length - 2; i > 1; i--) {
    if (!words.has(run.slice(0, i))) continue;
    for (const gap of [1, 2, 0]) {
      const after = run.slice(i + gap);
      if (after.length < 2 || !like(run.slice(i, i + gap))) continue;
      const rest = cut(after, words);
      if (rest.some((w) => words.has(w))) return [run.slice(0, i), ...(gap === 2 ? [''] : []), ...rest];
    }
  }
  return [run];
}

const title = (s: string) => s.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (c) => c.toUpperCase());

/** The name as the centre writes it, given names first. `printed` is the rest of the page, read without the capitals-only rule. */
export function passportName(line1: string, printed: string): string {
  // Not the two lines themselves, read again: their slips are not printed words.
  const page = plain(printed.split('\n').filter((l) => !/<|\d{6}/.test(l)).join('\n'));
  const words = new Set(page.match(/[A-Z]{2,}/g) ?? []);
  // The filler at the end is often read as a run of K, S, C or E; its first letter may be the name's own.
  const names = line1.slice(5).replace(/\d/g, (c) => SWAP[c] ?? '').replace(new RegExp(`<<[<${LIKE}]*$`), '').replace(new RegExp(`([${LIKE}])\\1{3,}[<${LIKE}]*$`), '$1');
  // One letter on its own is filler misread, unless the page prints it (an initial).
  const alone = new Set(page.match(/\b[A-Z]\b/g) ?? []);
  const pieces = (run: string) => run.split('<').flatMap((w) => cut(w, words)).map((w) => (w.length === 1 && words.size && !alone.has(w) ? '' : w));
  const put = (sur: string[], given: string[]) => title([...given, ...sur].filter(Boolean).join(' '));
  // The mark after the surname, when it came through whole; else where a cut found one; else after the first word.
  const mark = names.indexOf('<<');
  if (mark > 0) return put(pieces(names.slice(0, mark)), pieces(names.slice(mark)));
  const all = pieces(names);
  while (all[0] === '') all.shift();
  while (all[all.length - 1] === '') all.pop();
  const at = all.includes('') ? all.indexOf('') : 1;
  return put(all.slice(0, at), all.slice(at));
}

/**
 * Whether the page also prints this number, look-alikes aside. `slip` allows one letter read differently there, unless
 * both weigh the same to the check digit (L and 1, S and 8, G and 6): then nothing says which reading is right.
 */
export function prints(printed: string, number: string, slip = false): boolean {
  const want = digits(number);
  return plain(printed).split('\n').filter((l) => !l.includes('<')).some((l) => {
    const line = digits(l.replace(/[^A-Z0-9]/g, ''));
    for (let i = 0; i + want.length <= line.length; i++) {
      const off = [...want].flatMap((c, k) => (c === line[i + k] ? [] : [(value(c) - value(line[i + k])) % 10]));
      if (!off.length || (slip && off.length === 1 && off[0])) return true;
    }
    return false;
  });
}

/** The passport in what was read, or null: the second line is found by its three check digits, wherever on the line it starts. */
export function readPassport(text: string, today: string): (Passport & { line1: string; /** A look-alike was swapped to make the number fit. */ swapped: boolean }) | null {
  const lines = text.toUpperCase().split('\n').map((l) => l.replace(/[^A-Z0-9<]/g, ''));
  for (const [n, line] of lines.entries()) {
    for (let i = 0; i + 28 <= line.length; i++) {
      const at = (from: number, to: number) => line.slice(i + from, i + to);
      const dob = digits(at(13, 19)), exp = digits(at(21, 27));
      if (!/^\d{6}$/.test(dob) || !/^\d{6}$/.test(exp) || !/[MF<XK]/.test(at(20, 21))) continue;
      if (!checks(dob, digits(at(19, 20))) || !checks(exp, digits(at(27, 28)))) continue;
      const number = numberOf(at(0, 9), digits(at(9, 10)));
      const yy = Number(dob.slice(0, 2));
      const born = day(dob, yy > Number(today.slice(2, 4)) ? 1900 : 2000), until = day(exp, 2000);
      if (!number || !/^[A-Z0-9]{5,9}<*$/.test(number) || !born || born > today || !until) continue;
      const line1 = lines.slice(0, n).reverse().find((l) => l.length > 20 && /P/.test(l.slice(0, 3))) ?? '';
      return { name: '', gender: at(20, 21) === 'F' ? 'female' : at(20, 21) === 'M' ? 'male' : null, number: number.replace(/</g, ''), date_of_birth: born, valid_until: until, country: countryOf(at(10, 13)), line1: line1.slice(line1.indexOf('P')), swapped: number !== at(0, 9) };
    }
  }
  return null;
}
