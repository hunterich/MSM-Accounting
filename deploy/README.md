# Deploying MSM Accounting on Windows 11 with Docker

Internal, multi-user LAN deployment. One Windows 11 PC runs everything as three
containers behind a single HTTPS origin (`https://accounting.msm`); staff reach
it from their own PCs over the office network.

```
office PCs ──https://accounting.msm──▶ [ web: Caddy ] ──/api──▶ [ backend: Next.js ] ──▶ [ db: Postgres ]
   (TLS trusted via Caddy's root cert)     :443                      :3000                  named volume
```

Prerequisite: **Docker Desktop is installed and running** (WSL2 backend). All
commands below run in **PowerShell**, from the `deploy` folder unless noted.

---

## 1. Configure

```powershell
cd "path\to\MSM Accounting Software\deploy"
copy .env.example .env
notepad .env
```

Set at minimum:
- `POSTGRES_PASSWORD` — strong password
- `JWT_SECRET` — at least 32 random characters; the file shows how to generate one. The backend refuses to start with the example value or a short secret.
- `SITE_HOST` — the hostname staff will type (default `accounting.msm`; avoid `.local`)
- `PLATFORM_ADMIN_EMAILS` — your email, to enable Backup & Restore
- `BACKUP_DIR_HOST` — a real folder, e.g. `D:/msm-backups`

## 2. Point the hostname at the server

Find the server's LAN IP:

```powershell
ipconfig   # note the IPv4 Address, e.g. 192.168.1.50
```

On **every client PC** (and the server itself), add a line to
`C:\Windows\System32\drivers\etc\hosts` (edit as Administrator):

```
192.168.1.50   accounting.msm
```

> A local DNS server is nicer for many machines, but the hosts file is fine to start.

## 3. Start it

There are two ways to run, both using the same `deploy\.env`:

- **Pull prebuilt images (recommended for the server).** CI publishes images to
  GHCR on every merge to `main`; the server just downloads them. Uses
  `docker-compose.prod.yml`.
- **Build from source on this PC.** Uses `docker-compose.yml`. No registry login
  needed, but the build runs here. Use this before the images exist (i.e. before
  this change is merged to `main`).

**For the server (pull mode):** add this line to `deploy\.env` so every command
below uses the prebuilt images, and log in to GHCR once (create a GitHub token
with the `read:packages` scope):

```powershell
# in deploy\.env:
#   COMPOSE_FILE=docker-compose.prod.yml
echo YOUR_GITHUB_TOKEN | docker login ghcr.io -u YOUR_GITHUB_USERNAME --password-stdin
```

Then bring it up (start the DB first, create tables, seed, then the rest):

```powershell
docker compose pull              # build-from-source mode: use `docker compose build` instead
docker compose up -d db
docker compose run --rm backend npx prisma migrate deploy   # create all tables (runs migrations)
docker compose run --rm -e SEED_ADMIN_EMAIL=you@yourcompany.com backend npm run db:seed   # first admin + indexes; prints a one-time password
docker compose up -d             # bring up backend + web
```

> **Already have a database from an earlier `db push` install?** Don't run
> `migrate deploy` on it — the tables already exist. Baseline it once instead so
> Prisma records the current schema as already applied, then future upgrades use
> `migrate deploy` normally:
> ```powershell
> docker compose run --rm backend npx prisma migrate resolve --applied 0_init
> ```

Check everything is up:

```powershell
docker compose ps
docker compose logs -f backend   # Ctrl-C to stop tailing
```

## 4. Trust Caddy's certificate on client PCs

Caddy issued the cert from its own internal CA. Export the root cert and install
it so browsers don't warn:

```powershell
docker compose cp web:/data/caddy/pki/authorities/local/root.crt .\caddy-root.crt
```

Copy `caddy-root.crt` to each client, then (as Administrator on that PC):

```powershell
Import-Certificate -FilePath .\caddy-root.crt -CertStoreLocation Cert:\LocalMachine\Root
```

