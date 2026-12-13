# Off-site copies follow a centre out, and are kept 4 weeks

13 Dec 2026, #1394.

Removing a centre leaves a mark in `~/ruta-data/.deleted/`, and the off-site copy removes that centre's files on every run, so a failed attempt is retried. It never removes a centre merely because it is missing on the host: a new or empty host would wipe every copy. Weekly copies are kept 4 weeks, to match the 30 days in the pilot notice. Each centre's `env` goes off-site with its backups, so a restore keeps its trial flag and admin email.

A centre removed before this change has no mark. None exist off-site, because the copy was never switched on.
