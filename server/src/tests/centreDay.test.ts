// "Today" is the centre's day, from Settings.timezone, never the machine's (#732).
// The server runs in UTC: a Sydney morning is still yesterday there and a New York
// evening already tomorrow, so reading the date off `new Date()` is wrong for both.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  if (statSync(p).isDirectory()) return f === 'tests' ? [] : files(p);
  return p.endsWith('.ts') ? [p] : [];
});
const machineDay = /new Date\(\)\.(toDateString|getDate|getDay|setHours|toISOString\(\)\.slice\(0, ?10\))/;
const found = files(root).flatMap((p) => readFileSync(p, 'utf8').split('\n')
  .map((line, i) => (machineDay.test(line) ? `${p.slice(root.length + 1)}:${i + 1}` : null))
  .filter((x): x is string => x !== null));
assert.deepEqual(found, [], `the machine's date read as the centre's day; use centreClock(settings.timezone):\n${found.join('\n')}`);
// The other way round: a stored day is midnight UTC, so read through the centre's zone it is the day before
// anywhere west of Greenwich. The seed put today's leave on yesterday there.
const seeded = readFileSync(join(root, 'seed.ts'), 'utf8').split('\n')
  .flatMap((line, i) => (/centreYmd\((?!new Date\()/.test(line) ? [`seed.ts:${i + 1}`] : []));
assert.deepEqual(seeded, [], `centreYmd is for a moment, new Date(...); a stored day takes dayKey:\n${seeded.join('\n')}`);
console.log(`ok   nothing reads the machine's date as today (${files(root).length} files)`);
