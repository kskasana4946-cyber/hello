"""Land cover polygons for the Bhiwadi play area from ESA WorldCover 2021 (10 m, CC BY 4.0).

OpenStreetMap has almost no land use mapped around Bhiwadi, so the open ground between the mapped
features (fields, scrub, grass, bare plots, ponds) comes from the WorldCover satellite classification.
Only the window needed is read from the cloud-optimised GeoTIFF on the public S3 bucket.

Usage: python3 tools/bhiwadi/landcover.py   (needs rasterio + numpy)
Output: tools/bhiwadi/raw/landcover.json  [[kindName, [x, z, x, z, ...]], ...] in game metres
        (+X east, -Z north, origin as in bake.mjs), read by bake-places.mjs.
"""
import json
import math
import os

import numpy as np
import rasterio
from rasterio import features
from rasterio.windows import from_bounds

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'raw', 'landcover.json')
URL = '/vsicurl/https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N27E075_Map.tif'

LAT0, LON0 = 28.2039, 76.8374
MX = 111320 * math.cos(math.radians(LAT0))
MZ = 110574
CLIP = 1880  # stay inside the flat play area (terrain rises from 1910 m)

# WorldCover class -> game area kind (built-up 50 is left to the real building footprints).
KIND = {10: 'wood', 20: 'scrub', 30: 'grass', 40: 'farmland', 60: 'brownfield', 80: 'water', 90: 'grass'}
CODE = {name: i + 1 for i, name in enumerate(sorted(set(KIND.values())))}
NAME = {v: k for k, v in CODE.items()}


def proj(lon, lat):
    return ((lon - LON0) * MX, -(lat - LAT0) * MZ)


def ring_area(p):
    a = 0.0
    for i in range(len(p)):
        x1, z1 = p[i]
        x2, z2 = p[(i + 1) % len(p)]
        a += x1 * z2 - x2 * z1
    return a / 2


def simplify(pts, tol):
    """Douglas-Peucker on an open polyline."""
    if len(pts) <= 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        ax, az = pts[a]
        bx, bz = pts[b]
        dx, dz = bx - ax, bz - az
        ln = math.hypot(dx, dz) or 1e-9
        best, bd = -1, tol
        for i in range(a + 1, b):
            d = abs((pts[i][0] - ax) * dz - (pts[i][1] - az) * dx) / ln
            if d > bd:
                bd, best = d, i
        if best >= 0:
            keep[best] = True
            stack += [(a, best), (best, b)]
    return [p for p, k in zip(pts, keep) if k]


def simplify_ring(ring, tol):
    # Split the closed ring at its farthest point from the start so both halves simplify well.
    p0 = ring[0]
    far = max(range(len(ring)), key=lambda i: (ring[i][0] - p0[0]) ** 2 + (ring[i][1] - p0[1]) ** 2)
    a = simplify(ring[: far + 1], tol)
    b = simplify(ring[far:] + [ring[0]], tol)
    out = a[:-1] + b[:-1]
    return out if len(out) >= 3 else []


def chaikin(ring):
    """One corner-cutting pass: rounds the 10 m pixel staircase into natural-looking outlines."""
    out = []
    for i in range(len(ring)):
        (x1, z1), (x2, z2) = ring[i], ring[(i + 1) % len(ring)]
        out += [(0.75 * x1 + 0.25 * x2, 0.75 * z1 + 0.25 * z2), (0.25 * x1 + 0.75 * x2, 0.25 * z1 + 0.75 * z2)]
    return out


def clip(poly, lim):
    """Sutherland-Hodgman clip of a polygon to the square [-lim, lim]^2."""
    def edge(pts, inside, cut):
        out = []
        for i in range(len(pts)):
            cur, prev = pts[i], pts[i - 1]
            if inside(cur):
                if not inside(prev):
                    out.append(cut(prev, cur))
                out.append(cur)
            elif inside(prev):
                out.append(cut(prev, cur))
        return out

    def lerp_x(a, b, x):
        t = (x - a[0]) / (b[0] - a[0])
        return (x, a[1] + (b[1] - a[1]) * t)

    def lerp_z(a, b, z):
        t = (z - a[1]) / (b[1] - a[1])
        return (a[0] + (b[0] - a[0]) * t, z)

    p = poly
    p = edge(p, lambda q: q[0] <= lim, lambda a, b: lerp_x(a, b, lim)) if p else p
    p = edge(p, lambda q: q[0] >= -lim, lambda a, b: lerp_x(a, b, -lim)) if p else p
    p = edge(p, lambda q: q[1] <= lim, lambda a, b: lerp_z(a, b, lim)) if p else p
    p = edge(p, lambda q: q[1] >= -lim, lambda a, b: lerp_z(a, b, -lim)) if p else p
    return p


def keyhole(outer, holes):
    """One hole-free ring: each hole is joined to the outer ring by a zero-width slit."""
    ring = list(outer)
    for h in sorted(holes, key=lambda h: min(q[0] for q in h)):
        hi = min(range(len(h)), key=lambda i: h[i][0])
        hp = h[hi]
        oi = min(range(len(ring)), key=lambda i: (ring[i][0] - hp[0]) ** 2 + (ring[i][1] - hp[1]) ** 2)
        hole = h[hi:] + h[:hi]
        ring = ring[: oi + 1] + hole + [hole[0], ring[oi]] + ring[oi + 1:]
    return ring


def main():
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', CPL_VSIL_CURL_ALLOWED_EXTENSIONS='.tif'):
        with rasterio.open(URL) as src:
            win = from_bounds(76.812, 28.180, 76.864, 28.228, src.transform)
            win = win.round_offsets().round_lengths()
            arr = src.read(1, window=win)
            tf = src.window_transform(win)
    print('window', arr.shape, 'classes', {int(k): int(v) for k, v in zip(*np.unique(arr, return_counts=True))})
    lab = np.zeros(arr.shape, dtype=np.int32)
    for wc, name in KIND.items():
        lab[arr == wc] = CODE[name]
    # Merge specks (< ~0.25 ha, about 30 px) into their surroundings before tracing outlines.
    lab = features.sieve(lab, size=30, connectivity=8)
    out = []
    counts = {}
    for geom, val in features.shapes(lab, mask=lab > 0, transform=tf, connectivity=8):
        name = NAME[int(val)]
        rings = [[proj(lon, lat) for lon, lat in r[:-1]] for r in geom['coordinates']]
        outer = chaikin(simplify_ring(rings[0], 5.0))
        if len(outer) < 6 or abs(ring_area(outer)) < 2500:
            continue
        holes = [chaikin(simplify_ring(r, 5.0)) for r in rings[1:]]
        holes = [h for h in holes if len(h) >= 6 and abs(ring_area(h)) >= 2500]
        if ring_area(outer) < 0:
            outer.reverse()
        for h in holes:
            if ring_area(h) > 0:
                h.reverse()
        ring = clip(keyhole(outer, holes), CLIP)
        if len(ring) < 3 or abs(ring_area(ring)) < 2500:
            continue
        flat = []
        for x, z in ring:
            flat += [round(x), round(z)]
        out.append([name, flat])
        counts[name] = counts.get(name, 0) + 1
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w') as f:
        json.dump(out, f, separators=(',', ':'))
    print('polygons', len(out), counts, 'vertices', sum(len(p[1]) // 2 for p in out), 'bytes', os.path.getsize(OUT))


if __name__ == '__main__':
    main()
