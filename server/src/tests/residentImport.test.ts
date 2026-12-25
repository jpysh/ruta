/**
 * Residents from a spreadsheet (#741): a CSV from Excel and rows pasted from
 * Google Sheets are read by loose headers, and each row is ready or says what
 * stops it. Pure: no server or database.
 */
import assert from 'node:assert/strict';
import { checkResidentRows, readDate } from '../residentImport.js';

const TODAY = '2030-04-10';

const csv = '﻿Full Name,Sex,Check-in,Check-out,Mobile\r\n'
  + 'Meera Rao,F,10/04/2030,20/04/2030,+91 98100 00001\r\n'
  + '"Shah, Arjun",male,2030-04-12,2030-04-19,\r\n'
  + 'Ida Berg,,11 Apr 2030,18 Apr 2030,\r\n'
  + 'Old Guest,F,01/03/2030,09/04/2030,\r\n'
  + 'Typo Date,M,31/02/2030,05/05/2030,\r\n'
  + 'Backwards,W,20/04/2030,12/04/2030,\r\n'
  + ',,,,\r\n';
const { columns, rows } = checkResidentRows(csv, TODAY);
assert.deepEqual(columns, { name: true, gender: true, arriving: true, leaving: true, phone: true });
assert.equal(rows.length, 6, 'a blank row is skipped, every other row comes back');
assert.deepEqual(rows[0], { line: 2, name: 'Meera Rao', gender: 'female', arriving: '2030-04-10', leaving: '2030-04-20', phone: '+91 98100 00001', problems: [], undated: false });
assert.equal(rows[1].name, 'Shah, Arjun', 'a quoted comma stays in the name');
assert.deepEqual(rows[1].problems, []);
assert.deepEqual(rows[2].problems, ['no_gender']);
assert.equal(rows[2].arriving, '2030-04-11');
assert.deepEqual(rows[3].problems, ['leaving_past']);
assert.deepEqual(rows[4].problems, ['bad_date'], '31 February is not a date');
assert.deepEqual(rows[5].problems, ['leaving_before_arriving'], 'the patient rules refuse a stay that ends before it starts');

// Pasted from Google Sheets: tab-separated, no header row.
const pasted = checkResidentRows('Anna Kurz\tWoman\t2030-04-10\t2030-04-14\nRavi\t\t2030-04-10\t2030-04-14', TODAY);
assert.deepEqual(pasted.rows.map((r) => r.problems), [[], ['no_gender']]);
assert.equal(pasted.rows[0].gender, 'female');

// A missing column is reported, so the screen can say which.
assert.equal(checkResidentRows('Name,Arrival,Departure\nX,2030-04-10,2030-04-11', TODAY).columns.gender, false);

// A message as it was sent (#1426): no separators, with or without a year.
const DEC = '2030-12-24';
const one = (text: string, today = DEC) => { const { rows: [r] } = checkResidentRows(text, today); return [r.name, r.gender, r.arriving, r.leaving, r.phone, r.problems.join()]; };
const maria = ['Maria Lopez', 'female', '2031-01-02', '2031-01-16', '+34 612 345 678', ''];
for (const text of [
  'Maria Lopez F 2 Jan to 16 Jan +34 612 345 678',
  'Maria Lopez F 2 Jan 2031 to 16 Jan 2031 +34 612 345 678',
  'Maria Lopez F 2 Jan to 16 Jan 2031 +34 612 345 678',
  'Maria Lopez, F, 2 Jan to 16 Jan, +34 612 345 678',
  'Maria Lopez (F) 2-16 Jan, +34 612 345 678',
  'Maria Lopez F 2nd January - 16th January +34 612 345 678',
  'Maria Lopez F Jan 2 to Jan 16 +34 612 345 678',
  '1. Maria Lopez F/42 2/1 to 16/1 phone +34 612 345 678',
  '[24/12/30, 10:15] Reception: Mrs Maria Lopez, arriving 02/01/2031, leaving 16/01/2031, +34 612 345 678',
  'Maria Lopez female 07/03/1984 2/1/31 16/1/31 +34 612 345 678',
  'Patient Maria Lopez F from 2 Jan until 16 Jan +34 612 345 678 maria@example.com',
]) assert.deepEqual(one(text), maria, text);
assert.deepEqual(one('Jan Novak M 28 Dec to 5 Jan'), ['Jan Novak', 'male', '2030-12-28', '2031-01-05', '', ''], 'over the new year; Jan is a name here');
assert.deepEqual(one('May Lin F 2 May to 9 May', '2030-04-10').slice(0, 4), ['May Lin', 'female', '2030-05-02', '2030-05-09']);
assert.deepEqual(one('Asha Rao F 10 Dec to 20 Dec').slice(2), ['2030-12-10', '2030-12-20', '', 'leaving_past'], 'last week, not next year');
assert.deepEqual(one('Asha Rao F 31/02/2031 to 05/03/2031').slice(5), ['bad_date'], '31 February is still not a date');
assert.deepEqual(one('Asha Rao F 2 Jan').slice(2), ['2031-01-02', null, '', 'bad_date'], 'the date that was said is kept');
// Only a name: read as it always was.
for (const name of ['Meera Rao', 'Ramesh K M', 'Mary Marchetti']) assert.deepEqual(one(name), [name, null, null, null, '', 'no_gender,bad_date']);

