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

async function send<T>(as: "passport" | "list", body: Blob): Promise<T> {
  // Another phone's photo takes a second or two; ask again rather than fail.
  for (let tries = 0; ; tries++) {
    const res = await fetch(`${API_BASE}/patients/read?as=${as}`, { method: "POST", headers: { "Content-Type": body.type }, body });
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
    const { passport } = await send<{ passport: Passport | null }>("passport", photo);
    if (passport) return { passport, photo };
  }
  return null;
}

/** The words of a printed list, one line a patient, from a photo or a PDF. Empty when no line reads as a patient. */
export async function readList(file: File): Promise<string> {
  type Read = { text: string; good: number };
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) { const r = await send<Read>("list", new Blob([file], { type: "application/pdf" })); return r.good ? r.text : ""; }
  const bmp = await createImageBitmap(file);
  let best: Read = { text: "", good: 0 };
  for (const turn of TURNS) {
    const r = await send<Read>("list", await turned(bmp, turn, 2200));
    if (r.good > best.good) best = r;
    // Half its lines are patients: this is the right way up.
    if (best.good * 2 >= best.text.split("\n").length) break;
  }
  return best.good ? best.text : "";
}
