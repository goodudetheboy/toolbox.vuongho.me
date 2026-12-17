# Homelab Dokku setup checklist

How to set up the Dokku VM on the Proxmox box that runs always-on backends
([ADR 0009](adr/0009-homelab-dokku-for-always-on-backends.md)). The first
app is njtransit-bus's API. Every step is a command you run yourself. The
repo side (health check file, CI deploy step, new API address) is a separate
change in this repo, done once part 6 works.

Versions are as of 2026-12-17: Dokku **v0.38.34**. These commands are written
from Dokku's documentation and haven't been run yet. If one disagrees with
[dokku.com/docs](https://dokku.com/docs/), trust the docs and fix this file.

Names used below:

| Thing | Name |
|---|---|
| VM | `dokku` (Debian 12) |
| Dokku app | `toolbox-njtransit-bus-api` |
| App's public address | `toolbox-njtransit-bus-api.vuongho.me` |
| SSH for deploys | `ssh-dokku.vuongho.me` |
| Cloudflare Tunnel | `homelab-dokku` |

## 1. VM on Proxmox

- [ ] Create a VM from the Debian 12 netinst ISO (or the cloud image):
      **2 vCPU, 4 GB RAM, 40 GB disk**, VirtIO NIC on your LAN bridge.
      A VM, not an LXC: Docker inside an LXC needs nesting and
      keyctl and breaks in odd ways.
      4 GB because a deploy briefly runs the old and new bus API side by
      side (~600 MB each).
- [ ] Options → **Start at boot: yes**. Enable the QEMU guest agent.
- [ ] Install: SSH server and standard system utilities only, no desktop.
- [ ] Give it a fixed LAN address (a DHCP reservation on the router is
      enough).
- [ ] On the VM:
      ```bash
      sudo apt update && sudo apt full-upgrade -y
      sudo apt install -y qemu-guest-agent unattended-upgrades curl
      sudo dpkg-reconfigure -plow unattended-upgrades   # answer Yes
      ```
- [ ] Datacenter → Backup: add a weekly backup job for this VM.

## 2. Dokku

- [ ] Install, pinned to the version this file was written against:
      ```bash
      wget -NP . https://dokku.com/install/v0.38.34/bootstrap.sh
      sudo DOKKU_TAG=v0.38.34 bash bootstrap.sh
      ```
- [ ] Add your laptop's SSH key so you can run `dokku` commands remotely:
      ```bash
      # on the laptop
      cat ~/.ssh/id_ed25519.pub | ssh <you>@<vm-ip> sudo dokku ssh-keys:add laptop
      ```
- [ ] Check from the laptop: `ssh dokku@<vm-ip> version` prints
      `dokku version 0.38.34`.
      Optional: `alias dokku='ssh -t dokku@<vm-ip>'` so `dokku apps:list`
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

## 4. First deploy, by hand, from the laptop

This checks the app works on Dokku before Cloudflare or CI are involved.

- [ ] From your clone of this repo:
      ```bash
      git remote add dokku dokku@<vm-ip>:toolbox-njtransit-bus-api
      git push dokku main
      ```
      The Node buildpack picks up `engines.node: 22` from
      `apps/njtransit-bus/api/package.json` and starts it with `npm start`.
- [ ] Check it on the LAN (Dokku routes by hostname, so send that header):
      ```bash
      curl -H 'Host: toolbox-njtransit-bus-api.vuongho.me' http://<vm-ip>/health
      dokku logs toolbox-njtransit-bus-api | grep 'GTFS loaded'
      ```

## 5. Cloudflare Tunnel (public access, no ports opened)

- [ ] Install `cloudflared` on the VM from Cloudflare's apt repository (the
      steps are on Cloudflare's "Downloads" page for cloudflared).
- [ ] Create the tunnel:
      ```bash
      cloudflared tunnel login                  # pick vuongho.me in the browser
      cloudflared tunnel create homelab-dokku   # prints the tunnel's ID
      ```
- [ ] `sudo mkdir -p /etc/cloudflared` and write
      `/etc/cloudflared/config.yml`. Order matters: SSH first, then the
      wildcard, then the catch-all.
      ```yaml
      tunnel: <tunnel-id>
      credentials-file: /etc/cloudflared/<tunnel-id>.json
      ingress:
        - hostname: ssh-dokku.vuongho.me
          service: ssh://localhost:22
        - hostname: "*.vuongho.me"
          service: http://localhost:80
        - service: http_status:404
      ```
      Then move the credentials file: `sudo mv ~/.cloudflared/<tunnel-id>.json /etc/cloudflared/`.
- [ ] DNS records. One per app, plus the SSH one. A new app later only needs
      its own `route dns` line, not a config change:
      ```bash
      cloudflared tunnel route dns homelab-dokku toolbox-njtransit-bus-api.vuongho.me
      cloudflared tunnel route dns homelab-dokku ssh-dokku.vuongho.me
      ```
- [ ] Run it as a service: `sudo cloudflared service install && sudo systemctl enable --now cloudflared`.
- [ ] Make sure no Cloudflare Access app covers the API's hostname (for
      example a `*.vuongho.me` one left over from Claude RC). The API has to
      stay public: the phone, the watch and friends from the QR code call it
      without logging in.
- [ ] Check from anywhere: `curl https://toolbox-njtransit-bus-api.vuongho.me/health`.

## 6. Deploy access for GitHub Actions

- [ ] Cloudflare Zero Trust → Access → Service credentials: create a
      **service token** named `github-actions-dokku`. Copy its Client ID and
      Client Secret now (the secret is shown once).
- [ ] Access → Applications → add a **self-hosted** app for
      `ssh-dokku.vuongho.me` with one policy: action **Service Auth**,
      include **Service Token = github-actions-dokku**. No other policies, so
      nobody else gets in.
- [ ] A deploy-only SSH key, kept out of your laptop's keys:
      ```bash
      ssh-keygen -t ed25519 -N '' -C github-actions -f gha-dokku
      cat gha-dokku.pub | ssh dokku@<vm-ip> ssh-keys:add github-actions
      ```
- [ ] Repo → Settings → Secrets and variables → Actions, add:
      - `DOKKU_SSH_KEY`: contents of `gha-dokku` (the private key), then delete the local file
      - `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET`: from the service token
- [ ] Check it the way CI will, from the laptop:
      ```bash
      ssh -i gha-dokku \
        -o ProxyCommand="cloudflared access ssh --hostname %h --service-token-id <id> --service-token-secret <secret>" \
        dokku@ssh-dokku.vuongho.me apps:list
      ```
      It should list `toolbox-njtransit-bus-api`.

## 7. Then tell Claude

Once step 6's check works, the repo side is ready to do:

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
