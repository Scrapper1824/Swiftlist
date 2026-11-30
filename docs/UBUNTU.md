# Running Swiftlist on Ubuntu Server

This guide is for a headless **Ubuntu Server 26.04 LTS** machine (24.04 and 22.04 work too).
One script installs everything, and Swiftlist then runs as a background service that starts
on boot, restarts itself if it crashes, and updates with the button in the Admin page.

## 1. Install

Log in to the server over SSH and run:

```bash
git clone https://github.com/Scrapper1824/Swiftlist.git ~/Swiftlist
cd ~/Swiftlist
sudo bash scripts/install-ubuntu.sh
```

The repo is public, so no GitHub login, token or key is needed.

The installer:

1. Installs git, build tools (for the SQLite driver) and **Node.js 22.12 or newer** from Ubuntu
   (or Node.js 24 LTS from NodeSource on older Ubuntus).
2. Creates a `swiftlist` system user. Swiftlist never runs as root.
3. Clones the `main` branch of Swiftlist into `/opt/swiftlist` over HTTPS, writes
   `/opt/swiftlist/.env`, and builds it.
4. Sets up a hidden Chromium that Swiftlist uses for stores that turn away plain requests
   (about 150 MB; skip it with `SKIP_BROWSER=1`).
5. Installs and starts the `swiftlist` systemd service.
6. Opens the port in ufw if ufw is turned on.

When it finishes it prints the address, for example `http://192.168.1.50:3000`. Open it from any
device on your network and create the admin account.

Running the installer again is safe: it keeps your code, `.env` and data, and just refreshes the
service.

### Installer options

Put these in front of the command, for example `sudo PORT=8080 bash scripts/install-ubuntu.sh`.

| Option | Default | What it does |
|---|---|---|
| `BRANCH` | `main` | Which branch to install and follow for updates |
| `PORT` | `3000` | Port Swiftlist listens on |
| `HOST` | empty (all network interfaces) | Use `127.0.0.1` when a reverse proxy runs on the same server |
| `PUBLIC_URL` | `http://<server IP>:<PORT>` | Address that goes into share links |
| `APP_DIR` | `/opt/swiftlist` | Where Swiftlist is installed |
| `SKIP_BROWSER` | `0` | `1` skips the hidden Chromium used for stores that block plain requests |
| `REPO_URL` | `https://github.com/Scrapper1824/Swiftlist.git` | Where to clone from. An SSH URL (`git@github.com:…`) makes the installer set up a read-only deploy key, for a private fork. |

## 2. Everyday commands

```bash
sudo systemctl status swiftlist      # is it running?
sudo journalctl -u swiftlist -f      # live logs (Ctrl+C to stop watching)
sudo systemctl restart swiftlist     # restart, e.g. after editing .env
sudo nano /opt/swiftlist/.env        # change settings
```

Update logs are also written to `/opt/swiftlist/data/update.log`.

## 3. Updating

Open **Admin** in Swiftlist and press **Update Swiftlist**. The service pulls the new version,
reinstalls, rebuilds and restarts inside systemd, and goes back to the old version if anything
fails.

To update by hand instead:

```bash
sudo -u swiftlist git -C /opt/swiftlist pull
sudo systemctl restart swiftlist     # it notices the new code and rebuilds before starting
```

Run git as the `swiftlist` user (as above). Running it as yourself or as root makes git refuse
with "dubious ownership", or leaves files the service can't change.

## 4. Firewall (ufw)

Ubuntu Server ships with ufw turned off. To turn it on, **allow SSH first** so you don't lock
yourself out:

```bash
sudo ufw allow OpenSSH
sudo ufw allow 3000/tcp              # Swiftlist (skip this if you use a reverse proxy, below)
sudo ufw enable
sudo ufw status
```

## 5. HTTPS and a real domain (for family outside your home)

Inside your home network `http://<server IP>:3000` is enough. To share with family elsewhere,
put Swiftlist behind HTTPS. Caddy is the simplest: it gets and renews certificates by itself,
and live updates work through it with no extra settings.

You need a domain (or a free subdomain from a dynamic DNS service) pointing at your home's
public IP, and ports **80 and 443** forwarded from your router to the server.

```bash
sudo apt install -y caddy
sudo nano /etc/caddy/Caddyfile
```

Replace the file's contents with:

```
wishes.example.com {
  reverse_proxy 127.0.0.1:3000
}
```

Then point Swiftlist at the new address and keep port 3000 private:

```bash
sudo nano /opt/swiftlist/.env
#   PUBLIC_URL=https://wishes.example.com
#   TRUST_PROXY=1
#   HOST=127.0.0.1
sudo systemctl restart swiftlist caddy
sudo ufw allow 80,443/tcp
sudo ufw delete allow 3000/tcp
```

<details>
<summary>Using nginx instead</summary>

```nginx
server {
  server_name wishes.example.com;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_http_version 1.1;
    proxy_read_timeout 1h;            # keeps live updates connected
  }
}
```

Then get a certificate with `sudo apt install certbot python3-certbot-nginx && sudo certbot --nginx`.
Swiftlist already sends `X-Accel-Buffering: no`, so nginx doesn't hold back live updates.
</details>

**No port forwarding?** A Cloudflare Tunnel (`cloudflared`) also works: point it at
`http://127.0.0.1:3000` and use the same `.env` settings as above.

## 6. Moving your data from Windows

Everything lives in the `data` folder (database and product images). To bring over the lists
you already made on your Windows PC:

```bash
# On the server
sudo systemctl stop swiftlist

# On Windows (PowerShell), from C:\Users\<you>\Downloads\Projects\Swiftlist
scp -r data <you>@<server IP>:~/swiftlist-data

# Back on the server
sudo rm -rf /opt/swiftlist/data
sudo mv ~/swiftlist-data /opt/swiftlist/data
sudo chown -R swiftlist:swiftlist /opt/swiftlist/data
sudo systemctl start swiftlist
```

Stop Swiftlist on Windows before copying, so the database isn't mid-write.

## 7. Backups

```bash
sudo systemctl stop swiftlist
sudo tar czf ~/swiftlist-backup-$(date +%F).tar.gz -C /opt/swiftlist data .env
sudo systemctl start swiftlist
```

## Troubleshooting

- **Some store links only get a name, no price or picture.** That store turns away plain
  requests. Admin → **Store reader** says whether the hidden browser is set up. Installed before
  it existed? Run this once, then press **try again** on those items:
  ```bash
  cd /opt/swiftlist && sudo bash scripts/install-browser.sh
  ```
  Some stores block hidden browsers too; for those, add the details by hand.

- **Installed earlier from the private repo with a deploy key?** That keeps working. To switch to
  the public HTTPS address (and delete the deploy key on GitHub afterwards):
  ```bash
  sudo -u swiftlist git -C /opt/swiftlist remote set-url origin https://github.com/Scrapper1824/Swiftlist.git
  ```
  Copies installed from the old `build/swiftlist-app` branch move onto `main` by themselves at the
  next update.
- **Using a deploy key (SSH `REPO_URL`) and the installer can't reach GitHub after you added it.** Some networks block SSH on
  port 22. Tell the `swiftlist` user to use GitHub's port 443 instead, then run the installer again:
  ```bash
  printf 'Host github.com\n  Hostname ssh.github.com\n  Port 443\n' | sudo -u swiftlist tee /var/lib/swiftlist/.ssh/config
  echo '[ssh.github.com]:443 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' | sudo -u swiftlist tee -a /var/lib/swiftlist/.ssh/known_hosts
  ```
- **Other devices can't open it.** Check `sudo ufw status` (port 3000 must be allowed) and that
  `HOST` in `.env` is empty, not `127.0.0.1`.
- **"Port 3000 is already in use"** in the logs. Set `PORT=` to another number in `.env`, restart,
  and allow the new port in ufw.
- **Moved `DATA_DIR` somewhere else.** The service may only write inside `/opt/swiftlist` and
  `/var/lib/swiftlist`. Add the new folder to `ReadWritePaths=` with
  `sudo systemctl edit swiftlist`, then restart.
- **Stopped after crashing.** If the server crashes 5 times in a minute the launcher gives up and
  systemd starts it again 5 seconds later. `sudo journalctl -u swiftlist -n 100` shows why.

## Uninstall

```bash
sudo systemctl disable --now swiftlist
sudo rm /etc/systemd/system/swiftlist.service && sudo systemctl daemon-reload
sudo rm -rf /opt/swiftlist /var/lib/swiftlist   # deletes your data too; back it up first
sudo userdel swiftlist
```
