// The off-site copy (#1394), run with a stand-in rclone: no network, no Docker.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'offsite-'));
const data = join(dir, 'data'), log = join(dir, 'calls'), script = new URL('../hosting/offsite.sh', import.meta.url).pathname;
for (const p of ['bin', 'data/live/backups', 'data/.deleted']) mkdirSync(join(dir, p), { recursive: true });
writeFileSync(join(data, 'live/env'), 'TRIAL=true\n');
writeFileSync(join(data, 'live/backups/ayurcalm-20300101-0000.sql.gz'), '');
writeFileSync(join(data, '.deleted/gone'), '');
writeFileSync(join(data, '.deleted/live'), ''); // a name in use again: its copies must stay
writeFileSync(join(dir, 'bin/rclone'), '#!/bin/sh\necho "$*" >> "$LOG"\ncase "$*" in *"$FAIL"*) exit 1;; esac\n');
writeFileSync(join(dir, 'bin/wget'), '#!/bin/sh\necho ping >> "$LOG"\n');
for (const f of ['rclone', 'wget']) chmodSync(join(dir, 'bin', f), 0o755);

const once = (FAIL) => {
  writeFileSync(log, '');
  const r = spawnSync('sh', [script, 'once'], { encoding: 'utf8', env: { PATH: `${dir}/bin:${process.env.PATH}`, LOG: log, FAIL, OFFSITE_DATA: data, OFFSITE_PING_URL: 'http://ping.invalid', R2_ACCOUNT_ID: 'a', R2_ACCESS_KEY_ID: 'b', R2_SECRET_ACCESS_KEY: 'c', RUTA_BACKUP_PASSWORD: 'd' } });
  return { ...r, calls: readFileSync(log, 'utf8') };
};

const ok = once('nothing fails');
assert.equal(ok.status, 0, ok.stderr);
assert.match(ok.calls, /copy .*live\/env safe:env\/live/);
assert.match(ok.calls, /delete safe:weekly\/live --min-age 27d/);
for (const part of ['nightly', 'weekly', 'env']) assert.match(ok.calls, new RegExp(`^delete safe:${part}/gone$`, 'm'));
assert.doesNotMatch(ok.calls, /^delete safe:(nightly|env)\/live$/m);
assert.match(ok.calls, /^ping$/m);

// The first step failing: reported, no ping, and the rest still copied.
const bad = once('sync');
assert.equal(bad.status, 1);
assert.match(bad.stderr, /offsite copy FAILED/);
assert.doesNotMatch(bad.stdout, /done/);
assert.doesNotMatch(bad.calls, /^ping$/m);
assert.match(bad.calls, /tunnel\.yml/);

// centre.sh leaves the mark this acts on, and clears it when the name is used again.
const centre = readFileSync(new URL('../hosting/centre.sh', import.meta.url), 'utf8');
assert.match(centre, /rm -rf "\$dir" && mkdir -p "\$DATA\/\.deleted" && : > "\$DATA\/\.deleted\/\$slug"/);
assert.match(centre, /rm -f "\$DATA\/\.deleted\/\$slug"; APP_PORT/);
rmSync(dir, { recursive: true, force: true });
console.log('off-site copy ok');
