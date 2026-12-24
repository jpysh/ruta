/**
 * A kind of centre is a data file (#1453): each one's lists must agree with each other,
 * or a new centre is offered a treatment with no room or a course that is never listed.
 */
import assert from 'node:assert/strict';
import { ayurveda } from '../kinds/ayurveda.js';
import { fasting } from '../kinds/fasting.js';
import { naturopathy } from '../kinds/naturopathy.js';
import { spa } from '../kinds/spa.js';
import { yoga } from '../kinds/yoga.js';

for (const [id, k] of Object.entries({ ayurveda, naturopathy, spa, fasting, yoga })) {
  const names = k.therapies.map((t) => t.name);
  for (const list of [names, k.diets.map((d) => d.name), k.packages.map((p) => p[0]), k.rooms.map((r) => r.name)]) assert.equal(new Set(list).size, list.length, `${id}: a name is there twice`);
  // No doctor, no consultation (and so no consultation room).
  assert.equal(k.therapies.filter((t) => t.consultation).length, k.facts.doctor_sees_guests ? 1 : 0, `${id}: consultation`);
  for (const n of k.common) assert.ok(names.includes(n), `${id}: ${n} is common but not in the library`);
  for (const s of k.starters) {
    for (const [n] of s.lines) assert.ok(names.includes(n), `${id}: ${s.name} asks for ${n}`);
    if (s.diet) assert.ok(k.diets.some((d) => d.name === s.diet), `${id}: ${s.name} asks for the diet ${s.diet}`);
    // The four-a-day limit a centre starts with (max_treatments_per_day).
    assert.ok(s.lines.reduce((n, [, x]) => n + x, 0) <= 4 * s.days && s.lines.every(([, x]) => x <= s.days), `${id}: ${s.name} does not fit its days`);
  }
  for (const c of k.classes) assert.ok(c.start < c.end && (!c.room || k.rooms.some((r) => r.name === c.room)), `${id}: ${c.name}`);
  // Guests read these on their own page, so they hold no note to the admin.
  for (const t of k.therapies) assert.ok(!/example/i.test(t.description), `${id}: ${t.name} has a note for the admin`);
}
// Its rooms can give everything on its list. (Ayurveda's example leaves some to the admin, as it always has.)
for (const k of [naturopathy, spa, fasting, yoga]) for (const t of k.therapies.filter((t) => !t.consultation)) assert.ok(k.rooms.some((r) => t.amenities.every((a) => r.amenities.includes(a))), `no room for ${t.name}`);
// Undressed for starts on: a wrong "off" embarrasses a guest.
for (const t of spa.therapies.filter((t) => /massage|scrub|wrap|bath/i.test(t.name) && !/head/i.test(t.name))) assert.ok(t.gender, `${t.name} is undressed for`);
// What only the doctor sets is in no starter, and is never ticked for a diet.
assert.ok(naturopathy.starters.every((s) => !/eliminative/i.test(s.diet ?? '') && s.lines.every(([n]) => !/enema|colon/i.test(n))), 'a starter holds what only the doctor sets');
// A fast is the doctor's: no starter course or package names one or holds a diet, only building up has days, and both the
// plans before it go on until someone dates the next.
assert.ok(fasting.starters.every((s) => !s.diet && !/fast/i.test(s.name) && s.lines.every(([n]) => !/enema|colon/i.test(n))), 'a fasting starter holds what only the doctor sets');
assert.ok(fasting.packages.every(([n]) => !/fast/i.test(n)), 'a package sells days of fasting');
assert.deepEqual(fasting.diets.filter((d) => d.steps).map((d) => d.name), ['Building up after a fast']);
assert.deepEqual([ayurveda, naturopathy, spa, fasting].map((k) => k.facts.morning_check), [false, false, false, true]);
console.log('PASS kinds');
