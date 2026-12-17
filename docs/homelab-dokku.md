# Homelab Dokku setup checklist

How to set up the Dokku VM on the westnewyork Proxmox box (the HP ProDesk)
that runs always-on backends
([ADR 0009](adr/0009-homelab-dokku-for-always-on-backends.md)). The first
app is njtransit-bus's API. It's written to fit the homelab as described in
the `goodudetheboy/homelab` repo (`westnewyork/docs/setup.md`): static
`192.168.0.x` addresses, Pi-hole for DNS, the existing Cloudflare Tunnel
(the cloudflared add-on on Home Assistant, routes set in the dashboard) and
Gatus for checks. The repo side (health check file, CI deploy step, new API
address) is a separate change in this repo, done once part 6 works.

Versions are as of 2026-12-17: Dokku **v0.38.34**. These commands are written
from Dokku's and Cloudflare's documentation and haven't been run yet. If one
disagrees with [dokku.com/docs](https://dokku.com/docs/), trust the docs and
fix this file.

Names used below:

| Thing | Name |
|---|---|
| VM | `dokku`, Debian 12, `192.168.0.22` (next free address after AFFiNE's .21; check it's free first) |
| LAN name | `dokku.lan` (Pi-hole local DNS) |
| Dokku app | `toolbox-njtransit-bus-api` |
| App's public address | `toolbox-njtransit-bus-api.vuongho.me` |
| SSH for deploys | `ssh-dokku.vuongho.me` |
| Cloudflare Tunnel | the existing one (cloudflared add-on on Home Assistant) |

## 0. Before you start

- [ ] Run `nic-status` on the Proxmox host. The bus board will now go down
      whenever the ProDesk's NIC hangs (6 times in the 34 days before the
      Nov 18 fix). It should say FIXED by now. If it doesn't, sort that out
      first, or keep the bus API on Cloud Run until it does.
- [ ] Check the ProDesk has room: Proxmox → node → Summary → RAM. The VM
      wants 4 GB on top of what HA, Portainer, AFFiNE and the LXCs already use.
- [ ] `ping 192.168.0.22` from any machine should get no answer, and Pi-hole's
      DHCP leases shouldn't list it.

## 1. VM on Proxmox

- [ ] Create a VM from the Debian 12 netinst ISO: **2 vCPU, 4 GB RAM, 40 GB
      disk**, VirtIO NIC on `vmbr0`. A VM, not an LXC like the others: Dokku
      runs Docker, and Docker inside an unprivileged LXC needs nesting and
      keyctl and breaks in odd ways. 4 GB because a deploy briefly runs the
      old and new bus API side by side (~600 MB each).
- [ ] Options → **Start at boot: yes**. Enable the QEMU guest agent.
- [ ] Install: hostname `dokku`, static IP `192.168.0.22/24`, gateway
      `192.168.0.1`, DNS `192.168.0.10` (Pi-hole). SSH server and standard
      system utilities only, no desktop.
- [ ] Pi-hole → Local DNS → DNS Records: `dokku.lan → 192.168.0.22`.
- [ ] On the VM:
      ```bash
      sudo apt update && sudo apt full-upgrade -y
      sudo apt install -y qemu-guest-agent unattended-upgrades curl
      sudo dpkg-reconfigure -plow unattended-upgrades   # answer Yes
      ```
- [ ] Datacenter → Backup: add the VM to a weekly backup job.

## 2. Dokku

- [ ] Install, pinned to the version this file was written against:
      ```bash
      wget -NP . https://dokku.com/install/v0.38.34/bootstrap.sh
      sudo DOKKU_TAG=v0.38.34 bash bootstrap.sh
      ```
- [ ] Add SSH keys so `dokku` commands work remotely: your laptop's, and
      claude-rc's `dev` key, so the Claude RC instances on CT 100 can run
      and debug Dokku too (they're on the LAN; cloud sessions aren't):
      ```bash
      cat ~/.ssh/id_ed25519.pub | ssh <you>@dokku.lan sudo dokku ssh-keys:add laptop
      # on claude-rc as dev
      cat ~/.ssh/id_ed25519.pub | ssh <you>@dokku.lan sudo dokku ssh-keys:add claude-rc
      ```
- [ ] Check: `ssh dokku@dokku.lan version` prints `dokku version 0.38.34`.
      Optional: `alias dokku='ssh -t dokku@dokku.lan'` so `dokku apps:list`
      works straight from the laptop.

## 3. The bus API app

- [ ] Create it and point it at its folder in the monorepo:
      ```bash
      dokku apps:create toolbox-njtransit-bus-api
      dokku builder:set toolbox-njtransit-bus-api build-dir apps/njtransit-bus/api
      dokku domains:set toolbox-njtransit-bus-api toolbox-njtransit-bus-api.vuongho.me
      dokku git:set toolbox-njtransit-bus-api deploy-branch main   # Dokku's default is master
      ```
