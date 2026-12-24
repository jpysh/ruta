// The off-site copy (#1394), run with a stand-in rclone: no network, no Docker.
// The real rclone and a real restore: offsite-restore.test.sh.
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
writeFileSync(join(dir, 'bin/rclone'), '#!/bin/sh\necho "$*" >> "$LOG"\necho "at $RCLONE_CONFIG_R2_ENDPOINT" >> "$LOG"\ncase "$*" in *"$FAIL"*) exit 1;; esac\n');
writeFileSync(join(dir, 'bin/wget'), '#!/bin/sh\necho ping >> "$LOG"\n');
for (const f of ['rclone', 'wget']) chmodSync(join(dir, 'bin', f), 0o755);

const once = (FAIL, extra = {}) => {
  writeFileSync(log, '');
  const r = spawnSync('sh', [script, 'once'], { encoding: 'utf8', env: { PATH: `${dir}/bin:${process.env.PATH}`, LOG: log, FAIL, OFFSITE_DATA: data, OFFSITE_PING_URL: 'http://ping.invalid', R2_ACCOUNT_ID: 'a', R2_ACCESS_KEY_ID: 'b', R2_SECRET_ACCESS_KEY: 'c', RUTA_BACKUP_PASSWORD: 'd', ...extra } });
  return { ...r, calls: readFileSync(log, 'utf8') };
};

const ok = once('nothing fails');
assert.equal(ok.status, 0, ok.stderr);
assert.match(ok.calls, /copy .*live\/env safe:env\/live/);
assert.match(ok.calls, /delete safe:weekly\/live --min-age 27d/);
for (const part of ['nightly', 'weekly', 'env']) assert.match(ok.calls, new RegExp(`^delete safe:${part}/gone --min-age 20`, 'm'));
assert.doesNotMatch(ok.calls, /^delete safe:(nightly|env)\/live/m);
assert.match(ok.calls, /^ping$/m);
assert.match(ok.calls, /^at https:\/\/a\.r2\.cloudflarestorage\.com$/m);
assert.match(once('nothing fails', { R2_JURISDICTION: 'eu' }).calls, /^at https:\/\/a\.eu\.r2\.cloudflarestorage\.com$/m);

// The first step failing: reported, no ping, and the rest still copied.
const bad = once('sync');
assert.equal(bad.status, 1);
assert.match(bad.stderr, /offsite copy FAILED/);
assert.doesNotMatch(bad.stdout, /done/);
assert.doesNotMatch(bad.calls, /^ping$/m);
assert.match(bad.calls, /tunnel\.yml/);

// centre.sh leaves the mark this acts on, before the folder goes, and nothing takes it away.
const centre = readFileSync(new URL('../hosting/centre.sh', import.meta.url), 'utf8');
assert.match(centre, /down -v && mkdir -p "\$DATA\/\.deleted" && touch "\$DATA\/\.deleted\/\$slug" && rm -rf "\$dir"/);
assert.doesNotMatch(centre, /rm -f "\$DATA\/\.deleted/);
rmSync(dir, { recursive: true, force: true });
console.log('off-site copy ok');
