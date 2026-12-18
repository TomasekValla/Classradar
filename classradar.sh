#!/usr/bin/env bash
# Classradar server helper:  bash classradar.sh <command>   (from the Classradar folder or with its full path)
# It only uses Docker on this server. Nothing is sent anywhere.
set -euo pipefail
ORIG_PWD=$PWD
cd "$(dirname "$0")"

C_RESET='\033[0m'; C_BOLD='\033[1m'; C_GREEN='\033[32m'; C_RED='\033[31m'; C_YELLOW='\033[33m'
say()  { printf "${C_BOLD}%s${C_RESET}\n" "$*"; }
ok()   { printf "${C_GREEN}OK${C_RESET}  %s\n" "$*"; }
warn() { printf "${C_YELLOW}!${C_RESET}   %s\n" "$*"; }
die()  { printf "${C_RED}Error:${C_RESET} %s\n" "$*" >&2; exit 1; }

compose() {
  if docker compose version >/dev/null 2>&1; then docker compose "$@"
  else die "Docker Compose v2 ('docker compose') is not installed. See INSTALLATION.md, step 1."; fi
}
need_docker() {
  command -v docker >/dev/null 2>&1 || die "Docker is not installed. See INSTALLATION.md, step 1."
  docker info >/dev/null 2>&1 || die "Cannot talk to Docker. Is it running, and is your user in the 'docker' group (or use sudo)?"
}
# Docker would turn a missing config.json into an empty folder and the app could not start.
need_config() {
  if [ -d config.json ]; then rmdir config.json 2>/dev/null || die "config.json is a folder. Remove it and run: bash classradar.sh install"; fi
  [ -f config.json ] || die "config.json is missing. Run first: bash classradar.sh install"
}
# Value of a key in .env, without quotes, a comment after it or a Windows line end.
env_val() {
  [ -f .env ] || return 0
  { grep -E "^[[:space:]]*$1=" .env || true; } | tail -1 | cut -d= -f2- \
    | sed -e 's/\r$//' -e 's/[[:space:]]#.*$//' -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}
port() { local p; p=$(env_val CLASSRADAR_PORT); echo "${p:-8080}"; }
bind_addr() { local b; b=$(env_val CLASSRADAR_BIND); echo "${b:-127.0.0.1}"; }
running() { [ -n "$(compose ps -q --status running classradar 2>/dev/null)" ]; }

# The check runs inside the container, so the server needs neither curl nor wget.
health() { compose exec -T classradar wget -qO- http://127.0.0.1:8080/api/health 2>/dev/null; }
wait_healthy() {
  local i answer
  for i in $(seq 1 40); do
    if answer=$(health) && [ -n "$answer" ]; then ok "Classradar is running: $answer (listening on $(bind_addr):$(port))"; return 0; fi
    sleep 1
  done
  warn "Classradar did not answer within 40 s. See why with: bash classradar.sh logs"
  return 1
}

NODE="node --disable-warning=ExperimentalWarning scripts/admin.js"
admin() { compose exec -T classradar $NODE "$@"; }
# The same tool in a one-off container: works while the app is stopped.
admin_offline() { compose run --rm --no-deps -T classradar $NODE "$@"; }

# The app runs as user 1000 inside the container. Its two folders belong to that user and to nobody else.
own_data() {
  mkdir -p data backups
  local d
  for d in data backups; do
    if [ -n "$(find "$d" ! -user 1000 -print -quit 2>/dev/null)" ]; then
      chown -R 1000:1000 "$d" 2>/dev/null || sudo chown -R 1000:1000 "$d" || warn "Could not give $d/ to user 1000. If the app cannot write, run: sudo chown -R 1000:1000 $d"
    fi
    chmod 700 "$d" 2>/dev/null || sudo chmod 700 "$d" 2>/dev/null || warn "Could not make $d/ private. Run: sudo chmod 700 $d"
  done
}

cmd_install() {
  need_docker
  say "Classradar installation"
  if [ ! -f .env ]; then cp .env.example .env; ok "Created .env (listens on $(bind_addr):$(port))"; fi
  if [ -d config.json ]; then rmdir config.json 2>/dev/null || die "config.json is a folder. Remove it and run install again."; fi
  if [ ! -f config.json ]; then
    local url school domain front header
    read -r -p "Public address of the app (e.g. https://classradar.myschool.cz): " url
    [ -n "$url" ] || die "The public address is required."
    # Answers end up in JSON: keep only characters that are safe there.
    url=$(printf '%s' "${url%/}" | tr -cd 'A-Za-z0-9:/._~%?&=+-')
    case "$url" in
      https://?*|http://localhost*|http://127.0.0.1*) ;;
      *) die "The address must start with https:// (logins are only safe over HTTPS). Example: https://classradar.myschool.cz" ;;
    esac
    read -r -p "School name (optional): " school
    read -r -p "Allowed e-mail domain for students, e.g. myschool.cz (empty = any): " domain
    school=$(printf '%s' "$school" | tr -d '\\"' | tr -d '\000-\037')
    domain=$(printf '%s' "${domain#@}" | tr -cd 'A-Za-z0-9.-')
    local domains="[]"; [ -n "$domain" ] && domains="[\"$domain\"]"
    # The app limits logins per visitor address, so it must know which header carries that address.
    echo "What will stand in front of the app and provide HTTPS?"
    echo "  1) Cloudflare Tunnel"
    echo "  2) nginx, Caddy or another reverse proxy on this server"
    read -r -p "Choose 1 or 2 [2]: " front
    if [ "$front" = "1" ]; then header="cf-connecting-ip"; else header="x-forwarded-for"; fi
    cat > config.json <<EOF
{
  "publicUrl": "$url",
  "schoolName": "$school",
  "allowedEmailDomains": ${domains},
  "clientIpHeader": "$header",
  "push": true,
  "backupKeep": 14,
  "backupHour": 3
}
EOF
    ok "Created config.json"
  else
    ok "config.json already exists, keeping it"
  fi
  own_data
  say "Building and starting (first time takes a minute)..."
  compose up -d --build
  wait_healthy || die "The app did not start. Look at 'bash classradar.sh logs', fix the cause and run 'bash classradar.sh install' again (it keeps what it already created)."
  if ! admin stats | grep -q "classes [1-9]"; then
    local classes
    read -r -p "Classes to create, comma separated (e.g. 1.A,2.A,3.A,4.A), empty = later in the app: " classes
    if [ -n "$classes" ]; then admin add-classes --names "$classes"; fi
    admin add-holidays-2026 || true
  fi
  if ! admin stats | grep -q "users [1-9]"; then
    local email name
    say "Now the first account, with full rights (you)."
    read -r -p "Your e-mail: " email
    read -r -p "Your name: " name
    admin create-owner --email "$email" --name "$name"
    say "Keep the link above. It works for 72 hours, once HTTPS is in front of the app (INSTALLATION.md, step 4)."
    echo "Lost it? A new one: bash classradar.sh admin reset-link --email $email"
  fi
  ok "Done. Next: put HTTPS in front (INSTALLATION.md, step 4)."
}