// A printed list as Tesseract or pdftotext gives it: a title, headings and columns of spaces.
const printed = checkResidentRows('Name   Gender   Arriving   Leaving   Phone\n\n1  Anna Kurz     F   02/01/2031   16/01/2031   +49 151 23456789\n2  Om Prakash    M   03/01/2031   10/01/2031   98100 00001\n', DEC).rows;
assert.deepEqual(printed.map((r) => [r.name, r.gender, r.arriving, r.leaving, r.phone, r.problems.length]), [['Anna Kurz', 'female', '2031-01-02', '2031-01-16', '+49 151 23456789', 0], ['Om Prakash', 'male', '2031-01-03', '2031-01-10', '98100 00001', 0]]);

// Excel: a title above the headings, the name in two columns, dates without a year.
const excel = checkResidentRows('Guest list January\t\t\t\t\n\t\t\t\t\nFirst name\tSurname\tSex\tCheck-in\tCheck-out\nIda\tBerg\tF\t2 Jan\t16 Jan', DEC).rows;
assert.deepEqual(excel.map((r) => [r.name, r.gender, r.arriving, r.leaving, r.problems.length]), [['Ida Berg', 'female', '2031-01-02', '2031-01-16', 0]]);

assert.equal(readDate('13.10.26'), '2026-10-13');
assert.equal(readDate('tomorrow'), null);
// A name that starts like a month leaves the day to the date beside it; real months read short or whole.
assert.deepEqual(one('Peter Novak 27 Dec to 8 Jan'), ['Peter Novak', null, '2030-12-27', '2031-01-08', '', 'no_gender']);
assert.deepEqual(one('Maria 2 Jan to 16 Jan').slice(0, 4), ['Maria', null, '2031-01-02', '2031-01-16']);
assert.deepEqual(one('Ida Berg F Jan 5 to 2nd February').slice(0, 4), ['Ida Berg', 'female', '2031-01-05', '2031-02-02']);
assert.deepEqual(one('Ida Berg F Sept 3 to September 9', '2030-08-01').slice(0, 4), ['Ida Berg', 'female', '2030-09-03', '2030-09-09']);

// Only a row that says nothing of dates may be given the usual stay; one that could not be read is asked about.
const undated = (text: string) => checkResidentRows(text, DEC).rows.map((r) => r.undated);
assert.deepEqual(undated('Maria Lopez F 2 Jan to 16 Jan\nAnna Klein (F)\n3. John Carter +34 612 345 678\nOm Prakash 34 yrs'), [false, true, true, true]);
assert.deepEqual(undated('Anna Klein 27 Dez\nJohn Carter 32/13\nIda Berg from Monday\nOm Prakash 2 Jan'), [false, false, false, false]);
assert.deepEqual(undated('Name\tGender\tArriving\tLeaving\tPhone\nAnna Klein\tF\t\t\t98100 00001\nIda Berg\tF\tsoon 27\t\t'), [true, false]);

console.log('residentImport: rows from a spreadsheet are read and checked');
