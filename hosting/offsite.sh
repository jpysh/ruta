#!/bin/sh
# Off-site copy of every centre's backups to Cloudflare R2, encrypted (#246).
# Runs inside the rclone container (hosting/compose.yml), every hour at :30, after each centre's hourly backup.
#   /data/<slug>/backups/*.sql.gz  ->  r2:ruta-backups/nightly/<slug>/  (mirror: the 48 kept locally)
#                                  ->  r2:ruta-backups/weekly/<slug>/   (weekly, Monday 03:30 IST; 4 weeks kept)
#   /data/<slug>/env               ->  r2:ruta-backups/env/<slug>/      (trial flag, admin email, secrets)
# A centre removed by centre.sh leaves /data/.deleted/<slug>; its copies here are then removed, every run.
# OFFSITE_PING_URL in r2.env (a Healthchecks.io address) is called only when everything copied (#1394).
# rclone's crypt remote encrypts names and contents with RUTA_BACKUP_PASSWORD.
#   sh offsite.sh once     one copy now      sh offsite.sh restore <slug> <dir>   newest file back
#   sh offsite.sh env <slug> <dir>    that centre's env back
set -eu
DATA=${OFFSITE_DATA:-/data}
export RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare RCLONE_CONFIG_R2_ENDPOINT="https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com" \
  RCLONE_CONFIG_R2_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true \
  RCLONE_CONFIG_SAFE_TYPE=crypt RCLONE_CONFIG_SAFE_REMOTE=r2:ruta-backups RCLONE_CONFIG_SAFE_PASSWORD="$(rclone obscure "$RUTA_BACKUP_PASSWORD")"
# Remove from the remote; "directory not found" (3) means there is nothing to remove.
remove() { rclone delete "$@" || [ $? -eq 3 ]; }
# Every step is checked by hand: the shell ignores set -e inside `copy || ...`, which once reported a failed copy as done.
copy() {
  failed=0
  for d in "$DATA"/*/backups; do
    [ -d "$d" ] || continue
    slug=$(basename "$(dirname "$d")")
    rclone sync "$d" "safe:nightly/$slug" --include 'ayurcalm-*.sql.gz' || failed=1
    if [ -f "$DATA/$slug/env" ]; then rclone copy "$DATA/$slug/env" "safe:env/$slug" || failed=1; fi
    if [ "$(date -u +%u%H)" = 722 ]; then
      newest=$(ls -1t "$d"/ayurcalm-*.sql.gz 2>/dev/null | head -1)
      if [ -n "$newest" ]; then rclone copy "$newest" "safe:weekly/$slug" || failed=1; fi
    fi
    # 27 days, so nothing is older than four weeks.
    remove "safe:weekly/$slug" --min-age 27d || failed=1
  done
  # Only centres marked as removed, never "whatever is missing here": an empty or new host must not wipe the copies.
  for m in "$DATA"/.deleted/*; do
    [ -f "$m" ] || continue
    slug=$(basename "$m")
    [ -d "$DATA/$slug" ] && continue
    for part in nightly weekly env; do remove "safe:$part/$slug" || failed=1; done
  done
  rclone copy "$DATA/tunnel.yml" safe: || failed=1
  if [ "$failed" != 0 ]; then echo "offsite copy FAILED $(date -u +%FT%TZ)" >&2; return 1; fi
  echo "offsite copy done $(date -u +%FT%TZ)"
  if [ -n "${OFFSITE_PING_URL:-}" ]; then wget -q -T 20 -O /dev/null "$OFFSITE_PING_URL" || echo "offsite ping failed" >&2; fi
}
case ${1:-loop} in
  once) copy ;;
  tunnel) rclone copy safe:tunnel.yml "$2" ;;
  env) rclone copy "safe:env/$2" "$3" ;;
  restore) f=$(rclone lsf "safe:nightly/$2" | sort | tail -1); rclone copy "safe:nightly/$2/$f" "$3"; echo "$3/$f" ;;
  loop) while true; do now=$(date -u +%s); sleep $(( (1800 - now % 3600 + 3600) % 3600 + 1 )); copy || true; done ;;
esac
