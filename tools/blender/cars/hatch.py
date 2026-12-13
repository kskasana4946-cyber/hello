"""Courier hatchback (original design): a modern compact 5-door Indian-market hatch with a full interior.

Run:  /opt/blender-venv/bin/python tools/blender/cars/hatch.py [--render front34,rear34,side,top,interior,wheel]
Writes public/models/cars/hatch.glb (and preview PNGs to artifacts/blender/cars/hatch_<view>.png).

Blender space: metres, Z up, front faces -Y, left side +X (glTF/three: +Z forward, +X left).
Right-hand drive: the driver sits at x = -0.36. Wheelbase 2.88 m, track 1.52 m, tyre radius 0.34 m.

The body is a loft of parametric half-sections (one row of numbers per station in TABLE) on a regular
(station x section-point) grid, so window openings, pillars and belt lines are exact grid lines. Lamps, grilles,
cladding, plates and panel gaps are laid onto that shell by ray casting from the front / side / rear / top.
"""
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import bpy  # noqa: E402
from mathutils import Matrix, Vector as V  # noqa: E402

from carlib_hatch import (Builder, Projector, cyl, disc, ellipse, fan_cap, frame_matrix, hermite, join,  # noqa: E402
                          lathe_x, loft, make_material, mirror_x, offset_poly, pchip, rbox, rrect, sphere, srgb,
                          torus, tube, xf)

ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
GLB = os.path.join(ROOT, 'public', 'models', 'cars', 'hatch.glb')
ART = os.path.join(ROOT, 'artifacts', 'blender', 'cars')

TYRE_R = 0.34
AXLES = (-1.44, 1.44)
TRACK = 0.76
ARCH_R = 0.405
EYE = V((-0.36, 0.15, 1.22))

# ------------------------------------------------------------------------------------------------ materials
# (name, sRGB hex, metallic, roughness, extra)
MAT_DEFS = [
    ('Paint 1', 0xffffff, 0.0, 0.32, {'coat': 1.0}),
    ('Glass', 0x0c1418, 0.1, 0.03, {'alpha': 0.55}),
    ('Headlight', 0xf4f6f8, 0.0, 0.08, {'emit': (0xfff4e0, 1.2)}),
    ('Brakelight', 0xa8140e, 0.0, 0.15, {'emit': (0xff2a1a, 0.6)}),
    ('Signallight', 0xff8a1c, 0.0, 0.2, {'emit': (0xffa23a, 0.3)}),
    ('Tire', 0x161616, 0.0, 0.9, {}),
    ('Disc', 0x6a6c6e, 0.9, 0.35, {}),
    ('Trim Black', 0x131415, 0.0, 0.78, {}),
    ('Gloss Black', 0x060708, 0.0, 0.12, {}),
    ('Chrome', 0xdadcde, 1.0, 0.12, {}),
    ('Alloy', 0xaeb3b8, 0.9, 0.3, {}),
    ('Plate Yellow', 0xf2c21a, 0.0, 0.45, {}),
    ('Lamp Housing', 0x24272a, 0.0, 0.3, {}),
    ('Reflector Red', 0x8a100c, 0.0, 0.3, {}),
    ('Panel Gap', 0x040404, 0.0, 0.9, {}),
    ('Dash', 0x1d1e20, 0.0, 0.72, {}),
    ('Trim Grey', 0x8e8b85, 0.0, 0.7, {}),
    ('Headliner', 0xcfc9bd, 0.0, 0.95, {}),
    ('Door Card', 0x2c2d2f, 0.0, 0.66, {}),
    ('Seat Fabric', 0x6a645b, 0.0, 0.95, {}),
    ('Seat Bolster', 0x232425, 0.0, 0.55, {}),
    ('Carpet', 0x1b1b1c, 0.0, 0.98, {}),
    ('Screen', 0x0b1622, 0.0, 0.12, {}),
    ('Accent Silver', 0xa3a8ad, 0.6, 0.35, {}),
    ('Caliper', 0x3c3f42, 0.2, 0.5, {}),
]
SHARP = {'Paint 1': 34, 'Glass': 50, 'Tire': 55, 'Alloy': 40, 'Chrome': 45}

# ------------------------------------------------------------------------------------------------ body sections
# One row per station (y). Half-section key points (x, z):
#   bottom (ws, zb) -> lower side (wl, zl) -> shoulder line (wm, zm) -> belt (wb, zbt) -> roof rail (wr, zr) -> top (0, zt)
# In front of the cowl the "rail" is the hood edge; behind the roof it is the D-pillar.
TABLE = """
#  y      zb    ws    zl    wl    zm    wm    zbt   wb    zr    wr    zt
-2.045  .470  .420  .490  .500  .515  .520  .530  .500  .535  .460  .540
-2.035  .395  .560  .430  .650  .570  .690  .630  .640  .640  .600  .648
-2.015  .330  .640  .370  .745  .640  .785  .725  .735  .738  .690  .758
-1.990  .300  .700  .360  .800  .690  .830  .790  .770  .802  .730  .815
-1.950  .290  .740  .370  .830  .700  .850  .820  .790  .833  .750  .845
-1.880  .280  .760  .380  .845  .700  .860  .836  .800  .848  .760  .860
-1.500  .260  .780  .390  .855  .710  .866  .872  .810  .884  .775  .905
-1.100  .220  .790  .390  .858  .720  .868  .922  .815  .934  .785  .955
-0.800  .200  .800  .400  .860  .740  .870  .955  .820  .985  .790  1.000
-0.500  .200  .800  .400  .860  .760  .870  .966  .825  1.180 .745  1.235
-0.200  .200  .800  .400  .860  .770  .870  .975  .825  1.385 .690  1.462
-0.050  .200  .800  .400  .860  .775  .870  .978  .825  1.447 .672  1.532
 0.300  .200  .800  .400  .860  .780  .870  .985  .825  1.468 .665  1.552
 0.900  .200  .800  .400  .860  .790  .870  1.000 .820  1.465 .655  1.548
 1.300  .220  .790  .400  .857  .800  .866  1.020 .815  1.455 .635  1.535
 1.600  .270  .780  .410  .852  .810  .860  1.040 .805  1.440 .615  1.515
 1.700  .290  .775  .410  .848  .810  .855  1.045 .800  1.330 .630  1.400
 1.790  .300  .770  .420  .840  .810  .845  1.040 .790  1.100 .660  1.120
 1.840  .310  .760  .430  .830  .800  .835  1.020 .775  1.040 .670  1.050
 1.880  .320  .730  .440  .800  .760  .800  .960  .740  .975  .640  .985
 1.905  .360  .680  .470  .740  .660  .730  .800  .660  .810  .580  .820
 1.925  .420  .580  .500  .640  .560  .620  .620  .560  .630  .500  .635
 1.935  .480  .450  .520  .500  .540  .500  .550  .450  .555  .420  .560
"""
COLS = ('zb', 'ws', 'zl', 'wl', 'zm', 'wm', 'zbt', 'wb', 'zr', 'wr', 'zt')
_rows = [[float(t) for t in ln.split()] for ln in TABLE.strip().splitlines() if not ln.lstrip().startswith('#')]
YS = [r[0] for r in _rows]
IP = {c: pchip(YS, [r[k + 1] for r in _rows]) for k, c in enumerate(COLS)}
Y0, Y1 = YS[0], YS[-1]


def prm(y):
    return {c: IP[c](y) for c in COLS}


# Section point indices (left half, 0 = bottom centre .. N = top centre).
J_K2, J_K3, J_K4, J_K5, J_K5G, J_K6G, J_K6, J_K7, N = 6, 9, 15, 19, 20, 26, 27, 28, 38
M = 2 * N  # points per full loop
TOP_P = 2.6


def top_curve(p, t):
    return V((p['wr'] * (1 - t), p['zr'] + (p['zt'] - p['zr']) * (1 - (1 - t) ** TOP_P)))


def top_z(y, x):
    """Height of the top surface (roof / glass / hood) at (x, y)."""
    p = prm(y)
    t = max(0.0, min(1.0, 1 - abs(x) / p['wr']))
    return top_curve(p, t).y


_sec_cache = {}


