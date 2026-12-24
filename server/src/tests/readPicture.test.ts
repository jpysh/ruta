/**
 * Patients from a photo (#1426). First the passport's two lines as text: check digits, look-alike letters, names whose
 * '<' was misread. Then, where Tesseract is installed (the app's image), real pictures of a made-up passport and list,
 * and the endpoint's refusals. The passport is ICAO 9303's public specimen.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { passportName, prints, readPassport } from '../passport.js';
import { jpegSize, listIn, oneAtATime, passportIn, readable } from '../readPicture.js';

const TODAY = '2030-04-10';
const L1 = 'P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<', L2 = 'L898902C36UTO7408122F1204159ZE184226B<<<<<10';
const read = (l2: string) => { const p = readPassport(`noise\n${L1}\n${l2}`, TODAY); return p && [p.number, p.date_of_birth, p.valid_until, p.gender]; };
const right = ['L898902C3', '1974-08-12', '2012-04-15', 'female'];
assert.deepEqual(read(L2), right);
assert.deepEqual(read(`<${L2}`), right, 'a stray mark before the line');
assert.deepEqual(read(L2.replace('L898902C3', 'L8989O2C3')), right, 'O for 0 is put right by the check digit');
assert.equal(read('92S6654166GBR8801214F3409121<<<<<<<<<<<<<<<8')?.[0], '925665416', 'S for 5');
assert.equal(read(L2.replace('L898902C3', 'LB98902C3')), null, 'B for 8, but swapping the other 8 fits as well: a guess, so none');
assert.deepEqual(read(L2.replace('7408122', '74O8I22')), right, 'letters in a date');
assert.equal(read(L2.replace('L898902C3', 'L898903C3')), null, 'a wrong digit is not guessed at');
assert.equal(read(L2.replace('7408122', '7408132')), null);
assert.equal(read(L2.replace('1204159', '1204169')), null);
assert.equal(readPassport('', TODAY), null);
assert.equal(readPassport(`${L1}\nC01X00T478D<<6408125M3310311<<<<<<<<<<<<<<<2`, TODAY)?.country, 'Germany');
assert.equal(readPassport(`${L1}\n9256654166GBR8801214F3409121<<<<<<<<<<<<<<<8`, TODAY)?.date_of_birth, '1988-01-21');

const page = 'UTOPIA Surname ERIKSSON Given names ANNA MARIA';
assert.equal(passportName(L1, ''), 'Anna Maria Eriksson');
assert.equal(passportName('P<UTOERIKSSONKKANNAKMARIAKKKKKKKKKKKKKKKKKK', page), 'Anna Maria Eriksson', "every '<' read as K");
assert.equal(passportName('P<UTOERIKSSON<KANNA<MARIA<<<<<<<<<SCCKK', page), 'Anna Maria Eriksson');
assert.equal(passportName('P<UTOERIKSSON<<ANNAMARIA<<<<<<<', page), 'Anna Maria Eriksson', "a '<' lost");
assert.equal(passportName('P<ESPLOPEZ<BLANCO<<JOSE<SEBASTIAN<<<<', ''), 'Jose Sebastian Lopez Blanco');
assert.equal(passportName('P<UTOHENRIKSEN<<ERIK<LUKAS<<<<<<', ''), 'Erik Lukas Henriksen', 'a K or S that belongs to the name stays');

assert.equal(passportName('P<GBROKAFOR<SMITH<<GRACES<<<<K<KKKK<<', 'OKAFOR SMITH\nGRACE\nP<GBROKAFOR<SMITH<<GRACES<<<<'), 'Grace Okafor Smith', 'the lines at the foot are no evidence for themselves');

assert.equal(passportName('P<GBROKAFOR<KSMITH<<GRACE<R<<<<<<<', 'OKAFOR SMITH\nGRACE'), 'Grace Okafor Smith', 'the whole mark wins, and a stray letter is dropped');
assert.equal(passportName('P<UTOBERG<<IDA<R<<<<<<<', 'BERG\nIDA R'), 'Ida R Berg', 'an initial the page prints stays');

// Seen with a shadowed picture: T read as 7, then a swap that made the check digit agree with a wrong number.
const wrong = readPassport(`${L1}\nC01X007478D<<6408125M3310311<<<<<<<<<<<<<<<2`, TODAY);
assert.ok(!wrong || (wrong.swapped && !prints('Passport No.\nC01X00T47', wrong.number)), 'a swapped number the page does not print is not believed');
// Seen too: L read as 1, which weighs the same to the check digit.
assert.equal(read(L2.replace('L898902C3', '1898902C3'))?.[0], '1898902C3');
assert.ok(!prints('Passport No.\nL898902C3', '1898902C3', true), 'the printed number tells L from 1');
assert.ok(prints('P ESP 7AB000254', 'ZAB000254', true), 'one slip on the page, which the check digit settles');
assert.ok(!prints('P ESP 708000254', 'ZAB000254', true));
assert.ok(prints('Passport No.\nCO1X00T47', 'C01X00T47'));

assert.equal(passportName('P<D<<KURZ<<TOBIASSSSSS5SSKEEKSSS', 'KURZ\nTOBIAS'), 'Tobias Kurz', 'filler read as S after an S');

// One at a time: the second is told so, not queued.
let let1Go = () => {};
const first = oneAtATime(() => new Promise<number>((ok) => { let1Go = () => ok(1); }));
assert.equal(await oneAtATime(async () => 2), null);
let1Go();
assert.deepEqual(await first, { done: 1 });

assert.equal(readable(Buffer.from('GIF89a')), false);
assert.equal(jpegSize(Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0xff])), null, 'cut short');
assert.equal(readable(Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0xff, 0xff, 0xff, 0xff, 3, 0, 0, 0])), false, 'a picture 65,535 wide is not opened');

let installed = true;
try { execFileSync('tesseract', ['--version'], { stdio: 'ignore' }); } catch { installed = false; }
if (!installed) console.log('readPicture: the text rules hold (no Tesseract here, so no pictures were read)');
else {
  const file = (name: string) => readFileSync(new URL(`./pictures/${name}`, import.meta.url));
  assert.deepEqual(await passportIn(file('passport.jpg'), TODAY), { name: 'Anna Maria Eriksson', gender: 'female', number: 'L898902C3', date_of_birth: '1974-08-12', valid_until: '2032-04-15', country: null });
  assert.equal(await passportIn(file('list.jpg'), TODAY), null, 'a picture that is not a passport');
  const LIST = ['Anna Kurz', 'Om Prakash', 'Grace Okafor', 'Jose Lopez'];
  const { checkResidentRows } = await import('../residentImport.js');
  for (const name of ['list.jpg', 'list.pdf', 'scan.pdf']) {
    const { text, good } = await listIn(file(name), '2030-12-24');
    const { rows } = checkResidentRows(text, '2030-12-24');
    assert.deepEqual(rows.filter((r) => !r.problems.length).map((r) => r.name), LIST, name);
    assert.ok(good >= 4);
  }

  const API = process.env.API_BASE || 'http://localhost:4000/api';
  const { token } = await (await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'demo1234' }) })).json() as { token: string };
  const send = (body: Buffer, type: string, auth = true) => fetch(`${API}/patients/read?as=passport`, { method: 'POST', headers: { 'Content-Type': type, ...(auth ? { Authorization: `Bearer ${token}` } : {}) }, body: new Uint8Array(body) });
  assert.equal((await send(file('passport.jpg'), 'image/jpeg', false)).status, 401, 'signed-in users only');
  assert.equal((await send(Buffer.from('hello'), 'image/jpeg')).status, 400);
  assert.equal((await send(Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(9_000_000)]), 'image/jpeg')).status, 413);
  const both = await Promise.all([send(file('passport.jpg'), 'image/jpeg'), send(file('passport.jpg'), 'image/jpeg')]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], 'one photo at a time');
  console.log('readPicture: a passport, a printed list, a PDF and a scanned PDF are read; anything else is refused');
}
