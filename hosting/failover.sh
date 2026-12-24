#!/bin/sh
# Standby (#246): bring every centre up on this machine from the newest R2
# backups, then run the tunnel here. The addresses stay the same: a tunnel
# serves from wherever its connector runs. Stop the tunnel on the old host
# first if it is still alive (docker compose -p ruta-host down).
# Needs r2.env and tunnel.json in $RUTA_DATA. A centre that does not come back is named, left
# stopped (staff must not type into an empty one), and the script exits 1; the others still run.
#   sh hosting/failover.sh
set -eu
cd "$(dirname "$0")/.."
DATA=${RUTA_DATA:-$HOME/ruta-data}
IMAGE=$(grep -o 'rclone/rclone:[0-9.]*' hosting/compose.yml)
r2() { docker run --rm --user "$(id -u):$(id -g)" --env-file "$DATA/r2.env" -v "$PWD/hosting/offsite.sh:/offsite.sh:ro" -v "$DATA:/out" --entrypoint sh "$IMAGE" /offsite.sh "$@" </dev/null; }
centre() { # <slug> <port>; every step is chained by hand, as the caller's || switches set -e off
  mkdir -p "$DATA/$1/restore" || return 1
  # The centre's own env first: centre.sh makes a blank one if there is none, losing its trial flag and admin email.
  # 3 is "not there"; anything else (unreachable) must not end in a blank one.
  if [ ! -f "$DATA/$1/env" ]; then r2 env "$1" "/out/$1" || [ $? -eq 3 ] || return 1; fi
  [ -f "$DATA/$1/env" ] || echo "$1: no env off-site, a new one is made" >&2
  f=$(r2 restore "$1" "/out/$1/restore") || return 1
  f=$DATA/${f#/out/}
  gunzip -c "$f" > "$f.sql" || return 1
  sh hosting/centre.sh up "$1" "$2" </dev/null || return 1
  until curl -sf "localhost:$2/api/health" >/dev/null; do sleep 3; done
  docker compose -p "ruta-$1" stop app </dev/null || return 1
  # All or nothing, onto an empty schema: this app may be newer than the backup, and its extra tables would clash.
  { echo 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'; cat "$f.sql"; } |
    docker compose -p "ruta-$1" exec -T db psql -q -1 -v ON_ERROR_STOP=1 -U ayurcalm ayurcalm >/dev/null || return 1
  docker compose -p "ruta-$1" start app </dev/null || return 1
  rm -rf "$DATA/$1/restore"
  echo "$1 restored from $(basename "$f")"
}
start=$(date +%s)
r2 tunnel /out
# Each "hostname: <slug>.jains.es" line is followed by its "service: ...:<port>".
bad=$(grep -A1 'hostname:' "$DATA/tunnel.yml" | paste - - | sed -E 's/.*hostname: ([a-z0-9-]+)\.jains\.es.*:([0-9]+).*/\1 \2/' | while read -r slug port; do
  # 8200 is the sign-up page; a paused centre's address points there too, and its backup stays off-site.
  [ "$port" = 8200 ] && continue
  [ "$slug" = ruta-demo ] && slug=demo
  centre "$slug" "$port" >&2 || echo "$slug"
done)
docker compose -f hosting/compose.yml -p ruta-host up -d
echo "failover done in $(( $(date +%s) - start ))s"
[ -z "$bad" ] || { echo "NOT restored:" $bad >&2; exit 1; }
