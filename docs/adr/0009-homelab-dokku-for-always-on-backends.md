# 0009. Always-on backends run on the homelab under Dokku

Status: Accepted (amends [0004](0004-per-tool-backend-and-firestore-naming.md):
a tool's backend is no longer always a Cloud Run service)

## Context

[0004](0004-per-tool-backend-and-firestore-naming.md) put every tool backend
on Cloud Run, which scales to zero. That's right for a backend that starts
fast and is used rarely, and wrong for njtransit-bus's API: before it can
answer, it downloads a ~50 MB timetable from NJ Transit and builds ~600 MB of
indexes. As of 2026-11-05, every fresh start cost 11–14.5 s, about 12 times a
day. The tool is used mostly by one person at scattered times, so nearly every
open hit a fresh start (njtransit-bus ADR 0001 and its 2026-11-05 log).

Options weighed (2026-12-17):

- `--min-instances 1` on Cloud Run: no fresh starts, but roughly $10–15/month
  against a $5 budget.
- A keep-warm ping from Cloud Scheduler: about free, but Cloud Run doesn't
  promise to keep an idle instance, and the ping only covers the hours it
  runs.
- The user's Proxmox box, which is already on all the time and already serves
  Claude RC through Cloudflare. It needs a deploy tool the user can drive
  from a CLI and from CI, like `gcloud run deploy`. Candidates: **Dokku**
  (git push / `git:sync`, buildpacks so no Dockerfile, everything over SSH),
  Kamal (needs a Dockerfile and a registry per app), Coolify/Dokploy (web UI
  first, heavier), CapRover (less active).

## Decision

- Backends that should stay running (big in-memory state, or start-up cost a
  user feels) run on a Debian VM on the Proxmox box under **Dokku**. Tools
  whose backends are fine starting fresh can stay on Cloud Run;
  study-assistant's API stays where it is.
- Dokku apps keep 0004's names: `toolbox-<tool>-api`. Each is public at
  `toolbox-<tool>-api.vuongho.me`. That's one level under `vuongho.me`, so
  Cloudflare's free certificate covers it, and the address stays the same if
  the backend moves again (the watch app has its API address built in).
- Nothing on the router is opened. The homelab's existing Cloudflare Tunnel
  (the cloudflared add-on on Home Assistant, routes set in the dashboard; see
  `goodudetheboy/homelab`) gets one route per app to `http://dokku.lan:80`,
  and Dokku's nginx picks the app by hostname. Cloudflare handles HTTPS, so
  Dokku's Let's Encrypt plugin isn't used. These APIs have no Access app in
  front: phones, the watch and other people call them without a login.
- CI deploys over SSH through the same tunnel: `ssh-dokku.vuongho.me`, behind
  a Cloudflare Access app that only lets a service token in. GitHub Actions
  holds the token and a deploy-only SSH key.
- The VM follows the homelab's conventions: a static `192.168.0.x` address,
  a `dokku.lan` record in Pi-hole, and Gatus checks for each app.
- Secrets live in Dokku (`dokku config:set`) instead of Secret Manager for
  these apps. Secret Manager keeps its copies as the record.
- Setup steps: [`docs/homelab-dokku.md`](../homelab-dokku.md).

## Consequences

- No fresh starts and no per-request bill. Instances stay up until the next
  deploy or reboot, and Dokku's zero-downtime deploys keep the old container
  serving until the new one passes its health check.
- Availability now depends on the home internet, power, the ProDesk, the VM
  and Home Assistant (it runs the tunnel). The ProDesk's NIC hung 6 times in
  the 34 days before its 2026-11-18 fix (homelab repo,
  `docs/fix/20261119-prodesk-nic-hang/`). A bus board that's down when you're
  standing at the stop is the worst failure, so njtransit-bus keeps its Cloud
  Run service as a fallback for the first weeks. If HA turns out to be the
  weak link, a second cloudflared connector for the same tunnel can run on
  the Dokku VM.
- One more machine to keep patched (unattended-upgrades, Dokku upgrades by
  hand) and back up (Proxmox's scheduled VM backups; the apps themselves keep
  no data).
- Dokku is mostly one maintainer's project (Jose Diaz-Gonzalez). It's glue
  around Docker, nginx and Heroku buildpacks, so the apps stay ordinary
  containers and leaving would mean a new deploy path, not a rewrite.
- A cloud Claude session can't reach the VM directly (its network only allows
  certain hosts). It changes the repo and CI deploys. Hands-on work on the box
  goes through the user, or through the Claude RC instances on the homelab
  (CT 100), which are on the LAN and get their own Dokku SSH key.