def half_section(y):
    key = round(y, 6)
    if key in _sec_cache:
        return _sec_cache[key]
    p = prm(y)
    zb, ws = p['zb'], p['ws']
    rc = min(0.045, ws * 0.1)
    xin = ws - rc
    pts = [V((xin * f, zb)) for f in (0.0, 0.37, 0.69)]
    for k in range(3):
        a = -math.pi / 2 + (math.pi / 2) * k / 3
        pts.append(V((xin + rc * math.cos(a), zb + rc + rc * math.sin(a))))
    K2, K3, K4, K5, K6 = (V((ws, zb + rc)), V((p['wl'], p['zl'])), V((p['wm'], p['zm'])), V((p['wb'], p['zbt'])),
                          V((p['wr'], p['zr'])))
    t3 = (K4 - K2) if (K4 - K2).length > 1e-6 else V((0, 1))
    pts += hermite(K2, K3, (0, 1), t3, 3)
    pts += hermite(K3, K4, t3, (K4 - K3) if (K4 - K3).length > 1e-6 else V((0, 1)), 6)
    d45 = (K5 - K4) if (K5 - K4).length > 1e-6 else V((0, 1))
    pts += hermite(K4, K5, d45.normalized() + V((0.25, 0)), d45.normalized() + V((-0.2, 0)), 4)
    d = K6 - K5
    L = max(d.length, 1e-6)
    dn = d / L if d.length > 1e-6 else V((0, 1))
    nrm = V((dn.y, -dn.x))

    def gl(t):
        return K5 + d * t + nrm * (0.02 * L * 4 * t * (1 - t))
    g0 = min(0.02, 0.2 * L) / L
    g1 = 1 - min(0.03, 0.25 * L) / L
    pts.append(K5)
    for k in range(7):
        pts.append(gl(g0 + (g1 - g0) * k / 6))
    pts.append(K6)
    t, acc, prev = 0.0, 0.0, top_curve(p, 0.0)
    while acc < 0.06 and t < 0.25:
        t += 0.002
        q = top_curve(p, t)
        acc += (q - prev).length
        prev = q
    for k in range(11):
        pts.append(top_curve(p, t + (1 - t) * (k / 10) ** 1.15))
    assert len(pts) == N + 1, len(pts)
    _sec_cache[key] = pts
    return pts


def side_x(y, z):
    """Outer body half-width at (y, z) on the flank."""
    h = half_section(y)
    if z <= h[J_K2].y:
        return h[J_K2].x
    for j in range(J_K2, J_K7):
        a, b = h[j], h[j + 1]
        if a.y <= z <= b.y and b.y > a.y:
            return a.x + (b.x - a.x) * (z - a.y) / (b.y - a.y)
    return h[J_K6].x


# Window / pillar layout along y.
SAIL = (-0.80, -0.63)
FDOOR = (-0.63, -0.03)
BPIL = (-0.03, 0.06)
RDOOR = (0.06, 0.85)
CPIL = (0.85, 1.00)
QA, QB, QC = 1.00, 1.36, 1.60      # quarter glass front / rear edge at the belt / D-pillar station
WSCR = (-0.80, -0.085)
RGLS = (1.60, 1.80)


def qline(f):
    return QB - 0.28 * f            # the quarter glass rear edge leans forward towards the roof


def warp_f(jh):
    if jh < J_K5G:
        return 0.0
    if jh <= J_K6G:
        return (jh - J_K5G) / (J_K6G - J_K5G)
    if jh <= J_K6:
        return 1.0
    return max(0.0, 1.0 - (jh - J_K6) / 4.0)


def warp(y, jh):
    t = qline(warp_f(jh))
    if QA < y < QB:
        return QA + (y - QA) * (t - QA) / (QB - QA)
    if QB <= y < QC:
        return t + (y - QB) * (QC - t) / (QC - QB)
    return y


def stations(n=78):
    ys = [Y0 + (Y1 - Y0) * k / 3000 for k in range(3001)]
    keys = ('zt', 'zb', 'wm', 'zr', 'wb', 'zbt')
    s = [0.0]
    prev = prm(ys[0])
    for a, b in zip(ys, ys[1:]):
        q = prm(b)
        s.append(s[-1] + math.sqrt((b - a) ** 2 + sum((q[c] - prev[c]) ** 2 for c in keys)))
        prev = q
    out, k = [], 0
    for i in range(n + 1):
        t = s[-1] * i / n
        while s[k] < t and k < len(s) - 1:
            k += 1
        out.append(ys[k])
    feats = [SAIL[0], SAIL[1], FDOOR[1], BPIL[1], RDOOR[1], QA, QB, QC, WSCR[1], RGLS[1]]
    for yc in AXLES:
        feats += [yc - ARCH_R, yc + ARCH_R]
    out = [y for y in out if all(abs(y - f) > 0.014 for f in feats)] + feats
    out = sorted(set(round(y, 5) for y in out))
    return out


def arch_inside(y, z):
    for yc in AXLES:
        dy, dz = y - yc, z - TYRE_R
        if dy * dy + dz * dz < ARCH_R ** 2 or (abs(dy) < ARCH_R and dz < 0):
            return yc
    return None


def jhalf_cell(j):
    return j if j < N else M - 1 - j


def jhalf_vert(j):
    return j if j <= N else M - j


def outer_kind(ym, jh):
    if J_K5G <= jh < J_K6G:
        if SAIL[0] < ym < SAIL[1]:
            return 'Gloss Black'
        if FDOOR[0] < ym < FDOOR[1] or RDOOR[0] < ym < RDOOR[1] or QA < ym < QB:
            return None
        if BPIL[0] < ym < BPIL[1] or CPIL[0] < ym < CPIL[1]:
            return 'Gloss Black'
        return 'Paint 1'
    if J_K5 <= jh < J_K5G:
        return 'Trim Black' if SAIL[0] < ym < QB else 'Paint 1'
    if J_K6G <= jh < J_K6:
        return 'Gloss Black' if SAIL[0] < ym < QB else 'Paint 1'
    if jh >= J_K7 and (WSCR[0] < ym < WSCR[1] or RGLS[0] < ym < RGLS[1]):
        return None
    return 'Paint 1'


def inner_kind(ym, jh):
    if jh >= J_K7:
        return 'Headliner'
    if jh >= J_K4 + 2:
        return 'Trim Grey'
    if -0.92 < ym < 0.96:
        return 'Door Card'
    return 'Trim Grey'


def inner_covers(ym, jh):
    if ym < -1.0:
        return False
    if ym < -0.80:
        return jh < J_K5
    lo = J_K4 if 1.0 < ym < 1.87 else J_K2
    return jh >= lo


# ------------------------------------------------------------------------------------------------ build
B = Builder()


def build_body():
    ys = stations()
    ni = len(ys)
    G = []
    for i, y in enumerate(ys):
        row = []
        for j in range(M):
            jh = jhalf_vert(j)
            yy = warp(y, jh) if QA < y < QC else y
            p = half_section(yy)[jh]
            row.append(V((p.x if j <= N else -p.x, yy, p.y)))
        G.append(row)

    def cell_centre(i, j):
        return (G[i][j] + G[i + 1][j] + G[i + 1][(j + 1) % M] + G[i][(j + 1) % M]) / 4

    kinds = {}
    removed = set()
    for i in range(ni - 1):
        ym = (ys[i] + ys[i + 1]) / 2
        for j in range(M):
            c = cell_centre(i, j)
            if abs(c.x) > 0.5 and arch_inside(c.y, c.z) is not None:
                removed.add((i, j))
                continue
            kinds[(i, j)] = outer_kind(ym, jhalf_cell(j))
    # Snap the arch openings onto true circles.
    for i in range(ni):
        for j in range(M):
            p = G[i][j]
            if abs(p.x) < 0.45 or p.z < 0.2 + 0.03 and jhalf_vert(j) < 4:
                continue
            adj = [(a, b) for a in (i - 1, i) for b in (j - 1, j) if 0 <= a < ni - 1]
            adj = [(a, b % M) for a, b in adj]
            if not adj:
                continue
            rem = [c in removed for c in adj]
            if not (any(rem) and not all(rem)):
                continue
            for yc in AXLES:
                dy, dz = p.y - yc, p.z - TYRE_R
                if abs(dy) < ARCH_R + 0.08 and dz < ARCH_R + 0.08:
                    if dz > 0:
                        r = math.hypot(dy, dz)
                        p.y, p.z = yc + dy * ARCH_R / r, TYRE_R + dz * ARCH_R / r
                    else:
                        p.y = yc + math.copysign(ARCH_R, dy)
    # Grid normals (outward).
    NRM = []
    for i in range(ni):
        row = []
        for j in range(M):
            a = G[min(ni - 1, i + 1)][j] - G[max(0, i - 1)][j]
            b = G[i][(j + 1) % M] - G[i][(j - 1) % M]
            n = a.cross(b)
            row.append(n.normalized() if n.length > 1e-9 else V((0, 0, 1)))
        NRM.append(row)

    def cells_mesh(cells, grid):
        idx, vs, fs = {}, [], []
        for (i, j) in cells:
            q = []
            for (a, b) in ((i, j), (i + 1, j), (i + 1, (j + 1) % M), (i, (j + 1) % M)):
                k = idx.get((a, b))
                if k is None:
                    k = idx[(a, b)] = len(vs)
                    vs.append(grid[a][b].copy())
                q.append(k)
            fs.append(tuple(q))
        return vs, fs

    by_mat = {}
    for c, k in kinds.items():
        if k:
            # Paint is split along the shoulder and belt lines so the normals break there: crisp creases.
            key = k
            if k == 'Paint 1' and -1.97 < ys[c[0]] < 1.89:
                jh = jhalf_cell(c[1])
                key = (k, 0 if jh < J_K4 else (1 if jh < J_K5 else 2))
            by_mat.setdefault(key, []).append(c)
    ref_v, ref_f = [], []
    for mat, cells in by_mat.items():
        m = cells_mesh(cells, G)
        B.add(mat if isinstance(mat, str) else mat[0], m)
        o = len(ref_v)
        ref_v += m[0]
        ref_f += [tuple(i + o for i in f) for f in m[1]]
    # End caps.
    for i, dy in ((0, -0.004), (ni - 1, 0.004)):
        ring = G[i]
        zc = sum(p.z for p in ring) / M
        cap = fan_cap(ring, V((0, ys[i] + dy, zc)), reverse=(i == 0))
        B.add('Paint 1', cap)
        o = len(ref_v)
        ref_v += cap[0]
        ref_f += [tuple(k + o for k in f) for f in cap[1]]

    # Inner trim shell (offset inwards) and the window reveals between the shells.
    Q = [[G[i][j] - NRM[i][j] * (0.045 if ys[i] < 1.75 else 0.02) for j in range(M)] for i in range(ni)]
    inner = {}
    for i in range(1, ni - 2):
        ym = (ys[i] + ys[i + 1]) / 2
        for j in range(M):
            jh = jhalf_cell(j)
            if (i, j) in removed or not inner_covers(ym, jh) or kinds.get((i, j)) is None:
                continue
            inner.setdefault(inner_kind(ym, jh), []).append((i, j))
    for mat, cells in inner.items():
        vs, fs = cells_mesh(cells, Q)
        B.add(mat, (vs, [tuple(reversed(f)) for f in fs]))
    holes = {c for c, k in kinds.items() if k is None}
    rv, rf = [], []
    for (i, j) in holes:
        for (a, b), nb in ((((i, j), (i + 1, j)), (i, j - 1)), (((i, j + 1), (i + 1, j + 1)), (i, j + 1)),
                           (((i, j), (i, j + 1)), (i - 1, j)), (((i + 1, j), (i + 1, j + 1)), (i + 1, j))):
            nb = (nb[0], nb[1] % M)
            if nb in holes:
                continue
            a = (a[0], a[1] % M)
            b = (b[0], b[1] % M)
            o = len(rv)
            rv += [G[a[0]][a[1]], G[b[0]][b[1]], Q[b[0]][b[1]], Q[a[0]][a[1]]]
            rf.append((o, o + 1, o + 2, o + 3))
    B.add('Trim Black', (rv, rf))

    # Glass: each opening plus one cell of overlap under the frames, set slightly inside the skin.
    glass_cells = set()
    for (i, j) in holes:
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                c = (i + di, (j + dj) % M)
                if 0 <= c[0] < ni - 1 and c not in removed:
                    glass_cells.add(c)
    Gg = [[G[i][j] - NRM[i][j] * 0.005 for j in range(M)] for i in range(ni)]
    B.add('Glass', cells_mesh(sorted(glass_cells), Gg))
    return Projector(ref_v, ref_f), ys


