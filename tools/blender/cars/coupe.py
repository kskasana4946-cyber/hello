"""Builds the low two-door GT sports coupe -> public/models/cars/coupe.glb (original design, no brands).

Run:  /opt/blender-venv/bin/python tools/blender/cars/coupe.py [--render] [--views front34,rear34,...]

Blender axes: front faces -Y, the car's left side is +X, up is +Z; exported Y-up (glTF +Z forward).
Right-hand drive: the driver sits on -X. Wheelbase 2.76 m (axles at y = -/+1.38), track 1.88 m,
tyre radius 0.37 m. The body is a lofted parametric surface (sections along the car), the
greenhouse a second loft blended from the hood/deck surface; windows, panel grooves and lamp
pockets are cut with planes and booleans so every edge stays crisp.
"""
import math
import os
import sys
import json
import struct

import bpy
import bmesh
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import carlib_coupe as L  # noqa: E402

ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
OUT = os.path.join(ROOT, 'public', 'models', 'cars', 'coupe.glb')
ART = os.path.join(ROOT, 'artifacts', 'blender', 'cars')

bpy.ops.wm.read_factory_settings(use_empty=True)

# ---------------------------------------------------------------------------------------------
# Materials (names drive the game's shared vehicle shader: Paint 1 / Glass / lamps / Tire / Disc)
# ---------------------------------------------------------------------------------------------
M = {
    'paint': L.mat('Paint 1', 0xffffff, 0.0, 0.25, coat=1.0),
    'glass': L.mat('Glass', 0x0c1418, 0.1, 0.03, alpha=0.55),
    'head': L.mat('Headlight', 0xfff6e8, 0.8, 0.1, emit=6.0),
    'brake': L.mat('Brakelight', 0xd0140c, 0.2, 0.25, emit=4.0),
    'signal': L.mat('Signallight', 0xff9a2a, 0.2, 0.25, emit=2.0),
    'tire': L.mat('Tire', 0x161616, 0.0, 0.85),
    'disc': L.mat('Disc', 0x5a5c5e, 0.9, 0.35),
    'gloss': L.mat('Trim Black Gloss', 0x0b0b0c, 0.0, 0.18),
    'matte': L.mat('Trim Black Matte', 0x141516, 0.0, 0.8),
    'carbon': L.mat('Carbon Trim', 0x1d1f23, 0.35, 0.3),
    'chrome': L.mat('Chrome', 0xdcdcdc, 1.0, 0.12),
    'housing': L.mat('Lamp Housing', 0x2a2c30, 0.75, 0.25),
    'grille': L.mat('Grille', 0x0a0a0b, 0.0, 0.7),
    'rim': L.mat('Alloy Rim', 0xa8acb2, 0.9, 0.28),
    'rimdark': L.mat('Alloy Rim Dark', 0x2b2e33, 0.75, 0.35),
    'caliper': L.mat('Caliper', 0xc4161c, 0.1, 0.35),
    'leather': L.mat('Leather Black', 0x1b1b1d, 0.0, 0.55),
    'accent': L.mat('Leather Red', 0x8a1c16, 0.0, 0.5),
    'alcantara': L.mat('Alcantara', 0x2c2c2f, 0.0, 0.92),
    'carpet': L.mat('Carpet', 0x19191b, 0.0, 0.97),
    'dash': L.mat('Dash Plastic', 0x232427, 0.0, 0.68),
    'display': L.mat('Display', 0x0d1a24, 0.0, 0.15),
    'gauge': L.mat('Gauge Accent', 0x3cc8ff, 0.0, 0.3, emit=1.5),
    'stitch': L.mat('Stitching', 0xd2452a, 0.0, 0.6),
    'alu': L.mat('Aluminium', 0xb4b8bd, 0.9, 0.32),
    'plate': L.mat('Number Plate', 0xf2f2f0, 0.0, 0.45),
}
MAT_ORDER = list(M.keys())


def mi(key):
    return MAT_ORDER.index(key)


def assign_all_mats(me):
    me.materials.clear()
    for k in MAT_ORDER:
        me.materials.append(M[k])


# ---------------------------------------------------------------------------------------------
# Curves
# ---------------------------------------------------------------------------------------------

def pchip(xs, ys):
    xs = np.asarray(xs, float)
    ys = np.asarray(ys, float)
    h = np.diff(xs)
    d = np.diff(ys) / h
    m = np.zeros_like(ys)
    for i in range(1, len(xs) - 1):
        if d[i - 1] * d[i] > 0:
            w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
    m[0], m[-1] = d[0] * 0.5, d[-1] * 0.5

    def f(x):
        x = min(max(x, xs[0]), xs[-1])
        i = int(min(max(np.searchsorted(xs, x) - 1, 0), len(xs) - 2))
        t = (x - xs[i]) / h[i]
        return ((2 * t ** 3 - 3 * t ** 2 + 1) * ys[i] + (t ** 3 - 2 * t ** 2 + t) * h[i] * m[i]
                + (-2 * t ** 3 + 3 * t ** 2) * ys[i + 1] + (t ** 3 - t ** 2) * h[i] * m[i + 1])
    return f


def cr_point(p0, p1, p2, p3, t, alpha=0.5):
    """Centripetal Catmull-Rom between p1 and p2."""
    def tj(ti, a, b):
        return ti + max(float(np.linalg.norm(b - a)), 1e-6) ** alpha
    t0 = 0.0
    t1 = tj(t0, p0, p1)
    t2 = tj(t1, p1, p2)
    t3 = tj(t2, p2, p3)
    tt = t1 + (t2 - t1) * t
    a1 = (t1 - tt) / (t1 - t0) * p0 + (tt - t0) / (t1 - t0) * p1
    a2 = (t2 - tt) / (t2 - t1) * p1 + (tt - t1) / (t2 - t1) * p2
    a3 = (t3 - tt) / (t3 - t2) * p2 + (tt - t2) / (t3 - t2) * p3
    b1 = (t2 - tt) / (t2 - t0) * a1 + (tt - t0) / (t2 - t0) * a2
    b2 = (t3 - tt) / (t3 - t1) * a2 + (tt - t1) / (t3 - t1) * a3
    return (t2 - tt) / (t2 - t1) * b1 + (tt - t1) / (t2 - t1) * b2


def chain(ctrl, fracs):
    ctrl = [np.asarray(c, float) for c in ctrl]
    pts = []
    for s in range(len(ctrl) - 3):
        for f in fracs[s]:
            pts.append(cr_point(ctrl[s], ctrl[s + 1], ctrl[s + 2], ctrl[s + 3], f))
    pts.append(ctrl[-2])
    return np.array(pts)


def resample(poly, fr):
    """Points at arc-length fractions fr along a polyline."""
    seg = np.linalg.norm(np.diff(poly, axis=0), axis=1)
    cum = np.concatenate([[0], np.cumsum(seg)])
    cum /= cum[-1]
    return np.stack([np.interp(fr, cum, poly[:, k]) for k in range(poly.shape[1])], axis=1)


def arcfrac(poly):
    seg = np.linalg.norm(np.diff(poly, axis=0), axis=1)
    cum = np.concatenate([[0], np.cumsum(seg)])
    return cum / cum[-1]


# ---------------------------------------------------------------------------------------------
# Body tub: sections along y (c0 bottom centre .. c7 top centre), plan/elevation rounding at ends
# ---------------------------------------------------------------------------------------------
YF, YR = -1.38, 1.38          # axles
WX, TYRE_R = 0.94, 0.37       # wheel centre x, tyre radius
Y_COWL, Y_BACK = -0.88, 1.76  # greenhouse footprint on the body

KY = [-2.03, -1.38, -0.88, -0.30, 0.30, 0.90, 1.38, 1.95]
TAB = {
    'zb': [0.175, 0.14, 0.13, 0.13, 0.13, 0.13, 0.15, 0.27],
    'x1': [0.70, 0.86, 0.86, 0.86, 0.86, 0.86, 0.88, 0.80],
    'x2': [0.80, 0.93, 0.915, 0.905, 0.905, 0.92, 0.97, 0.92],
    'x3': [0.89, 1.06, 0.945, 0.93, 0.935, 0.965, 1.075, 0.99],
    'z3': [0.34, 0.33, 0.33, 0.33, 0.33, 0.33, 0.34, 0.36],
    'x4': [0.93, 1.085, 0.975, 0.955, 0.96, 1.005, 1.095, 1.01],
    'z4': [0.50, 0.55, 0.55, 0.55, 0.555, 0.57, 0.58, 0.58],
    'x5': [0.91, 1.05, 0.955, 0.925, 0.935, 0.995, 1.065, 0.985],
    'z5': [0.65, 0.775, 0.80, 0.80, 0.81, 0.835, 0.855, 0.86],
    'x6': [0.80, 0.90, 0.86, 0.81, 0.815, 0.88, 0.94, 0.89],
    'z6': [0.69, 0.83, 0.885, 0.90, 0.905, 0.93, 0.965, 0.985],
    'z7': [0.65, 0.785, 0.875, 0.92, 0.92, 0.95, 0.975, 0.99],
}
F = {k: pchip(KY, v) for k, v in TAB.items()}
SEG = [[0, 0.35, 0.7, 0.9], [0, 0.5], [0, 0.33, 0.67], [0, 0.25, 0.5, 0.75], [0, 0.25, 0.5, 0.75],
       [0, 0.33, 0.67], [0, 0.1, 0.22, 0.35, 0.48, 0.6, 0.72, 0.84, 0.93]]
NSEC = sum(len(s) for s in SEG) + 1  # 30 points, x >= 0
IC6 = sum(len(s) for s in SEG[:6])   # index of the top edge / belt point (20)

NOSE = dict(y0=-2.37, lx=0.34, lz=0.12, zc=0.42, p=3.0, shear=0.30)
TAIL = dict(y0=2.15, lx=0.20, lz=0.09, zc=0.60, p=3.5, shear=0.12)


