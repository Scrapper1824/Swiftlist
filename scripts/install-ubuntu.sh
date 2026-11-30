#!/usr/bin/env bash
# Swiftlist installer for Ubuntu Server (made for 26.04 LTS, also works on 24.04 and 22.04).
#
#   sudo bash scripts/install-ubuntu.sh
#
# What it does (safe to run again; it never touches your data or an existing .env):
#   1. Installs git, build tools (for better-sqlite3) and Node.js 22.12+ if needed.
#   2. Creates a "swiftlist" system user that runs the app.
#   3. Clones Swiftlist (public, over HTTPS, no GitHub login or key needed) into /opt/swiftlist.
#      If you point REPO_URL at a private SSH remote instead, it makes a read-only deploy key
#      and shows you where to add it on GitHub.
#   4. Writes /opt/swiftlist/.env, builds the app, and installs a systemd service that
#      starts on boot, restarts on crashes and handles one-click updates.
#   5. Opens the port in ufw if ufw is on.
#
# Settings (put them before the command, e.g. `sudo PORT=8080 bash scripts/install-ubuntu.sh`):
#   REPO_URL    git URL to clone (default: https://github.com/Scrapper1824/Swiftlist.git)
#   BRANCH      branch to install (default: main)
#   APP_DIR     install folder (default: /opt/swiftlist)
#   SVC_USER    user that runs Swiftlist (default: swiftlist)
#   PORT        port to listen on (default: 3000)
#   HOST        address to listen on (default: empty = all interfaces; 127.0.0.1 behind a proxy)
#   PUBLIC_URL  address family will use (default: http://<this server's IP>:<PORT>)
set -euo pipefail
umask 022

REPO_URL="${REPO_URL:-https://github.com/Scrapper1824/Swiftlist.git}"
APP_DIR="${APP_DIR:-/opt/swiftlist}"
SVC_USER="${SVC_USER:-swiftlist}"
SVC_HOME="/var/lib/${SVC_USER}"
PORT="${PORT:-3000}"
HOST="${HOST:-}"
SERVICE=/etc/systemd/system/swiftlist.service
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC_DIR="$(dirname "$SCRIPT_DIR")"
GITHUB_HOST_KEY="github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl"

pink=$'\e[38;5;205m'; orange=$'\e[38;5;208m'; bold=$'\e[1m'; dim=$'\e[2m'; reset=$'\e[0m'
step() { printf '\n%s🦊 %s%s\n' "$pink$bold" "$*" "$reset"; }
note() { printf '   %s\n' "$*"; }
warn() { printf '%s   ! %s%s\n' "$orange" "$*" "$reset"; }
die() { printf '\n%s✖ %s%s\n' "$orange$bold" "$*" "$reset" >&2; exit 1; }
# Run a command as the service user, from a folder it can read (not root's home).
as_user() { (cd "${IN_DIR:-$SVC_HOME}" && runuser -u "$SVC_USER" -- env HOME="$SVC_HOME" PATH="$PATH" "$@"); }
interactive() { [ -t 0 ] || [ -r /dev/tty ] && [ -z "${NONINTERACTIVE:-}" ]; }

[ "$(id -u)" -eq 0 ] || die "Run this with sudo: sudo bash $0"
command -v systemctl >/dev/null || die "This installer needs systemd (Ubuntu Server has it)."
if [ -r /etc/os-release ]; then
  . /etc/os-release
  [ "${ID:-}" = "ubuntu" ] || warn "This is made for Ubuntu; you're on ${PRETTY_NAME:-an unknown system}. Trying anyway."
fi

# Branch: main (the release branch) unless BRANCH is set, e.g. to test a pull request.
BRANCH="${BRANCH:-main}"

# ---------------------------------------------------------------------------------------------
step "Installing system packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ca-certificates curl git openssh-client build-essential python3 >/dev/null
note "git, build tools and curl are ready."

# Swiftlist needs Node.js 22.12 or newer (older 20.x and 22.x releases are out of security support).
node_ok() { node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 12) ? 0 : 1)' 2>/dev/null; }
if node_ok; then
  note "Node.js $(node -v) is already installed."
else
  # Ubuntu 26.04 ships a new enough Node.js. Older Ubuntus get NodeSource's Node.js 24 LTS.
  candidate="$(apt-cache policy nodejs 2>/dev/null | awk '/Candidate:/ {print $2}' | sed -E 's/^[0-9]+://; s/[^0-9].*//')"
  if [ -n "$candidate" ] && [ "$candidate" -ge 22 ] 2>/dev/null; then
    note "Installing Node.js $candidate from Ubuntu…"
    apt-get install -y -qq nodejs npm >/dev/null
  fi
  if ! node_ok; then
    note "Ubuntu's Node.js is too old; installing Node.js 24 LTS from NodeSource…"
    curl -fsSL https://deb.nodesource.com/setup_24.x | bash - >/dev/null
    apt-get install -y -qq nodejs >/dev/null
  fi
  node_ok || die "Couldn't install Node.js 22.12 or newer (found $(node -v 2>/dev/null || echo none))."
  note "Node.js $(node -v) installed."
