"""Reduce a Simple English Wikipedia page metadata dump to a static title index.

Usage: python3 scripts/build-index.py /path/to/simplewiki-YYYYMMDD-page.sql.gz
The input is read as data, never executed. See README.md for attribution.
"""
import gzip
import re
import sys
from pathlib import Path

# Wikimedia page schema: page_id, page_namespace, page_title, page_is_redirect.
# Accept namespace zero, non-redirect articles only. Unescape MariaDB strings.
row = re.compile(rb"^\((\d+),0,'((?:[^'\\]|\\.)*)',0,")
articles = []
with gzip.open(sys.argv[1], "rb") as source:
    for line in source:
        match = row.match(line)
        if match:
            title = re.sub(rb"\\(.)", rb"\1", match[2]).decode().replace("_", " ")
            if title and title.isprintable() and title != "Main Page":
                articles.append(f"{title}\t{int(match[1])}\n")

if len(articles) < 200_000:
    raise SystemExit("Too few articles. Check the source and page schema before refreshing.")
articles.sort(key=str.casefold)
out = Path(__file__).resolve().parents[1] / "web" / "titles.tsv.gz"
with gzip.GzipFile(out, 'wb', mtime=0) as dest:
    dest.write("".join(articles).encode())
print(f"Indexed {len(articles):,} article titles ({out.stat().st_size:,} bytes)")
