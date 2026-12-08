#!/usr/bin/env bash
# Downloads the raw map data used to build Bhiwadi. Output goes to tools/bhiwadi/raw/ (git-ignored).
#  - Roads, landuse, named places: OpenStreetMap via the Overpass API (ODbL, (c) OpenStreetMap contributors)
#  - Building footprints traced from satellite imagery: Microsoft Global ML Building Footprints (ODbL)
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p raw
OVERPASS="${OVERPASS:-https://maps.mail.ru/osm/tools/overpass/api/interpreter}"
curl -sS -m 300 --data-urlencode "data@overpass-query.txt" "$OVERPASS" -o raw/osm.json
# Bing quadkey (zoom 9) covering Bhiwadi is 123121321.
URL=$(curl -sS https://minedbuildings.z5.web.core.windows.net/global-buildings/dataset-links.csv | grep ',123121321,' | head -1 | cut -d, -f3)
curl -sS -m 600 "$URL" -o raw/footprints.csv.gz
# Satellite-measured heights (Google Open Buildings 2.5D Temporal, CC BY 4.0): needs python3 with rasterio, pyproj, numpy.
python3 heights.py || echo "heights.py failed: bake.mjs will estimate heights instead"
echo "Done. Now run: node tools/bhiwadi/bake.mjs"
