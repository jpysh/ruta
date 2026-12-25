/** A printed prescription's words become therapies and days, or are left for a person (#1428). Pure: no server, no photo. */
import assert from 'node:assert/strict';
import { agree, couldBe, fold, readPaper } from '../prescription.js';

const names = ['Abhyanga', 'Shirodhara', 'Kati Vasti', 'Kashaya Vasti', 'Udvartana', 'Njavarakizhi', 'Bashpa Sweda', 'Nasya', 'Padabhyanga', 'Hot and Cold Fomentation', 'Hip Bath'];
const therapies = [...names.map((name) => ({ id: name, name })), { id: 'Virechana', name: 'Virechana', by_doctor: true }];
const diets = [{ id: 'sattvic', name: 'General sattvic plan' }, { id: 'weight', name: 'Weight and metabolism (sthaulya)' }];
const read = (text: string) => readPaper(text, therapies, diets);
const got = (text: string) => read(text).lines.map((l) => `${l.therapy_id} ${l.sessions}`);
const blank = (text: string) => { const r = read(text); assert.deepEqual(r.lines, [], text); return r.unread; };

for (const [a, b] of [['Sirodhara', 'Shirodhara'], ['Shirodharam', 'Shirodhara'], ['Kati Basti', 'Kati Vasti'], ['Katibasti', 'Kati Vasti'], ['Udwarthanam', 'Udvartana'], ['Navarakizhi', 'Njavarakizhi'], ['Nasyam', 'Nasya'], ['Abhyangam', 'Abhyanga'], ['Bashpa Swedana', 'Bashpa Sweda']]) assert.equal(fold(a), fold(b), a);
assert.notEqual(fold('Kashaya Vasti'), fold('Kati Vasti'));

assert.deepEqual(got('1. Abhyangam - 7 days\n2) Sirodhara x 5\nKati Basti 60 min for 3 sessions'), ['Abhyanga 7', 'Shirodhara 5', 'Kati Vasti 3']);
assert.deepEqual(got('Abhyanga with Ksheerabala oil 7 days'), ['Abhyanga 7']);
assert.deepEqual(got('Abhyanga + Bashpa Swedana 7 days'), ['Abhyanga 7', 'Bashpa Sweda 7']);
assert.deepEqual(got('Hot and Cold Fomentation 4 days'), ['Hot and Cold Fomentation 4'], 'an "and" inside a name');
assert.deepEqual(got('Padabhyanga 7 days'), ['Padabhyanga 7'], 'never the shorter name inside it');
assert.deepEqual(got('Duration: 14 days\nAbhyanga daily\nShirodhara 7 days'), ['Abhyanga 14', 'Shirodhara 7']);
assert.deepEqual(got('Therapy | Days\nAbhyanga | 7\nNasya | 3'), ['Abhyanga 7', 'Nasya 3']);

// Blank, never a guess.
for (const line of ['No Abhyanga for 3 days', 'Abhyanga avoid for 3 days', 'Abhyanga alternate days 7 days', 'Abhyanga twice daily 7 days', 'Abhyanga after 3 days', 'Abhyanga 7 days if no fever', 'Abhyanga from day 4 to day 10',
  'Abhyanga daily', 'Abhyanga 45', 'Abhyanga 45 7', 'Abhyanga 2 weeks', 'Abhyanga 70 days', 'Nasya 2 drops 7 days', 'Virechana 1 day', 'Abhyanga or Udvartana 7 days', 'Abhyanga + Moon bath 7 days', 'Previous: Abhyanga 7 days']) assert.deepEqual(blank(line), [line]);
assert.equal(blank('Abhyanga 3 days\nAbhyanga 4 days').length, 2, 'the same therapy twice');
assert.deepEqual(blank('Duration: 7 days\nAbhyanga 14 days'), ['Abhyanga 14 days'], 'longer than the plan');
assert.equal(blank('Past treatments\nAbhyanga 7 days').length, 1, 'what they had before is not a prescription');
assert.deepEqual(got('Past treatments:\nAbhyanga 7 days\nTreatment advised:\nNasya 5 days'), ['Nasya 5']);
assert.deepEqual(blank('Medicines\nDashamoola kashaya 15 ml x 7 days'), ['Dashamoola kashaya 15 ml x 7 days'], 'a medicine is shown, never filled');

// A line of its own that changes the therapy above it: once dropped without a word, and seven daily treatments were filled.
for (const below of ['on alternate days', '(alternate days)', 'Stop if fever', 'only twice weekly', 'Every third day']) assert.deepEqual(blank(`Abhyanga 7 days\n${below}`), ['Abhyanga 7 days', below.replace(/^\(/, '')], below);
assert.deepEqual(blank('Abhyanga + Nasya 7 days\non alternate days'), ['Abhyanga + Nasya 7 days', 'on alternate days']);
assert.deepEqual([got('Nasya 5 days\nAbhyanga 7 days\non alternate days'), got('Nasya 5 days\nPast treatments:\nAbhyanga 7 days'), got('Nasya 5 days\nAdvice on discharge')], [['Nasya 5'], ['Nasya 5'], ['Nasya 5']]);
assert.deepEqual(blank('Shirodhsra x 5'), ['Shirodhsra x 5'], 'a name that could not be read is shown');

assert.equal(read('Diet: Sattvic diet').diet_template_id, 'sattvic'); assert.equal(read('Diet - Sthaulya').diet_template_id, 'weight');
const light = read('Diet: light, no dairy'); assert.deepEqual([light.diet_template_id, light.unread], [null, ['Diet: light, no dairy']]);
assert.equal(read('Patient Name: Mrs. Ida Berg  Age: 44').named, 'Ida Berg');
assert.ok(couldBe('I. Berg', 'Ida Berg') && couldBe('Ida', 'Ida Berg') && !couldBe('Omar Haddad', 'Ida Berg'));
for (const paper of ['I. Berg', 'Ida', 'Berg', 'Ida Berg', 'Dr. Ida Berg', 'Smt Ida Berg']) assert.ok(couldBe(paper, 'Ida Berg'), paper);
for (const paper of ['Nora Berg', 'N. Berg', 'Ida Bergman']) assert.ok(!couldBe(paper, 'Ida Berg'), paper);

// Two readings that differ on a number: blank.
const two = agree(read('Abhyanga 7 days\nNasya 5 days'), read('Abhyanga 1 days\nNasya 5 days'));
assert.deepEqual([two.lines.map((l) => l.therapy_id), two.unread], [['Nasya'], ['Abhyanga 7 days']]);
console.log('PASS prescription');
