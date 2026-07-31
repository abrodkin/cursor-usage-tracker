# Deployment Guide

Rootless Podman Compose deployment.

## Prerequisites

```bash
pip3 install --user podman-compose
podman ps            # must work without sudo
loginctl enable-linger $USER   # optional: keep services running after logout
```

Resource limits in `docker-compose.yml` (`deploy.resources`) require
Podman ≥ 4.x with cgroups v2 — check with `podman info | grep cgroupVersion`.

## 1. Configure `.env`

Copy `.env.example` to `.env` and set at minimum:

```bash
CURSOR_ADMIN_API_KEY=...          # from Cursor team settings
DASHBOARD_URL=http://localhost:3000     # or your public URL
CRON_SECRET=$(openssl rand -hex 32)     # secures POST /api/cron
```

If your network has a TLS-inspecting proxy, see the CA cert comments in
`docker-compose.yml` and the Troubleshooting section below.

## 2. Build and start the service

```bash
podman compose build
```

Install the systemd user unit (templated with your install path):

```bash
sed "s|@INSTALL_DIR@|$(pwd)|" deploy/cursor-usage-tracker.service \
  > ~/.config/systemd/user/cursor-usage-tracker.service
systemctl --user daemon-reload
systemctl --user enable --now cursor-usage-tracker.service
```

Verify it's up:

```bash
systemctl --user status cursor-usage-tracker.service
curl -s http://localhost:3000/ -o /dev/null -w '%{http_code}\n'   # expect 200
```

## 3. Automate data collection (cron)

Install the companion oneshot + timer units so `/api/cron` (collect → detect
→ alert) runs automatically instead of curling it by hand:

```bash
sed "s|@INSTALL_DIR@|$(pwd)|" deploy/cursor-usage-tracker-cron.service \
  > ~/.config/systemd/user/cursor-usage-tracker-cron.service
sed "s|@INSTALL_DIR@|$(pwd)|" deploy/cursor-usage-tracker-cron.timer \
  > ~/.config/systemd/user/cursor-usage-tracker-cron.timer
systemctl --user daemon-reload
systemctl --user enable --now cursor-usage-tracker-cron.timer
```

Only the `.timer` needs `enable --now` — it triggers the `.service` on
schedule automatically; the `.service` itself is a oneshot and isn't meant
to run at boot on its own.

```bash
systemctl --user list-timers cursor-usage-tracker-cron.timer   # next run
cat data/cron-last-run.json                                    # last result
journalctl --user -u cursor-usage-tracker-cron.service -f      # live logs
```

## 4. Verify end-to-end

Trigger a collection run immediately instead of waiting for the timer:

```bash
systemctl --user start cursor-usage-tracker-cron.service
cat data/cron-last-run.json | jq .collection
```

(equivalent to `curl -s -X POST http://localhost:3000/api/cron -H "x-cron-secret: $(grep '^CRON_SECRET=' .env | cut -d= -f2)" | jq .collection"` if you'd rather call the endpoint directly)

Expect all counts > 0 and an empty `errors` array, e.g.:

```json
{
  "members": 425,
  "dailyUsage": 3400,
  "spending": 425,
  "dailySpend": 4813,
  "groups": 1,
  "usageEvents": 233,
  "analytics": 5776,
  "errors": []
}
```

Then open the dashboard (`http://localhost:3000`) and confirm the Spend
column shows real values.

## Troubleshooting

### `SSL certificate problem: unable to get local issuer certificate`

Your network runs a TLS-inspecting proxy that re-signs outbound HTTPS with
an internal CA your container doesn't trust. Confirm by running this on the
**host**:

```bash
openssl s_client -connect api.cursor.com:443 -servername api.cursor.com \
  2>/dev/null | openssl x509 -noout -issuer -subject -dates
```

If `issuer` shows your org's proxy CA rather than a public CA (Let's
Encrypt, DigiCert, etc.), mount that CA cert into the container and point
`NODE_EXTRA_CA_CERTS` at it.

### `fetch failed` / `ConnectTimeoutError` from inside the container, but `curl` from the host works fine

Rootless Podman's default network namespace isn't routed through the same
tunnel/interface a security client on the host uses, so the container can't
reach the internet even though the host can. Fix: set `network_mode: host`
in `docker-compose.yml` so the container shares the host's network path.

### Editing source files has no effect on the running app

The Next.js standalone build compiles code at `podman compose build` time,
not at container start. Rebuild and restart the service after any source
change:

```bash
systemctl --user stop cursor-usage-tracker.service
podman compose build --no-cache tracker
systemctl --user start cursor-usage-tracker.service
```