# Projection frames: (origin, u axis, v axis, ray direction); 2D coords are (u, v).
F_FRONT = (V((0, -4, 0)), V((1, 0, 0)), V((0, 0, 1)), V((0, 1, 0)))
F_REAR = (V((0, 4, 0)), V((1, 0, 0)), V((0, 0, 1)), V((0, -1, 0)))
F_LEFT = (V((4, 0, 0)), V((0, 1, 0)), V((0, 0, 1)), V((-1, 0, 0)))
F_RIGHT = (V((-4, 0, 0)), V((0, 1, 0)), V((0, 0, 1)), V((1, 0, 0)))
F_TOP = (V((0, 0, 4)), V((1, 0, 0)), V((0, 1, 0)), V((0, 0, -1)))


def both(mat, mesh):
    B.add(mat, mesh)
    B.add(mat, mirror_x(mesh))


def mirror_poly(poly):
    return [(-x, y) for (x, y) in reversed(poly)]


GLYPHS = {
    'R': [[(0, 0), (0, 1), (.75, 1), (1, .85), (1, .62), (.75, .5), (0, .5)], [(.45, .5), (1, 0)]],
    'J': [[(.2, 1), (1, 1)], [(.7, 1), (.7, .18), (.5, 0), (.15, 0), (0, .2)]],
    '4': [[(.75, 0), (.75, 1), (0, .32), (1, .32)]],
    '0': [[(.2, 0), (.8, 0), (1, .2), (1, .8), (.8, 1), (.2, 1), (0, .8), (0, .2), (.2, 0)]],
    'C': [[(1, .85), (.8, 1), (.2, 1), (0, .8), (0, .2), (.2, 0), (.8, 0), (1, .15)]],
    'Q': [[(.2, 0), (.8, 0), (1, .2), (1, .8), (.8, 1), (.2, 1), (0, .8), (0, .2), (.2, 0)], [(.55, .3), (1, -.05)]],
    '2': [[(0, .8), (.2, 1), (.8, 1), (1, .8), (1, .6), (0, 0), (1, 0)]],
    '7': [[(0, 1), (1, 1), (.35, 0)]],
    '1': [[(.2, .78), (.55, 1), (.55, 0)], [(.2, 0), (.9, 0)]],
    '8': [[(.2, .5), (.05, .66), (.05, .85), (.22, 1), (.78, 1), (.95, .85), (.95, .66), (.8, .5), (.2, .5), (0, .3),
           (0, .15), (.2, 0), (.8, 0), (1, .15), (1, .3), (.8, .5)]],
}


def plate(P, frame, cx, cy, mirror_u=False):
    """Indian commercial plate (yellow, black characters) of 500 x 120 mm, raised off the surface."""
    B.add('Plate Yellow', P.patch(frame, rrect(cx, cy, 0.50, 0.12, 0.012), offset=0.010, res=0.03, rim=0.012))
    B.add('Gloss Black', P.ribbon(frame, rrect(cx, cy, 0.485, 0.105, 0.01), 0.004, lift=0.0115, step=0.02, closed=True))
    text = 'RJ40CQ2718'
    gaps = [0, 0, 1, 0, 1, 0, 1, 0, 0, 0]
    cw, ch, sp = 0.030, 0.062, 0.0085
    total = len(text) * cw + (len(text) - 1) * sp + sum(gaps) * 0.022
    x = cx - total / 2
    for c, g in zip(text, gaps):
        x += g * 0.022
        for stroke in GLYPHS[c]:
            pts = [(x + px * cw, cy - ch / 2 + py * ch) for (px, py) in stroke]
            if mirror_u:
                pts = [(2 * cx - u, v) for (u, v) in pts]
            B.add('Gloss Black', P.ribbon(frame, pts, 0.0055, lift=0.0118, step=0.006))
        x += cw + sp


def badge(P, frame, cx, cy, s=1.0):
    B.add('Chrome', P.ribbon(frame, ellipse(cx, cy, 0.046 * s, 0.028 * s, 28), 0.006 * s, lift=0.006, step=0.008,
                             closed=True))
    B.add('Chrome', P.ribbon(frame, [(cx - 0.028 * s, cy - 0.008 * s), (cx, cy + 0.012 * s), (cx + 0.028 * s, cy - 0.008 * s)],
                             0.006 * s, lift=0.006, step=0.006))


