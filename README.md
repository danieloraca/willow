# Willow

Willow is a self-hosted search engine for Simple English Wikipedia with a built-in nature field guide. A small Rust server delivers the site and the search index in one binary.

Try searching for **Raspberry Pi**, **solar system** or **kingfisher**. Open **Field guide** to browse short notes about birds, wildflowers, mountains and the night sky.

## How search works

The browser downloads a 3.1 MB compressed index of 286,944 article titles when the page loads. It ranks matches locally, so Wikipedia receives no search queries from Willow. If the index is unavailable, the field guide still works.

Selecting a result opens the article in a new tab using its Wikipedia page ID. Wikipedia sees which article you visit and your IP address. Willow leaves the search text out of the link and suppresses the referrer.

## Build

Use stable Rust and a C compiler. The release build embeds the web assets and title index, so rebuild after changing either.

```sh
cargo build --release --locked
```

## Update an existing Raspberry Pi installation

Run `./deploy.sh` from the Pi checkout as your regular user. Save any open work first. Restarting Willow ends active sessions.

The script needs Bash, Git, Cargo, a C compiler, `flock`, Python 3 with SQLite, curl and sudo. It expects a running `willow.service` with the executable and database paths in [the service file](deploy/willow.service). It reads the installed unit’s `WILLOW_PORT` and leaves the unit and reverse proxy alone.

1. The script fast-forwards a clean `main` to `origin/main` and builds the locked release while Willow stays online.
2. It checks the existing service, saves the executable, stops Willow and takes a verified SQLite backup. Keep the private backup directory it prints under `/var/backups/` until you have checked the update. Backups accumulate until you remove them.
3. It installs the binary, starts Willow and checks the local `/config` endpoint. Check the usual HTTPS address separately to verify the proxy.

If startup or the health check fails, the script restores the previous binary and rolls back a database migration if needed. If the database revision changed after migration, it leaves Willow stopped to protect the edits. Inspect the backup directory and run `sudo systemctl status willow.service -n 50 --no-pager` before recovering manually. The Git checkout stays at the fetched revision.

Run `bash tests/deploy.sh` as a regular user on Linux to exercise the deployment with a temporary Git remote and SQLite database. The test simulates Cargo, sudo, systemd and HTTP.

## Optional LAN shortcut

The separate `willow-lan` binary redirects visits to the LAN root URL to Willow's HTTPS address. Clients must be able to reach that destination. The shortcut serves no app or API routes.

1. Build with `cargo build --release --locked --bin willow-lan` and install `target/release/willow-lan` at `/usr/local/bin/willow-lan`.
2. Set `WILLOW_LAN_BIND` to the Pi's private IPv4 address and port and `WILLOW_HTTPS_URL` to the full HTTPS root URL in `/etc/willow-lan-redirect.conf`. Use one `NAME=value` per line.
3. Install [the shortcut unit](deploy/willow-lan-redirect.service) under `/etc/systemd/system/`, then run `sudo systemctl daemon-reload` and `sudo systemctl enable --now willow-lan-redirect.service`.

The main deployment script leaves this service alone. After changing its binary or configuration, restart it with `sudo systemctl restart willow-lan-redirect.service`.

## Refresh the index

1. Download the latest `page.sql.gz` file from [Wikimedia’s Simple English Wikipedia dumps](https://dumps.wikimedia.org/simplewiki/latest/).
2. Run `python3 scripts/build-index.py /path/to/simplewiki-latest-page.sql.gz`.
3. Update the article count and snapshot date here and in the About panel.
4. Run `node --test tests/search.mjs` with Node.js 22 or later, then rebuild Willow.

## Attribution

The bundled index uses [page metadata from 1 December 2026](https://dumps.wikimedia.org/simplewiki/20261201/simplewiki-20261201-page.sql.gz) by [Simple English Wikipedia contributors](https://simple.wikipedia.org/). Each article’s history lists its authors.

The build script filters out redirects, non-article pages and titles with nonprinting characters. It replaces underscores with spaces and sorts the titles. The derived index is available under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
