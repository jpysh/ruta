#!/usr/bin/env bash
# A timezone where it is between 08:00 and 09:00 now, for ADMIN_TZ: after the centre
# closes the app opens on tomorrow, so the browser tests need a centre that is open.
# The date is always India's, the seed's usual zone. Etc/GMT names run backwards:
# Etc/GMT-5 is five hours ahead of UTC.
h=$((10#${1:-$(date -u +%H)})) m=$((10#${2:-$(date -u +%M)}))
o=$((8 - h))
[ $((h * 60 + m)) -ge 1110 ] && o=$((o + 24))
printf 'Etc/GMT%+d\n' $((-o))