def build_exterior(P):
    zr, zbt = IP['zr'], IP['zbt']
    # ---- panel gaps (dark grooves)
    gw = 0.0045
    rail = [(y, zr(y) - 0.003) for y in [SAIL[0] + k * 0.02 for k in range(int((0.015 - SAIL[0]) / 0.02) + 1)]]
    fdoor = [(-0.92, 0.335), (-0.92, zbt(-0.92) - 0.012), (SAIL[0], zr(SAIL[0]) - 0.004)] + rail + \
            [(0.015, zr(0.015) - 0.003), (0.015, 0.335), (-0.92, 0.335)]
    rail2 = [(y, zr(y) - 0.003) for y in [0.015 + k * 0.02 for k in range(int((0.96 - 0.015) / 0.02) + 1)]]
    rdoor = rail2 + [(0.96, zr(0.96) - 0.003), (0.96, 0.335), (0.015, 0.335)]
    front_seam = [(-1.44 - ARCH_R * math.cos(math.radians(38)), TYRE_R + ARCH_R * math.sin(math.radians(38)) + 0.01),
                  (-1.80, 0.665), (-1.90, 0.675), (-1.975, 0.69)]
    rear_seam = [(1.44 + ARCH_R * math.cos(math.radians(40)), TYRE_R + ARCH_R * math.sin(math.radians(40)) + 0.01),
                 (1.82, 0.595), (1.895, 0.585)]
    for path in (fdoor, rdoor, front_seam, rear_seam):
        g = P.ribbon(F_LEFT, path, gw, lift=0.0008, step=0.012)
        both('Panel Gap', g)
    # hood (seen from the top)
    hood = []
    for y in [-0.865 - k * 0.03 for k in range(37)]:
        if y < -1.93:
            break
        hood.append((IP['wr'](y) - 0.006, y))
    hood_full = hood + [(0.70, -1.962), (0.3, -1.968), (-0.3, -1.968), (-0.70, -1.962)] + \
        [(-x, y) for (x, y) in reversed(hood)] + [(-0.5, -0.865), (0.5, -0.865), hood[0]]
    B.add('Panel Gap', P.ribbon(F_TOP, hood_full, gw, lift=0.0008, step=0.012))
    # cowl panel between hood and windscreen
    cw = IP['wr'](-0.83) - 0.012
    B.add('Trim Black', P.patch(F_TOP, rrect(0, -0.8335, 2 * cw, 0.055, 0.01), offset=0.002, res=0.05))
    # tailgate and rear bumper seams (from behind)
    tg = [(-0.52, 0.83), (-0.50, 0.62), (0.50, 0.62), (0.52, 0.83)]
    B.add('Panel Gap', P.ribbon(F_REAR, tg, gw, lift=0.0008, step=0.012))
    B.add('Panel Gap', P.ribbon(F_REAR, [(-0.79, 0.578), (0.79, 0.578)], gw, lift=0.0008, step=0.012))
    # fuel flap (right rear quarter)
    B.add('Panel Gap', P.ribbon(F_RIGHT, rrect(1.30, 0.885, 0.17, 0.115, 0.025), gw, lift=0.0008, step=0.01,
                                closed=True))

    # ---- headlamps (front view, left lamp; mirrored)
    HL = [(0.395, 0.752), (0.60, 0.770), (0.785, 0.792), (0.815, 0.772), (0.805, 0.728), (0.64, 0.706), (0.46, 0.688),
          (0.388, 0.708)]
    both('Lamp Housing', P.patch(F_FRONT, HL, offset=0.004, res=0.02, rim=0.012))
    inner = offset_poly(HL, -0.007)
    both('Chrome', P.patch(F_FRONT, inner, offset=0.0055, res=0.02))
    both('Headlight', P.ribbon(F_FRONT, [(0.41, 0.744), (0.60, 0.761), (0.79, 0.782)], 0.009, lift=0.0075, step=0.01))
    both('Signallight', P.patch(F_FRONT, [(0.74, 0.726), (0.80, 0.733), (0.803, 0.764), (0.75, 0.758)], offset=0.007,
                                res=0.02))
    for (lx, lz, lr) in ((0.505, 0.718, 0.024), (0.625, 0.729, 0.026)):
        loc, nor = P.hit(F_FRONT, lx, lz)
        if loc is not None:
            both('Headlight', sphere(loc + nor * 0.004, lr, 12, 6, scale=(1, 0.55, 1)))
            both('Lamp Housing', torus(loc + nor * 0.008, nor, lr + 0.002, 0.003, 16, 4))
    # fog lamps
    for side in (1, -1):
        loc, nor = P.hit(F_FRONT, 0.655 * side, 0.405)
        if loc is not None:
            B.add('Trim Black', torus(loc + nor * 0.004, nor, 0.046, 0.009, 18, 6))
            B.add('Headlight', disc(loc + nor * 0.006, nor, 0.037, 16))
            B.add('Chrome', torus(loc + nor * 0.007, nor, 0.038, 0.003, 18, 4))
    # upper grille, lower intake, skid plate
    UG = [(-0.345, 0.700), (0.345, 0.700), (0.36, 0.69), (0.30, 0.600), (-0.30, 0.600), (-0.36, 0.69)]
    B.add('Gloss Black', P.patch(F_FRONT, UG, offset=0.003, res=0.025, rim=0.010))
    for zz, hw in ((0.625, 0.31), (0.65, 0.325), (0.675, 0.34)):
        B.add('Chrome', P.ribbon(F_FRONT, [(-hw, zz), (hw, zz)], 0.006, lift=0.007, step=0.03))
    badge(P, F_FRONT, 0.0, 0.652)
    B.add('Chrome', P.ribbon(F_FRONT, [(-0.392, 0.712), (-0.30, 0.713), (0.30, 0.713), (0.392, 0.712)], 0.011,
                             lift=0.0065, step=0.02))
    LI = [(-0.56, 0.50), (0.56, 0.50), (0.575, 0.49), (0.49, 0.335), (-0.49, 0.335), (-0.575, 0.49)]
    B.add('Trim Black', P.patch(F_FRONT, LI, offset=0.003, res=0.025, rim=0.010))
    for zz in (0.375, 0.415, 0.455):
        hw = 0.49 + (zz - 0.335) / 0.165 * 0.08
        B.add('Gloss Black', P.ribbon(F_FRONT, [(-hw, zz), (hw, zz)], 0.008, lift=0.0075, step=0.03))
    for xx in [-0.45 + 0.1 * k for k in range(10)]:
        B.add('Gloss Black', P.ribbon(F_FRONT, [(xx, 0.34), (xx * 1.08, 0.495)], 0.008, lift=0.0075, step=0.03))
    B.add('Accent Silver', P.ribbon(F_FRONT, [(-0.44, 0.312), (0.44, 0.312)], 0.022, lift=0.003, step=0.03))
    plate(P, F_FRONT, 0.0, 0.51)

    # ---- rear: tail lamps, plate recess, garnish, reflectors, diffuser
    TL = [(0.53, 1.000), (0.68, 1.012), (0.765, 1.015), (0.795, 0.965), (0.822, 0.88), (0.80, 0.835), (0.62, 0.805),
          (0.55, 0.83)]
    both('Lamp Housing', P.patch(F_REAR, TL, offset=0.004, res=0.02, rim=0.012))
    both('Brakelight', P.patch(F_REAR, offset_poly(TL, -0.008), offset=0.0055, res=0.02))
    both('Signallight', P.ribbon(F_REAR, [(0.56, 0.975), (0.70, 0.985), (0.77, 0.985)], 0.012, lift=0.007, step=0.01))
    both('Chrome', P.patch(F_REAR, rrect(0.60, 0.848, 0.07, 0.03, 0.008), offset=0.007, res=0.02))
    both('Lamp Housing', P.ribbon(F_REAR, [(0.58, 0.915), (0.80, 0.915)], 0.004, lift=0.0068, step=0.01))
    B.add('Trim Black', P.patch(F_REAR, rrect(0, 0.70, 0.56, 0.155, 0.02), offset=0.0015, res=0.03))
    plate(P, F_REAR, 0.0, 0.70, mirror_u=True)
    B.add('Chrome', P.ribbon(F_REAR, [(-0.30, 0.805), (0.30, 0.805)], 0.018, lift=0.004, step=0.02))
    badge(P, F_REAR, 0.0, 0.93)
    for side in (1, -1):
        B.add('Reflector Red', P.patch(F_REAR, rrect(0.70 * side, 0.45, 0.11, 0.028, 0.01), offset=0.003, res=0.03))
    B.add('Trim Black', P.patch(F_REAR, [(-0.62, 0.42), (0.62, 0.42), (0.55, 0.345), (-0.55, 0.345)], offset=0.003,
                                res=0.04, rim=0.008))
    # exhaust (right side)
    B.add('Chrome', cyl(V((-0.45, 1.70, 0.255)), V((-0.45, 1.965, 0.27)), 0.028, 14))
    B.add('Trim Black', disc(V((-0.45, 1.966, 0.27)), V((0, 1, 0)), 0.022, 12))
    B.add('Trim Black', cyl(V((-0.20, 0.0, 0.19)), V((-0.45, 1.70, 0.255)), 0.025, 8, cap=False))
    B.add('Trim Black', rbox((0.26, 0.42, 0.13), 0.03, 2, center=(-0.42, 1.42, 0.24)))

    # ---- roof spoiler with the high-mounted stop lamp
    rings = []
    xs = [-0.60, -0.58, -0.5, -0.3, -0.1, 0.1, 0.3, 0.5, 0.58, 0.60]
    for x in xs:
        z0 = top_z(1.50, x)
        endk = 0.55 if abs(x) > 0.59 else 1.0
        sec = [(1.47, z0 - 0.004), (1.56, z0 + 0.012 * endk), (1.66, z0 + 0.002), (1.705, z0 - 0.022),
               (1.67, z0 - 0.036), (1.62, top_z(1.61, x) - 0.002), (1.55, z0 - 0.012)]
        rings.append([V((x, y, z)) for (y, z) in sec])
    B.add('Paint 1', loft(rings, cap0=True, cap1=True))
    B.add('Brakelight', rbox((0.30, 0.012, 0.012), 0.004, 1, center=(0, 1.69, top_z(1.50, 0) - 0.03)))

    # ---- mirrors, door handles, cladding, arches (left; mirrored)
    left = Builder()

    def L(mat, mesh):
        left.add(mat, mesh)

    ys_m, zs_m = -0.715, 1.00
    xb = side_x(ys_m, zs_m)
    L('Trim Black', rbox((0.05, 0.10, 0.06), 0.012, 2, center=(xb + 0.02, ys_m, zs_m + 0.02)))
    L('Trim Black', rbox((0.07, 0.05, 0.03), 0.01, 2, center=(xb + 0.06, ys_m + 0.01, zs_m + 0.035)))
    hc = V((xb + 0.125, ys_m + 0.015, zs_m + 0.06))
    L('Paint 1', rbox((0.165, 0.085, 0.112), 0.035, 3, center=hc))
    L('Chrome', rbox((0.14, 0.006, 0.088), 0.01, 1, center=hc + V((0.0, 0.043, 0.0))))
    L('Gloss Black', rbox((0.158, 0.012, 0.105), 0.03, 2, center=hc + V((0.0, 0.037, 0.0))))
    L('Signallight', rbox((0.10, 0.012, 0.008), 0.003, 1, center=hc + V((0.02, -0.034, -0.05))))
    for (yh, key) in ((-0.30, True), (0.64, False)):
        zh = 0.925
        xh = side_x(yh, zh)
        L('Trim Black', P.patch(F_LEFT, ellipse(yh, zh, 0.072, 0.026, 20), offset=0.0012, res=0.03))
        L('Chrome', rbox((0.022, 0.135, 0.028), 0.011, 2, center=(xh + 0.012, yh, zh + 0.003)))
    # sill cladding and arch cladding
    L('Trim Black', P.patch(F_LEFT, rrect(0.0, 0.278, 2.04, 0.085, 0.02), offset=0.004, res=0.04, rim=0.006))
    for yc in AXLES:
        ro, ri = ARCH_R + 0.048, ARCH_R + 0.002
        zlow = 0.27 if yc < 0 else 0.30
        outer = [(yc - ro * math.cos(math.pi * k / 20), TYRE_R + ro * math.sin(math.pi * k / 20)) for k in range(21)]
        inner = [(yc - ri * math.cos(math.pi * k / 20), TYRE_R + ri * math.sin(math.pi * k / 20)) for k in range(21)]
        poly = [(yc - ro, zlow)] + outer + [(yc + ro, zlow), (yc + ri, zlow)] + list(reversed(inner)) + [(yc - ri, zlow)]
        L('Trim Black', P.patch(F_LEFT, poly, offset=0.006, res=0.03, rim=0.008))
        # wheel-house liner
        rl = ARCH_R + 0.012
        path = [V((yc - rl, 0.22)), V((yc - rl, TYRE_R))]
        path += [V((yc - rl * math.cos(math.pi * k / 16), TYRE_R + rl * math.sin(math.pi * k / 16))) for k in range(1, 16)]
        path += [V((yc + rl, TYRE_R)), V((yc + rl, 0.22))]
        ring_in = [V((0.50, p.x, p.y)) for p in path]
        ring_out = [V((side_x(p.x, max(p.y, 0.25)) - 0.004, p.x, p.y)) for p in path]
        L('Trim Black', loft([ring_in, ring_out], close_v=False))
        L('Trim Black', fan_cap(ring_in, V((0.50, yc, TYRE_R - 0.02))))
        # mud flap behind the wheel
        yf = yc + 0.39
        L('Trim Black', rbox((0.17, 0.008, 0.16), 0.004, 1, center=(0.745, yf, 0.21 if yc < 0 else 0.23)))
    for (_g, mat), mesh in left.parts.items():
        both(mat, mesh)
    # driver's door key barrel (right side)
    xk = side_x(-0.20, 0.928)
    B.add('Chrome', cyl(V((-xk + 0.002, -0.20, 0.928)), V((-xk - 0.008, -0.20, 0.928)), 0.009, 10))

    # ---- wipers
    for (x0, x1) in ((-0.44, 0.10), (0.10, 0.60)):
        piv = V((x0, -0.835, top_z(-0.835, x0) + 0.012))
        blade = [V((x, -0.765, top_z(-0.765, x) + 0.014)) for x in [x0 + 0.03 + (x1 - x0 - 0.03) * k / 8 for k in range(9)]]
        B.add('Trim Black', tube([piv, blade[4] + V((0, 0, 0.008))], 0.006, 6))
        B.add('Trim Black', tube(blade, 0.0055, 6))
    # rear wiper
    pts = [V((0.32 * t, 1.785 - 0.12 * t, 0)) for t in [k / 6 for k in range(7)]]
    pts = [V((p.x, p.y, top_z(p.y, p.x) + 0.014)) for p in pts]
    B.add('Trim Black', tube(pts, 0.006, 6))


