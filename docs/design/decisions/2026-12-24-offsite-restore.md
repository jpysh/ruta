# A restore that did not work says so

24 Dec 2026, #1394. Adds to `2026-12-13-offsite-copies.md`.

- **A removed centre's mark is kept for good**, and removes only copies older than the mark. Before, a new centre taking the same name cancelled a removal still waiting for the bucket, and could have been restored with the old centre's patients.
- **A host with no backups yet is not mirrored.** An empty folder would have emptied the off-site copy.
- **Failover does not start a centre it could not restore.** It names it, brings up the others and exits 1. Staff must not type into an empty centre. The restore is all or nothing, onto an empty schema.
- **A paused centre is not brought up by failover.** Its backup stays off-site.
- **One command proves a restore**, `hosting/restore-check.sh <centre>`. It never touches a centre, so it is safe on the live Mac.
- **The bucket is an EU one** (`R2_JURISDICTION=eu`), as the data is about patients' health and the maintainer is in the EU.
- No email on failure. A ping to an address the maintainer chooses goes out only on full success.
