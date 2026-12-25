/** Patients read from a photo or PDF by the centre's own server (#1426). The phone turns and shrinks the picture; the server reads it. */
import { API_BASE } from "@/lib/apiBase";

export type Passport = { name: string; gender: "female" | "male" | null; number: string; date_of_birth: string; valid_until: string; country: string | null };

/** A photo turned by some degrees and shrunk, as a JPEG. */
export async function turned(bmp: ImageBitmap, angle: number, longest: number, quality = 0.85): Promise<Blob> {
  const k = Math.min(1, longest / Math.max(bmp.width, bmp.height)), w = bmp.width * k, h = bmp.height * k;
  const a = (angle * Math.PI) / 180, sin = Math.abs(Math.sin(a)), cos = Math.abs(Math.cos(a));
  const c = document.createElement("canvas");
  c.width = Math.round(w * cos + h * sin); c.height = Math.round(w * sin + h * cos);
  const g = c.getContext("2d")!;
  g.translate(c.width / 2, c.height / 2); g.rotate(a); g.drawImage(bmp, -w / 2, -h / 2, w, h);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("No image"))), "image/jpeg", quality));
}

async function send<T>(path: string, body: Blob): Promise<T> {
  // Another phone's photo takes a second or two; ask again rather than fail.
  for (let tries = 0; ; tries++) {
    const res = await fetch(`${API_BASE}${path}`, { method: "POST", headers: { "Content-Type": body.type }, body });
    if (res.ok) return res.json();
    const said = await res.json().catch(() => null);
    if (said?.reason !== "BUSY" || tries >= 8) throw new Error(res.status === 413 ? "That file is too large: 8 MB at most." : said?.reason === "BUSY" || res.status === 429 || res.status === 403 ? said?.message || said?.error : "");
    await new Promise((r) => setTimeout(r, 800));
  }
}

// As held first, then a little either way, then on its side and upside down: Tesseract reads about two degrees of tilt, and a second look
// at a slight angle often reads a shadowed one.
const TURNS = [0, 2, -2, 5, -5, 90, 270, 180];

/** The passport in a photo, with the picture as it was read (upright), or null when no turn of it could be read. */
export async function readPassport(file: File): Promise<{ passport: Passport; photo: Blob } | null> {
  const bmp = await createImageBitmap(file);
  for (const turn of TURNS) {
    const photo = await turned(bmp, turn, 1200);
    const { passport } = await send<{ passport: Passport | null }>("/patients/read?as=passport", photo);
    if (passport) return { passport, photo };
  }
  return null;
}

/** The words of a printed list, one line a patient, from a photo or a PDF. Empty when no line reads as a patient. */
export async function readList(file: File): Promise<string> {
  type Read = { text: string; good: number };
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) { const r = await send<Read>("/patients/read?as=list", new Blob([file], { type: "application/pdf" })); return r.good ? r.text : ""; }
  const bmp = await createImageBitmap(file);
  let best: Read = { text: "", good: 0 };
  for (const turn of TURNS) {
    const r = await send<Read>("/patients/read?as=list", await turned(bmp, turn, 2200));
    if (r.good > best.good) best = r;
    // Half its lines are patients: this is the right way up.
    if (best.good * 2 >= best.text.split("\n").length) break;
  }
  return best.good ? best.text : "";
}

/** Tesseract's local threshold turns grain in a shadow into thousands of specks and sorts through each: ten seconds a turn. */
const GRAINY = 6;
/**
 * How grainy a grey picture is: how far a dot stands from the four beside it, in the middle one of its squares. Print fills few
 * squares and grain fills them all, so a page full of words is not taken for a grainy one.
 */
