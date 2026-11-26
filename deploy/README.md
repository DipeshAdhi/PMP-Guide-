# Host PM Ready on Google Cloud (step by step)

You end up with PM Ready online at `https://your-domain`, with HTTPS, MongoDB, Gmail email, Google sign-in, daily backups and one-command updates. The same files work later on the Nepal VPS (only step 2 differs).

What runs on the server (all from `deploy/docker-compose.yml`):

| Container | Job |
|---|---|
| `app` | PM Ready (website + API), built from the repo |
| `mongo` | The database; never reachable from the internet |
| `caddy` | HTTPS: gets and renews the certificate automatically, sends visitors to `app` |

Never paste passwords or keys into chat or commit them to Git. They go only in `deploy/.env` on the server.

---

## 0. On your Mac first: put the latest code on GitHub

The server downloads the code from GitHub, so commit and push everything first (as you normally do). `backend/.env` and `deploy/.env` are ignored by Git and will not be uploaded, which is what you want.

## 1. Google Cloud account, credit and a budget alert (10 min)

1. Open **https://console.cloud.google.com/** with your Gmail. Use the **PM Ready** project you made for Google sign-in (top bar, project picker).
2. **Billing**: start the free trial (new accounts get **$300 credit for 90 days**; a card is needed for identity, and you are not charged automatically when the trial ends).
3. **Billing → Budgets & alerts → Create budget**: amount **$10**, alerts at 50% / 90% / 100% to your email. Do this before creating anything.

## 2. Create the server (10 min)

**Compute Engine → VM instances → Create instance** (enable the Compute Engine API if asked):

| Setting | Value |
|---|---|
| Name | `pm-ready` |
| Region | **asia-south1 (Mumbai)**: closest to Nepal |
| Machine | **E2 → e2-medium** (2 vCPU, 4 GB): about $25–30/month, paid from the $300 credit. (`e2-small`, 2 GB, also works.) |
| Boot disk → Change | **Ubuntu 24.04 LTS (x86/64)**, **Balanced persistent disk, 30 GB** |
| Firewall | ✅ **Allow HTTP traffic** ✅ **Allow HTTPS traffic** |

Click **Create**.

**Give it a fixed address**: **VPC network → IP addresses**, find the server's External IP, **⋮ → Promote to static IP address**, name it `pm-ready-ip`. (A static IP is free while attached to a running server; release it if you delete the server.)

## 3. Point your address at the server (5 min + waiting)

Pick one:

- **A real domain (recommended, needed for Google sign-in):** at your domain registrar add an **A record**: name `@` (or `app`), value = the static IP. Free `.com.np` for Nepali citizens: register.com.np (approval takes a few days).
- **Quick test without a domain:** use `IP-WITH-DASHES.sslip.io`, for example `34-100-12-7.sslip.io` (it points to that IP automatically, and HTTPS works). Email/password sign-in and emails work; Google may refuse this address for "Continue with Google".

Check it from your Mac: `ping your-domain` should show the static IP.

## 4. Prepare the server (10 min)

In **VM instances**, click **SSH** next to `pm-ready` (a terminal opens in your browser). Then:

```bash
sudo apt-get update && sudo apt-get install -y git
```

**Let the server read your private GitHub repo** (a read-only "deploy key"):

```bash
ssh-keygen -t ed25519 -N "" -f ~/.ssh/github_deploy
printf 'Host github.com\n  IdentityFile ~/.ssh/github_deploy\n  IdentitiesOnly yes\n' >> ~/.ssh/config
cat ~/.ssh/github_deploy.pub
```

Copy the line it prints. On GitHub: **your repo → Settings → Deploy keys → Add deploy key**, title `pm-ready server`, paste, leave "Allow write access" **off**, **Add key**.

**Download the code and set up the server:**

```bash
git clone git@github.com:DipeshAdhi/PMP-Guide-.git ~/pm-ready
sudo bash ~/pm-ready/deploy/setup-server.sh
```

(Type `yes` if asked to trust github.com.) The setup installs Docker, a firewall, swap, automatic security updates and fail2ban. When it says **Done**, **close the SSH window and open a new one** (so you can use Docker).

## 5. Settings (5 min)

```bash
cd ~/pm-ready/deploy
cp .env.example .env
nano .env
```

Fill in (arrow keys to move; **Ctrl+O, Enter** to save; **Ctrl+X** to exit):

