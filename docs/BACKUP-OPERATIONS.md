# Protected database backups and monthly restore verification

This covers PostgreSQL (the full accounting database, all organizations).
Attachments outside PostgreSQL, application images/config, DNS and certificates
need separately protected copies. See [the prior recovery drill](RECOVERY-DRILL.md)
and [deployment setup](../deploy/README.md). Do not copy database dumps to ordinary
shared drives or send copies/private keys in chat, email or tickets.

## Production rollout gate (one-time; Operations and Finance)

1. Approve a separate AWS account or restricted offsite S3 bucket in an approved
   region, with public access blocked, versioning, Object Lock/default retention
   if available, and a lifecycle agreed by Finance. Suggested starting policy:
   immutable recent copies, thirty daily recovery points, twelve monthly points;
   explicitly verify how monthly versions are retained before enabling expiration.
   Restrict the server credential to this deployment's prefix: PutObject, GetObject
   for size verification, and only necessary multipart permissions (including abort
   on failure). No DeleteObject, policy change or lock bypass. Keep independent
   recovery access outside the office machine and audit access. Do not share
   unrelated app credentials with this identity.
2. On an encrypted **recovery workstation**, generate a passphrase-protected
   RSA recovery key; use your approved vault and two named custodians. Example for
   a fresh private working directory and OpenSSL 3 (the command prompts for a
   passphrase; never put one on the command line):

   ```sh
   umask 077
   openssl req -x509 -newkey rsa:3072 -sha256 -days 1825 \
     -subj '/CN=MSM Accounting Backup Recipient' \
     -keyout recovery-private.pem -out recipient.pem
   openssl x509 -in recipient.pem -noout -sha256 -fingerprint
   ```

   Put only `recipient.pem` on the app server, in the read-only public-certificate
   mount. Verify the full SHA-256 fingerprint over a separate trusted channel.
   Escrow and test access to the private key and passphrase separately from the
   production host. Keep previous keys/certificates for as long as their archives
   exist. Track the certificate expiry and test key rotation before relying on it.
3. Configure the updated Compose files and backup variables in
   [deploy/.env.example](../deploy/.env.example). Use a Healthchecks-compatible
   endpoint on a different machine/service with an actual on-call destination.
   Set the backup check to match the configured Jakarta cron (default 13:00 and
   20:00), with grace shorter than the recovery-point target (e.g. 90 minutes).
   A scheduled success pings it; failed runs post to `/fail`. Optional Resend
   sends a generic immediate email to the approved operator. Configure a
   separate hourly disk heartbeat with grace; the app flags the backup mount
   below 15% or 5 GiB available. On the office host also monitor Windows volumes
   (including Docker/DB data), server and app uptime, and recurring application
   errors from another machine. Alert on lost heartbeat, not only explicit
   errors. Never commit monitor URLs or storage credentials.
4. Confirm the running stack uses the **updated Compose file**, not just a new
   image tag. On an isolated environment, then on production after approval,
   run a manual backup and verify the encrypted object in the independent bucket.
   Verify successful **scheduled** pings and test failure/missed-run alerts with
   a disposable deployment and monitoring check. Confirm the operator actually
   received them. Only then retire any older office or macOS backup job and
   review its plaintext copies under the retention policy. Stop plaintext sync;
   if any exists, restrict access, verify its history, and have the data owner
   approve migration into encrypted storage or secure disposal. Do not erase
   the last working recovery point. The new production job never silently falls
   back to plaintext or reports a failed offsite copy as success.
5. Operations/Finance: agree a target and owner before closing #250. Proposed:
   **RPO ≤24 h**, **RTO ≤4 business hours** (measure; not a service guarantee).
   Record an UPS size, batteries, runtime and safe shutdown test for the office
   PC, network and any local storage. Confirm alternate recovery hardware and
   connectivity. Document which person acknowledges alerts and who backs them up.

## Monthly drill checklist (and after material infrastructure/key changes)

Schedule the drill for the first workweek each month; have a backup operator and
Finance reviewer. Document evidence privately, without customer/employee data.

1. During a short approved read-only reporting/capture window, pause writes and
   business jobs using the operator's normal maintenance procedure (do not do
   this during routine backup runs). Record the report cutoff/as-of date and the
   per-organization trial balance export: opening, debit, credit and closing for
   each account and totals. Capture exact row counts for organizations, accounts,
   journal headers/lines, customers, vendors, invoices, bills, payments, items
   and stock movement. Create a protected backup during the same paused window,
   verify success and its exact offsite object key/timestamp, then resume
   writes/jobs. If writes could have occurred, repeat or acquire an equivalent
   same-snapshot baseline; never compare against a newer live database.
2. On independent hardware, download that offsite object with **recovery**
   credentials and record its version, size and checksum. Use a separate clean
   PostgreSQL 16 recovery instance, unique database name, no production volumes,
   no email, no live integrations, and `BACKGROUND_JOBS_ENABLED=false`,
   `BUSINESS_AUTOMATION_ENABLED=false`. Pin the app version to the snapshot.
3. Verify the recovery target before restoring. Decrypt only on the recovery
   workstation, into private temporary storage on an encrypted volume.
   Do not stream directly into a database: an authentication error at the end
   could otherwise leave a partial restore. Stop if decryption fails:

   ```sh
   umask 077
   openssl cms -decrypt -binary -inform DER -in backup.dump.cms \
     -recip recipient.pem -inkey recovery-private.pem -out recovered.dump &&
   pg_restore --list recovered.dump &&
   pg_restore --exit-on-error --single-transaction --no-owner \
     --dbname=msm_recovery_drill recovered.dump
   ```

   `PGHOST`, `PGPORT`, and credentials must point only to the isolated empty
   database. Use the appropriate historical certificate and key. Never mount the
   recovery key into the production backend. Protected archives intentionally
   cannot be restored through the production browser.
4. Match exact counts and trial balance (same organizations, account scope,
   cutoff and report filters). Check sample document-to-ledger, login, reports
   and access separation. Record each discrepancy instead of balancing it by
   hand. Measure time from declared incident to finance-approved usable service
   and the age of the last valid recovery point. Record pass/fail, owner,
   evidence locations and follow-ups. Clean up isolated plaintext and database
   under approved handling; retain encrypted backup and evidence as required.

An S3 size check confirms the object was written, not that it decrypts or that
its contents are complete. The monthly drill is the end-to-end test. Do not
mark #250 complete until deployment, alert delivery and a real offsite
restore with Finance evidence are verified.
