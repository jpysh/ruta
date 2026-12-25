#!/usr/bin/env bash
# A timezone where it is between 10:00 and 11:00 now, for ADMIN_TZ. After the centre
# closes the app opens on tomorrow, so the browser tests need a centre that is open;
# not earlier, as the seed has a guest who did not come only once a treatment is due.
# Etc/GMT names run backwards: Etc/GMT-5 is five hours ahead of UTC.
h=$((10#${1:-$(date -u +%H)}))
o=$((10 - h))
[ $o -lt -12 ] && o=$((o + 24))
printf 'Etc/GMT%+d\n' $((-o))