def ctrl_pts(y, lid=False):
    yc = min(max(y, KY[0]), KY[-1])
    g = {k: f(yc) for k, f in F.items()}
    c = [(0, g['zb']), (g['x1'], g['zb']), (g['x2'], g['zb'] + 0.07), (g['x3'], g['z3']), (g['x4'], g['z4']),
         (g['x5'], g['z5']), (g['x6'], g['z6']), (0, g['z7'])]
    if lid:
        c[7] = (0, g['z6'] + 0.25)
    return c


def raw_section(y, lid=False):
    c = ctrl_pts(y, lid)
    ctrl = [(-c[1][0], c[1][1])] + c + [(-c[6][0], c[6][1])]
    return chain(ctrl, SEG)


def superE(d, p):
    d = min(max(d, 0.0), 1.0)
    return (1 - d ** p) ** (1 / p)


def body_ring(y, lid=False):
    """(n,3) points of the x>=0 half section at station y, with end rounding applied."""
    sec = raw_section(y, lid)
    pts = np.zeros((len(sec), 3))
    ex = ez = 1.0
    zc = 0.5
    shear = dxs = 0.0
    if y < NOSE['y0'] + NOSE['lx']:
        n = NOSE
        dxs = (n['y0'] + n['lx'] - y) / n['lx']
        dz = (n['y0'] + n['lz'] - y) / n['lz']
        ex, ez, zc, shear = superE(dxs, n['p']), superE(dz, n['p']), n['zc'], n['shear']
    elif y > TAIL['y0'] - TAIL['lx']:
        n = TAIL
        dxs = (y - (n['y0'] - n['lx'])) / n['lx']
        dz = (y - (n['y0'] - n['lz'])) / n['lz']
        ex, ez, zc, shear = superE(dxs, n['p']), superE(dz, n['p']), n['zc'], n['shear']
    for i, (x, z) in enumerate(sec):
        z2 = zc + (z - zc) * ez
        pts[i] = (x * ex, y + shear * (z2 - zc) * min(max(dxs, 0), 1) ** 2, z2)
    return pts


def stations():
    ys = []
    nn = 14
    for k in range(nn, 0, -1):
        d = 1 - (1 - k / nn) ** 2.2
        ys.append(NOSE['y0'] + NOSE['lx'] * (1 - d))
    mid = list(np.arange(KY[0], KY[-1], 0.035))
    brk = [-0.98, Y_COWL, Y_BACK, 0.62, -0.80]
    mid = [y for y in mid if all(abs(y - b) > 0.012 for b in brk)] + brk
    ys += sorted(mid)
    nt = 12
    for k in range(0, nt + 1):
        d = 1 - (1 - k / nt) ** 2.2
        ys.append(TAIL['y0'] - TAIL['lx'] * (1 - d))
    out = []
    for y in ys:
        if not out or y > out[-1] + 1e-4:
            out.append(y)
    return out


STN = stations()


def build_tub():
    rows = []
    for y in STN:
        lid = Y_COWL + 1e-4 < y < Y_BACK - 1e-4
        half = body_ring(y, lid)
        full = list(half) + [np.array((-p[0], p[1], p[2])) for p in half[-2:0:-1]]
        rows.append(full)
    nr, nc = len(rows), len(rows[0])
    verts = [tuple(p) for r in rows for p in r]
    faces = []
    lid_faces = []
    for i in range(nr - 1):
        cab = STN[i] >= Y_COWL - 1e-4 and STN[i + 1] <= Y_BACK + 1e-4
        for j in range(nc):
            j2 = (j + 1) % nc
            faces.append((i * nc + j, (i + 1) * nc + j, (i + 1) * nc + j2, i * nc + j2))
            # lid: the top between the belt points, i.e. half-index >= IC6 on both sides
            hj = j if j < NSEC else nc - j
            hj2 = j2 if j2 < NSEC else nc - j2
            lid_faces.append(cab and hj >= IC6 and hj2 >= IC6)
    me = bpy.data.meshes.new('Body')
    me.from_pydata(verts, [], faces)
    attr = me.attributes.new('lid', 'INT', 'FACE')
    attr.data.foreach_set('value', [1 if f else 0 for f in lid_faces])
    ob = bpy.data.objects.new('Body', me)
    L.link(ob)
    assign_all_mats(me)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    return ob


# ---------------------------------------------------------------------------------------------
# Plane cuts (grooves, window outlines)
# ---------------------------------------------------------------------------------------------

def centroid(f):
    return f.calc_center_median()


def bisect(bm, pred, co, no):
    faces = [f for f in bm.faces if pred(f)]
    if not faces:
        return
    edges = list({e for f in faces for e in f.edges})
    verts = list({v for f in faces for v in f.verts})
    bmesh.ops.bisect_plane(bm, geom=faces + edges + verts, plane_co=Vector(co), plane_no=Vector(no).normalized(), dist=1e-6)
    bm.normal_update()


def plane_line(p1, p2, inside, axis_free=0):
    """Plane containing the line p1->p2 (3D) and the free axis direction; normal points to `inside`."""
    p1, p2, inside = Vector(p1), Vector(p2), Vector(inside)
    free = Vector((1, 0, 0)) if axis_free == 0 else (Vector((0, 0, 1)) if axis_free == 2 else Vector((0, 1, 0)))
    n = (p2 - p1).cross(free).normalized()
    if (inside - p1).dot(n) < 0:
        n = -n
    return p1, n


def sd(p, plane):
    return (Vector(p) - plane[0]).dot(plane[1])


def groove(bm, pred, plane, half=0.0028, depth=0.003, mat='matte'):
    co, no = plane
    for off in (-half, 0.0, half):
        bisect(bm, pred, co + no * off, no)
    bm.normal_update()
    region = [f for f in bm.faces if pred(f)]
    mid = set()
    for f in region:
        for v in f.verts:
            if abs(sd(v.co, plane)) < 2e-5:
                mid.add(v)
    for v in mid:
        v.co -= v.normal * depth
    for f in region:
        if abs(sd(centroid(f), plane)) < half and f.material_index == mi('paint'):
            f.material_index = mi(mat)


def finish_body_cuts(ob):
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    for f in bm.faces:
        f.material_index = mi('paint')
    for s in (1, -1):
        side = lambda f, s=s: centroid(f).x * s > 0.5 and abs(f.normal.x) > 0.35
        # door: front line, rear line, bottom line
        pa = plane_line((s * 1, -0.80, 0.24), (s * 1, -0.73, 0.905), (0, 0, 0.5))
        groove(bm, lambda f: side(f) and -1.0 < centroid(f).y < -0.5 and 0.2 < centroid(f).z < 0.95, pa)
        pb = plane_line((s * 1, 0.62, 0.24), (s * 1, 0.675, 0.92), (0, 0, 0.5))
        groove(bm, lambda f: side(f) and 0.45 < centroid(f).y < 0.85 and 0.2 < centroid(f).z < 0.95, pb)
        pc = (Vector((0, 0, 0.245)), Vector((0, 0, 1)))
        groove(bm, lambda f: side(f) and -0.80 < centroid(f).y < 0.655, pc)
        # hood side shut lines and the rear deck lid
        top = lambda f: f.normal.z > 0.45 and centroid(f).z > 0.6
        ph = plane_line((s * 0.74, -0.95, 0), (s * 0.60, -2.2, 0), (0, -1.5, 0), axis_free=2)
        groove(bm, lambda f, s=s: top(f) and -2.25 < centroid(f).y < -0.95 and centroid(f).x * s > 0.3, ph)
        pt = plane_line((s * 0.66, 1.80, 0), (s * 0.62, 2.3, 0), (0, 2.0, 0), axis_free=2)
        groove(bm, lambda f, s=s: top(f) and 1.80 < centroid(f).y < 2.3 and centroid(f).x * s > 0.3, pt)
    groove(bm, lambda f: f.normal.z > 0.45 and centroid(f).z > 0.6 and abs(centroid(f).x) < 0.75 and -1.1 < centroid(f).y < -0.85,
           (Vector((0, -0.95, 0)), Vector((0, 1, 0))))
    groove(bm, lambda f: f.normal.z > 0.45 and centroid(f).z > 0.6 and abs(centroid(f).x) < 0.68 and 1.7 < centroid(f).y < 1.95,
           (Vector((0, 1.80, 0)), Vector((0, -1, 0))))
    bm.to_mesh(me)
    bm.free()


def classify_body(ob):
    """Material zones of the painted shell (cut-in parts keep their cutter materials)."""
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    # clean straight boundaries for the carbon lower parts
    bisect(bm, lambda f: centroid(f).y > 1.75 and f.material_index == mi('paint'), (0, 0, 0.40), (0, 0, 1))
    bisect(bm, lambda f: centroid(f).y < -1.95 and f.material_index == mi('paint'), (0, 0, 0.235), (0, 0, 1))
    bisect(bm, lambda f: abs(centroid(f).y) < 1.1 and f.material_index == mi('paint'), (0, 0, 0.225), (0, 0, 1))
    for f in bm.faces:
        if f.material_index != mi('paint'):
            continue
        c, n = centroid(f), f.normal
        if n.z < -0.55 and c.z < 0.36:
            f.material_index = mi('matte')          # under-tray
        elif c.z < 0.225 and abs(c.x) > 0.55 and -1.0 < c.y < 1.0:
            f.material_index = mi('carbon')         # side sills
        elif c.y < -2.05 and c.z < 0.235:
            f.material_index = mi('carbon')         # front lip
        elif c.y > 1.75 and c.z < 0.40:
            f.material_index = mi('carbon')         # diffuser surround
        elif -0.985 < c.y < Y_COWL - 0.004 and n.z > 0.5 and abs(c.x) < 0.78:
            f.material_index = mi('matte')          # cowl / wiper well
    bm.to_mesh(me)
    bm.free()