# ------------------------------------------------------------------------------------------------ wheels

def wheel_parts():
    parts = {}

    def add(mat, mesh):
        parts.setdefault(mat, []).append(mesh)
    prof = [(-0.080, 0.212), (-0.097, 0.25), (-0.099, 0.295), (-0.089, 0.326), (-0.066, 0.340), (-0.036, 0.340),
            (-0.031, 0.332), (-0.026, 0.340), (0.026, 0.340), (0.031, 0.332), (0.036, 0.340), (0.066, 0.340),
            (0.089, 0.326), (0.099, 0.295), (0.097, 0.25), (0.080, 0.212)]
    segs = 44
    rings = []
    for k in range(segs):
        a = 2 * math.pi * k / segs
        c, s = math.cos(a), math.sin(a)
        ring = []
        for (x, r) in prof:
            if r >= 0.3395 and k % 2 == 1 and abs(x) < 0.07:
                r -= 0.004
            ring.append(V((x, r * c, r * s)))
        rings.append(ring)
    add('Tire', loft(rings, close_u=True, close_v=False))
    # rim barrel and lip
    rim = [(-0.082, 0.212), (-0.080, 0.199), (-0.068, 0.189), (0.050, 0.189), (0.074, 0.197), (0.085, 0.213),
           (0.089, 0.209), (0.082, 0.193)]
    add('Alloy', loft(lathe_x(rim, 28), close_u=True, close_v=False))
    # ten spokes in five pairs
    for p in range(5):
        for sgn in (-1, 1):
            phi = 2 * math.pi * p / 5 + sgn * math.radians(7)
            radial = V((0, math.cos(phi), math.sin(phi)))
            tang = V((0, -math.sin(phi), math.cos(phi)))
            srings = []
            for k in range(5):
                r = 0.058 + (0.192 - 0.058) * k / 4
                w = 0.023 - 0.008 * k / 4
                xf_ = 0.050 + 0.026 * (k / 4) ** 0.8
                c = radial * r + tang * (-sgn * 0.010 * (1 - k / 4))
                sec = [(-w, xf_ - 0.013), (-w * 0.85, xf_), (0, xf_ + 0.004), (w * 0.85, xf_), (w, xf_ - 0.013),
                       (w * 0.5, xf_ - 0.03), (-w * 0.5, xf_ - 0.03)]
                srings.append([c + tang * u + V((x, 0, 0)) for (u, x) in sec])
            add('Alloy', loft(srings, cap0=True))
    add('Alloy', cyl(V((0.020, 0, 0)), V((0.056, 0, 0)), 0.068, 20))
    add('Chrome', cyl(V((0.056, 0, 0)), V((0.064, 0, 0)), 0.03, 16))
    add('Gloss Black', disc(V((0.0645, 0, 0)), V((1, 0, 0)), 0.022, 12))
    for k in range(4):
        a = 2 * math.pi * k / 4 + math.pi / 4
        c = V((0, 0.044 * math.cos(a), 0.044 * math.sin(a)))
        add('Chrome', cyl(c + V((0.054, 0, 0)), c + V((0.066, 0, 0)), 0.0085, 6))
    # brake disc, hat, dust shield, caliper
    dr = [(-0.012, 0.075), (-0.012, 0.145), (0.010, 0.145), (0.010, 0.075)]
    add('Disc', loft(lathe_x(dr, 32), close_u=True, close_v=False))
    add('Disc', cyl(V((0.010, 0, 0)), V((0.030, 0, 0)), 0.075, 16))
    add('Trim Black', disc(V((-0.05, 0, 0)), V((-1, 0, 0)), 0.16, 20))
    ang = math.radians(35)
    cm = frame_matrix(V((0.0, 0.122 * math.cos(ang), 0.122 * math.sin(ang))), V((1, 0, 0)),
                      V((0, -math.sin(ang), math.cos(ang))))
    add('Caliper', rbox((0.050, 0.105, 0.042), 0.012, 2, M=cm))
    return {m: join(*ms) for m, ms in parts.items()}


# ------------------------------------------------------------------------------------------------ interior