export function grain(grey: Uint8Array, w: number, h: number): number {
  const T = 32, squares: number[] = [];
  for (let ty = 1; ty + T < h; ty += T) for (let tx = 1; tx + T < w; tx += T) {
    let off = 0;
    for (let y = ty; y < ty + T; y += 2) for (let x = tx; x < tx + T; x += 2) { const i = y * w + x; off += Math.abs(grey[i] - (grey[i - 1] + grey[i + 1] + grey[i - w] + grey[i + w]) / 4); }
    squares.push(off / (T * T / 4));
  }
  return squares.sort((a, b) => a - b)[squares.length >> 1] ?? 0;
}
/** Each dot the average of the nine around it. The outermost dots stay as they are. */
function smooth(px: Uint8ClampedArray, w: number, h: number) {
  const was = px.slice(), row = w * 4;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) for (let c = 0; c < 3; c++) {
    const i = y * row + x * 4 + c;
    px[i] = (was[i - row - 4] + was[i - row] + was[i - row + 4] + was[i - 4] + was[i] + was[i + 4] + was[i + row - 4] + was[i + row] + was[i + row + 4]) / 9;
  }
}

/**
 * A table's ruled lines painted over (#1428): Tesseract reads a ruled row as one picture and drops its words. A stroke of a
 * letter is short, so only a dark run longer than any letter goes, across and down. A grainy picture is smoothed as well; any other keeps every dot.
 */
async function unruled(photo: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(photo), { width: w, height: h } = bmp;
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d")!; g.drawImage(bmp, 0, 0);
  const img = g.getImageData(0, 0, w, h), px = img.data, T = 32, tw = Math.ceil(w / T);
  const grey = new Uint8Array(w * h), sum = new Float64Array(tw * Math.ceil(h / T)), count = new Uint32Array(sum.length);
  const tile = (i: number) => Math.floor(Math.floor(i / w) / T) * tw + Math.floor((i % w) / T);
  for (let i = 0; i < grey.length; i++) { grey[i] = (px[i * 4] * 3 + px[i * 4 + 1] * 6 + px[i * 4 + 2]) / 10; const t = tile(i); sum[t] += grey[i]; count[t]++; }
  // Dark against its own neighbourhood, so a shadow across the page is not a line.
  const paper = (i: number) => { const t = tile(i); return sum[t] / count[t]; };
  const dark = (i: number) => grey[i] < paper(i) * 0.82;
  const gone = new Uint8Array(w * h);
  const sweep = (lines: number, length: number, at: (l: number, k: number) => number, longest: number) => {
    for (let l = 0; l < lines; l++) for (let k = 0, run = 0; k <= length; k++) {
      if (k < length && dark(at(l, k))) { run++; continue; }
      if (run > longest) for (let j = k - run; j < k; j++) gone[at(l, j)] = 1;
      run = 0;
    }
  };
  sweep(h, w, (y, x) => y * w + x, 110); sweep(w, h, (x, y) => y * w + x, 70);
  for (let i = 0; i < gone.length; i++) if (gone[i]) px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = Math.min(255, paper(i) * 1.05);
  if (grain(grey, w, h) > GRAINY) smooth(px, w, h);
  g.putImageData(img, 0, 0);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("No image"))), "image/jpeg", 0.9));
}

/** What a printed prescription says (#1428): only what was read twice the same; the rest as it was printed. */
export type PaperRead = { days: number | null; lines: { therapy_id: string; sessions: number; text: string }[]; diet_template_id: string | null; unread: string[]; /** A name on the paper that is not this patient's. */ not_theirs: string | null };

/** Null when nothing on it could be read, as with handwriting. */
export async function readPrescription(patientId: string, file: Blob): Promise<PaperRead | null> {
  const ask = (body: Blob) => send<PaperRead>(`/patients/${patientId}/prescriptions/read`, body);
  const some = (r: PaperRead) => r.lines.length + r.unread.length;
  if (file.type === "application/pdf") { const r = await ask(file); return some(r) ? r : null; }
  const bmp = await createImageBitmap(file);
  let best: PaperRead | null = null;
  // Held a little askew, then on its side: only until one way reads, so handwriting is given up on in a few seconds.
  // A page on its side can read as gibberish with an "x 3" in it, shown as a line for a person: only a filled line proves a turn right.
  for (const turn of [0, 2, -2, 90, 270, 180]) {
    const r = await ask(await unruled(await turned(bmp, turn, 2200)));
    if (some(r) && (!best || r.lines.length > best.lines.length || (!r.lines.length && !best.lines.length && r.unread.length > best.unread.length))) best = r;
    if (best?.lines.length && (!best.unread.length || turn === -2 || Math.abs(turn) > 5)) break;
  }
  return best;
}
