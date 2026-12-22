#!/bin/sh
# Download the DATEV SKR04 account list and build the chart into kontenrahmen/skr04-2026.
# The result contains DATEV account names and stays local (git-ignored).
# Run in the dev container:  docker compose -f compose.dev.yml run --rm dev pnpm data:skr04
set -eu
URL="https://www.datev.de/content/dam/markenassets/themen-und-produktgruppen/zielgruppen/mandant/unternehmer/branche/bau/11175%20SKR04%20BilrUg.pdf"
HERE=$(cd "$(dirname "$0")" && pwd)
OUT="${1:-$HERE/../../../kontenrahmen/skr04-2026}"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir "$WORK/download"
echo "Downloading the DATEV SKR04 list ..."
curl -fsSL -A "Mozilla/5.0" -o "$WORK/download/skr04.pdf" "$URL"
pdftotext -bbox "$WORK/download/skr04.pdf" "$WORK/bbox.html"
python3 -I "$HERE/parse_datev_pdf.py" "$WORK/bbox.html" "$WORK/skr04.json"
python3 -I "$HERE/build_skr04.py" "$WORK/skr04.json" "$OUT"
echo "SKR04 installed in $(cd "$OUT" && pwd)"