def build_interior():
    # floor (carpet) with the transmission tunnel and the boot floor
    yf = [-1.00, -0.92, -0.80, -0.60, -0.20, 0.30, 0.60, 0.66, 1.08, 1.14, 1.86]
    zf = [0.50, 0.40, 0.26, 0.26, 0.26, 0.26, 0.26, 0.31, 0.31, 0.42, 0.42]
    rings = []
    for y, z in zip(yf, zf):
        h = 0.12 if y < 0.3 else (0.06 if y < 0.62 else 0.0)
        w = 0.80 if y < 1.7 else 0.74
        xs = [-w, -0.40, -0.16, -0.10, 0.10, 0.16, 0.40, w]
        hs = [0, 0, 0, h, h, 0, 0, 0]
        rings.append([V((x, y, z + hh)) for x, hh in zip(xs, hs)])
    B.add('Carpet', loft(rings, close_v=False))
    # firewall and boot sides over the wheel houses
    B.add('Dash', rbox((1.60, 0.02, 0.16), 0.0, 0, center=(0, -1.00, 0.58)))
    for s in (1, -1):
        B.add('Carpet', rbox((0.012, 0.80, 0.40), 0.0, 0, center=(0.49 * s, 1.47, 0.62)))
        B.add('Carpet', rbox((0.32, 0.80, 0.012), 0.0, 0, center=(0.64 * s, 1.47, 0.815)))

    # dashboard: a loft across the cabin of a side profile
    prof = [(-0.86, 0.945), (-0.74, 0.975), (-0.60, 0.990), (-0.50, 0.985), (-0.458, 0.966), (-0.442, 0.932),
            (-0.440, 0.880), (-0.455, 0.830), (-0.50, 0.75), (-0.56, 0.66), (-0.64, 0.58), (-0.76, 0.54), (-0.99, 0.52)]
    xs = [-0.785 + 1.57 * k / 26 for k in range(27)]
    rings = []
    for x in xs:
        ring = []
        for (y, z) in prof:
            ring.append(V((x, y, z)))
        rings.append(ring)
    dash = loft(rings, close_v=False)
    # close the ends
    dash = join(dash, (rings[0], [tuple(range(len(prof)))]), (rings[-1], [tuple(reversed(range(len(prof))))]))
    B.add('Dash', dash)
    # silver accent strips and glovebox outline
    B.add('Accent Silver', rbox((0.58, 0.006, 0.018), 0.003, 1, center=(0.45, -0.4385, 0.885)))
    B.add('Accent Silver', rbox((0.18, 0.006, 0.018), 0.003, 1, center=(-0.665, -0.4385, 0.885)))
    gb = rrect(0.44, 0.77, 0.36, 0.15, 0.02)
    for a, b in zip(gb, gb[1:] + gb[:1]):
        # glovebox gap on the sloped lower dash (y follows the profile at that height)
        def yat(z):
            for (y1, z1), (y2, z2) in zip(prof, prof[1:]):
                if z2 <= z <= z1:
                    return y1 + (y2 - y1) * (z - z1) / (z2 - z1) + 0.003
            return -0.45
        pa = V((a[0], yat(a[1]), a[1]))
        pb = V((b[0], yat(b[1]), b[1]))
        B.add('Panel Gap', tube([pa, pb], 0.002, 4, cap=False))
    # instrument binnacle
    bprof = [(-0.575, 0.985), (-0.545, 1.058), (-0.48, 1.080), (-0.432, 1.068), (-0.418, 1.050), (-0.428, 1.044)]
    bx = [-0.55, -0.53, -0.45, -0.36, -0.27, -0.19, -0.17]
    brings = []
    for x in bx:
        k = 1.0 if -0.535 < x < -0.185 else 0.55
        brings.append([V((x, y, 0.985 + (z - 0.985) * k)) for (y, z) in bprof])
    B.add('Dash', loft(brings, close_v=False, cap0=True, cap1=True))
    # cluster face (tilted towards the driver) with two dials and a centre display
    fn = V((0, 0.94, 0.34)).normalized()
    fu = V((0, -0.34, 0.94)).normalized()
    fc = V((-0.36, -0.468, 1.010))
    fM = frame_matrix(fc, V((1, 0, 0)), fu)      # local Z points away from the driver
    B.add('Screen', xf(rbox((0.34, 0.095, 0.012), 0.008, 1, center=(0, 0, 0.006)), fM))
    for dx in (-0.085, 0.085):
        c = fc + V((dx, 0, 0)) + fn * 0.002
        B.add('Chrome', torus(c, fn, 0.040, 0.0032, 28, 4))
        for k in range(11):
            a = math.radians(225 - 27 * k)
            tp = c + V((math.cos(a) * 0.030, 0, 0)) + fu * (math.sin(a) * 0.030)
            tq = c + V((math.cos(a) * 0.035, 0, 0)) + fu * (math.sin(a) * 0.035)
            B.add('Headliner', tube([tp, tq], 0.0016, 4, cap=False))
        a = math.radians(200)
        B.add('Reflector Red', tube([c + fn * 0.003, c + fn * 0.003 + V((math.cos(a) * 0.029, 0, 0)) + fu * (math.sin(a) * 0.029)],
                                    0.0018, 4))
        B.add('Dash', disc(c + fn * 0.004, fn, 0.008, 10))
    B.add('Gloss Black', xf(rbox((0.06, 0.05, 0.004), 0.004, 1, center=(0, 0, -0.002)), fM))
    # infotainment tablet
    tM = frame_matrix(V((0.0, -0.548, 1.072)), V((1, 0, 0)), V((0, 0.22, 1)))
    B.add('Gloss Black', xf(rbox((0.235, 0.145, 0.02), 0.01, 2), tM))
    B.add('Screen', xf(rbox((0.21, 0.12, 0.004), 0.003, 1, center=(0, 0, -0.011)), tM))
    B.add('Dash', rbox((0.07, 0.035, 0.03), 0.01, 1, center=(0, -0.552, 0.995)))
    # air vents
    for vx in (-0.085, 0.085):
        B.add('Gloss Black', rbox((0.13, 0.02, 0.05), 0.012, 2, center=(vx, -0.436, 0.905)))
        for k in range(3):
            B.add('Trim Black', rbox((0.115, 0.012, 0.004), 0.0, 0, center=(vx, -0.428, 0.892 + 0.013 * k)))
    for vx in (-0.66, 0.66):
        c = V((vx, -0.436, 0.905))
        B.add('Chrome', torus(c, V((0, 1, 0)), 0.036, 0.005, 20, 4))
        B.add('Gloss Black', disc(c + V((0, 0.002, 0)), V((0, 1, 0)), 0.033, 16))
        B.add('Trim Black', rbox((0.06, 0.01, 0.006), 0.0, 0, center=(vx, -0.43, 0.905)))
    # centre stack and console
    sM = frame_matrix(V((0, -0.535, 0.65)), V((1, 0, 0)), V((0, -0.34, 0.94)))   # local -Z faces the cabin
    B.add('Dash', xf(rbox((0.26, 0.50, 0.15), 0.03, 2), sM))
    nd = (sM.to_3x3() @ V((0, 0, -1))).normalized()
    for k, kx in enumerate((-0.075, 0.0, 0.075)):
        p = sM @ V((kx, -0.03, -0.074))
        B.add('Accent Silver', cyl(p, p + nd * 0.022, 0.022 if k != 1 else 0.016, 14))
    B.add('Gloss Black', xf(rbox((0.20, 0.045, 0.012), 0.006, 1, center=(0, 0.06, -0.078)), sM))
    B.add('Reflector Red', xf(rbox((0.03, 0.018, 0.012), 0.004, 1, center=(0, 0.06, -0.085)), sM))
    B.add('Dash', rbox((0.21, 0.82, 0.15), 0.03, 2, center=(0, -0.18, 0.37)))
    for cyy in (-0.07, 0.03):
        B.add('Gloss Black', disc(V((0, cyy, 0.4455)), V((0, 0, 1)), 0.036, 16))
    # gear lever
    B.add('Seat Bolster', cyl(V((0, -0.30, 0.445)), V((0, -0.31, 0.51)), 0.058, 12, r1=0.02))
    B.add('Chrome', cyl(V((0, -0.31, 0.51)), V((0, -0.325, 0.60)), 0.0085, 8))
    B.add('Dash', sphere(V((0, -0.328, 0.618)), 0.029, 12, 8, scale=(1, 1, 0.9)))
    B.add('Chrome', torus(V((0, -0.327, 0.6)), V((0, -0.16, 1)), 0.022, 0.003, 14, 4))
    # handbrake (between the seats)
    B.add('Dash', cyl(V((0, 0.19, 0.452)), V((0, 0.02, 0.515)), 0.017, 8))
    B.add('Seat Bolster', cyl(V((0, 0.10, 0.485)), V((0, 0.0, 0.522)), 0.021, 10))
    B.add('Chrome', cyl(V((0, 0.0, 0.522)), V((0, -0.012, 0.527)), 0.008, 8))

    # pedals (right-hand drive: clutch, brake, accelerator from the driver's left)
    for (px, kind) in ((-0.205, 'c'), (-0.325, 'b'), (-0.465, 'a')):
        if kind == 'a':
            pm = frame_matrix(V((px, -0.865, 0.40)), V((1, 0, 0)), V((0, -0.45, 0.89)))
            B.add('Trim Black', xf(rbox((0.055, 0.17, 0.014), 0.005, 1), pm @ Matrix(((1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1)))))
            B.add('Lamp Housing', tube([V((px, -0.83, 0.48)), V((px, -0.80, 0.62))], 0.006, 6))
        else:
            B.add('Lamp Housing', tube([V((px, -0.79, 0.62)), V((px, -0.80, 0.50)), V((px, -0.835, 0.42))], 0.007, 6))
            pm = frame_matrix(V((px, -0.842, 0.405)), V((1, 0, 0)), V((0, -0.3, 0.95)))
            B.add('Trim Black', xf(rbox((0.07 if kind == 'c' else 0.085, 0.075, 0.016), 0.006, 1), pm))
    B.add('Trim Black', rbox((0.08, 0.18, 0.015), 0.005, 1, center=(-0.69, -0.83, 0.33),
                             M=None))

    # steering wheel (its own group, turned about SteeringWheel -> SteeringAxis)
    a = math.radians(24)
    H = V((-0.36, -0.40, 0.852))
    Nw = V((0, math.cos(a), -math.sin(a)))      # towards the driver
    Uw = V((0, math.sin(a), math.cos(a)))       # wheel "up"
    Xw = V((1, 0, 0))
    B.add('Seat Bolster', torus(H, Nw, 0.182, 0.0145, 40, 8, ry=0.0125), group='steer')
    for ang_d in (0, 180, 270):
        ad = math.radians(ang_d)
        rd = Xw * math.cos(ad) + Uw * math.sin(ad)
        tg = Nw.cross(rd).normalized()
        srings = []
        for k in range(4):
            r = 0.055 + (0.172 - 0.055) * k / 3
            c = H + rd * r - Nw * (0.026 * (1 - k / 3))
            w = (0.03 if ang_d == 270 else 0.024) - 0.006 * k / 3
            srings.append([c + tg * (w * math.cos(t)) + Nw * (0.008 * math.sin(t)) for t in [2 * math.pi * q / 8 for q in range(8)]])
        B.add('Dash', loft(srings, cap0=True, cap1=True), group='steer')
    hM = frame_matrix(H - Nw * 0.012, Xw, Uw)
    B.add('Dash', xf(rbox((0.125, 0.10, 0.05), 0.022, 3), hM), group='steer')
    B.add('Chrome', torus(H + Nw * 0.014, Nw, 0.016, 0.003, 16, 4), group='steer')
    B.add('Accent Silver', xf(rbox((0.02, 0.008, 0.004), 0.002, 1, center=(-0.075, -0.012, 0.02)), hM), group='steer')
    B.add('Accent Silver', xf(rbox((0.02, 0.008, 0.004), 0.002, 1, center=(0.075, -0.012, 0.02)), hM), group='steer')
    col = -Nw
    B.add('Dash', cyl(H + col * 0.045, H + col * 0.26, 0.042, 12, r1=0.05))
    for s in (1, -1):
        p0 = H + col * 0.075 + Xw * 0.04 * s
        B.add('Trim Black', tube([p0, p0 + Xw * 0.11 * s + Uw * 0.01], 0.0065, 6))

    # seats
    def front_seat(x0):
        ys0 = 0.06
        cM = frame_matrix(V((x0, -0.18, 0.47)), V((1, 0, 0)), V((0, -1, 0.10)))
        B.add('Seat Fabric', xf(rbox((0.36, 0.46, 0.10), 0.035, 3), cM))
        for s in (1, -1):
            B.add('Seat Bolster', xf(rbox((0.075, 0.46, 0.125), 0.035, 3, center=(0.205 * s, 0.0, 0.012)), cM))
        B.add('Seat Bolster', xf(rbox((0.50, 0.07, 0.11), 0.035, 3, center=(0, 0.215, -0.005)), cM))
        for yy in (-0.06, 0.08):
            B.add('Seat Bolster', xf(rbox((0.33, 0.006, 0.005), 0.0, 0, center=(0, yy, 0.0505)), cM))
        B.add('Trim Black', rbox((0.42, 0.44, 0.12), 0.02, 1, center=(x0, -0.17, 0.355)))
        for s in (1, -1):
            B.add('Lamp Housing', rbox((0.03, 0.62, 0.03), 0.006, 1, center=(x0 + 0.17 * s, -0.17, 0.275)))
        # backrest, reclined 18 degrees
        r = math.radians(18)
        up = V((0, math.sin(r), math.cos(r)))
        fw = V((0, -math.cos(r), math.sin(r)))
        org = V((x0, ys0 + 0.02, 0.49))
        bM = frame_matrix(org, V((1, 0, 0)), up)     # local X: across, Y: up, Z: backwards

        def bb(size, center, rad, mat, segs=3):
            B.add(mat, xf(rbox(size, rad, segs, center=center), bM))
        bb((0.36, 0.60, 0.10), (0, 0.33, 0.0), 0.035, 'Seat Fabric')
        for s in (1, -1):
            bb((0.08, 0.56, 0.16), (0.21 * s, 0.31, -0.02), 0.04, 'Seat Bolster')
        bb((0.50, 0.09, 0.14), (0, 0.64, 0.005), 0.04, 'Seat Bolster')
        bb((0.50, 0.66, 0.03), (0, 0.33, 0.065), 0.012, 'Dash', 2)
        for yy in (0.18, 0.34, 0.50):
            bb((0.33, 0.005, 0.006), (0, yy, -0.0505), 0.0, 'Seat Bolster', 0)
        hr = org + up * 0.80 + fw * 0.005
        hM = frame_matrix(hr, V((1, 0, 0)), up)
        B.add('Seat Bolster', xf(rbox((0.26, 0.17, 0.09), 0.04, 3), hM))
        for s in (1, -1):
            B.add('Chrome', cyl(org + up * 0.66 + V((0.07 * s, 0, 0)), org + up * 0.73 + V((0.07 * s, 0, 0)), 0.0055, 8))
        _ = fw
    front_seat(-0.36)
    front_seat(0.36)
    # rear bench
    cM = frame_matrix(V((0, 0.86, 0.43)), V((1, 0, 0)), V((0, -1, 0.12)))
    B.add('Seat Fabric', xf(rbox((1.10, 0.46, 0.11), 0.04, 3), cM))
    for s in (1, -1):
        B.add('Seat Bolster', xf(rbox((0.10, 0.46, 0.12), 0.04, 3, center=(0.60 * s, 0, 0.004)), cM))
    B.add('Seat Bolster', xf(rbox((1.30, 0.07, 0.12), 0.04, 3, center=(0, 0.22, -0.01)), cM))
    B.add('Trim Black', rbox((1.20, 0.40, 0.10), 0.02, 1, center=(0, 0.88, 0.34)))
    r = math.radians(24)
    up = V((0, math.sin(r), math.cos(r)))
    org = V((0, 1.12, 0.47))
    bM = frame_matrix(org, V((1, 0, 0)), up)
    B.add('Seat Fabric', xf(rbox((1.12, 0.56, 0.11), 0.04, 3, center=(0, 0.30, 0)), bM))
    for s in (1, -1):
        B.add('Seat Bolster', xf(rbox((0.09, 0.54, 0.14), 0.04, 3, center=(0.61 * s, 0.29, -0.012)), bM))
    B.add('Seat Bolster', xf(rbox((1.30, 0.08, 0.13), 0.04, 3, center=(0, 0.59, 0.0)), bM))
    for xx in (-0.20, 0.20):
        B.add('Seat Bolster', xf(rbox((0.006, 0.50, 0.006), 0.0, 0, center=(xx, 0.30, -0.0555)), bM))
    for hx in (-0.40, 0.0, 0.40):
        hM = frame_matrix(org + up * 0.70 + V((hx, 0, 0)), V((1, 0, 0)), up)
        w = 0.24 if hx else 0.18
        B.add('Seat Bolster', xf(rbox((w, 0.12, 0.08), 0.035, 3), hM))
        for s in (1, -1):
            B.add('Chrome', cyl(org + up * 0.62 + V((hx + 0.055 * s, 0, 0)), org + up * 0.65 + V((hx + 0.055 * s, 0, 0)), 0.005, 6))
    B.add('Dash', rbox((1.24, 0.52, 0.016), 0.006, 1, center=(0, 1.58, 1.012)))
    # buckles
    for bx_ in (-0.14, 0.14):
        B.add('Trim Black', rbox((0.028, 0.045, 0.075), 0.01, 2, center=(bx_ * 1.0, 0.07, 0.56)))
    for bx_ in (-0.32, 0.0, 0.32):
        B.add('Trim Black', rbox((0.03, 0.04, 0.05), 0.01, 1, center=(bx_, 1.09, 0.50)))

    # door cards: armrests, handles, speakers, pockets (left; mirrored)
    left = Builder()
    for (y0, y1, front) in ((-0.88, -0.05, True), (0.08, 0.92, False)):
        yc = (y0 + y1) / 2

        def xi(y, z):
            return side_x(y, z) - 0.047
        zA = 0.64
        L_ = 0.30
        left.add('Seat Bolster', rbox((0.065, L_, 0.045), 0.018, 2, center=(xi(yc, zA) - 0.03, yc + 0.03, zA)))
        left.add('Door Card', rbox((0.035, L_ + 0.06, 0.05), 0.01, 1, center=(xi(yc, zA - 0.035) - 0.016, yc + 0.03, zA - 0.035)))
        hy = y0 + 0.19
        left.add('Chrome', rbox((0.014, 0.075, 0.022), 0.006, 1, center=(xi(hy, 0.82) - 0.009, hy, 0.82)))
        left.add('Gloss Black', rbox((0.006, 0.10, 0.04), 0.01, 1, center=(xi(hy, 0.82) - 0.002, hy, 0.82)))
        sy = y0 + 0.15
        spc = V((xi(sy, 0.42) - 0.004, sy, 0.42))
        left.add('Gloss Black', disc(spc, V((-1, 0, 0)), 0.062, 18))
        left.add('Accent Silver', torus(spc, V((-1, 0, 0)), 0.064, 0.0035, 20, 4))
        left.add('Dash', rbox((0.05, (y1 - y0) * 0.55, 0.09), 0.012, 2, center=(xi(yc + 0.08, 0.34) - 0.02, yc + 0.08, 0.34)))
        if front:
            left.add('Gloss Black', rbox((0.04, 0.09, 0.012), 0.004, 1, center=(xi(yc, zA) - 0.03, yc - 0.06, zA + 0.026)))
    for (_g, mat), mesh in left.parts.items():
        B.add(mat, mesh)
        B.add(mat, mirror_x(mesh))

    # seat belts hanging along the B-pillars
    for s in (1, -1):
        pts = []
        for z in (1.20, 1.0, 0.8, 0.6, 0.42):
            pts.append(V(((side_x(0.045, z) - 0.058) * s, 0.045 + (1.2 - z) * 0.05, z)))
        Lst = [p + V((0, 0.022, 0)) for p in pts]
        Rst = [p - V((0, 0.022, 0)) for p in pts]
        B.add('Lamp Housing', loft([Lst, Rst], close_v=False))
        B.add('Trim Grey', rbox((0.02, 0.06, 0.07), 0.01, 1, center=(pts[0].x + 0.006 * s, pts[0].y, 1.22)))

    # headliner fittings: sun visors, mirror, dome lamp
    for s in (1, -1):
        x = 0.36 * s
        z = top_z(0.02, x) - 0.064
        B.add('Trim Grey', rbox((0.30, 0.16, 0.022), 0.01, 2, center=(x, 0.03, z)))
        B.add('Dash', cyl(V((0.17 * s, -0.04, z + 0.01)), V((0.17 * s, -0.04, z + 0.04)), 0.006, 6))
    zt0 = top_z(-0.07, 0) - 0.05
    B.add('Dash', tube([V((0, -0.085, zt0)), V((0, -0.06, 1.40))], 0.008, 6))
    B.add('Dash', rbox((0.245, 0.035, 0.068), 0.015, 2, center=(0, -0.05, 1.37)))
    B.add('Chrome', rbox((0.225, 0.004, 0.052), 0.012, 1, center=(0, -0.031, 1.37)))
    B.add('Trim Grey', rbox((0.16, 0.09, 0.016), 0.006, 1, center=(0, 0.55, top_z(0.55, 0) - 0.052)))


