/**
 * A photo or PDF read on the centre's own server (#1426, decision 2026-12-24-read-patients-from-photos). Tesseract and
 * poppler take the file on their standard input and answer on their output, so nothing is written to disk; neither the
 * picture nor its words are ever logged. One at a time: a small server also runs the day.
 */
import { execFile } from 'node:child_process';
import { passportName, prints, readPassport, type Passport } from './passport.js';
import { readLine } from './residentImport.js';

const run = (cmd: string, args: string[], input: Buffer): Promise<Buffer> => new Promise((ok, no) => {
  const child = execFile(cmd, args, { encoding: 'buffer', timeout: 20_000, killSignal: 'SIGKILL', maxBuffer: 20 * 1024 * 1024, env: { PATH: process.env.PATH, OMP_THREAD_LIMIT: '1' } },
    // The error is not passed on: its message may carry what the program said of the file.
    (err, out) => (err ? no(new Error(`${cmd} could not read the file`)) : ok(out)));
  child.stdin!.on('error', () => { /* it stopped reading; its exit says why */ });
  child.stdin!.end(input);
});
// The local threshold copes with a shadow across the page.
const words = async (image: Buffer, psm: '6' | '11' = '6', ...more: string[]) => (await run('tesseract', ['stdin', 'stdout', '-l', 'eng', '--dpi', '200', '--psm', psm, '-c', 'thresholding_method=2', ...more], image)).toString('utf8');

/** A JPEG's width and height from its own header, so a small file that unpacks to a huge picture is refused before it is opened. */
export function jpegSize(b: Buffer): [number, number] | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}
const isPdf = (b: Buffer) => b.subarray(0, 5).toString('latin1') === '%PDF-';
/** What this can read: a JPEG the phone has shrunk, or a PDF. */
export const readable = (b: unknown): b is Buffer => {
  if (!(b instanceof Buffer)) return false;
  if (isPdf(b)) return true;
  const size = jpegSize(b);
  return !!size && size.every((n) => n > 0 && n <= 4000);
};

let busy = false;
/** Runs it unless another picture is being read: then null, and the phone asks again. */
export async function oneAtATime<T>(work: () => Promise<T>): Promise<{ done: T } | null> {
  if (busy) return null;
  busy = true;
  try { return { done: await work() }; } finally { busy = false; }
}

export async function passportIn(image: Buffer, today: string): Promise<Passport | null> {
  const found = readPassport(await words(image, '6', '-c', 'tessedit_char_whitelist=ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<', '-c', 'load_system_dawg=0', '-c', 'load_freq_dawg=0'), today);
  if (!found) return null;
  const { line1, swapped, ...passport } = found;
  // Page mode 11, any words anywhere: the printed name and number stand in boxes, not in lines.
  const printed = await words(image, '11');
  // The check digit cannot tell L from 1 (nor A or K from 0), and L898902C3 once came out as 1898902C3: the page must print the same number.
  // A number that needed a swap must be printed letter for letter.
  if (!prints(printed, passport.number, !swapped)) return null;
  return { ...passport, name: passportName(line1, printed) };
}

/** The words of a printed list, and how many of its lines read as a patient: the phone turns the picture until some do. */
export async function listIn(file: Buffer, today: string): Promise<{ text: string; good: number }> {
  let text = '';
  if (isPdf(file)) {
    text = (await run('pdftotext', ['-layout', '-l', '10', '-', '-'], file)).toString('utf8').replace(/\f/g, '\n');
    // A scan has no words of its own: its first page is read as a picture.
    if (!text.trim()) text = await words(await run('pdftoppm', ['-jpeg', '-gray', '-f', '1', '-l', '1', '-scale-to', '2200', '-'], file));
  } else text = await words(file);
  // A table's ruled lines come out as bars and brackets.
  const lines = text.split('\n').map((l) => l.replace(/[|[\]{}_~]+/g, ' ').replace(/\s+/g, ' ').trim()).filter((l) => /\p{L}{2}/u.test(l));
  return { text: lines.join('\n'), good: lines.filter((l) => { const r = readLine(l, today); return r.name && (r.gender || r.arriving); }).length };
}
