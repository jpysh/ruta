// A browser test asks tests/e2e/centre.ts for the centre's day, time and zone. On GitHub the
// test centre is wherever it is about 10:00 now, so a spec that writes India's zone or
// offset reads the wrong hour, and at some hours the wrong day.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const dir = new URL('../../../tests/e2e/', import.meta.url);
// These name India on purpose: a phone there, or midnight there. linkPages has one still to change.
const allowed = ['centre.ts', 'leaveDay.spec.ts', 'leaveLists.spec.ts', 'stayZone.spec.ts', 'linkPages.spec.ts'];
const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !allowed.includes(f));
assert.ok(files.length > 20, 'the browser tests were not found');
const found = files.flatMap((f) => readFileSync(new URL(f, dir), 'utf8').split('\n')
  .flatMap((line, i) => (/Asia\/(Kolkata|Calcutta)|\+05:?30/.test(line) ? [`${f}:${i + 1}`] : [])));
assert.deepEqual(found, [], `use centreDay, centreTime or TZ from tests/e2e/centre.ts, not India's zone:\n${found.join('\n')}`);
console.log(`ok   no browser test writes the centre's zone itself (${files.length} files)`);
