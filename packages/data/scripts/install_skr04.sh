#!/bin/sh
# Build the SKR04 chart kontenrahmen/skr04-<year> from the DATEV account list (PDF).
# The result contains DATEV account names and stays local (git-ignored).
# Run in the dev container:
#   docker compose -f compose.dev.yml run --rm dev pnpm data:skr04               downloads the list from datev.de
#   docker compose -f compose.dev.yml run --rm dev pnpm data:skr04 <list.pdf>    uses a list you downloaded yourself
# The year comes from the PDF ("Gültig für 2027"); charts of other years stay installed.
set -eu
URL="https://www.datev.de/content/dam/markenassets/themen-und-produktgruppen/zielgruppen/mandant/unternehmer/branche/bau/11175%20SKR04%20BilrUg.pdf"
HERE=$(cd "$(dirname "$0")" && pwd)
PDF="${1:-}"
CHARTS="${2:-$HERE/../../../kontenrahmen}"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
if [ -z "$PDF" ]; then
  echo "Downloading the DATEV SKR04 list ..."
  mkdir "$WORK/download"
  PDF="$WORK/download/skr04.pdf"
  curl -fsSL -A "Mozilla/5.0" -o "$PDF" "$URL"
fi
pdftotext -bbox "$PDF" "$WORK/bbox.html"
python3 -I "$HERE/parse_datev_pdf.py" "$WORK/bbox.html" "$WORK/skr04.json"
python3 -I "$HERE/build_skr04.py" "$WORK/skr04.json" "$CHARTS"