# ---------------------------------------------------------------------------------------------
# Greenhouse
# ---------------------------------------------------------------------------------------------
GH = {
    'h': pchip([-0.88, -0.62, -0.38, -0.18, 0.0, 0.5, 0.8, 1.1, 1.45, 1.76],
               [0.0, 0.40, 0.72, 0.94, 1.0, 1.0, 0.88, 0.62, 0.30, 0.0]),
    'R': pchip([-0.3, 0.15, 0.5, 0.9, 1.3, 1.76], [1.245, 1.275, 1.27, 1.235, 1.18, 1.10]),
    'xr': pchip([-0.88, -0.2, 0.3, 0.8, 1.3, 1.76], [0.70, 0.66, 0.665, 0.63, 0.55, 0.48]),
}
GH_FR = [[0, 0.07, 0.4, 0.75], [0, 0.3, 0.65, 0.93], [0, 0.5], [0, 0.12, 0.4, 0.7], [0, 0.33, 0.66]]
GH_ROWS_SIDE, GH_ROWS_RAIL = 8, 10  # rows < 8: side glass band; 8..9 rail; >= 10 roof


def gh_half(y):
    sec = raw_section(y)
    base_curve = sec[IC6:]                     # belt .. top centre of the hood/deck surface
    xb, zb = sec[IC6]
    R = GH['R'](y)
    xr = GH['xr'](y)
    zr = R - 0.07
    c = [(xb, zb), ((xb + xr) / 2 + 0.012, (zb + zr) / 2), (xr, zr), (xr - 0.06, R - 0.03), (0.30, R - 0.008), (0, R)]
    ctrl = [(2 * c[0][0] - c[1][0], 2 * c[0][1] - c[1][1])] + c + [(-0.30, R - 0.008)]
    cab = chain(ctrl, GH_FR)
    fr = arcfrac(cab)
    dense = chain([(-base_curve[1][0], base_curve[1][1])] + [tuple(p) for p in base_curve] + [(-base_curve[-2][0], base_curve[-2][1])],
                  [[k / 6 for k in range(6)]] * (len(base_curve) - 1))
    base = resample(dense, fr)
    h = GH['h'](y)
    pts = base + h * (cab - base)
    return np.array([(p[0], y, p[1]) for p in pts])


def build_greenhouse():
    ys = [y for y in STN if Y_COWL - 1e-4 <= y <= Y_BACK + 1e-4]
    rows = []
    for y in ys:
        half = gh_half(y)
        full = list(half) + [np.array((-p[0], p[1], p[2])) for p in half[-2::-1]]
        rows.append(full)
    nr, nc = len(rows), len(rows[0])
    nh = len(rows[0]) // 2 + 1
    verts = [tuple(p) for r in rows for p in r]
    faces, zone = [], []
    for i in range(nr - 1):
        for j in range(nc - 1):
            faces.append((i * nc + j, i * nc + j + 1, (i + 1) * nc + j + 1, (i + 1) * nc + j))
            hj = j if j < nh - 1 else nc - 2 - j
            zone.append(hj)
    me = bpy.data.meshes.new('Greenhouse')
    me.from_pydata(verts, [], faces)
    a = me.attributes.new('row', 'INT', 'FACE')
    a.data.foreach_set('value', zone)
    ob = bpy.data.objects.new('Greenhouse', me)
    L.link(ob)
    assign_all_mats(me)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-6)
    # outward normals (up / sideways)
    for f in bm.faces:
        c = centroid(f)
        if f.normal.dot(Vector((c.x, 0, c.z - 0.5))) < 0:
            f.normal_flip()
    row = bm.faces.layers.int.get('row')
    A = [None, None]
    for k, s in enumerate((1, -1)):
        side = lambda f, s=s: f[row] < GH_ROWS_SIDE and centroid(f).x * s > 0
        pA = plane_line((s, -0.66, 0.90), (s, -0.10, 1.205), (s, 0.2, 1.0))
        pC = plane_line((s, 1.36, 0.93), (s, 0.70, 1.205), (s, 0.4, 1.0))
        pB = plane_line((s, 0.47, 0.90), (s, 0.52, 1.22), (s, 0.0, 1.0))
        for pl in (pA, pC):
            bisect(bm, side, pl[0], pl[1])
            bisect(bm, side, pl[0] + pl[1] * 0.014, pl[1])
        for off in (-0.007, 0.007):
            bisect(bm, side, pB[0] + pB[1] * off, pB[1])
        A[k] = (pA, pC, pB)
        roof = lambda f, s=s: f[row] >= GH_ROWS_RAIL and centroid(f).x * s >= -1e-4
        pS = plane_line((s * 0.50, 0.80, 0), (s * 0.37, 1.72, 0), (0, 1.2, 0), axis_free=2)
        bisect(bm, roof, pS[0], pS[1])
        bisect(bm, roof, pS[0] + pS[1] * 0.025, pS[1])
        A[k] = A[k] + (pS,)
    top = lambda f: f[row] >= GH_ROWS_RAIL
    for yy in (-0.19, -0.16, 0.80, 0.825, 1.70, 1.725):
        bisect(bm, top, (0, yy, 0), (0, 1, 0))
    for f in bm.faces:
        c = centroid(f)
        r = f[row]
        k = 0 if c.x >= 0 else 1
        pA, pC, pB, pS = A[k]
        m = 'paint'
        if r < GH_ROWS_SIDE:
            a, cc = sd(c, pA), sd(c, pC)
            if a > 0 and cc > 0:
                if r == 0:
                    m = 'chrome'
                elif r == GH_ROWS_SIDE - 1 or a < 0.014 or cc < 0.014 or abs(sd(c, pB)) < 0.007:
                    m = 'gloss'
                else:
                    m = 'glass'
        elif r >= GH_ROWS_RAIL:
            if c.y < -0.16:
                m = 'gloss' if (c.y > -0.19 or r == GH_ROWS_RAIL) else 'glass'
            elif 0.80 < c.y < 1.725 and sd(c, pS) > 0:
                m = 'gloss' if (c.y < 0.825 or c.y > 1.70 or sd(c, pS) < 0.025) else 'glass'
            elif -0.16 < c.y < 0.80 and abs(c.x) < 0.50:
                m = 'carbon'
        f.material_index = mi(m)
    bm.to_mesh(me)
    bm.free()
    return ob


# ---------------------------------------------------------------------------------------------
# Generic helpers for details
# ---------------------------------------------------------------------------------------------

