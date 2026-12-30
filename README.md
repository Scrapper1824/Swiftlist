# Swiftlist 🦊

A clean, modern, pink and fox-themed wishlist app you host yourself. Sign in, create lists,
paste product links to auto-fill the price and picture, add notes to every item, and share
lists with family who see new items appear live and can secretly claim gifts.

Built with **Node.js** (Express + SQLite) and a React web app. No outside services needed.

<p align="center">
  <img src="docs/screenshots/list.png" alt="A Swiftlist wishlist" width="720">
</p>

| Sign in | Dark mode | Family view on a phone |
|---|---|---|
| <img src="docs/screenshots/login.png" width="300"> | <img src="docs/screenshots/list-dark.png" width="300"> | <img src="docs/screenshots/shared-phone.png" width="160"> |

## Features

- **Paste a link, get a card**: title, price, picture and store are filled in automatically.
- **Import an Amazon wish list**: paste a public list link, pick the items you want, and they become normal Swiftlist items (one-time copy, no sync). If Amazon blocks the request, upload the saved list page instead.
- **Notes, priority and quantity** on every item; sort, filter and drag to reorder.
- **Share links** for family (can claim) or view only; turn them off anytime.
- **Live updates**: new items appear on family's screens instantly, and you can see who's viewing.
- **Secret gift claiming**: family marks what they're buying; you never see it.
- **Price-drop badge** when a refetch finds a lower price.
- **Invite only**: the admin sends one-time invite links, or opens sign-ups to everyone.
- **Privacy policy, terms and copyright pages**, plus data download and account deletion for everyone.
- Light and dark mode, phone-friendly layouts, smooth animations.

## Run it

You need **Node.js 22.12 or newer** (24 LTS recommended). Clone the repo (recommended, so one-click updates work) or
download the [latest release](https://github.com/Scrapper1824/Swiftlist/releases/latest).

```bash
git clone https://github.com/Scrapper1824/Swiftlist.git
cd Swiftlist
npm install
cp .env.example .env      # then edit PUBLIC_URL etc.
npm start                 # builds on first run, then http://localhost:3000
```

The first time you open it, Swiftlist asks you to **create the admin account**. Everyone who signs
up after that is a normal user.

Everything Swiftlist stores lives in `data/` (the SQLite database and cached product images).
Back up that folder to back up everything.

### On Ubuntu Server (or another Linux server)

```bash
git clone https://github.com/Scrapper1824/Swiftlist.git ~/Swiftlist
sudo bash ~/Swiftlist/scripts/install-ubuntu.sh
```

That installs Node.js, sets Swiftlist up in `/opt/swiftlist` as a systemd service that starts on
boot, with one-click updates from GitHub. No GitHub login or key is needed. See
[docs/UBUNTU.md](docs/UBUNTU.md) for the firewall, HTTPS, moving data from Windows and backups.

### Updating

Open **Admin** from your account menu (a dot on your avatar means an update is ready) and press
**Update Swiftlist**. It pulls the newest version from GitHub, reinstalls, rebuilds and restarts
by itself, and the page reloads when it's back. If anything fails, it goes back to the version
you had. One-click updates need Swiftlist started with `npm start` from a `git clone`.
The update log is in `data/update.log`.

You can always update by hand too: stop it, run `git pull`, then `npm start` again.

### With Docker

```bash
docker compose up -d --build
```

Data is kept in `./data` next to the compose file. In Docker, update with
`git pull && docker compose up -d --build` (the in-app updater is for `npm start` installs).

### Develop

```bash
npm run dev        # API on :3000 and the web app with hot reload on :5173
npm test           # scraper and security tests
npm run typecheck
```

## Settings (`.env`)

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `3000` | Port the server listens on |
| `HOST` | empty | Address to listen on. Empty means all network interfaces; use `127.0.0.1` behind a reverse proxy on the same machine |
| `PUBLIC_URL` | `http://localhost:3000` | Address family uses; goes into share links and reset emails |
| `DATA_DIR` | `./data` | Where the database and images are stored |
| `TRUST_PROXY` | `0` | Set to `1` behind nginx, Caddy, Cloudflare Tunnel, etc. (only together with `HOST=127.0.0.1`) |
| `SWIFTLIST_SIGNUPS` | `invite` | New accounts need an invite. `open` starts with sign-ups open to anyone. The admin page can change it. |
| `LIMIT_*` | see [docs/PUBLIC.md](docs/PUBLIC.md) | Per-account limits for a public Swiftlist |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | empty | Optional, for password-reset emails. Without them, reset links are printed in the server log. |

## Sharing with family outside your home

Put Swiftlist behind HTTPS with any reverse proxy or tunnel, set `PUBLIC_URL` to that address
and `TRUST_PROXY=1`. Example with Caddy:

```
wishes.example.com {
  reverse_proxy localhost:3000
}
```

Live updates use Server-Sent Events, which work through Caddy and nginx out of the box
(Swiftlist sends `X-Accel-Buffering: no` for nginx).

Letting anyone sign up? Read [docs/PUBLIC.md](docs/PUBLIC.md) first.

## Docs

- [docs/UBUNTU.md](docs/UBUNTU.md): running on Ubuntu Server with systemd, ufw and HTTPS
- [docs/PUBLIC.md](docs/PUBLIC.md): opening Swiftlist to the public: HTTPS, sign-ups, limits and abuse protection
- [docs/PLAN.md](docs/PLAN.md): the design, data model and roadmap