- [ ] Memory and restarts (default restart policy gives up after 10
      failures; this one doesn't):
      ```bash
      dokku resource:limit --memory 1536m toolbox-njtransit-bus-api
      dokku ps:set toolbox-njtransit-bus-api restart-policy unless-stopped
      ```
- [ ] Secrets. Copy the values from Secret Manager. Start the line with a
      space so it stays out of your shell history:
      ```bash
       dokku config:set --no-restart toolbox-njtransit-bus-api \
         NJT_USERNAME='…' NJT_PASSWORD='…' \
         ALLOWED_ORIGINS='https://toolbox.vuongho.me,http://localhost:5173'
      ```
      (`gcloud secrets versions access latest --secret njtransit-bus-password --project vuonghome`
      prints the password, and the same with `njtransit-bus-username`.)

## 4. First deploy, by hand

This checks the app works on Dokku before Cloudflare or CI are involved.

- [ ] From your clone of this repo (laptop or claude-rc):
      ```bash
      git remote add dokku dokku@dokku.lan:toolbox-njtransit-bus-api
      git push dokku main
      ```
      The Node buildpack picks up `engines.node: 22` from
      `apps/njtransit-bus/api/package.json` and starts it with `npm start`.
- [ ] Check it on the LAN (Dokku routes by hostname, so send that header):
      ```bash
      curl -H 'Host: toolbox-njtransit-bus-api.vuongho.me' http://dokku.lan/health
      dokku logs toolbox-njtransit-bus-api | grep 'GTFS loaded'
      ```

## 5. Public route on the existing tunnel

No new tunnel and nothing opened on the router: add a route to the one the
HA add-on already runs, like grocy/affine/claude-rc.

- [ ] Networking → Tunnels → your tunnel → Routes → Add route → Published
      application: `toolbox-njtransit-bus-api.vuongho.me` → `http://dokku.lan:80`.
      Leave the HTTP Host header alone: Dokku's nginx needs the public
      hostname to pick the app, and cloudflared passes it through by default.
- [ ] **No Access app on this one.** The API has to stay public: the phone
      away from home, the watch, and friends from the QR code all call it
      without a login. It only serves bus times and has no login of its own
      to break into; the NJ Transit login stays on the server.
- [ ] Check from anywhere (phone on mobile data):
      `curl https://toolbox-njtransit-bus-api.vuongho.me/health` →
      `{"ok":true,...}`.

## 6. Deploy access for GitHub Actions

GitHub's runners deploy over SSH through the same tunnel, behind Access with
a service token. Create the Access app **before** the route (your Nov 18
gotcha: otherwise SSH is open to the internet while you finish).

- [ ] Zero Trust → Access controls → Service credentials: create a **service
      token** named `github-actions-dokku`. Copy its Client ID and Client
      Secret now (the secret is shown once).
- [ ] Zero Trust → Access controls → Applications: add a **self-hosted** app
      for `ssh-dokku.vuongho.me` with one policy: action **Service Auth**,
      include **Service Token = github-actions-dokku**. No westnewyork Network
      bypass and no email policy.
- [ ] Then the route: Published application `ssh-dokku.vuongho.me` →
      `ssh://dokku.lan:22`.
- [ ] A deploy-only SSH key, kept out of your laptop's keys:
      ```bash
      ssh-keygen -t ed25519 -N '' -C github-actions -f gha-dokku
      cat gha-dokku.pub | ssh dokku@dokku.lan ssh-keys:add github-actions
      ```
- [ ] Repo → Settings → Secrets and variables → Actions, add:
      - `DOKKU_SSH_KEY`: contents of `gha-dokku` (the private key), then delete the local file
      - `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET`: from the service token
- [ ] Check it the way CI will (needs `cloudflared` installed where you run it):
      ```bash
      ssh -i gha-dokku \
        -o ProxyCommand="cloudflared access ssh --hostname %h --service-token-id <id> --service-token-secret <secret>" \
        dokku@ssh-dokku.vuongho.me apps:list
      ```
      It should list `toolbox-njtransit-bus-api`.

## 7. Gatus and the homelab notes

- [ ] Add to `westnewyork/monitoring/gatus/config.yaml` in the homelab repo,
      then `gatus-update` on the Proxmox host:
      ```yaml
        - name: Dokku (NJ Transit bus API)
          group: Apps
          # Dokku's nginx picks the app by hostname
          url: http://192.168.0.22/health
          <<: *defaults
          headers:
            Host: toolbox-njtransit-bus-api.vuongho.me
          conditions:
            - "[STATUS] == 200"

        - name: NJ Transit bus API (public)
          group: Remote access
          # public with no Access app, so a 200 proves the tunnel reaches Dokku from outside too
          url: https://toolbox-njtransit-bus-api.vuongho.me/health
          <<: *defaults
          conditions:
            - "[STATUS] == 200"
            - "[CERTIFICATE_EXPIRATION] > 168h"
      ```
      The public one is also a cleaner tunnel check than going through
      Actual, since no Access app sits in front of it.
- [ ] Add Dokku to `westnewyork/docs/setup.md` (Services Running on Proxmox,
      `.lan` domains, Cloudflare public hostnames) and the diagram.

## 8. Then tell Claude

Once part 6's check works, the repo side is ready to do:

- `app.json` in `apps/njtransit-bus/api/` with a `/health` startup check, so a
  deploy waits for the timetable to load before switching traffic.
- `deploy.yml`: push the API to Dokku over the tunnel when
  `apps/njtransit-bus/api` changed, and build the web app and the watch app
  with `https://toolbox-njtransit-bus-api.vuongho.me` as their API address.
- njtransit-bus's own ADR for the move, and its docs.
- Cloud Run's `toolbox-njtransit-bus-api` stays up as a fallback for a few
  weeks, then gets deleted.

## Later: everyday commands

```bash
dokku apps:list
dokku logs toolbox-njtransit-bus-api -t             # follow logs
dokku ps:restart toolbox-njtransit-bus-api
dokku config:show toolbox-njtransit-bus-api
dokku ps:report toolbox-njtransit-bus-api
# upgrade Dokku: read the release notes first, then
sudo apt update && sudo apt install dokku
```
