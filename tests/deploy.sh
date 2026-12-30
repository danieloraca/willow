#!/usr/bin/env bash
# Linux integration test. Use an isolated Git remote and real SQLite, with
# stand-ins for the Pi's build, privilege boundary, service and HTTP probe.
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
export root
mkdir -p "$root"/{origin,bin,state,commands}
sed -e "s|/usr/local/bin|$root/bin|g" -e "s|/var/lib/willow|$root/state|g" \
    -e "s|/var/backups|$root/backups|g" deploy.sh > "$root/origin/deploy.sh"
cd "$root/origin"
chmod +x deploy.sh
git init -q -b main
git config user.name 'Willow Test'
git config user.email 'willow@example.invalid'
echo /target > .gitignore
git add .
git commit -qm initial
git clone -q . "$root/pi"
echo '# updated' >> deploy.sh
git commit -qam update
cd "$root/pi"

cat > "$root/commands/mock" <<'MOCK'
#!/usr/bin/env bash
set -eu
case "${0##*/}" in
    sudo)
        if [[ $1 == -v ]]; then exit 0; fi
        if [[ $1 == python3 && $4 == backup && $scenario == backup ]]; then exit 1; fi
        exec "$@" ;;
    cargo)
        [[ $scenario != build ]] || exit 1
        mkdir -p target/release
        echo new > target/release/willow ;;
    systemctl)
        case "$1 ${3:-}" in
            'show --property=Environment') echo "WILLOW_DB=$root/state/willow.db WILLOW_PORT=9898" ;;
            'show --property=ExecStart') echo "{ path=$root/bin/willow ; argv[]=/path serve ; }" ;;
            'is-active willow.service') test -f "$root/active" ;;
            stop*) rm -f "$root/active"; echo stop >> "$root/actions" ;;
            start*)
                if grep -q new "$root/bin/willow"; then
                    [[ $scenario != startup ]] || exit 1
                    python3 -c 'import sqlite3, os
db = sqlite3.connect(os.environ["root"] + "/state/willow.db")
db.executescript("CREATE TABLE logins(id INTEGER); PRAGMA user_version=3;")
if os.environ["scenario"] == "edited":
    db.executescript("UPDATE notebook SET revision=42;")'
                fi
                touch "$root/active" ;;
            *) exit 1 ;;
        esac ;;
    curl)
        [[ ${!#} == http://127.0.0.1:9898/config ]]
        [[ $scenario != unhealthy ]] || exit 1
        if grep -q new "$root/bin/willow" && [[ $scenario != success ]]; then exit 1; fi
        echo '{"salt":"test"}' ;;
    sleep) exit 0 ;;
esac
MOCK
chmod +x "$root/commands/mock"
for tool in sudo cargo systemctl curl sleep; do ln -s mock "$root/commands/$tool"; done
export PATH="$root/commands:$PATH"
export scenario
for scenario in dirty build unhealthy backup startup rollback edited success; do
    echo "Testing $scenario"
    echo old > "$root/bin/willow"
    touch "$root/active"
    : > "$root/actions"
    python3 -c 'import sqlite3, os
db = sqlite3.connect(os.environ["root"] + "/state/willow.db")
db.executescript("DROP TABLE IF EXISTS logins; DROP TABLE IF EXISTS notebook; PRAGMA user_version=2; CREATE TABLE notebook(id, revision); INSERT INTO notebook VALUES(1, 41);")'
    if [[ $scenario == dirty ]]; then touch local-change; fi
    result=0
    ./deploy.sh || result=$?
    if [[ $scenario == dirty ]]; then rm local-change; fi
    state=$(python3 -c 'import sqlite3, os
db = sqlite3.connect(os.environ["root"] + "/state/willow.db")
print(db.execute("PRAGMA user_version").fetchone()[0], db.execute("SELECT revision FROM notebook").fetchone()[0])')
    if [[ $scenario == success ]]; then
        [[ $result == 0 && $state == "3 41" && -f $root/active ]]
        grep -qx new "$root/bin/willow"
        [[ $(git rev-parse HEAD) == $(git -C "$root/origin" rev-parse HEAD) ]]
    elif [[ $scenario == edited ]]; then
        [[ $result != 0 && $state == "3 42" && ! -f $root/active ]]
    else
        [[ $result != 0 && $state == "2 41" && -f $root/active ]]
        grep -qx old "$root/bin/willow"
        case $scenario in
            dirty|build|unhealthy) [[ ! -s $root/actions ]] ;;
            backup) [[ $(wc -l < "$root/actions") == 1 ]] ;;
            startup|rollback) [[ $(wc -l < "$root/actions") == 2 ]] ;;
        esac
    fi
done
echo "Deployment checks passed"