cmd_update() {
  need_docker
  need_config
  local pull=1 backup=1 arg
  for arg in "$@"; do
    case "$arg" in
      --no-pull) pull=0 ;;
      --no-backup) backup=0 ;;
      *) die "Unknown option $arg. Usage: bash classradar.sh update [--no-pull] [--no-backup]" ;;
    esac
  done
  say "Classradar update"
  # A copy of the database before anything changes, also when the app is stopped or keeps crashing.
  if [ $backup = 1 ]; then
    if running; then admin backup --tag before-update
    else warn "The app is not running; writing the backup with a one-off container."; admin_offline backup --tag before-update
    fi || die "The backup before the update failed, so nothing was changed. Fix it (disk space? backups/ writable?), or if you really want to go on without a backup: bash classradar.sh update --no-backup"
    ok "Backup written before the update"
  else
    warn "Updating WITHOUT a backup, as asked."
  fi
  if [ $pull = 1 ] && [ -d .git ]; then
    # Run as root, git refuses a folder that belongs to somebody else: pull as the folder's owner.
    if [ "$(id -u)" = 0 ] && [ "$(stat -c %u .)" != 0 ]; then sudo -u "$(stat -c %U .)" git pull --ff-only
    else git pull --ff-only
    fi || die "git pull failed (the reason is above). Nothing else was changed, the previous version keeps running. See UPDATING.md."
  fi
  own_data
  # --force-recreate: the app reads config.json only when it starts, and compose would keep a running container
  # whose definition did not change, so an edited config.json would silently not apply.
  compose up -d --build --force-recreate || die "The new version could not be built or started. See UPDATING.md, 'If something goes wrong'."
  if wait_healthy; then ok "Updated."
  else die "The new version does not answer. See UPDATING.md, 'If something goes wrong'."
  fi
  # Remove only old Classradar images, never other projects' images.
  docker image prune -f --filter label=app=classradar >/dev/null 2>&1 || true
}

cmd_backup() { need_docker; admin backup; }

