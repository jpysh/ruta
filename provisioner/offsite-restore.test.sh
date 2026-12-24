#!/bin/bash
# The off-site copy end to end (#1394), with made-up data: real rclone and encryption, a local folder as the
# bucket, real Postgres. Needs Docker; everything it starts is removed. offsite.test.mjs is the quick half.
#   bash provisioner/offsite-restore.test.sh
set -euo pipefail
cd "$(dirname "$0")/.."
BOX=$(mktemp -d); BOX=$(cd "$BOX" && pwd -P); DB=offsitetest-db-$$
export REAL=$(command -v docker) BOX DB
trap '"$REAL" rm -f "$DB" >/dev/null 2>&1 || true; rm -rf "$BOX"' EXIT
ok() { echo "ok    $1"; }
die() { echo "FAIL  $1" >&2; exit 1; }
mkdir -p "$BOX"/{bin,host/.deleted,standby,remote,away}
printf 'R2_ACCOUNT_ID=a\nR2_ACCESS_KEY_ID=b\nR2_SECRET_ACCESS_KEY=c\nRUTA_BACKUP_PASSWORD=made-up\nOFFSITE_REMOTE=/remote\nOFFSITE_PING_URL=http://ping.invalid\n' | tee "$BOX/host/r2.env" > "$BOX/standby/r2.env"

# docker: `run` is real, with the pretend bucket mounted; `compose` is only noted down, so no centre is ever
# started or stopped, except that a restore's psql goes to the throwaway database.
cat > "$BOX/bin/docker" <<'S'
#!/bin/sh
case "$1 $*" in
  run*rclone*) shift; exec "$REAL" run -v "${BUCKET:-$BOX/remote}:/remote" -v "$BOX/bin/wget:/usr/local/bin/wget:ro" -v "$BOX:/note" "$@" ;;
  compose*psql*) echo "$*" >> "$BOX/calls"; exec "$REAL" exec -i "$DB" psql -q -1 -v ON_ERROR_STOP=1 -U ayurcalm ayurcalm ;;
  compose*) echo "$*" >> "$BOX/calls" ;;
  *) exec "$REAL" "$@" ;;
esac
S
printf '#!/bin/sh\necho ping >> /note/pings\n' > "$BOX/bin/wget"
printf '#!/bin/sh\nexit 0\n' > "$BOX/bin/curl"
chmod +x "$BOX"/bin/*
export PATH="$BOX/bin:$PATH"
IMAGE=$(grep -o 'rclone/rclone:[0-9.]*' hosting/compose.yml)
copy() { docker run --rm --user "$(id -u):$(id -g)" --env-file "$BOX/host/r2.env" -v "$PWD/hosting/offsite.sh:/offsite.sh:ro" -v "$BOX/host:/data:ro" --entrypoint sh "$IMAGE" /offsite.sh "${@:-once}" 2>>"$BOX/log"; }
files() { find "$BOX/remote" -type f | wc -l | tr -d ' '; }
pings() { cat "$BOX/pings" 2>/dev/null | wc -l | tr -d ' '; }
startdb() {
  "$REAL" run -d --rm --name "$DB" --tmpfs /var/lib/postgresql/data -e POSTGRES_USER=ayurcalm -e POSTGRES_PASSWORD=x postgres:16 >/dev/null
  for _ in $(seq 60); do "$REAL" exec "$DB" pg_isready -q -h 127.0.0.1 -U ayurcalm && return; sleep 1; done; die "database did not start"
}
sql() { "$REAL" exec -i "$DB" psql -qAt -v ON_ERROR_STOP=1 -U ayurcalm ayurcalm "$@"; }

# Two made-up centres on the app's real tables.
startdb
cat server/prisma/migrations/*/migration.sql | sql >/dev/null
sql -c "insert into \"Patient\" (id, name, gender) select 'p'||n, 'Made Up '||n, 'male' from generate_series(1, 7) n"
for c in alpha beta; do
  mkdir -p "$BOX/host/$c/backups"
  "$REAL" exec "$DB" pg_dump -U ayurcalm --clean --if-exists ayurcalm | gzip > "$BOX/host/$c/backups/ayurcalm-20300101-0100.sql.gz"
  printf 'JWT_SECRET=s\nPOSTGRES_PASSWORD=x\nTRIAL=true\nADMIN_EMAIL=%s@example.com\n' "$c" > "$BOX/host/$c/env"
done
"$REAL" rm -f "$DB" >/dev/null
printf 'ingress:\n  - hostname: alpha.jains.es\n    service: http://host.docker.internal:8301\n  - hostname: ruta.jains.es\n    service: http://host.docker.internal:8200\n  - service: http_status:404\n' > "$BOX/host/tunnel.yml"

