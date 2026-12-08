# Plan: CI/CD (GitHub Actions → GHCR → server)

Done 2026-11-18 (started that day on the user's request, step by step): push to main → tests → images → deploy. The user commits and pushes; never commit.

## User decisions (2026-11-18)

- Repo is **public** (github.com/Speedle-phd/chore_app): images can be public, the server needs no registry login.
- **A push to `main` deploys directly** (no manual approval), but only after CI passed for that commit.
- Server: app folder **`/docker/hearth`** (behind the host's nginx: `COMPOSE_FILE=compose.prod.yaml:compose.nginx.yaml`, `HEARTH_LOCAL_PORT=8087` in `.env.production`), SSH on port 22 open to anywhere (ufw), **password login turned off** (keys only).

## App choices (the user can overrule)

- Images are built in GitHub Actions and pushed to ghcr.io (web, backend, mailer; tagged with the commit SHA), instead of building on the server: less load on the VPS, the tested build is what runs, rollback = start the previous tag.
- A dedicated `deploy` user (docker group) with its own SSH key; the key will be restricted to the deploy script (`command=` in authorized_keys).
- Backups before each deploy into `/docker/hearth-backups` (outside the git folder).

## Steps

1. ✅ **Server** (user, 2026-11-18): SSH keys only; `deploy` user in the docker group; key `hearth_deploy` (private key stays on the user's PC, later a GitHub secret); `/docker/hearth` and `/docker/hearth-backups` owned by `deploy`, `.env.production` and `mailer/.env` chmod 600. Server host key taken from `/etc/ssh/ssh_host_ed25519_key.pub` on the server (Windows' `ssh-keyscan` doesn't support the server's key exchange). Secrets SSH_HOST, SSH_PRIVATE_KEY, SSH_KNOWN_HOSTS set.
2. ✅ **CI** `.github/workflows/ci.yml` (green on GitHub 2026-11-18): backend (typecheck, build, all tests against a `mongo:8` service), frontend (tsc, oxlint, Vitest, Vite build), mailer (pytest); Node 26 / Python 3.13 like the images; on push to main, PRs and by hand.
3. ✅ **Images** (green 2026-11-18; all three public, pulled on the server as `deploy`, server is x86_64): job `images` in ci.yml, only on push to main after all checks; matrix web/backend/mailer → `ghcr.io/speedle-phd/hearth-<name>:<commit SHA>` and `:main`, linux/amd64, GitHub cache, built-in token (`packages: write`); docker actions pinned to commits (login v4.7.0, buildx v4.4.1, build-push v7.4.0). Runs on main are no longer cancelled by newer pushes (only PR runs are). `compose.prod.yaml`: `image: ${HEARTH_IMAGES:-ghcr.io/speedle-phd/hearth}-<name>:${HEARTH_TAG:-main}` next to `build:` (worker = backend image).
4. ✅ **Deploy** (first automatic deploy succeeded 2026-11-18): job `deploy` in ci.yml after `images` (environment `production`, own concurrency group, never cancelled) → `ssh deploy@$SSH_HOST <sha>` with secrets SSH_HOST / SSH_PRIVATE_KEY / SSH_KNOWN_HOSTS (host key pinned). Key locked in authorized_keys: `command="/bin/bash /docker/hearth/deploy/deploy.sh",restrict`. `deploy/deploy.sh` (whole body in main(), since it checks out its own new version): commit must be on main, no changed files, flock, mongodump to /docker/hearth-backups (14 kept) → `git checkout --detach <sha>` → pull web/backend/worker/mailer (never mongo) → `up -d --no-build --wait` (300 s) → success: state file `deployed-commit`, retag as `:main`, remove images except current/previous; failure: logs, roll back to the previous deployed commit (first deploy: old HEAD, built on the server), job red. `.gitattributes` keeps `*.sh` LF. DEPLOY.md has an "Automatic deploys" section. Bootstrapping: the script reaches the server only via a `git pull` after the push, so the first deploy job fails once and is re-run.

## Possible follow-ups (not decided)

- **Postponed by the user (2026-12-06):** copy the backups off the server (they are on the same VPS as the database, so a lost VPS loses both). Options discussed: storage bucket (Hetzner Storage Box / Backblaze B2 via `rclone` after each backup), a pull from the user's PC (`rsync` over SSH), or another server.
- **Postponed by the user (2026-12-06):** uptime check from outside and Grafana. Discussed: an outside monitor (UptimeRobot/Better Stack on `/api/health`) is the only check that works when the whole VPS is down; Grafana is for trends (route timings, containers, disk, worker runs, logs). Preferred later path: Grafana Cloud free tier (Alloy agent; its Synthetic Monitoring can be the outside check), needs a backend `/metrics` (prom-client) and worker metrics; check logs for personal data (e-mail addresses) before shipping them out. Self-hosted Prometheus + Loki + Grafana would cost ~0.5–1 GB RAM and still need an outside check. Don't start without the user.
- ✅ (2026-12-06) Dependabot: `.github/dependabot.yml`, weekly, 7-day cooldown, grouped minor/patch for npm (backend + frontend) and pip, Dockerfile base images (no majors: CI versions move with them by hand), actions grouped; the exactly pinned libraries (rrule-temporal, ical-generator, node-ical, uqr) are ignored. No auto-merge: **every merged Dependabot PR deploys.** Docs-only pushes (`**.md`, dependabot.yml) no longer run CI/deploy (`paths-ignore` on push only). `deploy.sh` cleanup now prunes only this repo's images (label filter) and can't fail a successful deploy. Status badge: not done.
- Switch off the build-report artifacts of docker/build-push-action (`DOCKER_BUILD_RECORD_UPLOAD: false`).
- ~~Remove the old images built on the server before CI (`hearth-web`, `hearth-backend`, …)~~ done by the user 2026-12-08.