- `DOMAIN=` your domain (or the sslip.io address), **without** https://
- `APP_URL=https://` + the same address
- `SMTP_PASS=` your **Gmail app password** (the same one as on your Mac)
- `GOOGLE_CLIENT_ID=` and `GOOGLE_CLIENT_SECRET=` (the same as on your Mac)

**Google sign-in for the new address** (skip with sslip.io): Google Cloud → **APIs & Services → Credentials → your OAuth client** → add
- Authorized JavaScript origin: `https://your-domain`
- Authorized redirect URI: `https://your-domain/api/auth/google/callback`

Keep the localhost entries. Then, if you haven't yet: **OAuth consent screen → Audience → Publish app**, so anyone can use Google sign-in (not only test users).

## 6. Start it (5 min)

```bash
cd ~/pm-ready/deploy
docker compose up -d --build
docker compose ps
```

All three should say `Up` (mongo "healthy"). The first start takes 2–4 minutes. Open **https://your-domain**: the padlock should show; the certificate is fetched automatically on the first visit (can take a minute).

If something is wrong: `docker compose logs app` (or `caddy`).

## 7. Bring your current data (optional, 10 min)

Only if you want the accounts and projects from your Mac online. On the **Mac** (Docker Desktop running):

```bash
docker exec pm-ready-mongo mongodump --db pm_ready --archive --gzip > ~/Desktop/pm_ready.archive.gz
```

In the server's SSH window: **⚙️ (top right) → Upload file** → choose `pm_ready.archive.gz` (it lands in your home folder). Then:

```bash
cd ~/pm-ready/deploy
docker compose exec -T mongo mongorestore --db pm_ready --archive --gzip --drop < ~/pm_ready.archive.gz
rm ~/pm_ready.archive.gz
```

`--drop` replaces the (empty) online database with your Mac's data. Sign-in sessions from the Mac won't carry over; just sign in again.

## 8. Backups and updates (5 min)

**Daily backup at 02:30** (Nepal time):

```bash
crontab -e
```

Choose nano if asked, add this line at the bottom (your user name is shown in the prompt, e.g. `dipesh@pm-ready:~$`), save:

```
30 2 * * * /home/YOUR_USER/pm-ready/deploy/backup.sh >> /home/YOUR_USER/pm-ready/deploy/backups/backup.log 2>&1
```

Backups (last 14 days) are in `~/pm-ready/deploy/backups/`. Copy one off the server now and then: SSH window → **⚙️ → Download file** → `pm-ready/deploy/backups/<newest file>`. A backup that only lives on the server is lost if the server is.

**Restore** a backup: `docker compose exec -T mongo mongorestore --db pm_ready --archive --gzip --drop < backups/FILE.archive.gz`

**Update** after you push new code to GitHub:

```bash
~/pm-ready/deploy/update.sh
```

(It backs up first, pulls the code, rebuilds and restarts.)

## 9. Check that everything works

- [ ] `https://your-domain` opens with a padlock; `http://` redirects to `https://`
- [ ] Register a new account → the confirmation email arrives in Gmail (check spam the first time)
- [ ] Sign in with Google (real domain only)
- [ ] Sign in as dipeshrajadhikari@gmail.com → **Admin dashboard** opens
- [ ] Create a project, attach a file, add someone by email → invitation email arrives
- [ ] Next morning: `ls ~/pm-ready/deploy/backups/` shows a backup

## Costs and housekeeping

- e2-medium in Mumbai ≈ $25–30/month + disk ≈ $3, covered by the $300 trial credit for 90 days. **Billing → Reports** shows what you spend; the budget alert emails you.
- Before the credit runs out: move to the Nepal VPS (same steps, from step 4) or keep Google Cloud as a paid account.
- **Stop** the VM (VM instances → ⋮ → Stop) when you don't need it: you then pay only for the disk. **Delete** it and **release the static IP** when you're done for good.
- Gmail can send about 500 emails a day; for more, switch `SMTP_*` in `deploy/.env` to a sending service (see `backend/SETUP.md`).

## Files in this folder

| File | What it does |
|---|---|
| `docker-compose.yml` | Runs app + MongoDB + Caddy (memory limits sized for 2–4 GB servers) |
| `Caddyfile` | HTTPS and the web address; add more sites/subdomains here later |
| `.env.example` | Settings to copy into `.env` on the server |
| `setup-server.sh` | One-time server setup (Docker, firewall, swap, updates, fail2ban) |
| `backup.sh` | Database backup, keeps 14 days |
| `update.sh` | Backup, pull latest code, rebuild, restart |
