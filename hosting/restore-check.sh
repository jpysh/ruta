#!/bin/sh
# Proves the off-site copy can be restored (#1394): fetches one centre's newest backup and env from the
# bucket and loads the backup into a throwaway database. No centre is touched; everything fetched is deleted after.
#   sh hosting/restore-check.sh <slug>
set -eu
cd "$(dirname "$0")/.."
slug=${1:?which centre, e.g. demo}
DATA=${RUTA_DATA:-$HOME/ruta-data}
IMAGE=$(grep -o 'rclone/rclone:[0-9.]*' hosting/compose.yml)
T=$(mktemp -d) db=restorecheck-$$
trap 'docker rm -f "$db" >/dev/null 2>&1 || true; rm -rf "$T"' EXIT
trap 'exit 1' INT TERM
fail() { grep -v "NOTICE: Config file" "$T/log" >&2 || true; echo "FAIL  $slug: $1" >&2; exit 1; }
r2() { docker run --rm --user "$(id -u):$(id -g)" --env-file "$DATA/r2.env" -v "$PWD/hosting/offsite.sh:/offsite.sh:ro" -v "$T:/out" --entrypoint sh "$IMAGE" /offsite.sh "$@" 2>>"$T/log"; }
f=$(r2 restore "$slug" /out) || fail "the backup could not be fetched"
f=$(basename "$f")
r2 env "$slug" /out && grep -q '^JWT_SECRET=.' "$T/env" || fail "its env file is not in the off-site copy"
gunzip -c "$T/$f" > "$T/backup.sql" || fail "$f is damaged"
# In memory, no port, no volume.
docker run -d --rm --name "$db" --tmpfs /var/lib/postgresql/data -e POSTGRES_USER=ayurcalm -e POSTGRES_PASSWORD=throwaway postgres:16 >/dev/null
# Over TCP: while the image sets itself up it answers on the socket only, then restarts.
i=0; until docker exec "$db" pg_isready -q -h 127.0.0.1 -U ayurcalm; do i=$((i+1)); [ $i -gt 60 ] && fail "the throwaway database did not start"; sleep 1; done
docker exec -i "$db" psql -q -v ON_ERROR_STOP=1 -U ayurcalm ayurcalm < "$T/backup.sql" >/dev/null || fail "$f did not load"
n=$(docker exec "$db" psql -qAt -F ' tables, ' -U ayurcalm ayurcalm -c "select (select count(*) from pg_tables where schemaname = 'public'), (select count(*) from \"Patient\")") || fail "$f loaded without a patient table"
echo "PASS  $slug: $f (time in UTC) came back from the off-site copy and loads: $n patients; env file is there"
