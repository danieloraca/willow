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

## Refresh the index

1. Download the latest `page.sql.gz` file from [Wikimedia’s Simple English Wikipedia dumps](https://dumps.wikimedia.org/simplewiki/latest/).
2. Run `python3 scripts/build-index.py /path/to/simplewiki-latest-page.sql.gz`.
3. Update the article count and snapshot date here and in the About panel.
4. Run `node --test tests/search.mjs` with Node.js 22 or later, then rebuild Willow.

## Attribution

The bundled index uses [page metadata from 1 December 2026](https://dumps.wikimedia.org/simplewiki/20261201/simplewiki-20261201-page.sql.gz) by [Simple English Wikipedia contributors](https://simple.wikipedia.org/). Each article’s history lists its authors.

The build script filters out redirects, non-article pages and titles with nonprinting characters. It replaces underscores with spaces and sorts the titles. The derived index is available under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
