#!/usr/bin/env bash
# Run from the existing Willow checkout on the Pi as the build user.
set -euo pipefail
cd -- "$(dirname -- "$0")"

unit=willow.service
binary=/usr/local/bin/willow
db=/var/lib/willow/willow.db

fail() {
    echo "Willow deployment failed: $*" >&2
    exit 1
}

healthy() {
    systemctl is-active --quiet "$unit" &&
        curl --noproxy '*' -fs --max-time 2 "$url" | grep -q '"salt":'
}

wait_for_willow() {
    for attempt in {1..15}; do
        if healthy; then return 0; fi
        sleep 1
    done
    return 1
}

# Both operations run with Willow stopped. SQLite's backup API includes WAL
# contents and restores in one transaction without replacing file permissions.
database() {
    sudo python3 -I - "$1" "$db" "$backup/willow.db" <<'PY'
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

action, live_path, backup_path = sys.argv[1:]

def snapshot(source, destination):
    source.backup(destination)
    if destination.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
        raise SystemExit("SQLite integrity check failed")

def state(conn):
    version = conn.execute("PRAGMA user_version").fetchone()[0]
    revision, = conn.execute("SELECT revision FROM notebook WHERE id=1").fetchone()
    return version, revision

with closing(sqlite3.connect(f"file:{live_path}?mode=rw", uri=True)) as live:
    if action == "backup":
        state(live)
        with closing(sqlite3.connect(backup_path)) as saved:
            snapshot(live, saved)
    elif action == "restore":
        with closing(sqlite3.connect(f"file:{backup_path}?mode=ro", uri=True)) as saved:
            version, revision = state(live)
            old_version, old_revision = state(saved)
            if version != old_version:
                if revision != old_revision:
                    raise SystemExit("New journal edits detected. Leaving Willow stopped for manual recovery.")
                with closing(sqlite3.connect(Path(backup_path).with_name("failed.db"))) as failed:
                    snapshot(live, failed)
                snapshot(saved, live)
PY
}

recover() {
    trap - EXIT
    trap '' HUP INT TERM
    echo "Deployment interrupted. Recovering previous Willow service. Backup directory: $backup" >&2
    if [[ $replaced == yes ]]; then
        sudo systemctl stop "$unit"
        database restore
        sudo install -m 0755 "$backup/willow" "$binary"
    fi
    sudo systemctl start "$unit"
    wait_for_willow || fail "Recovery health check failed. Inspect journalctl -u $unit."
    fail "Previous version is running again."
}

main() {
    [[ $EUID != 0 ]] || fail "Run as your regular user. The script calls sudo when needed."
    exec 9>"$(git rev-parse --git-path willow-deploy.lock)"
    flock -n 9 || fail "Another deployment is running."
    [[ $(git branch --show-current) == main ]] || fail "Switch to main first."
    local changes before
    changes=$(git status --porcelain)
    [[ -z $changes ]] || fail "Commit or move local changes before deploying."
    before=$(git rev-parse HEAD)
    git fetch origin main
    git merge-base --is-ancestor HEAD FETCH_HEAD || fail "Local main has unpublished commits."
    git merge --ff-only FETCH_HEAD
    if ! git diff --quiet "$before" HEAD -- deploy.sh; then
        exec ./deploy.sh 9>&-
    fi
    echo "Building Willow $(git rev-parse --short HEAD)"
    cargo build --release --locked --target-dir target

    # Keep the installed unit and its overrides, including the local proxy port.
    local config
    config=$(systemctl show "$unit" --property=Environment --value)
    [[ " $config " == *" WILLOW_DB=$db "* ]] || fail "Expected WILLOW_DB=$db."
    [[ " $config " =~ [[:space:]]WILLOW_PORT=([0-9]+)[[:space:]] ]] || fail "Missing service port."
    url="http://127.0.0.1:${BASH_REMATCH[1]}/config"
    [[ $(systemctl show "$unit" --property=ExecStart --value) == *"path=$binary ;"* ]] ||
        fail "Expected $unit to run $binary."
    healthy || fail "Existing service is unhealthy at $url."

    sudo -v
    sudo mkdir -p /var/backups
    backup=$(sudo mktemp -d "/var/backups/willow-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXXXX")
    sudo cp -p "$binary" "$backup/willow"
    echo "Backup directory: $backup"
    replaced=no
    trap recover EXIT
    trap 'exit 1' HUP INT TERM
    sudo systemctl stop "$unit"
    database backup
    replaced=yes
    sudo install -m 0755 target/release/willow "$binary"
    sudo systemctl start "$unit"
    wait_for_willow || fail "New service did not become healthy at $url."
    trap - EXIT HUP INT TERM
    echo "Willow $(git rev-parse --short HEAD) is healthy at $url"
}

main