(Or double-click the file → Install Certificate → Local Machine → Trusted Root
Certification Authorities.)

## 5. Open the firewall on the server

```powershell
New-NetFirewallRule -DisplayName "MSM Accounting HTTPS" -Direction Inbound -Protocol TCP -LocalPort 443 -Action Allow
New-NetFirewallRule -DisplayName "MSM Accounting HTTP"  -Direction Inbound -Protocol TCP -LocalPort 80  -Action Allow
```

## 6. First login

Visit **https://accounting.msm** and sign in with the `SEED_ADMIN_EMAIL` from step 3
and the **one-time password the seed printed** (it is shown once only). To choose
it yourself instead, add `-e SEED_ADMIN_PASSWORD=...` to the seed command. Either
way you must set a new password at first sign-in. Then **create your company**: it
gets the standard chart of accounts and roles automatically. Create your staff
users under Settings, then confirm Backup & Restore writes to your
`BACKUP_DIR_HOST` folder.

On the server the seed creates **no demo company, demo customers, vendors or items,
and no demo logins**. Re-running it never changes an existing user's password,
status or role. If you lost the one-time password before signing in, re-run the
seed with a different `SEED_ADMIN_EMAIL`, or have another administrator reset it.

`SEED_DEMO_DATA=true` loads the demo company on a production image anyway. Use it
only for a throwaway benchmark or demo install (the performance and RAM test
scripts do), never on a server with real books.

---

## Day-2 operations

**Push an upgrade** — once new code is merged to `main`, CI builds and publishes
the images automatically (watch the Actions tab). On the server:
```powershell
# 1. Back up first — this is accounting data.
docker compose exec -T db pg_dump -U postgres msm_accounting > backup-before-upgrade.sql
# 2. Pull the new images, apply any new migrations, then swap containers.
docker compose pull
docker compose run --rm backend npx prisma migrate deploy   # applies any new DB migrations
docker compose up -d
```
(Build-from-source mode: replace `docker compose pull` with `docker compose build`.)

`migrate deploy` only runs migrations that haven't been applied yet, so it's safe
to run every upgrade — it's a no-op when the schema hasn't changed. Unlike the old
`db push`, it never silently drops columns or data.

**Roll back** to a previous version: find the commit's short SHA on GitHub, set
`IMAGE_TAG=sha-<that-sha>` in `deploy\.env`, then `docker compose pull` and
`docker compose up -d`. Note a schema change may not roll back cleanly — restore
the pre-upgrade backup if the older code can't read the newer DB.

**Change the hostname (`SITE_HOST`):** just update it in `deploy\.env`, update the
hosts-file entries, re-trust the new cert (§4), and `docker compose up -d`. No
rebuild needed — the frontend calls the API relative to its own origin.

**Logs:** `docker compose logs -f backend` (or `web`, `db`).

**Stop / start:** `docker compose stop` / `docker compose start`. Containers use
`restart: unless-stopped`, so they come back automatically after a reboot as long
as Docker Desktop is set to start on login.

**Backups:** DB dumps go to `BACKUP_DIR_HOST`. Point OneDrive/Drive at that folder
for off-site copies. The Postgres data itself lives in the `pgdata` Docker volume.

## Notes & gotchas baked into this setup
- **HTTPS is required, not optional** — the auth cookie is `Secure` under
  `next start`, so plain-HTTP LAN access would silently fail to log in. Caddy's
  TLS is what makes multi-user access work.
- **One origin** (Caddy proxies `/api` to the backend) → no CORS, cookie stays
  same-site.
- **Debian-based images** (`node:20-slim`) avoid Prisma/sharp/tesseract native
  build issues you'd hit on Alpine.

### Production backup protection

Production Compose requires encrypted backups and an offsite object copy. Set
up the public recovery certificate, approved S3 or Linux M8 destination,
and independent alerting
before upgrading both the Compose file and the images. For setup, legacy
plaintext handling and the monthly restore checklist, see
[Protected backup operations](../docs/BACKUP-OPERATIONS.md).