def bvh_of(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    return BVHTree.FromObject(ob, dg)


def hit(bvh, p, d, far=3.0):
    d = Vector(d).normalized()
    loc, nor, _i, _dist = bvh.ray_cast(Vector(p) - d * far, d, far * 2)
    if loc is None:
        raise RuntimeError(f'ray missed at {tuple(p)}')
    if nor.dot(d) > 0:
        nor = -nor
    return loc, nor


def frame(n, along):
    """Matrix columns (t, b, n): local Z = surface normal, local X ~ `along`."""
    n = Vector(n).normalized()
    t = (Vector(along) - n * Vector(along).dot(n)).normalized()
    b = n.cross(t)
    return Matrix((t, b, n)).transposed()


def bx(name, size, loc, mat, rot=None, bevel=0.0, segs=2, parent=None):
    """Box baked into mesh data (identity object transform), optional bevel modifier."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    R = rot if rot is not None else Matrix.Identity(3)
    mtx = Matrix.Translation(Vector(loc)) @ R.to_4x4() @ Matrix.Diagonal(Vector(size)).to_4x4()
    bmesh.ops.transform(bm, matrix=mtx, verts=bm.verts)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(M[mat] if isinstance(mat, str) else mat)
    ob = bpy.data.objects.new(name, me)
    L.link(ob, parent)
    if bevel > 0:
        md = ob.modifiers.new('bev', 'BEVEL')
        md.width = bevel
        md.segments = segs
        md.limit_method = 'ANGLE'
        md.harden_normals = True
        L.sharpen(ob, 30)
    return ob


def rot_euler(x=0, y=0, z=0):
    from mathutils import Euler
    return Euler((math.radians(x), math.radians(y), math.radians(z)), 'XYZ').to_matrix()


def prism_cutter(name, bvh, pts, D, depth, mat, out=0.08):
    """Closed prism following an outline projected onto the body along D, `depth` deep below the skin."""
    D = Vector(D).normalized()
    rim = [hit(bvh, p, D)[0] for p in pts]
    n = len(rim)
    verts = [r - D * out for r in rim] + [r + D * depth for r in rim]
    faces = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))]
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, j, n + j, n + i))
    ob = L.mesh_from(name, verts, faces, M[mat], smooth=False)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    return ob, rim


def boolean_many(target, cutters):
    """Union the cutters, then one exact difference with material transfer."""
    for c in cutters:
        c.hide_render = True
    bpy.context.view_layer.objects.active = cutters[0]
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    for c in cutters:
        c.select_set(True)
    bpy.ops.object.join()
    cut = cutters[0]
    md = target.modifiers.new('bool', 'BOOLEAN')
    md.object = cut
    md.operation = 'DIFFERENCE'
    try:
        md.solver = 'EXACT'
    except TypeError:
        pass
    md.use_self = True
    md.use_hole_tolerant = True
    try:
        md.material_mode = 'TRANSFER'
    except Exception:
        pass
    L.apply_all(target)
    bpy.data.objects.remove(cut)


def inside2d(pt, poly):
    x, y = pt
    c = False
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1 + 1e-12) + x1:
            c = not c
    return c


def mirror_pts(pts):
    return [(-p[0], p[1], p[2]) for p in pts]


# ---------------------------------------------------------------------------------------------
# Build the shell
# ---------------------------------------------------------------------------------------------
body = build_tub()
finish_body_cuts(body)
bvh_pre = bvh_of(body)
green = build_greenhouse()

# --- cutters (lamps, intakes, arches, exhausts, plates) ---
cutters = []
lamp_rims = {}
for s in (1, -1):
    # front: slim swept LED head lamp wrapping round the corner
    hl = [(0.40, -3, 0.575), (0.62, -3, 0.60), (0.80, -3, 0.635), (0.87, -3, 0.665), (0.855, -3, 0.69),
          (0.78, -3, 0.672), (0.60, -3, 0.642), (0.42, -3, 0.612)]
    hl = [(s * p[0], p[1], p[2]) for p in hl]
    c, rim = prism_cutter('cut_hl', bvh_pre, hl, (0, 1, 0), 0.05, 'housing')
    cutters.append(c)
    lamp_rims[('hl', s)] = rim
    # front corner intakes (vertical blades)
    ci = [(0.70, -3, 0.215), (0.83, -3, 0.24), (0.86, -3, 0.47), (0.77, -3, 0.44)]
    c, rim = prism_cutter('cut_ci', bvh_pre, [(s * p[0], p[1], p[2]) for p in ci], (-s * 0.35, 1, 0), 0.09, 'grille')
    cutters.append(c)
    lamp_rims[('ci', s)] = rim
    # fender vent behind the front wheel
    fv = [(3 * s, -1.00, 0.47), (3 * s, -0.86, 0.48), (3 * s, -0.835, 0.64), (3 * s, -0.95, 0.65)]
    c, rim = prism_cutter('cut_fv', bvh_pre, fv, (-s, 0, 0), 0.05, 'grille')
    cutters.append(c)
    lamp_rims[('fv', s)] = rim
    # hood vents
    hv = [(0.20, -1.78, 3), (0.42, -1.74, 3), (0.44, -1.56, 3), (0.22, -1.60, 3)]
    c, rim = prism_cutter('cut_hv', bvh_pre, [(s * p[0], p[1], p[2]) for p in hv], (0, 0, -1), 0.045, 'grille')
    cutters.append(c)
    lamp_rims[('hv', s)] = rim
    # tail lamp corner returns
    tl = [(0.66, 3, 0.835), (0.875, 3, 0.86), (0.87, 3, 0.70), (0.80, 3, 0.69), (0.80, 3, 0.80), (0.66, 3, 0.80)]
    c, rim = prism_cutter('cut_tl', bvh_pre, [(s * p[0], p[1], p[2]) for p in tl], (0, -1, 0), 0.035, 'brake')
    cutters.append(c)
    lamp_rims[('tl', s)] = rim
    # wheel arches (cylinders; their walls become the liners)
    for yy in (YF, YR):
        cy = L.cyl('cut_arch', 0.41, 0.95, (s * 1.035, yy, TYRE_R), M['matte'], axis='X', verts=40, smooth=False)
        L.apply_all(cy)
        bpy.context.view_layer.objects.active = cy
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        cutters.append(cy)
    # exhaust pairs
    for ex in (0.50, 0.63):
        circ = [(s * ex + 0.052 * math.cos(a), 3, 0.275 + 0.052 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 16, endpoint=False)]
        c, rim = prism_cutter('cut_ex', bvh_pre, circ, (0, -1, 0), 0.08, 'matte')
        cutters.append(c)
# full-width tail light bar and main grille
bar_half = [(0.0, 3, 0.875), (0.70, 3, 0.878), (0.70, 3, 0.852), (0.0, 3, 0.848)]
bar = bar_half[:2] + [(-p[0], p[1], p[2]) for p in bar_half[1:3][::-1]] + bar_half[2:]
bar = [(0.70, 3, 0.878), (-0.70, 3, 0.878), (-0.70, 3, 0.852), (0.70, 3, 0.852)]
c, rim = prism_cutter('cut_bar', bvh_pre, bar, (0, -1, 0), 0.03, 'brake')
cutters.append(c)
GRILLE = [(-0.60, 0.205), (0.60, 0.205), (0.68, 0.30), (0.56, 0.435), (-0.56, 0.435), (-0.68, 0.30)]
c, rim = prism_cutter('cut_grille', bvh_pre, [(p[0], -3, p[1]) for p in GRILLE], (0, 1, 0), 0.10, 'grille')
cutters.append(c)
# rear plate recess
RP = [(-0.26, 0.47), (0.26, 0.47), (0.26, 0.60), (-0.26, 0.60)]
c, rim = prism_cutter('cut_rp', bvh_pre, [(p[0], 3, p[1]) for p in RP], (0, -1, 0), 0.015, 'matte')
cutters.append(c)

boolean_many(body, cutters)

# open the cabin: delete the temporary lid
bm = bmesh.new()
bm.from_mesh(body.data)
lid = bm.faces.layers.int.get('lid')
dead = [f for f in bm.faces if lid is not None and f[lid] == 1]
print('lid faces', len(dead))
bmesh.ops.delete(bm, geom=dead, context='FACES')
bm.to_mesh(body.data)
bm.free()
classify_body(body)
for ob in (body, green):
    L.sharpen(ob, 32)
    wn = ob.modifiers.new('wn', 'WEIGHTED_NORMAL')
    wn.keep_sharp = True
    wn.weight = 50

bvh = bvh_of(body)
bvh_g = bvh_of(green)

# ---------------------------------------------------------------------------------------------
# Lamps, grille, vents
# ---------------------------------------------------------------------------------------------
details = []


def d_add(o):
    details.append(o)
    return o


for s in (1, -1):
    rim = lamp_rims[('hl', s)]
    n = len(rim)
    cen = sum(rim, Vector()) / n
    # LED signature: a light-guide along the upper edge, a turn strip below, two projector modules
    up = [rim[i].lerp(cen, 0.25) + Vector((0, 0.012, 0)) for i in (0, 1, 2, 3)]
    up = [rim[7].lerp(cen, 0.3) + Vector((0, 0.014, 0)), rim[6].lerp(cen, 0.3) + Vector((0, 0.014, 0)),
          rim[5].lerp(cen, 0.3) + Vector((0, 0.014, 0)), rim[4].lerp(cen, 0.35) + Vector((0, 0.014, 0))]
    d_add(L.tube('DRL', up, 0.0055, M['head'], segs=6))
    lo = [rim[0].lerp(cen, 0.3) + Vector((0, 0.02, 0)), rim[1].lerp(cen, 0.3) + Vector((0, 0.02, 0))]
    d_add(L.tube('TurnFront', lo, 0.004, M['signal'], segs=6))
    for t in (0.35, 0.62):
        p = rim[int(t * 3)].lerp(rim[7 - int(t * 3)], 0.5)
        p = cen.lerp(p, 0.6) if t < 0.5 else p
        p = Vector((s * (0.47 + 0.22 * (t - 0.35) / 0.27), 0, 0))
        base, nn = hit(bvh_pre, (p.x, -3, 0.618 + 0.09 * (t - 0.35)), (0, 1, 0))
        d_add(L.cyl('Projector', 0.019, 0.03, base + Vector((0, 0.03, 0)), M['chrome'], axis='Y', verts=16))
        d_add(L.cyl('ProjectorLens', 0.0145, 0.004, base + Vector((0, 0.014, 0)), M['head'], axis='Y', verts=16))
    # tail lamp: inner bright LED lines in the corner returns
    rim = lamp_rims[('tl', s)]
    d_add(L.tube('TailLED', [rim[0] + Vector((0, -0.012, -0.012)), rim[1] + Vector((-s * 0.02, -0.012, -0.012)),
                            rim[2] + Vector((-s * 0.025, -0.012, 0.015))], 0.004, M['signal'], segs=6))
    # fender vent fins
    rim = lamp_rims[('fv', s)]
    for k in range(1, 4):
        a = rim[0].lerp(rim[3], k / 4)
        b = rim[1].lerp(rim[2], k / 4)
        d_add(L.tube('VentFin', [a + Vector((-s * 0.02, 0, 0)), b + Vector((-s * 0.02, 0, 0))], 0.006, M['carbon'], segs=4))
    # hood vent louvres
    rim = lamp_rims[('hv', s)]
    for k in range(1, 5):
        a = rim[0].lerp(rim[3], k / 5)
        b = rim[1].lerp(rim[2], k / 5)
        d_add(L.tube('HoodLouvre', [a + Vector((0, 0, -0.015)), b + Vector((0, 0, -0.015))], 0.005, M['gloss'], segs=4))
    # corner intake blades
    rim = lamp_rims[('ci', s)]
    for k in range(1, 3):
        a = rim[0].lerp(rim[1], k / 3)
        b = rim[3].lerp(rim[2], k / 3)
        d_add(L.tube('IntakeBlade', [a + Vector((0, 0.02, 0)), b + Vector((0, 0.02, 0))], 0.006, M['carbon'], segs=4))

# honeycomb grille mesh inside the main intake
hv, hf = [], []
r = 0.026
for iz in range(12):
    for ix in range(-30, 31):
        x = ix * r * math.sqrt(3) + (r * math.sqrt(3) / 2 if iz % 2 else 0)
        z = 0.215 + iz * r * 1.5
        if not inside2d((x, z), [(p[0] * 0.97, 0.23 + (p[1] - 0.23) * 0.93) for p in GRILLE]):
            continue
        try:
            loc, nn = hit(bvh, (x, -3, z), (0, 1, 0))
        except RuntimeError:
            continue
        cpt = loc - Vector((0, 0.035, 0))
        b0 = len(hv)
        for k in range(6):
            a = math.pi / 6 + k * math.pi / 3
            ca, sa = math.cos(a), math.sin(a)
            hv.append((cpt.x + ca * r, cpt.y, cpt.z + sa * r))
            hv.append((cpt.x + ca * (r - 0.0045), cpt.y, cpt.z + sa * (r - 0.0045)))
            hv.append((cpt.x + ca * (r - 0.0045), cpt.y + 0.018, cpt.z + sa * (r - 0.0045)))
        for k in range(6):
            k2 = (k + 1) % 6
            hf.append((b0 + 3 * k, b0 + 3 * k2, b0 + 3 * k2 + 1, b0 + 3 * k + 1))
            hf.append((b0 + 3 * k + 1, b0 + 3 * k2 + 1, b0 + 3 * k2 + 2, b0 + 3 * k + 2))
d_add(L.mesh_from('GrilleMesh', hv, hf, M['grille'], smooth=False))

# ---------------------------------------------------------------------------------------------
# Splitter, skirts, diffuser, exhausts
# ---------------------------------------------------------------------------------------------
outline = []
for a in np.linspace(-math.pi * 0.98, -math.pi * 0.02, 33):
    d = Vector((math.cos(a), math.sin(a), 0))
    o = Vector((0, -1.75, 0.185)) + d * 2.0
    loc, _ = hit(bvh_pre, o, -d, far=0.01) if False else bvh_pre.ray_cast(o, -d, 3.0)[:2]
    if loc is not None:
        outline.append(loc + d * 0.035)
sv, sf = [], []
for p in outline:
    sv += [(p.x, p.y, 0.150), (p.x, p.y, 0.163)]
inner = [Vector((p.x * 0.8, -1.75 + (p.y + 1.75) * 0.8, 0)) for p in outline]
for p in inner:
    sv += [(p.x, p.y, 0.150), (p.x, p.y, 0.163)]
n = len(outline)
for i in range(n - 1):
    a, b = 2 * i, 2 * (i + 1)
    sf.append((a, b, b + 1, a + 1))                                     # front lip face
    sf.append((a + 1, b + 1, 2 * n + b + 1, 2 * n + a + 1))             # top
    sf.append((2 * n + a, 2 * n + b, b, a))                              # bottom
d_add(L.mesh_from('Splitter', sv, sf, M['carbon'], smooth=False))

for s in (1, -1):
    pts, nor = [], []
    for y in np.linspace(-0.95, 0.95, 20):
        loc, nn = hit(bvh_pre, (s * 3, y, 0.19), (-s, 0, 0))
        pts.append(loc + Vector((s * 0.022, 0, -0.028)))
        nor.append(Vector((s, 0, 0)))
    d_add(L.strip('SideBlade', pts, [Vector((0, 0, 1))] * len(pts), 0.05, M['carbon'], lift=0.0, thick=0.01))
    # mud flaps
    for yy in (YF + 0.43, YR + 0.43):
        d_add(bx('MudFlap', (0.15, 0.006, 0.12), (s * 0.95, yy, 0.21), 'matte', bevel=0.002))
    # mirrors
    base, nn = hit(bvh_pre, (s * 3, -0.60, 0.875), (-s, 0, 0))
    hcen = base + Vector((s * 0.15, -0.02, 0.085))
    d_add(L.tube('MirrorStalk', [base + Vector((-s * 0.01, 0.01, 0.01)), base + Vector((s * 0.07, 0.0, 0.06)), hcen + Vector((-s * 0.05, 0.02, -0.01))],
                 0.014, M['carbon'], segs=6))
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=1.0)
    for v in bm.verts:
        if v.co.y > 0.2:
            v.co.y = 0.2 + (v.co.y - 0.2) * 0.3
    bmesh.ops.transform(bm, matrix=Matrix.Translation(hcen) @ Matrix.Diagonal(Vector((0.11, 0.075, 0.055, 1))), verts=bm.verts)
    me = bpy.data.meshes.new('MirrorCap')
    bm.to_mesh(me)
    bm.free()
    me.materials.append(M['paint'])
    mo = bpy.data.objects.new('MirrorCap', me)
    L.link(mo)
    L.sharpen(mo, 60)
    d_add(mo)
    gl = L.cyl('MirrorGlass', 1.0, 0.004, hcen + Vector((0, 0.0215, 0)), M['chrome'], axis='Y', verts=16)
    gl.scale = (0.098, 0.046, 1)
    d_add(gl)
    # door handle (flush bar) and side repeater
    loc, nn = hit(bvh_pre, (s * 3, 0.36, 0.835), (-s, 0, 0))
    d_add(bx('DoorHandle', (0.15, 0.022, 0.008), loc + nn * 0.002, 'gloss', rot=frame(nn, (0, 1, 0)), bevel=0.003))
    d_add(bx('DoorHandleTrim', (0.13, 0.004, 0.004), loc + nn * 0.0065 + Vector((0, 0, 0.006)), 'chrome', rot=frame(nn, (0, 1, 0))))
    loc, nn = hit(bvh, (s * 3, -0.88, 0.70), (-s, 0, 0))
    d_add(bx('SideRepeater', (0.05, 0.008, 0.004), loc + nn * 0.001, 'signal', rot=frame(nn, (0, 1, 0)), bevel=0.0015))
    # side reflectors
    loc, nn = hit(bvh, (s * 3, 2.02, 0.40), (-s, 0, 0))
    d_add(bx('ReflectorRear', (0.06, 0.012, 0.003), loc, 'brake', rot=frame(nn, (0, 1, 0))))
    loc, nn = hit(bvh, (s * 3, -2.12, 0.33), (-s, 0.3, 0))
    d_add(bx('ReflectorFront', (0.05, 0.012, 0.003), loc, 'signal', rot=frame(nn, (0, 1, 0))))
    # exhaust tips
    for ex in (0.50, 0.63):
        loc, nn = hit(bvh_pre, (s * ex, 3, 0.275), (0, -1, 0))
        tip = L.lathe('ExhaustTip', [(0.040, -0.09), (0.040, 0.015), (0.044, 0.022), (0.048, 0.018), (0.048, -0.09)], M['chrome'],
                      segs=20, axis='Z', loc=(0, 0, 0))
        tip.rotation_euler = (math.radians(-90), 0, 0)
        tip.location = loc + Vector((0, 0.012, 0))
        d_add(tip)
        d_add(L.cyl('ExhaustInner', 0.04, 0.004, loc + Vector((0, -0.05, 0)), M['matte'], axis='Y', verts=16))
    # fuel flap ring on the left rear haunch only
    if s == 1:
        ring_p, ring_n = [], []
        for a in np.linspace(0, 2 * math.pi, 25):
            loc, nn = hit(bvh, (3, 0.84 + 0.055 * math.cos(a), 0.80 + 0.055 * math.sin(a)), (-1, 0, 0))
            ring_p.append(loc)
            ring_n.append(nn)
        d_add(L.strip('FuelFlap', ring_p, ring_n, 0.004, M['matte'], lift=0.0008))

# diffuser fins
for x in (-0.42, -0.21, 0.0, 0.21, 0.42):
    loc, _ = hit(bvh_pre, (x, 1.95, -1), (0, 0, 1))
    d_add(bx('DiffuserFin', (0.008, 0.42, 0.11), (x, 1.95, loc.z - 0.045), 'carbon', bevel=0.002))

# badges and plates
loc, nn = hit(bvh_pre, (0, -3, 0.555), (0, 1, 0))
d_add(L.cyl('BadgeFront', 0.03, 0.006, loc - Vector((0, 0.002, 0)), M['chrome'], axis='Y', verts=4))
loc, nn = hit(bvh, (0, 3, 0.80), (0, -1, 0))
d_add(L.cyl('BadgeRear', 0.026, 0.006, loc + Vector((0, 0.002, 0)), M['chrome'], axis='Y', verts=4))


def plate(name, loc, nn):
    R = frame(nn, (1, 0, 0))
    d_add(bx(name, (0.50, 0.11, 0.008), loc + nn * 0.006, 'plate', rot=R, bevel=0.003))
    for k, w in enumerate([0.03] * 10):
        x = -0.20 + k * 0.044 + (0.02 if k >= 2 else 0) + (0.02 if k >= 4 else 0) + (0.02 if k >= 6 else 0)
        if x > 0.22:
            break
        d_add(bx(name + 'Char', (w, 0.062, 0.003), loc + nn * 0.011 + R @ Vector((x, 0, 0)), 'gloss', rot=R))


loc, nn = hit(bvh_pre, (0, -3, 0.275), (0, 1, 0))
plate('PlateFront', loc, nn)
loc, nn = hit(bvh, (0, 3, 0.535), (0, -1, 0))
plate('PlateRear', loc, nn)

# wipers on the windscreen base
for pts in (((-0.62, -0.70), (-0.30, -0.73), (0.04, -0.765)), ((0.06, -0.73), (0.35, -0.75), (0.62, -0.785))):
    ps = []
    for (x, y) in pts:
        loc, nn = hit(bvh_g, (x, y, 3), (0, 0, -1))
        ps.append(loc + nn * 0.012)
    d_add(L.tube('Wiper', ps, 0.0065, M['matte'], segs=6))
    d_add(L.tube('WiperArm', [ps[-1], ps[-1] + Vector((0, -0.07, -0.02))], 0.006, M['matte'], segs=6))

# shark-fin antenna
loc, nn = hit(bvh_g, (0, 0.78, 3), (0, 0, -1))
fin = [(0, 0.0, 0), (0, 0.13, 0), (0, 0.10, 0.05), (0, 0.06, 0.06)]
fv = []
for (x, y, z) in fin:
    fv += [(-0.012 if z < 0.03 else -0.005, loc.y + y - 0.05, loc.z + z - 0.002), (0.012 if z < 0.03 else 0.005, loc.y + y - 0.05, loc.z + z - 0.002)]
d_add(L.mesh_from('Antenna', fv, [(0, 2, 3, 1), (2, 4, 5, 3), (4, 6, 7, 5), (6, 0, 1, 7), (0, 6, 4, 2), (1, 3, 5, 7)], M['carbon'], smooth=False))

# ---------------------------------------------------------------------------------------------
# Interior
# ---------------------------------------------------------------------------------------------


def inner_x(y, z):
    sec = raw_section(y)
    gh = gh_half(y)
    zs = list(sec[4:IC6 + 1, 1]) + list(gh[1:GH_ROWS_SIDE + 1, 2])
    xs = list(sec[4:IC6 + 1, 0]) + list(gh[1:GH_ROWS_SIDE + 1, 0])
    order = np.argsort(zs)
    return float(np.interp(z, np.array(zs)[order], np.array(xs)[order]))


def belt(y):
    sec = raw_section(y)
    return float(sec[IC6][0]), float(sec[IC6][1])


inter = []


def i_add(o):
    inter.append(o)
    return o


# door / side trims (grid), with a ledge to the glass
for s in (1, -1):
    ys = np.linspace(-0.86, 1.62, 44)
    vs, fs, fm = [], [], []
    nz = 9
    for y in ys:
        bx_, bz_ = belt(y)
        for k in range(nz):
            z = 0.20 + (bz_ - 0.035 - 0.20) * k / (nz - 2) if k < nz - 1 else bz_ - 0.004
            x = inner_x(y, z) - 0.03 if k < nz - 1 else bx_ - 0.004
            if 0.96 < y < 1.80 and z < 0.80:
                x = max(min(x, 0.98), 0.60)
            vs.append((s * x, y, z))
    for i in range(len(ys) - 1):
        for k in range(nz - 1):
            a = i * nz + k
            fs.append((a, a + nz, a + nz + 1, a + 1) if s > 0 else (a, a + 1, a + nz + 1, a + nz))
            fm.append(1 if k >= nz - 3 else (2 if k == nz - 4 else 0))
    i_add(L.mesh_from('DoorTrim', vs, fs, None, mats=[M['leather'], M['carbon'], M['stitch']], face_mats=fm))
    # armrest, handle, pull, speaker, sill plate
    i_add(bx('Armrest', (0.06, 0.55, 0.05), (s * (inner_x(0.1, 0.55) - 0.06), 0.05, 0.56), 'accent', bevel=0.015))
    i_add(bx('DoorPull', (0.025, 0.16, 0.02), (s * (inner_x(-0.05, 0.66) - 0.05), -0.05, 0.66), 'alu', bevel=0.006))
    i_add(bx('DoorRelease', (0.012, 0.07, 0.018), (s * (inner_x(-0.32, 0.72) - 0.04), -0.32, 0.72), 'chrome', bevel=0.004))
    i_add(L.cyl('Speaker', 0.07, 0.012, (s * (inner_x(-0.5, 0.36) - 0.035), -0.5, 0.36), M['grille'], axis='X', verts=20))
    i_add(bx('SillPlate', (0.07, 1.4, 0.02), (s * 0.84, -0.12, 0.215), 'alu', bevel=0.004))
    i_add(bx('WindowSwitch', (0.03, 0.07, 0.012), (s * (inner_x(0.2, 0.59) - 0.06), 0.2, 0.592), 'gloss', bevel=0.003))

# floor, tunnel, firewall, rear bulkhead, parcel shelf
fv, ff = [], []
fys = np.linspace(-0.96, 1.46, 26)
for y in fys:
    w = min(inner_x(y, 0.2) - 0.01, 0.58 if y > 0.95 else 2)
    fv += [(-w, y, 0.19), (w, y, 0.19)]
for i in range(len(fys) - 1):
    ff.append((2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2))
i_add(L.mesh_from('Carpet', fv, ff, M['carpet'], smooth=False))
i_add(bx('Tunnel', (0.24, 1.6, 0.22), (0, -0.15, 0.30), 'carpet', bevel=0.04, segs=3))


def panel_y(name, y, z0, z1, mat, cap=2.0, nz=8):
    vs, fs = [], []
    for k in range(nz):
        z = z0 + (z1 - z0) * k / (nz - 1)
        w = min(inner_x(y, z) - 0.012, cap if z > 0.79 or cap > 1 else cap)
        vs += [(-w, y, z), (w, y, z)]
    for k in range(nz - 1):
        fs.append((2 * k, 2 * k + 1, 2 * k + 3, 2 * k + 2))
    return i_add(L.mesh_from(name, vs, fs, M[mat], smooth=False))


panel_y('Firewall', -0.96, 0.19, 0.60, 'carpet')
panel_y('RearBulkhead', 1.46, 0.19, 0.93, 'carpet', cap=0.58)
sv, sf = [], []
for y in np.linspace(1.30, 1.745, 8):
    w = inner_x(y, 0.93) - 0.012
    sv += [(-w, y, 0.93), (w, y, 0.93)]
for k in range(7):
    sf.append((2 * k, 2 * k + 1, 2 * k + 3, 2 * k + 2))
i_add(L.mesh_from('ParcelShelf', sv, sf, M['alcantara'], smooth=False))
i_add(bx('ThirdBrake', (0.30, 0.03, 0.02), (0, 1.70, 0.945), 'brake', bevel=0.005))

# dashboard: a lofted section across the car, ends fitted to the body sides
DSEC = [(-0.86, 0.87), (-0.62, 0.925), (-0.50, 0.935), (-0.44, 0.92), (-0.41, 0.86), (-0.42, 0.78), (-0.46, 0.68),
        (-0.60, 0.62), (-0.95, 0.58), (-0.96, 0.86)]
dv, dfc = [], []
nx = 17
for ix in range(nx):
    u = -1 + 2 * ix / (nx - 1)
    for (y, z) in DSEC:
        w = inner_x(y, z) - 0.006
        dv.append((u * w, y, z))
ns = len(DSEC)
for ix in range(nx - 1):
    for k in range(ns):
        k2 = (k + 1) % ns
        dfc.append((ix * ns + k, ix * ns + k2, (ix + 1) * ns + k2, (ix + 1) * ns + k))
dfc.append(tuple(range(ns)))
dfc.append(tuple(range((nx - 1) * ns + ns - 1, (nx - 1) * ns - 1, -1)))
dash = i_add(L.mesh_from('Dashboard', dv, dfc, M['dash']))
L.sharpen(dash, 40)
i_add(bx('DashCarbon', (1.40, 0.02, 0.035), (0, -0.415, 0.835), 'carbon', bevel=0.006))
i_add(bx('DashStitch', (1.42, 0.004, 0.003), (0, -0.433, 0.918), 'stitch'))
# driver's binnacle and digital cluster (RHD: driver on -X)
DX = -0.38
i_add(bx('Binnacle', (0.38, 0.16, 0.07), (DX, -0.50, 0.955), 'leather', rot=rot_euler(-6, 0, 0), bevel=0.025, segs=3))
R_cl = rot_euler(-16, 0, 0)
i_add(bx('Cluster', (0.33, 0.012, 0.105), (DX, -0.432, 0.905), 'display', rot=R_cl, bevel=0.004))
for gx, rr in ((-0.10, 0.038), (0.10, 0.038)):
    ring = [Vector((DX + gx + rr * math.cos(a), 0, 0.907 + rr * math.sin(a))) for a in np.linspace(-0.25 * math.pi, 1.25 * math.pi, 14)]
    ring = [Vector((p.x, -0.4262 - (p.z - 0.905) * math.tan(math.radians(16)), p.z)) for p in ring]
    i_add(L.tube('GaugeRing', ring, 0.0022, M['gauge'], segs=4))
i_add(bx('ClusterBar', (0.07, 0.003, 0.012), (DX, -0.4268, 0.92), 'gauge', rot=R_cl))
i_add(bx('ClusterBar2', (0.05, 0.003, 0.007), (DX, -0.4272, 0.895), 'stitch', rot=R_cl))
i_add(bx('CentreScreen', (0.25, 0.012, 0.145), (0.0, -0.43, 0.775), 'display', rot=rot_euler(-12, 0, 0), bevel=0.005))
i_add(bx('CentreScreenUI', (0.20, 0.003, 0.02), (0.0, -0.4235, 0.80), 'gauge', rot=rot_euler(-12, 0, 0)))
for vx in (-0.70, -0.13, 0.13, 0.70):
    i_add(L.cyl('Vent', 0.035, 0.03, (vx, -0.415, 0.875), M['grille'], axis='Y', verts=16))
    i_add(L.lathe('VentRing', [(0.034, 0.0), (0.04, 0.0), (0.04, 0.012), (0.034, 0.012)], M['alu'], segs=16, axis='Z'))
    inter[-1].rotation_euler = (math.radians(90), 0, 0)
    inter[-1].location = (vx, -0.418, 0.875)
i_add(bx('Glovebox', (0.40, 0.02, 0.10), (0.40, -0.452, 0.72), 'dash', rot=rot_euler(-20, 0, 0), bevel=0.01))
i_add(bx('HazardSwitch', (0.03, 0.01, 0.015), (0, -0.425, 0.70), 'accent', bevel=0.003))

# centre console, gear selector, handbrake
i_add(bx('Console', (0.26, 1.05, 0.25), (0, 0.02, 0.33), 'leather', bevel=0.03, segs=3))
i_add(bx('ConsoleTop', (0.20, 0.80, 0.012), (0, 0.06, 0.457), 'carbon', bevel=0.004))
i_add(bx('ConsoleStack', (0.22, 0.14, 0.25), (0, -0.48, 0.60), 'dash', rot=rot_euler(25, 0, 0), bevel=0.02))
i_add(L.cyl('GearStalk', 0.012, 0.08, (0, -0.06, 0.50), M['alu'], axis='Z', verts=10))
i_add(bx('GearKnob', (0.05, 0.075, 0.045), (0, -0.065, 0.55), 'leather', bevel=0.018, segs=3))
i_add(bx('GearKnobTop', (0.04, 0.06, 0.004), (0, -0.065, 0.574), 'alu', bevel=0.002))
i_add(bx('Handbrake', (0.035, 0.24, 0.03), (0.02, 0.22, 0.49), 'leather', rot=rot_euler(12, 0, 0), bevel=0.01))
i_add(bx('HandbrakeButton', (0.02, 0.02, 0.012), (0.02, 0.10, 0.475), 'alu', bevel=0.004))
i_add(bx('CentreArmrest', (0.20, 0.30, 0.05), (0, 0.48, 0.49), 'accent', bevel=0.02))
for cy in (0.30, 0.38):
    i_add(L.cyl('CupHolder', 0.035, 0.006, (-0.0, cy, 0.464), M['grille'], axis='Z', verts=14))

# pedals (driver side) and footrest
for px, w in ((-0.30, 0.05), (-0.44, 0.09)):
    i_add(bx('PedalArm', (0.012, 0.02, 0.25), (px, -0.73, 0.40), 'dash', rot=rot_euler(-30, 0, 0)))
    i_add(bx('Pedal', (w, 0.012, 0.075), (px, -0.80, 0.29), 'alu', rot=rot_euler(-30, 0, 0), bevel=0.004))
i_add(bx('FootRest', (0.08, 0.012, 0.16), (-0.63, -0.82, 0.30), 'alu', rot=rot_euler(-40, 0, 0), bevel=0.004))
for mx in (-0.38, 0.38):
    i_add(bx('FloorMat', (0.46, 0.55, 0.01), (mx, -0.60, 0.198), 'carpet', rot=rot_euler(-6, 0, 0), bevel=0.004))


def bucket(name, x, y, z, scale=1.0, recline=18.0):
    """Sports bucket seat: cushion and bolsters, winged backrest with integrated head part, stitching."""
    S = scale
    base = Matrix.Translation(Vector((x, y, z)))
    parts = []

    def add(n, size, loc, mat, rot=None, bev=0.02, pivot=None):
        R = rot if rot is not None else Matrix.Identity(3)
        p = (pivot or Matrix.Identity(4)) @ Matrix.Translation(Vector(loc) * S)
        M4 = base @ p
        o = bx(f'{name}{n}', tuple(v * S for v in size), M4.to_translation(), mat, rot=M4.to_3x3() @ R, bevel=bev * S, segs=2)
        parts.append(o)
        return o
    tilt = rot_euler(-7, 0, 0)
    add('Cushion', (0.33, 0.48, 0.08), (0, 0, 0.13), 'alcantara', rot=tilt)
    for sx in (-1, 1):
        add('Bolster', (0.075, 0.48, 0.13), (sx * 0.20, 0.0, 0.16), 'leather', rot=tilt @ rot_euler(0, sx * -12, 0), bev=0.03)
        add('SeamC', (0.006, 0.46, 0.004), (sx * 0.162, -0.01, 0.176), 'stitch', rot=tilt, bev=0.0)
    hinge = Matrix.Translation(Vector((0, 0.24, 0.12)) * S) @ rot_euler(-recline, 0, 0).to_4x4()
    add('Back', (0.32, 0.08, 0.56), (0, 0.04, 0.33), 'alcantara', pivot=hinge)
    for sx in (-1, 1):
        add('Wing', (0.08, 0.15, 0.50), (sx * 0.20, 0.0, 0.30), 'leather', rot=rot_euler(0, 0, sx * 14), bev=0.035, pivot=hinge)
        add('SeamB', (0.005, 0.004, 0.52), (sx * 0.158, -0.002, 0.33), 'stitch', bev=0.0, pivot=hinge)
    add('Head', (0.30, 0.10, 0.24), (0, 0.05, 0.72), 'leather', bev=0.04, pivot=hinge)
    add('Shoulder', (0.42, 0.11, 0.12), (0, 0.05, 0.60), 'leather', bev=0.045, pivot=hinge)
    for sx in (-1, 1):
        add('Slot', (0.05, 0.02, 0.07), (sx * 0.07, 0.0, 0.73), 'grille', bev=0.01, pivot=hinge)
    add('Stripe', (0.06, 0.004, 0.50), (0, -0.0, 0.33), 'accent', bev=0.0, pivot=hinge @ Matrix.Translation(Vector((0, -0.04, 0)) * S))
    add('Shell', (0.40, 0.03, 0.70), (0, 0.105, 0.40), 'carbon', bev=0.012, pivot=hinge)
    add('Base', (0.30, 0.42, 0.07), (0, 0.0, 0.035), 'dash', bev=0.01)
    return parts


for sx in (-0.38, 0.38):
    for o in bucket('Seat', sx, 0.12, 0.19):
        i_add(o)
for sx in (-0.30, 0.30):
    for o in bucket('RearSeat', sx, 1.06, 0.14, scale=0.82, recline=30.0):
        i_add(o)

# seat belts (driver and passenger): shoulder anchor to buckle, laid over the seat
for sx in (-1, 1):
    x0 = sx * 0.38
    pts = [Vector((sx * 0.78, 0.66, 0.98)), Vector((x0 + sx * 0.14, 0.54, 0.93)), Vector((x0 + sx * 0.05, 0.42, 0.70)),
           Vector((x0 - sx * 0.08, 0.30, 0.48)), Vector((x0 - sx * 0.17, 0.33, 0.36))]
    i_add(L.strip('SeatBelt', pts, [Vector((0, -1, 0.3))] * len(pts), 0.045, M['matte'], lift=0.0))
    i_add(bx('Buckle', (0.03, 0.05, 0.07), (x0 - sx * 0.2, 0.34, 0.36), 'chrome', bevel=0.006))

# headliner and pillar trims: an inset copy of the greenhouse's opaque faces
hl = green.copy()
hl.data = green.data.copy()
hl.name = 'Headliner'
L.link(hl)
hl.modifiers.clear()
bm = bmesh.new()
bm.from_mesh(hl.data)
bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index == mi('glass')], context='FACES')
bm.normal_update()
for v in bm.verts:
    v.co -= v.normal * 0.022
for f in bm.faces:
    f.material_index = mi('alcantara')
    f.normal_flip()
bm.to_mesh(hl.data)
bm.free()
i_add(hl)

# sun visors, rear-view mirror, grab details
for sx in (-0.38, 0.38):
    loc, nn = hit(bvh_g, (sx, -0.10, 0.5), (0, 0, 1))
    i_add(bx('SunVisor', (0.34, 0.15, 0.018), (sx, -0.13, loc.z - 0.045), 'alcantara', rot=rot_euler(-10, 0, 0), bevel=0.008))
loc, nn = hit(bvh_g, (0, -0.16, 0.5), (0, 0, 1))
i_add(L.tube('MirrorMount', [loc - Vector((0, 0, 0.02)), loc - Vector((0, 0.01, 0.07))], 0.008, M['matte'], segs=6))
i_add(bx('RearViewMirror', (0.24, 0.03, 0.065), loc - Vector((0, 0.005, 0.10)), 'matte', bevel=0.012))
i_add(bx('RearViewGlass', (0.22, 0.003, 0.05), loc - Vector((0, -0.012, 0.10)), 'chrome'))

# ---------------------------------------------------------------------------------------------
# Steering wheel (flat-bottomed) on a column, RHD
# ---------------------------------------------------------------------------------------------
HUB = Vector((DX, -0.15, 0.835))
COL = Vector((0, 0.93, 0.36)).normalized()     # along the column, toward the driver
RIGHT = Vector((1, 0, 0))
UP = RIGHT.cross(COL).normalized() * -1
if UP.z < 0:
    UP = -UP
sw = L.empty('SteeringWheel', HUB)
ax = L.empty('SteeringAxis', COL * 0.1, parent=sw, size=0.03)


def wp(u, v, w=0.0):
    """Wheel-local (right, up, toward driver) -> offset from the hub."""
    return RIGHT * u + UP * v + COL * w


ring = []
for a in np.linspace(0, 2 * math.pi, 41)[:-1]:
    u, v = 0.18 * math.cos(a), 0.175 * math.sin(a)
    if v < -0.135:
        v = -0.135
        u *= 0.92
    ring.append(wp(u, v))
rim_ob = L.tube('SteeringRim', ring + [ring[0]], 0.017, M['leather'], segs=8)
rim_ob.parent = sw
top = [wp(0.18 * math.cos(a), 0.175 * math.sin(a)) for a in np.linspace(math.radians(84), math.radians(96), 4)]
L.tube('SteeringMark', top, 0.0175, M['accent'], segs=8).parent = sw
for (a, b) in ((wp(-0.05, 0.0, -0.01), wp(-0.165, -0.01)), (wp(0.05, 0.0, -0.01), wp(0.165, -0.01)), (wp(0, -0.04, -0.01), wp(0, -0.13))):
    L.tube('SteeringSpoke', [a, b], 0.011, M['carbon'], segs=6).parent = sw
hub_rot = Matrix((RIGHT, UP, COL)).transposed()
bx('SteeringHub', (0.13, 0.10, 0.05), wp(0, 0.005, 0.0), 'leather', rot=hub_rot, bevel=0.02, segs=3, parent=sw)
bx('SteeringBadge', (0.035, 0.02, 0.004), wp(0, 0.005, 0.027), 'chrome', rot=hub_rot, bevel=0.002, parent=sw)
for su in (-1, 1):
    bx('Paddle', (0.035, 0.06, 0.005), wp(su * 0.15, 0.02, -0.05), 'alu', rot=hub_rot, bevel=0.003, parent=sw)
# column + shroud (static)
i_add(L.tube('SteeringColumn', [HUB - COL * 0.03, HUB - COL * 0.33], 0.03, M['dash'], segs=10))
i_add(bx('ColumnShroud', (0.12, 0.10, 0.18), HUB - COL * 0.18 - UP * 0.02, 'dash', rot=hub_rot, bevel=0.03))
for su in (-1, 1):
    i_add(bx('Stalk', (0.09, 0.012, 0.012), HUB - COL * 0.12 + RIGHT * su * 0.09, 'gloss', bevel=0.004))

# ---------------------------------------------------------------------------------------------
# Wheels
# ---------------------------------------------------------------------------------------------


def wheel_meshes(name, side, parent, width=0.275):
    """Tyre (with tread blocks and sidewall bulge), multi-spoke alloy, disc and caliper; outer face toward side*X."""
    hw = width / 2
    prof = [(0.256, -hw + 0.02), (0.29, -hw), (0.33, -hw - 0.004), (0.352, -hw + 0.006), (0.364, -hw + 0.02),
            (0.370, -hw + 0.04), (0.370, -0.035), (0.362, -0.028), (0.362, -0.012), (0.370, -0.005),
            (0.370, 0.005), (0.362, 0.012), (0.362, 0.028), (0.370, 0.035), (0.370, hw - 0.04), (0.364, hw - 0.02),
            (0.352, hw - 0.006), (0.33, hw + 0.004), (0.29, hw), (0.256, hw - 0.02)]
    segs = 40
    vs, fs = [], []
    npf = len(prof)
    for s_ in range(segs):
        a = 2 * math.pi * s_ / segs
        for i, (r, x) in enumerate(prof):
            rr = r
            if i in (4, 5, 15, 14) and s_ % 2:
                rr -= 0.006            # shoulder tread blocks
            if i in (6, 13) and (s_ % 4) in (1, 2):
                rr -= 0.003
            vs.append((side * x, math.cos(a) * rr, math.sin(a) * rr))
    for s_ in range(segs):
        s2 = (s_ + 1) % segs
        for i in range(npf - 1):
            a, b, c, d = s_ * npf + i, s_ * npf + i + 1, s2 * npf + i + 1, s2 * npf + i
            fs.append((a, b, c, d) if side > 0 else (a, d, c, b))
    tyre = L.mesh_from(name + 'Tyre', vs, fs, M['tire'], parent=parent)
    L.sharpen(tyre, 50)
    # rim barrel + lip
    rp = [(0.248, -hw + 0.012), (0.255, -hw + 0.008), (0.236, -hw + 0.02), (0.232, hw - 0.04), (0.240, hw - 0.015),
          (0.256, hw - 0.01), (0.262, hw - 0.002), (0.254, hw + 0.004), (0.244, hw - 0.006)]
    rp = [(r, side * x) for r, x in rp]
    rim = L.lathe(name + 'Rim', rp, M['rimdark'], segs=36, axis='X', parent=parent,
                  mats=[M['rimdark'], M['rim']], prof_mats=[0, 0, 0, 0, 0, 1, 1, 1])
    if side < 0:
        flip_mesh(rim)
    # spokes: 5 double spokes, concave (hub sits deeper than the lip)
    sv, sf = [], []
    for k in range(10):
        a0 = 2 * math.pi * (k // 2) / 5 + (0.13 if k % 2 else -0.13)
        secs = [(0.065, hw - 0.055, 0.020), (0.15, hw - 0.03, 0.017), (0.243, hw - 0.012, 0.014)]
        b0 = len(sv)
        for (r, x, w) in secs:
            a = a0 * (1 - 0.0 * r)
            ca, sa = math.cos(a), math.sin(a)
            tx, ty = -sa, ca
            for (dw, dx) in ((-w, 0.0), (w, 0.0), (w * 0.7, -0.028), (-w * 0.7, -0.028)):
                sv.append((side * (x + dx), ca * r + tx * dw, sa * r + ty * dw))
        for j in range(2):
            for q in range(4):
                q2 = (q + 1) % 4
                a_, b_, c_, d_ = b0 + j * 4 + q, b0 + j * 4 + q2, b0 + (j + 1) * 4 + q2, b0 + (j + 1) * 4 + q
                sf.append((a_, b_, c_, d_) if side > 0 else (a_, d_, c_, b_))
    sp = L.mesh_from(name + 'Spokes', sv, sf, M['rim'], parent=parent)
    L.sharpen(sp, 30)
    hubp = [(0.0, hw - 0.045), (0.03, hw - 0.045), (0.036, hw - 0.05), (0.062, hw - 0.058), (0.072, hw - 0.07), (0.072, hw - 0.10)]
    hb = L.lathe(name + 'Hub', [(r, side * x) for r, x in hubp], M['rimdark'], segs=20, axis='X', parent=parent)
    if side < 0:
        flip_mesh(hb)
    cap = L.cyl(name + 'Cap', 0.03, 0.006, (side * (hw - 0.043), 0, 0), M['chrome'], axis='X', verts=12, parent=parent)
    for k in range(5):
        a = 2 * math.pi * k / 5 + math.pi / 5
        L.cyl(name + 'Lug', 0.009, 0.016, (side * (hw - 0.055), math.cos(a) * 0.05, math.sin(a) * 0.05), M['chrome'], axis='X', verts=6, parent=parent)
    dp = [(0.11, -0.005), (0.19, -0.005), (0.19, -0.033), (0.11, -0.033)]
    disc = L.lathe(name + 'Disc', [(r, side * x) for r, x in dp + [dp[0]]], M['disc'], segs=32, axis='X', parent=parent)
    if side < 0:
        flip_mesh(disc)
    hat = L.cyl(name + 'DiscHat', 0.11, 0.03, (side * -0.005, 0, 0), M['rimdark'], axis='X', verts=16, parent=parent)
    cal = bx(name + 'Caliper', (0.06, 0.15, 0.055), (side * -0.019, -0.04, 0.17), 'caliper', rot=rot_euler(-14, 0, 0), bevel=0.012, parent=parent)
    return tyre


def flip_mesh(ob):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()


for nm, x, y in (('WheelFrontL', WX, YF), ('WheelFrontR', -WX, YF), ('WheelRearL', WX, YR), ('WheelRearR', -WX, YR)):
    e = L.empty(nm, (x, y, TYRE_R))
    wheel_meshes(nm, 1 if x > 0 else -1, e, width=0.265 if y < 0 else 0.285)

# ---------------------------------------------------------------------------------------------
# Anchors
# ---------------------------------------------------------------------------------------------
L.empty('DriverEye', (DX, 0.25, 1.05))
loc, nn = hit(bvh_g, (0, 0.30, 3), (0, 0, -1))
L.empty('AnchorRoof', loc)
for nm, s in (('AnchorLiveryL', 1), ('AnchorLiveryR', -1)):
    loc, nn = hit(bvh, (s * 3, -0.08, 0.55), (-s, 0, 0))
    L.empty(nm, loc + nn * 0.01)

# ---------------------------------------------------------------------------------------------
# Finish: apply modifiers, drop unused slots, count, export
# ---------------------------------------------------------------------------------------------
for o in list(bpy.context.scene.objects):
    if o.type == 'MESH':
        L.apply_all(o)
        o.data.attributes.get('lid') and o.data.attributes.remove(o.data.attributes['lid'])
        o.data.attributes.get('row') and o.data.attributes.remove(o.data.attributes['row'])
for o in [o for o in bpy.context.scene.objects if o.type == 'MESH' and len(o.data.materials) > 1]:
    me = o.data
    used = sorted({p.material_index for p in me.polygons})
    remap = {u: i for i, u in enumerate(used)}
    mats = [me.materials[u] for u in used]
    idx = [remap[p.material_index] for p in me.polygons]
    me.materials.clear()
    for m_ in mats:
        me.materials.append(m_)
    for p, i in zip(me.polygons, idx):
        p.material_index = i


def tris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)


wheel_t = {}
other_t = 0
for o in bpy.context.scene.objects:
    if o.type != 'MESH':
        continue
    p = o
    root = None
    while p is not None:
        if p.name.startswith('Wheel') and p.type == 'EMPTY':
            root = p.name
        p = p.parent
    if root:
        wheel_t[root] = wheel_t.get(root, 0) + tris(o)
    else:
        other_t += tris(o)
print('TRIS body+interior', other_t, 'wheels', wheel_t)
print('materials', len([m for m in bpy.data.materials if m.users]))

os.makedirs(os.path.dirname(OUT), exist_ok=True)
for o in bpy.context.view_layer.objects:
    o.select_set(True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_apply=True, export_yup=True, export_texcoords=False,
                          export_normals=True, export_cameras=False, export_lights=False,
                          export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
                          export_draco_position_quantization=14, export_draco_normal_quantization=10)
print('GLB bytes', os.path.getsize(OUT))


# ---------------------------------------------------------------------------------------------
# Verify the exported file (node names, wheel placement, anchors)
# ---------------------------------------------------------------------------------------------
def verify(path):
    with open(path, 'rb') as fh:
        data = fh.read()
    ln = struct.unpack('<I', data[12:16])[0]
    js = json.loads(data[20:20 + ln])
    nodes = {n.get('name'): n for n in js['nodes']}
    ok = True
    for n in ('WheelFrontL', 'WheelFrontR', 'WheelRearL', 'WheelRearR', 'DriverEye', 'AnchorRoof', 'AnchorLiveryL',
              'AnchorLiveryR', 'SteeringWheel', 'SteeringAxis'):
        if n not in nodes:
            print('MISSING', n)
            ok = False
    t = nodes['WheelFrontL'].get('translation', [0, 0, 0])
    print('WheelFrontL', t, 'rotation' in nodes['WheelFrontL'])
    ok &= t[0] > 0 and t[2] > 0 and abs(t[1] - TYRE_R) < 0.01
    print('DriverEye', nodes['DriverEye'].get('translation'))
    print('VERIFY', 'OK' if ok else 'FAILED', 'materials', len(js.get('materials', [])))
    return ok


verify(OUT)

# ---------------------------------------------------------------------------------------------
# Preview renders
# ---------------------------------------------------------------------------------------------
if '--render' in sys.argv:
    views = sys.argv[sys.argv.index('--views') + 1].split(',') if '--views' in sys.argv else ['front34', 'rear34', 'side', 'top', 'interior', 'wheel']
    L.setup_studio(samples=12)
    os.makedirs(ART, exist_ok=True)
    M['paint'].node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.03, 0.12, 0.42, 1)
    for v in views:
        if v in L.STANDARD_VIEWS:
            loc_, tgt, lens = L.STANDARD_VIEWS[v]
            if v == 'top':
                loc_ = (0, 0.001, 10)
            L.camera_at(loc_, tgt, lens)
        elif v == 'interior':
            L.camera_at((DX, 0.25, 1.05), (DX + 0.05, -2.0, 0.80), 18)
        elif v == 'wheel':
            L.camera_at((-2.1, -2.3, 0.55), (-WX, YF, 0.37), 50)
        L.render(os.path.join(ART, f'coupe_{v}.png'))
