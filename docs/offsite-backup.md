# Setting up the off-site backup

For the maintainer, once. After it, every centre's backup is locked with a password and copied to Cloudflare every hour, so losing the Mac does not lose a centre. Do this after the weekly update that brings #1394 to the Mac.

## 1. Make the storage

1. In the Cloudflare dashboard, open **R2 Object Storage** (it may ask for a card; the first 10 GB are free).
2. **Create bucket**. Name it exactly `ruta-backups`. Under location, choose **Specify jurisdiction**, then **European Union**. This cannot be changed later.
3. Back on the R2 page, **Manage API tokens**, **Create API token**. Permission **Object Read & Write**, only the bucket `ruta-backups`, no expiry.
4. Keep the page open: it shows the Access Key ID and Secret Access Key once. The Account ID is on the R2 page.

## 2. Make the backup password

This prints one. Without it the copies can never be opened, by anyone.

```bash
openssl rand -hex 24
```

## 3. Put them on the Mac

Create the file `~/ruta-data/r2.env` in a text editor, with no spaces or quotes around the values:

```
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_JURISDICTION=eu
RUTA_BACKUP_PASSWORD=
```

If the bucket is not an EU one, leave the `R2_JURISDICTION` line out. Then make the file private:

```bash
chmod 600 ~/ruta-data/r2.env
```

**Keep a second copy away from the Mac.** Save the whole file as a secure note in your password manager, and check you can open it on your phone. If the Mac dies, that note is what brings the centres back. Save `~/ruta-data/tunnel.json` there too: it keeps the addresses working. Never paste either into a chat, an email or GitHub.

## 4. Switch it on

```bash
cd ~/ruta-host && docker compose -f hosting/compose.yml -p ruta-host --profile offsite up -d offsite
```

It copies at half past every hour. To make the first copy now:

```bash
cd ~/ruta-host && docker compose -f hosting/compose.yml -p ruta-host --profile offsite run --rm offsite once
```

It must end with `offsite copy done`.

## 5. Prove a restore works

```bash
cd ~/ruta-host && sh hosting/restore-check.sh demo
```

It fetches the demo's newest copy, loads it into a throwaway database and deletes that again. No centre is touched. **PASS** with a number of patients means the backup is real. Do it once now for each centre, then monthly.

## Optional: be told when it stops

Without this, a failed copy shows only in the log. Make a free check at healthchecks.io (period 1 hour, grace 2 hours), choose how it reaches you, add its address to `r2.env` as `OFFSITE_PING_URL=`, and run the first command of step 4 again. It is called only when everything was copied, so silence means trouble.
