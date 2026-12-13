#!/usr/bin/env bash
# Downloads the raw map data used to build Bhiwadi. Output goes to tools/bhiwadi/raw/ (git-ignored).
#  - Roads, landuse, named places: OpenStreetMap via the Overpass API (ODbL, (c) OpenStreetMap contributors)
#  - Building footprints traced from satellite imagery: Microsoft Global ML Building Footprints (ODbL)
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p raw
OVERPASS="${OVERPASS:-https://maps.mail.ru/osm/tools/overpass/api/interpreter}"
curl -sS -m 300 --data-urlencode "data@overpass-query.txt" "$OVERPASS" -o raw/osm.json
# Every named place, point of interest and land-use polygon (for bake-places.mjs); falls back to the main Overpass server.
curl -sS -m 300 --data-urlencode "data@overpass-places.txt" "$OVERPASS" -o raw/places.json && head -c 1 raw/places.json | grep -q '{' ||
  curl -sS -m 300 --data-urlencode "data@overpass-places.txt" https://overpass-api.de/api/interpreter -o raw/places.json
# Bing quadkey (zoom 9) covering Bhiwadi is 123121321.
URL=$(curl -sS https://minedbuildings.z5.web.core.windows.net/global-buildings/dataset-links.csv | grep ',123121321,' | head -1 | cut -d, -f3)
curl -sS -m 600 "$URL" -o raw/footprints.csv.gz
# Satellite-measured heights (Google Open Buildings 2.5D Temporal, CC BY 4.0): needs python3 with rasterio, pyproj, numpy.
python3 heights.py || echo "heights.py failed: bake.mjs will estimate heights instead"
# Land cover for the open ground OSM leaves blank (ESA WorldCover 2021, CC BY 4.0): needs rasterio, numpy.
python3 landcover.py || echo "landcover.py failed: bake-places.mjs will use OSM land use only"
echo "Done. Now run: node tools/bhiwadi/bake.mjs && node tools/bhiwadi/bake-places.mjs && node tools/bhiwadi/verify-unchanged.mjs"
