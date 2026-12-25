/** What a therapist may write down (the three-roles walk, 24 Dec): impossible refused, unusual asked, usual kept. No server needed. */
import assert from 'node:assert/strict';
import { checkReading, isNews, notDoneYet } from '../readings.js';

const says = (field: string, typed: string) => { const r = checkReading(field, typed); return r.error ? 'refused' : r.ask ? `asked ${r.value}` : r.value; };
for (const [field, typed, want] of [
  ['bp', '120/80', '120/80'], ['bp', ' 130 80 ', '130/80'], ['bp', '', ''], ['bp', '13080', 'refused'], ['bp', '900/20', 'refused'], ['bp', '80/120', 'refused'], ['bp', '120', 'refused'], ['bp', '120/0', 'refused'], ['bp', 'fine', 'refused'],
  ['bp', '90/60', 'asked 90/60'], ['bp', '91/60', '91/60'], ['bp', '220/100', 'asked 220/100'], ['bp', '180/120', 'asked 180/120'], ['bp', '376/100', 'refused'],
  ['pulse', '72', '72'], ['pulse', '40', 'asked 40'], ['pulse', '131', 'asked 131'], ['pulse', '700', 'refused'], ['spo2', '97', '97'], ['spo2', '91', 'asked 91'], ['spo2', '101', 'refused'],
  ['temp', '36,8', '36.8'], ['temp', '98.6', '98.6'], ['temp', '39.1', 'asked 39.1'], ['temp', '102.4', 'asked 102.4'], ['temp', '3', 'refused'], ['weight', '64.5', '64.5'], ['weight', '0', 'refused'], ['weight', '260', 'asked 260'],
  ['sugar', '5.4', '5.4'], ['sugar', '95', '95'], ['mood', 'calm', 'calm'], ['constructor', 'x', 'x'],
]) assert.equal(says(field, typed), want, `${field} "${typed}"`);
assert.equal(notDoneYet([{ text: 'Oil warmed', required: true, done: false }, { text: 'Asked', required: false, done: false }]), 'First tick "Oil warmed".');
assert.equal(notDoneYet([{ text: 'Oil warmed', required: true, done: true }]), null);
// Late on the 5th in New York it is already the 6th in UTC: yesterday's treatment is still news.
assert.deepEqual(['2030-03-05', '2030-03-04', '2030-03-03'].map((d) => isNews(new Date(`${d}T00:00:00.000Z`), '2030-03-05')), [true, true, false]);
console.log('readings: ok');
