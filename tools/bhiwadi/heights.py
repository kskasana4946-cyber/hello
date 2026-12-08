"""
Downloads satellite-measured building heights for the Bhiwadi play area and writes raw/heights.u16
(a 2 m grid in game coordinates, decimetres) for bake.mjs.

Source: Google Open Buildings 2.5D Temporal, 2023 layer (CC BY 4.0), public bucket
gs://open-buildings-temporal-data. Only the needed window of each cloud-optimised GeoTIFF is read.

  pip install rasterio pyproj numpy
  python3 tools/bhiwadi/heights.py
"""
import math, os, sys
import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.enums import Resampling
from rasterio.windows import from_bounds

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'raw', 'heights.u16')
os.environ.setdefault('GDAL_DISABLE_READDIR_ON_OPEN', 'EMPTY_DIR')
BASE = 'https://storage.googleapis.com/open-buildings-temporal-data/v1/geotiffs/390d4_2023_06_30/'
# Tiles of S2 cell 390d4 (UTM 43N) that cover the play area, from manifests/39_EPSG_32643_2023_06_30.json.
TILES = ['tile_SBVheo0EnQA', 'tile_roKkHVvutLs', 'tile_T0jrzEZnSYg', 'tile_Ft-odW2XqCs']
x0, y0, x1, y1 = 678361.0, 3119142.9, 682325.3, 3123193.2  # UTM 43N window
RES = 2.0
W, H = int((x1 - x0) / RES) + 1, int((y1 - y0) / RES) + 1
height = np.zeros((H, W), np.float32)
presence = np.zeros((H, W), np.float32)
for t in TILES:
    with rasterio.open(f'/vsicurl/{BASE}{t}.tif') as ds:
        b = ds.bounds
        ix0, iy0, ix1, iy1 = max(x0, b.left), max(y0, b.bottom), min(x1, b.right), min(y1, b.top)
        if ix0 >= ix1 or iy0 >= iy1:
            continue
        win = from_bounds(ix0, iy0, ix1, iy1, ds.transform)
        w, h = int(round((ix1 - ix0) / RES)), int(round((iy1 - iy0) / RES))
        band = {d: i + 1 for i, d in enumerate(ds.descriptions)}
        hh = ds.read(band['building_height'], window=win, out_shape=(h, w), resampling=Resampling.nearest)
        pp = ds.read(band['building_presence'], window=win, out_shape=(h, w), resampling=Resampling.nearest)
        c0, r0 = int(round((ix0 - x0) / RES)), int(round((y1 - iy1) / RES))
        height[r0:r0 + h, c0:c0 + w] = hh[:H - r0, :W - c0]
        presence[r0:r0 + h, c0:c0 + w] = pp[:H - r0, :W - c0]
        print(t, 'ok')

# Resample onto the game grid (same projection as bake.mjs).
LAT0, LON0 = 28.2039, 76.8374
MX, MZ = 111320 * math.cos(math.radians(LAT0)), 110574
HALF, STEP = 1950, 2
n = int(2 * HALF / STEP) + 1
g = np.arange(n) * STEP - HALF
GX, GZ = np.meshgrid(g, g)
ux, uy = Transformer.from_crs(4326, 32643, always_xy=True).transform(LON0 + GX / MX, LAT0 - GZ / MZ)
c = np.clip(((ux - x0) / RES).astype(int), 0, W - 1)
r = np.clip(((y1 - uy) / RES).astype(int), 0, H - 1)
hv, pv = height[r, c], presence[r, c]
hv[pv < 0.35] = 0
os.makedirs(os.path.dirname(OUT), exist_ok=True)
np.clip(np.round(hv * 10), 0, 65535).astype('<u2').tofile(OUT)
print('wrote', OUT, 'cells with buildings:', int((hv > 0).sum()))