cmd_restore() {
  need_docker
  need_config
  local file="${1:-}" yes keep raw=0 ts s
  if [ -z "$file" ]; then ls -1 backups/ 2>/dev/null || true; die "Usage: bash classradar.sh restore backups/classradar-YYYY-MM-DD.db"; fi
  # A path relative to the folder the command was started from works too.
  case "$file" in /*) ;; *) if [ ! -f "$file" ] && [ -f "$ORIG_PWD/$file" ]; then file="$ORIG_PWD/$file"; fi ;; esac
  if [ ! -w data ] || [ ! -r backups ]; then die "Your user cannot write to data/ (it belongs to the app's own user). Run: sudo bash classradar.sh restore $file"; fi
  [ -f "$file" ] || die "File not found: $file"
  [ "$(head -c 15 -- "$file")" = "SQLite format 3" ] || die "$file is not a database file."
  if [ -f data/classradar.db ] && [ "$(realpath -- "$file")" = "$(realpath data/classradar.db)" ]; then die "That is the database in use, not a backup."; fi
  ts=$(date +%Y%m%d-%H%M%S)
  say "This replaces the current database with: $file"
  echo "A copy of the current database is kept, and the exact command to go back is printed at the end."
  echo "Everything entered after that backup was made will be missing. Passwords changed, accounts switched off"
  echo "and people erased after it was made come back in their old state."
  read -r -p "Continue? [y/N] " yes
  [ "$yes" = "y" ] || [ "$yes" = "Y" ] || die "Cancelled."
  # The version in this folder is built first, so the tool that opens the database matches the code that will run it
  # (this is what makes "check out the older version, then restore" work as one step).
  compose build || die "The version in this folder could not be built. Nothing was changed."
  compose stop
  # The copy to go back to. Best a proper backup (one complete file); if the current database cannot even be
  # opened, its files are moved aside as they are, together with the unfinished-writes files beside it.
  if keep=$(admin_offline backup --tag before-restore 2>/dev/null | sed -n 's/^Backup written: //p') && [ -n "$keep" ]; then
    keep="backups/$(basename "$keep")"
    rm -f data/classradar.db data/classradar.db-wal data/classradar.db-shm
  else
    raw=1
    keep="data/classradar.db.before-restore-$ts"
    for s in "" -wal -shm; do if [ -f "data/classradar.db$s" ]; then mv -- "data/classradar.db$s" "$keep$s"; fi; done
  fi
  put_back() {
    rm -f data/classradar.db data/classradar.db-wal data/classradar.db-shm
    if [ $raw = 1 ]; then for s in "" -wal -shm; do if [ -f "$keep$s" ]; then mv -- "$keep$s" "data/classradar.db$s"; fi; done
    else cp -- "$keep" data/classradar.db; fi
    chown 1000:1000 data/classradar.db* 2>/dev/null || true
  }
  # If copying fails (disk full, permissions), the previous database goes back and the app starts again.
  copy_in() {
    cp -- "$file" data/classradar.db || return 1
    # A copy made by moving files aside may have its unfinished writes next to it: they belong together.
    for s in -wal -shm; do if [ -f "$file$s" ]; then cp -- "$file$s" "data/classradar.db$s" || return 1; fi; done
  }
  if ! copy_in; then
    put_back
    compose up -d || true
    die "The backup could not be copied into data/ (full disk? the reason is above). The previous database was put back."
  fi
  chown 1000:1000 data/classradar.db* 2>/dev/null || true
  chmod 600 data/classradar.db* 2>/dev/null || true
  # Before the app starts: old logins, password links and calendar addresses in the restored copy are cancelled.
  # The same step proves that the file really is a Classradar database this version can open.
  if ! admin_offline revoke-sessions; then
    put_back
    compose up -d || true
    die "That file could not be opened as a Classradar database (the reason is above). The previous database was put back."
  fi
  compose up -d
  if wait_healthy; then
    ok "Restored from $file. Everyone has to log in again and add their calendar address again."
    echo "To go back to the database from before this restore: bash classradar.sh restore $keep"
    echo "If somebody was erased (delete-user or their own request) after that backup was made, erase them again."
  else
    die "Classradar did not start with the restored database. To go back: bash classradar.sh restore $keep"
  fi
}

usage() {
  cat <<'EOF'
Classradar server helper

  bash classradar.sh install        first installation (asks a few questions)
  bash classradar.sh update         backup, download the new version, restart
          --no-pull                 files were copied in by hand, or config.json / .env changed
          --no-backup               do not write the backup first (only if you must)
  bash classradar.sh backup         write a backup into backups/ now
  bash classradar.sh restore FILE   put a backup back (asks first, keeps a copy of the current database)
  bash classradar.sh admin ...      admin tool (people, set-role, reset-link, ...): run "admin help"
  bash classradar.sh status | logs | start | stop
EOF
}

case "${1:-help}" in
  install) cmd_install ;;
  update) shift; cmd_update "$@" ;;
  backup) cmd_backup ;;
  restore) shift; cmd_restore "$@" ;;
  admin) shift; need_docker; admin "$@" ;;
  logs) need_docker; compose logs --tail=200 -f ;;
  status) need_docker; compose ps; if wait_healthy; then admin stats || true; fi ;;
  start) need_docker; need_config; compose up -d ;;
  stop) need_docker; compose stop ;;
  help|-h|--help) usage ;;
  *) usage; die "Unknown command: $1" ;;
esac