fi
command -v npm >/dev/null || apt-get install -y -qq npm >/dev/null
NODE_BIN="$(command -v node)"

# ---------------------------------------------------------------------------------------------
step "Setting up the ${SVC_USER} user"
if id "$SVC_USER" >/dev/null 2>&1; then
  note "User ${SVC_USER} already exists."
else
  useradd --system --user-group --home-dir "$SVC_HOME" --create-home --shell /usr/sbin/nologin "$SVC_USER"
  note "Created system user ${SVC_USER} (home ${SVC_HOME})."
fi
mkdir -p "$SVC_HOME"
chown "$SVC_USER:$SVC_USER" "$SVC_HOME"
chmod 750 "$SVC_HOME"

# ---------------------------------------------------------------------------------------------
step "Getting the code"
if [[ "$REPO_URL" =~ ^(git@|ssh://) ]]; then
  ssh_dir="$SVC_HOME/.ssh"
  install -d -m 700 -o "$SVC_USER" -g "$SVC_USER" "$ssh_dir"
  if [ ! -f "$ssh_dir/id_ed25519" ]; then
    as_user ssh-keygen -q -t ed25519 -N "" -C "swiftlist@$(hostname)" -f "$ssh_dir/id_ed25519"
  fi
  if [[ "$REPO_URL" == *github.com* ]] && ! grep -qs "^github.com ssh-ed25519" "$ssh_dir/known_hosts"; then
    echo "$GITHUB_HOST_KEY" >>"$ssh_dir/known_hosts"
    chown "$SVC_USER:$SVC_USER" "$ssh_dir/known_hosts"
    chmod 644 "$ssh_dir/known_hosts"
  fi
fi

can_reach() { as_user git ls-remote --heads "$REPO_URL" >/dev/null 2>&1; }

fresh=0
if [ -d "$APP_DIR/.git" ]; then
  note "Swiftlist is already in ${APP_DIR}; keeping it as it is."
else
  until can_reach; do
    if [[ "$REPO_URL" =~ ^(git@|ssh://) ]]; then
      printf '\n   The Swiftlist repo is private, so this server needs a read-only deploy key.\n'
      printf '   1. Open %shttps://github.com/Scrapper1824/Swiftlist/settings/keys/new%s\n' "$bold" "$reset"
      printf '   2. Title: %s   (leave "Allow write access" unticked)\n' "swiftlist@$(hostname)"
      printf '   3. Paste this key and press "Add key":\n\n   %s%s%s\n\n' "$pink" "$(cat "$SVC_HOME/.ssh/id_ed25519.pub")" "$reset"
    else
      printf '\n   Couldn'"'"'t read %s as user %s.\n' "$REPO_URL" "$SVC_USER"
      as_user git ls-remote --heads "$REPO_URL" 2>&1 | tail -3 | sed 's/^/   /' || true
      die "Check REPO_URL and that the repo can be read without a password, then run this again."
    fi
    if interactive; then
      read -r -p "   Press Enter once that's done (or Ctrl+C to stop)… " _ </dev/tty
    else
      die "Add the key above, then run this installer again."
    fi
  done
  note "GitHub access works."
  if [ -e "$APP_DIR" ] && [ -n "$(ls -A "$APP_DIR" 2>/dev/null)" ]; then
    die "${APP_DIR} exists and isn't empty. Move it away or set APP_DIR to another folder."
  fi
  install -d -o "$SVC_USER" -g "$SVC_USER" "$APP_DIR"
  as_user git clone --quiet --branch "$BRANCH" "$REPO_URL" "$APP_DIR" \
    || die "Couldn't clone branch ${BRANCH}. Set BRANCH=main (or another branch) and try again."
  note "Cloned ${BRANCH} into ${APP_DIR}."
  fresh=1
fi
chown -R "$SVC_USER:$SVC_USER" "$APP_DIR"

# ---------------------------------------------------------------------------------------------
step "Writing settings"
env_file="$APP_DIR/.env"
if [ -f "$env_file" ]; then
  note "Keeping your existing ${env_file}."
else
  ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
  public_url="${PUBLIC_URL:-http://${ip:-localhost}:${PORT}}"
  cp "$APP_DIR/.env.example" "$env_file"
  set_env() {
    if grep -q "^$1=" "$env_file"; then sed -i "s|^$1=.*|$1=$2|" "$env_file"; else echo "$1=$2" >>"$env_file"; fi
  }
  set_env PORT "$PORT"
  set_env HOST "$HOST"
  set_env PUBLIC_URL "$public_url"
  note "Created ${env_file} with PUBLIC_URL=${public_url}"
fi
chown "$SVC_USER:$SVC_USER" "$env_file"
chmod 640 "$env_file"
# Read back what the service will really use.
PORT="$(sed -n 's/^PORT=//p' "$env_file" | tail -1)"; PORT="${PORT:-3000}"
PUBLIC_URL="$(sed -n 's/^PUBLIC_URL=//p' "$env_file" | tail -1)"

# ---------------------------------------------------------------------------------------------
step "Building Swiftlist (this takes a minute or two the first time)"
was_running=0
if systemctl is-active --quiet swiftlist; then was_running=1; fi
if ! IN_DIR="$APP_DIR" as_user "$NODE_BIN" scripts/run.mjs --build-only; then
  warn "Last lines of ${APP_DIR}/data/update.log:"
  tail -n 25 "$APP_DIR/data/update.log" 2>/dev/null | sed 's/^/     /' || true
  die "The build failed. Fix the error above and run the installer again."
fi
chmod 750 "$APP_DIR/data"

# ---------------------------------------------------------------------------------------------
step "Setting up the hidden browser (for stores that turn away plain requests)"
if [ "${SKIP_BROWSER:-0}" = "1" ]; then
  note "Skipped (SKIP_BROWSER=1). Run sudo bash scripts/install-browser.sh later to add it."
elif APP_DIR="$APP_DIR" SVC_USER="$SVC_USER" NO_RESTART=1 bash "$APP_DIR/scripts/install-browser.sh" >/dev/null 2>&1; then
  note "Chromium is ready."
else
  warn "Couldn't set up Chromium. Swiftlist works without it; run sudo bash ${APP_DIR}/scripts/install-browser.sh to try again."
fi

# ---------------------------------------------------------------------------------------------
step "Installing the systemd service"
sed -e "s|@USER@|${SVC_USER}|g" -e "s|@APP_DIR@|${APP_DIR}|g" -e "s|@HOME@|${SVC_HOME}|g" \
    -e "s|@NODE@|${NODE_BIN}|g" -e "s|@NODE_DIR@|$(dirname "$NODE_BIN")|g" \
    "$APP_DIR/deploy/swiftlist.service" >"$SERVICE"
systemctl daemon-reload
systemctl enable --quiet swiftlist
if [ "$was_running" = 1 ]; then systemctl restart swiftlist; else systemctl start swiftlist; fi
note "swiftlist.service is enabled and starts on boot."

printf '   Waiting for Swiftlist to answer'
ok=0
for _ in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then ok=1; break; fi
  printf '.'; sleep 1
done
echo
if [ "$ok" = 1 ]; then
  note "It's up."
else
  warn "Swiftlist didn't answer on port ${PORT} yet. Recent logs:"
  journalctl -u swiftlist -n 30 --no-pager | sed 's/^/     /' || true
fi

# ---------------------------------------------------------------------------------------------
step "Firewall"
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q "Status: active"; then
  ufw allow "${PORT}/tcp" comment "Swiftlist" >/dev/null
  note "ufw is on; opened port ${PORT}/tcp."
else
  note "ufw is off, so nothing to open. To turn it on safely (keep SSH open first!):"
  note "  sudo ufw allow OpenSSH && sudo ufw allow ${PORT}/tcp && sudo ufw enable"
fi

# ---------------------------------------------------------------------------------------------
if [ "$fresh" = 1 ]; then next="Open ${bold}${PUBLIC_URL}${reset} and create the admin account."
else next="Swiftlist is running at ${bold}${PUBLIC_URL}${reset}"; fi
cat <<EOF

${pink}${bold}🦊 Swiftlist is installed!${reset}

   ${next}

   ${dim}Status${reset}     sudo systemctl status swiftlist
   ${dim}Logs${reset}       sudo journalctl -u swiftlist -f
   ${dim}Restart${reset}    sudo systemctl restart swiftlist
   ${dim}Settings${reset}   sudo nano ${env_file}   (then restart)
   ${dim}Data${reset}       ${APP_DIR}/data   (back this folder up)
   ${dim}Updates${reset}    Admin → Update Swiftlist, in the app

   For HTTPS and a real domain, see docs/UBUNTU.md.
EOF