copy >/dev/null || { cat "$BOX/log"; die "a good copy failed"; }
[ "$(files)" = 5 ] && [ "$(pings)" = 1 ] || die "expected 5 files and 1 ping, got $(files) and $(pings)"
if grep -rqE 'Made Up|alpha' "$BOX/remote" || (cd "$BOX/remote" && find . | grep -q alpha); then die "readable in the bucket"; fi
ok "a good copy is complete, encrypted and pings once"

# A bucket that cannot be written: a file where the folder should be.
: > "$BOX/broken"
if out=$(BUCKET=$BOX/broken copy); then die "a failed copy reported success"; fi
[[ "$out" != *done* ]] && [ "$(pings)" = 1 ] && grep -q 'offsite copy FAILED' "$BOX/log" || die "a failed copy said done or pinged"
ok "a failed copy exits non-zero, says FAILED and does not ping"

# Removed while the bucket is unreachable: the request is kept, then done on the next good run. The mark is what
# centre.sh leaves (offsite.test.mjs checks that line); its command is not run here, so no test ever removes a centre.
sleep 1; touch "$BOX/host/.deleted/beta"; rm -rf "$BOX/host/beta"
if BUCKET=$BOX/broken copy >/dev/null; then die "an unreachable bucket reported success"; fi
[ "$(files)" = 5 ] || die "files changed while unreachable"
# The name is taken again before the bucket is back.
sleep 1; mkdir -p "$BOX/host/beta/backups"; echo 'JWT_SECRET=new' > "$BOX/host/beta/env"
copy >/dev/null || { cat "$BOX/log"; die "the retry failed"; }
[ "$(files)" = 4 ] || die "expected alpha's two, tunnel.yml and the new beta env, got $(files)"
copy restore alpha /tmp >/dev/null || die "alpha cannot be fetched"
if copy restore beta /tmp >/dev/null; then die "the removed centre's backup is still there"; fi
copy >/dev/null; [ "$(files)" = 4 ] || die "the new centre of that name lost its files"
ok "a removed centre leaves the bucket, after an unreachable try, even if its name is reused"

# A rebuilt host with an empty backups folder must not empty the copy.
mv "$BOX/host/alpha/backups" "$BOX/away/"; mkdir "$BOX/host/alpha/backups"; copy >/dev/null
[ "$(files)" = 4 ] || die "an empty folder emptied the off-site copy"
ok "an empty host does not wipe the copy"

RUTA_DATA=$BOX/host sh hosting/restore-check.sh alpha | tee "$BOX/check"
grep -q '^PASS .* 7 patients' "$BOX/check" || die "restore check"
if RUTA_DATA=$BOX/host sh hosting/restore-check.sh nobody >/dev/null 2>&1; then die "restore check passed for a centre that is not there"; fi
if BUCKET=$BOX/broken RUTA_DATA=$BOX/host sh hosting/restore-check.sh alpha >/dev/null 2>&1; then die "restore check passed without the bucket"; fi
ok "restore-check.sh passes on a real copy and fails without one"

# Failover on a new machine whose app already made its tables, one of them newer than the backup.
startdb; cat server/prisma/migrations/*/migration.sql | sql >/dev/null
sql -c 'create table "Newer" (id text references "Patient"(id))'; : > "$BOX/calls"
RUTA_DATA=$BOX/standby sh hosting/failover.sh > "$BOX/failover" 2>&1 || { cat "$BOX/failover"; die "failover"; }
cmp "$BOX/host/alpha/env" "$BOX/standby/alpha/env" || die "env did not come back"
[ "$(sql -c 'select count(*) from "Patient"')" = 7 ] || die "patients did not come back"
grep -q 'ruta-alpha start app' "$BOX/calls" && ! grep -q ruta-ruta "$BOX/calls" || die "wrong centres started"
ok "failover restores the env and the data"

# A centre whose backup is damaged is named, stays stopped, and the run fails.
mv "$BOX/away/backups/"* "$BOX/host/alpha/backups/"
echo 'not sql;' | gzip > "$BOX/host/alpha/backups/ayurcalm-20300101-0200.sql.gz"; copy >/dev/null; : > "$BOX/calls"
if RUTA_DATA=$BOX/standby sh hosting/failover.sh > "$BOX/failover" 2>&1; then die "failover hid a failed restore"; fi
grep -q 'NOT restored: alpha' "$BOX/failover" && ! grep -q 'ruta-alpha start app' "$BOX/calls" || die "failed centre was started"
[ "$(sql -c 'select count(*) from "Patient"')" = 7 ] || die "a failed restore changed the database"
ok "failover names a centre it could not restore"