# ------------------------------------------------------------------------------------------------ scene

def empty(name, loc, parent=None):
    e = bpy.data.objects.new(name, None)
    e.empty_display_size = 0.1
    bpy.context.scene.collection.objects.link(e)
    e.location = loc
    if parent:
        e.parent = parent
    return e


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats = {}
    for name, hexc, metal, rough, extra in MAT_DEFS:
        emit = extra.get('emit')
        mats[name] = make_material(name, srgb(hexc), metal, rough,
                                   emit=(srgb(emit[0]), emit[1]) if emit else None,
                                   alpha=extra.get('alpha'), coat=extra.get('coat', 0.0))
    P, _ys = build_body()
    build_exterior(P)
    build_interior()

    wheels = {}
    wp = wheel_parts()
    for name, (x, y) in (('WheelFrontL', (TRACK, AXLES[0])), ('WheelFrontR', (-TRACK, AXLES[0])),
                         ('WheelRearL', (TRACK, AXLES[1])), ('WheelRearR', (-TRACK, AXLES[1]))):
        wheels[name] = empty(name, (x, y, TYRE_R))
        for mat, mesh in wp.items():
            B.add(mat, mesh if x > 0 else mirror_x(mesh), group=name)

    a = math.radians(24)
    H = V((-0.36, -0.40, 0.852))
    Nw = V((0, math.cos(a), -math.sin(a)))
    sw = empty('SteeringWheel', H)
    empty('SteeringAxis', Nw * 0.1, parent=sw)
    empty('DriverEye', EYE)
    empty('AnchorRoof', (0, 0.76, top_z(0.76, 0)))
    yl, zl = 0.05, 0.62
    empty('AnchorLiveryL', (side_x(yl, zl) + 0.01, yl, zl))
    empty('AnchorLiveryR', (-side_x(yl, zl) - 0.01, yl, zl))

    body_tris = B.tri_count(lambda g: not g.startswith('Wheel'))
    wheel_tris = B.tri_count('WheelFrontL')
    print(f'triangles: body+interior {body_tris}, per wheel {wheel_tris}')
    parents = dict(wheels)
    parents['steer'] = sw
    offsets = {'steer': H}
    B.build(mats, SHARP, offsets=offsets, parents=parents)

    os.makedirs(os.path.dirname(GLB), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=GLB, export_format='GLB', export_apply=True, export_yup=True)
    print('wrote', GLB, os.path.getsize(GLB) // 1024, 'KiB')
    return mats


# ------------------------------------------------------------------------------------------------ previews

VIEWS = {
    'front34': ((4.3, -5.4, 1.75), (0.0, -0.25, 0.68), 50),
    'rear34': ((-4.3, 5.4, 1.9), (0.0, 0.25, 0.70), 50),
    'side': ((8.2, 0.0, 0.95), (0.0, -0.05, 0.75), 50),
    'top': ((0.01, 0.0, 9.5), (0.0, 0.0, 0.6), 45),
    'interior': ((EYE.x, EYE.y, EYE.z), (EYE.x + 0.12, EYE.y - 1.6, EYE.z - 0.38), 16),
    'cabin': ((1.25, 0.35, 1.30), (-0.30, -0.35, 0.85), 22),
    'wheel': ((2.05, -2.35, 0.52), (0.78, -1.44, 0.34), 50),
    'front': ((0.0, -7.5, 0.80), (0.0, 0.0, 0.70), 50),
    'rear': ((0.0, 7.5, 0.95), (0.0, 0.0, 0.75), 50),
}


def render(views):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = 14
    try:
        sc.cycles.use_denoising = True
    except Exception:
        pass
    sc.render.threads_mode = 'FIXED'
    sc.render.threads = 2
    sc.render.resolution_x, sc.render.resolution_y = 640, 400
    sc.render.film_transparent = False
    sc.view_settings.view_transform = 'AgX' if 'AgX' in [i.identifier for i in sc.view_settings.bl_rna.properties['view_transform'].enum_items] else 'Filmic'
    world = bpy.data.worlds.new('W')
    sc.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (0.62, 0.70, 0.82, 1)
    bg.inputs['Strength'].default_value = 0.9
    sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN'))
    sun.data.energy = 3.2
    sun.data.angle = math.radians(8)
    sun.rotation_euler = (math.radians(50), 0, math.radians(35))
    sc.collection.objects.link(sun)
    area = bpy.data.objects.new('Area', bpy.data.lights.new('Area', 'AREA'))
    area.data.energy = float(os.environ.get('HATCH_AREA', 0))
    area.data.size = 6
    area.location = (0, 0, 6)
    sc.collection.objects.link(area)
    me = bpy.data.meshes.new('ground')
    me.from_pydata([(-30, -30, 0), (30, -30, 0), (30, 30, 0), (-30, 30, 0)], [], [(0, 1, 2, 3)])
    g = bpy.data.objects.new('ground', me)
    g.data.materials.append(make_material('Ground', srgb(0x5b5d60), 0.0, 0.8))
    sc.collection.objects.link(g)
    cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    os.makedirs(ART, exist_ok=True)
    for v in views:
        loc, tgt, lens = VIEWS[v]
        cam.location = loc
        d = V(tgt) - V(loc)
        cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
        cam.data.lens = lens
        cam.data.clip_start = 0.02
        sc.render.filepath = os.path.join(ART, f'hatch_{v}.png')
        bpy.ops.render.render(write_still=True)
        print('rendered', sc.render.filepath)


if __name__ == '__main__':
    main()
    if '--render' in sys.argv:
        render(sys.argv[sys.argv.index('--render') + 1].split(','))
