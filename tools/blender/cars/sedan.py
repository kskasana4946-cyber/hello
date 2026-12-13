"""Procedural mid-size four-door saloon for Harbor Vale (also the police patrol car).

Run from the repo root:
    /opt/blender-venv/bin/python tools/blender/cars/sedan.py            # writes public/models/cars/sedan.glb
    /opt/blender-venv/bin/python tools/blender/cars/sedan.py --render   # + previews in artifacts/blender/cars/

Original design (no real make). Real-world metres; Blender axes: front of the car is -Y, its left
side +X, up +Z (the glTF export turns that into +Z forward, +X left, +Y up). Right-hand drive.
Physics fit: wheelbase 3.44 m (axles at y = -/+1.72), track 1.59 m, tyre radius 0.36 m.
No textures: detail is modelled (panel gaps are pinched grooves in the body loft) and coloured per
material; the game maps materials by name (see src/vehicles/GltfCar.ts).
"""
import math
import os
import sys

import bpy
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import carlib_sedan as L  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..'))
OUT = os.path.join(ROOT, 'public', 'models', 'cars', 'sedan.glb')
ART = os.path.join(ROOT, 'artifacts', 'blender', 'cars')

AXLE = 1.72          # axle y (front is -AXLE)
TRACK = 0.795        # wheel centre x
TYRE_R = 0.36
YF, YR = -2.27, 2.29  # end rings of the body loft (the domed fascias add a few cm)
EYE = (-0.37, 0.20, 1.20)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# ----------------------------------------------------------------------------- materials
M = dict(
    paint=L.material('Paint 1', (0.92, 0.92, 0.92), 0.3, 0.3),
    glass=L.material('Glass', (0.05, 0.07, 0.08), 0.1, 0.03, alpha=0.55),
    head=L.material('Headlight', (0.97, 0.96, 0.92), 0.0, 0.1),
    brake=L.material('Brakelight', (0.78, 0.05, 0.04), 0.0, 0.2),
    signal=L.material('Signallight', (1.0, 0.55, 0.1), 0.0, 0.2),
    tire=L.material('Tire', (0.035, 0.035, 0.035), 0.0, 0.85),
    disc=L.material('Disc', (0.45, 0.45, 0.46), 0.9, 0.35),
    trim=L.material('Trim Gloss Black', (0.02, 0.02, 0.025), 0.0, 0.2),
    black=L.material('Plastic Black', (0.04, 0.04, 0.043), 0.0, 0.8),
    chrome=L.material('Chrome', (0.92, 0.93, 0.95), 1.0, 0.06),
    alloy=L.material('Alloy', (0.70, 0.71, 0.73), 1.0, 0.25),
    housing=L.material('Lamp Housing', (0.25, 0.26, 0.28), 0.85, 0.25),
    grille=L.material('Grille', (0.06, 0.065, 0.07), 0.3, 0.35),
    refl=L.material('Reflector Red', (0.55, 0.03, 0.03), 0.0, 0.3),
    plate=L.material('Plate White', (0.93, 0.93, 0.9), 0.0, 0.4),
    ink=L.material('Plate Ink', (0.03, 0.03, 0.04), 0.0, 0.5),
    dash=L.material('Dash Soft', (0.08, 0.08, 0.085), 0.0, 0.75),
    iplast=L.material('Interior Plastic', (0.21, 0.21, 0.22), 0.0, 0.55),
    fabric=L.material('Seat Fabric', (0.15, 0.15, 0.16), 0.0, 0.92),
    leather=L.material('Seat Leather', (0.05, 0.05, 0.055), 0.0, 0.5),
    carpet=L.material('Carpet', (0.05, 0.05, 0.055), 0.0, 1.0),
    liner=L.material('Headliner', (0.62, 0.60, 0.56), 0.0, 0.9),
    screen=L.material('Screen', (0.012, 0.014, 0.02), 0.0, 0.12),
    accent=L.material('Gauge Accent', (0.95, 0.32, 0.06), 0.0, 0.4),
    caliper=L.material('Caliper', (0.28, 0.29, 0.31), 0.6, 0.4),
)

# ----------------------------------------------------------------------------- body profile
# Side/plan profile functions of y (front -2.27 .. rear 2.29).
W_f = L.pchip([(-2.27, 0.66), (-2.245, 0.75), (-2.20, 0.82), (-2.13, 0.866), (-2.0, 0.896), (-1.80, 0.91),
               (1.80, 0.91), (2.0, 0.898), (2.12, 0.876), (2.20, 0.836), (2.255, 0.772), (2.29, 0.69)])
zb_f = L.pchip([(-2.27, 0.36), (-2.245, 0.30), (-2.19, 0.255), (-2.0, 0.225), (-1.5, 0.18), (1.5, 0.18),
                (2.0, 0.24), (2.18, 0.29), (2.255, 0.33), (2.29, 0.38)])
zrock_f = L.pchip([(-2.27, 0.44), (-2.2, 0.37), (-2.0, 0.335), (-1.3, 0.31), (1.3, 0.31), (2.05, 0.35),
                   (2.2, 0.40), (2.29, 0.46)])
zm_f = L.pchip([(-2.27, 0.58), (-2.1, 0.61), (-1.5, 0.64), (1.5, 0.645), (2.1, 0.63), (2.29, 0.62)])
zs_f = L.pchip([(-2.27, 0.665), (-2.24, 0.725), (-2.18, 0.775), (-2.0, 0.82), (-1.72, 0.855), (-1.4, 0.895),
                (-1.04, 0.935), (-0.86, 0.953), (-0.5, 0.968), (0.4, 0.985), (1.2, 1.0), (1.75, 1.015),
                (2.0, 1.01), (2.17, 0.995), (2.24, 0.965), (2.29, 0.93)])
zT_f = L.pchip([(-2.27, 0.70), (-2.24, 0.775), (-2.18, 0.82), (-2.0, 0.855), (-1.72, 0.885), (-1.4, 0.925),
                (-1.04, 0.96), (-0.98, 0.982), (-0.61, 1.2066), (-0.30, 1.395), (-0.20, 1.432),
                (-0.05, 1.458), (0.30, 1.478), (0.75, 1.466), (1.00, 1.435), (1.12, 1.405), (1.43, 1.237),
                (1.70, 1.09), (1.80, 1.068), (2.0, 1.058), (2.17, 1.05), (2.24, 1.03), (2.29, 0.975)])
zr_f = L.pchip([(-1.10, 0.85), (-0.98, 0.952), (-0.60, 1.165), (-0.22, 1.378), (-0.05, 1.405), (0.30, 1.42),
                (0.80, 1.405), (1.08, 1.37), (1.43, 1.18), (1.78, 0.99), (1.9, 0.9)])
ntop_f = L.pchip([(-2.27, 2.6), (-1.04, 2.6), (-0.9, 2.3), (-0.3, 2.3), (-0.1, 2.8), (1.1, 2.8), (1.3, 2.4),
                  (1.7, 2.4), (1.85, 2.6), (2.29, 2.6)])
THETA_A = 0.50

# Half-section index map (bottom centre j=0 .. roof/hood centre j=34) and segment of each face j..j+1.
J_P3, J_P4, J_S, J_G, J_H, J_A, J_T = 8, 13, 18, 20, 23, 27, 34
NJ = 35
SEG = [0] * 3 + [1] * 2 + [2] * 3 + [3] * 5 + [4] * 5 + [5] + [6] + [7] * 3 + [8] + [9] * 3 + [10] * 7
LOWER_SPEC = [
    [('f', 0), ('f', .33), ('f', .67)],
    [('f', 0), ('f', .5)],
    [('f', 0), ('f', .5), ('me', .005)],
    [('f', 0), ('m', .005), ('f', .4), ('f', .75), ('me', .005)],
    [('f', 0), ('m', .005), ('f', .35), ('f', .65), ('f', .88)],
]

SEAMS_Y = [-2.195, -2.15, -1.04, 0.36, 1.33, 1.72, 2.16, 2.215]
GLASS_SIDE = [(-0.86, 0.30), (0.42, 1.17), (1.20, 1.52)]
WINDSHIELD = (-0.95, -0.27)
BACKLIGHT = (1.15, 1.70)
SEAL = 0.012


def stations():
    special = []
    for y in SEAMS_Y:
        special += [y - 0.005, y, y + 0.005]
    bounds = [b for g in GLASS_SIDE for b in g] + list(WINDSHIELD) + list(BACKLIGHT)
    for (a, b) in GLASS_SIDE + [WINDSHIELD, BACKLIGHT]:
        special += [a, a + SEAL, b - SEAL, b]
    special += bounds + [-1.04, -0.95]
    ys = sorted(set(round(y, 4) for y in special))
    ends = [YF + d for d in (0, 0.006, 0.016, 0.03, 0.05, 0.075)] + [YR - d for d in (0, 0.006, 0.016, 0.03, 0.05, 0.075)]
    for y in ends:
        if min(abs(y - s) for s in ys) > 0.004:
            ys.append(y)
    ys = sorted(ys)
    for y in np.arange(YF + 0.1, YR - 0.1, 0.05):
        if min(abs(y - s) for s in ys) > 0.016:
            ys.append(y)
    return np.array(sorted(ys))


def half_section(y):
    W, zb, zrk, zm = float(W_f(y)), float(zb_f(y)), float(zrock_f(y)), float(zm_f(y))
    zs, zT, n = float(zs_f(y)), float(zT_f(y)), float(ntop_f(y))
    xs = W - 0.05
    zr = max(float(zr_f(y)), zs) if -1.1 < y < 1.9 else zs
    h = zr - zs
    g = float(L.smoothstep(0.0, 0.08, h))
    xr = xs - 0.042 * g - 0.27 * h
    zT = max(zT, zr + 0.004)
    S = np.array([xs, zs])
    Lp = np.array([xs - 0.025 * g, zs + 0.006 * g])
    G = np.array([xs - 0.042 * g, zs + 0.018 * g])
    H = np.array([xr + 0.012 * g, zr - 0.028 * g])
    if H[1] < G[1]:
        H = G.copy()
    ctrl = [[-(W - 0.14), zb], [0, zb], [W - 0.14, zb], [W - 0.035, zb + 0.45 * (zrk - zb)],
            [W - 0.01, zrk], [W, zm], [xs, zs]]
    ctrl.append(list(2 * np.array(ctrl[-1]) - np.array(ctrl[-2])))
    pts = []
    for dense, spec in zip(L.catmull(ctrl, 40), LOWER_SPEC):
        pts += list(L.arc_sample(dense, spec))
    pts += [S, Lp]
    dG = H - G
    nrm = np.array([dG[1], -dG[0]]) / max(np.linalg.norm(dG), 1e-9)
    for t in (0.0, 0.33, 0.67):
        pts.append(G + dG * t + nrm * 0.008 * g * math.sin(math.pi * t))
    pts.append(H)

    def top(th):
        c, s = math.cos(th), math.sin(th)
        return np.array([xr * max(c, 0) ** (2 / n), zr + (zT - zr) * max(s, 0) ** (2 / n)])
    sp = np.linalg.norm(top(THETA_A + 1e-4) - top(THETA_A)) / 1e-4
    dl = min(0.005 / max(sp, 1e-6), 0.12)
    ths = [0.0, THETA_A * 0.5, THETA_A - dl, THETA_A, THETA_A + dl] + list(np.linspace(THETA_A + dl, math.pi / 2, 7)[1:])
    pts += [top(t) for t in ths]
    P = np.array(pts)
    assert len(P) == NJ, len(P)
    return P


def in_glass(yc, a, b):
    return a < yc < b


def face_mat(j, yc):
    """Material of the half-section face j..j+1 between two stations centred at yc."""
    s = SEG[j]
    if s <= 2:
        return M['black']
    if s in (3, 4, 5):
        return M['paint']
    if s == 6:
        return M['trim'] if -0.98 < yc < 1.56 else M['paint']
    if s == 7:
        if yc < GLASS_SIDE[0][0]:
            return M['trim']
        for a, b in GLASS_SIDE:
            if a < yc < b:
                return M['trim'] if (yc < a + SEAL or yc > b - SEAL) else M['glass']
        return M['trim'] if yc < GLASS_SIDE[-1][1] else M['paint']
    if s == 8:
        return M['trim'] if yc < GLASS_SIDE[-1][1] else M['paint']
    if s == 9:
        if j == J_A - 1 and (in_glass(yc, *WINDSHIELD) or in_glass(yc, *BACKLIGHT)):
            return M['trim']
        return M['paint']
    # s == 10: hood / windshield / roof / backlight / deck
    if -1.04 < yc < WINDSHIELD[0]:
        return M['black']  # cowl panel
    for a, b in (WINDSHIELD, BACKLIGHT):
        if a < yc < b:
            if j == J_A or yc < a + SEAL or yc > b - SEAL:
                return M['trim']
            return M['glass']
    return M['paint']


def build_body():
    ys = stations()
    NS = len(ys)
    H = np.zeros((NS, NJ, 3))
    for i, y in enumerate(ys):
        P = half_section(y)
        H[i, :, 0] = P[:, 0]
        H[i, :, 1] = y
        H[i, :, 2] = P[:, 1]
    # Full ring: left half j=0..34 then the mirrored right half j=33..1 (68 points).
    R = H[:, NJ - 2:0:-1].copy()
    R[..., 0] *= -1
    F = np.concatenate([H, R], axis=1)
    NR = F.shape[1]

    def half_j(k):
        return k if k < NJ else NR - k

    # Wheel-arch flares (a soft lip around the openings cut below).
    for ya in (-AXLE, AXLE):
        d = np.hypot(F[..., 1] - ya, F[..., 2] - 0.375)
        side = (np.abs(F[..., 0]) > 0.6) & (F[..., 2] > 0.2)
        k = np.clip(1 - (d - 0.405) / 0.075, 0, 1) ** 1.5
        F[..., 0] += np.sign(F[..., 0]) * 0.013 * k * side

    # Outward normals.
    dI = np.gradient(F, axis=0)
    dJ = np.roll(F, -1, axis=1) - np.roll(F, 1, axis=1)
    N = L.unit(np.cross(dI, dJ))
    cen = F.mean(axis=1, keepdims=True)
    if np.sum(np.einsum('ijk,ijk->ij', N, F - cen)) < 0:
        N = -N

    # Face materials.
    yc = 0.5 * (ys[1:] + ys[:-1])
    Mf = [[face_mat(k if k < NJ - 1 else NR - 1 - k, yc[i]) for k in range(NR)] for i in range(NS - 1)]

    # Glass sits ~6 mm inside its frame: push vertices whose four faces are all glass.
    G = F.copy()
    for i in range(1, NS - 1):
        for k in range(NR):
            if all(Mf[ii][kk] is M['glass'] for ii in (i - 1, i) for kk in (k - 1, k)):
                G[i, k] -= N[i, k] * 0.006

    # Panel gaps: pinch seam lines 4 mm inward (neighbour lines sit 5 mm away).
    def pinch(i, k):
        G[i, k] -= N[i, k] * 0.004

    def ring_seam(y, jr):
        i = int(np.argmin(np.abs(ys - y)))
        for k in range(NR):
            if half_j(k) in jr:
                pinch(i, k)

    def line_seam(j, y0, y1):
        for i, y in enumerate(ys):
            if y0 - 1e-4 <= y <= y1 + 1e-4:
                pinch(i, j)
                pinch(i, NR - j)

    doors = range(J_P3, J_S + 1)
    top = range(J_A, J_T + 1)
    ring_seam(-1.04, set(doors) | set(top))
    ring_seam(0.36, doors)
    ring_seam(1.33, doors)
    ring_seam(-2.15, range(5, J_P4 + 1))
    ring_seam(2.16, range(5, J_P4 + 1))
    ring_seam(-2.195, top)
    ring_seam(1.72, top)
    ring_seam(2.215, top)
    line_seam(J_P3, -1.04, 1.33)
    line_seam(J_P4, YF, -2.15)
    line_seam(J_P4, 2.16, YR)
    line_seam(J_A, -2.195, -1.04)
    line_seam(J_A, 1.72, 2.215)

    mb = L.MB()
    b = mb.grid(G, lambda i, k: Mf[i][k], wrap_j=True)

    # Domed end fascias.
    for i, fwd, dome, zcut in ((0, -1.0, 0.045, 0.42), (NS - 1, 1.0, 0.03, 0.44)):
        ring = G[i]
        c = ring.mean(axis=0)
        rings = [ring] + [c + s * (ring - c) + np.array([0, fwd * dome * (1 - s * s), 0])
                          for s in (0.84, 0.64, 0.44, 0.24)]
        P = np.array(rings)

        def cm(ii, kk, P=P, zcut=zcut):
            z = (P[ii, kk, 2] + P[ii + 1, kk, 2]) / 2
            return M['black'] if z < zcut else M['paint']
        bb = mb.grid(P, cm, wrap_j=True)
        mb.fan([bb + 4 * NR + k for k in range(NR)], c + np.array([0, fwd * dome, 0]),
               M['paint'] if c[2] > zcut else M['black'])
    body = mb.build('Body', smooth=False, merge=0.0006, recalc=True)

    # Wheel arches: boolean-cut cylinders; their walls become the arch liners.
    cut = L.MB()
    for ya in (-AXLE, AXLE):
        for sx in (1, -1):
            L.revolve(cut, [(0.585, 0.405), (1.3, 0.405)], M['black'], c=(0, ya, 0.375),
                      axis=(sx, 0, 0), seg=56, cap0=True, cap1=True)
    cutter = cut.build('ArchCutter', smooth=False, recalc=True)
    mod = body.modifiers.new('arches', 'BOOLEAN')
    mod.operation = 'DIFFERENCE'
    mod.object = cutter
    mod.solver = 'EXACT'
    try:
        mod.material_mode = 'TRANSFER'
    except Exception:
        pass
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(body.evaluated_get(dg))
    body.modifiers.clear()
    old = body.data
    body.data = me
    bpy.data.meshes.remove(old)
    bpy.data.objects.remove(cutter)
    me.shade_smooth()
    me.set_sharp_from_angle(angle=math.radians(48))
    return body, ys, F, N, Mf


# ----------------------------------------------------------------------------- body details
def bvh_of(ob):
    from mathutils.bvhtree import BVHTree
    me = ob.data
    return BVHTree.FromPolygons([v.co.copy() for v in me.vertices], [tuple(p.vertices) for p in me.polygons])


SEG7 = {  # 7-segment glyphs for the number plates (a b c d e f g)
    '0': 'abcdef', '1': 'bc', '2': 'abdeg', '3': 'abcdg', '4': 'bcfg', '5': 'acdfg', '6': 'acdefg',
    '7': 'abc', '8': 'abcdefg', '9': 'abcdfg', 'A': 'abcefg', 'C': 'adef', 'E': 'adefg', 'H': 'bcefg',
    'J': 'bcde', 'L': 'def', 'P': 'abefg', 'U': 'bcdef',
}


def plate(mb, c, nrm, text, w=0.50, h=0.12):
    """Number plate on a surface point c facing nrm (white, border, 7-segment characters)."""
    nrm = L.unit(nrm)
    side = L.unit(np.cross([0, 0, 1], nrm))
    up = np.cross(nrm, side)
    R = np.stack([side, nrm, up], axis=1)
    L.sell(mb, c + nrm * 0.004, (w, 0.008, h), M['plate'], R=R, n=(8, 8), seg=12, rings=4)
    fz = c + nrm * 0.0085
    for (a, b) in (((-w / 2 + 0.006, h / 2 - 0.006), (w / 2 - 0.006, h / 2 - 0.006)),
                   ((-w / 2 + 0.006, -h / 2 + 0.006), (w / 2 - 0.006, -h / 2 + 0.006))):
        L.box(mb, fz + side * a[0] + up * a[1], fz + side * b[0] + up * b[1], 0.004, 0.001, nrm, M['ink'])
    ch_w, ch_h, t = 0.030, 0.070, 0.0065
    pitch = (w - 0.06) / len(text)
    x0 = -w / 2 + 0.03 + pitch / 2
    segs = {'a': ((0, 1), (1, 1)), 'b': ((1, 1), (1, 0.5)), 'c': ((1, 0.5), (1, 0)), 'd': ((0, 0), (1, 0)),
            'e': ((0, 0.5), (0, 0)), 'f': ((0, 1), (0, 0.5)), 'g': ((0, 0.5), (1, 0.5))}
    for ci, ch in enumerate(text):
        for sname in SEG7.get(ch, ''):
            (u0, v0), (u1, v1) = segs[sname]
            p0 = fz + side * (x0 + ci * pitch + (u0 - 0.5) * ch_w) + up * ((v0 - 0.5) * ch_h)
            p1 = fz + side * (x0 + ci * pitch + (u1 - 0.5) * ch_w) + up * ((v1 - 0.5) * ch_h)
            L.box(mb, p0, p1, t, 0.001, nrm, M['ink'])


def build_details(bvh):
    """Lamps, grilles, mirrors, handles, plates, wipers... (left side built once and mirrored)."""
    side = L.MB()   # mirrored to the right
    mid = L.MB()    # centred parts

    # --- headlight (left) ---
    d = L.unit((-0.45, 1.0, -0.30))
    C = np.array([0.64, -2.26, 0.735])
    out = L.chaikin([(-0.25, -0.012), (-0.225, 0.03), (0.05, 0.048), (0.20, 0.046), (0.255, 0.02),
                     (0.245, -0.032), (0.12, -0.05), (-0.10, -0.036)], 2)
    L.patch(side, bvh, C, d, out, [(1.0, -0.004, None), (0.975, 0.003, M['trim']), (0.93, 0.0025, M['housing']),
                                   (0.6, 0.0025, M['housing']), (0.25, 0.0025, M['housing'])], n=56)
    e1 = L.unit(np.array([1.0, 0, 0]) - d * np.dot([1.0, 0, 0], d))
    e2 = L.unit(np.array([0, 0, 1.0]) - d * np.dot([0, 0, 1.0], d) - e1 * np.dot([0, 0, 1.0], e1))
    for (u, v, r) in ((0.02, 0.002, 0.03), (-0.12, -0.004, 0.024)):
        q, nn = L.surf(bvh, C + u * e1 + v * e2, d)
        if q is not None:
            L.dome(side, q + nn * 0.001, nn, r, r * 0.55, M['head'], seg=18, rings=3, rim=M['chrome'])
    drl = [(-0.21, 0.026), (0.17, 0.037), (0.215, 0.022), (0.225, -0.022), (0.205, -0.026), (0.2, 0.014),
           (0.165, 0.024), (-0.21, 0.015)]
    L.patch(side, bvh, C, d, drl, [(1.0, 0.003, None), (0.7, 0.0055, M['head'])], n=40)
    L.patch(side, bvh, C, d, L.rrect(0.10, -0.035, 0.12, 0.016, 0.006),
            [(1.0, 0.003, None), (0.6, 0.0045, M['signal'])], n=24)

    # --- fog lamps and lower corners ---
    dF = np.array([0, 1.0, 0.0])
    L.patch(side, bvh, np.array([0.665, -2.30, 0.43]), L.unit((-0.25, 1, 0)), L.rrect(0, 0, 0.15, 0.055, 0.02),
            [(1.0, -0.003, None), (0.92, 0.004, M['trim']), (0.8, 0.002, M['housing']), (0.4, 0.002, M['housing'])], n=32)
    q, nn = L.surf(bvh, np.array([0.665, -2.30, 0.43]), L.unit((-0.25, 1, 0)))
    if q is not None:
        L.dome(side, q + nn * 0.002, nn, 0.018, 0.01, M['head'], seg=14, rings=2, rim=M['chrome'])

    # --- upper grille bar, lower grille with slats, badge (centre) ---
    dG = L.unit((0, 1.0, -0.12))
    L.patch(mid, bvh, np.array([0, -2.29, 0.692]), dG, L.rrect(0, 0, 0.80, 0.05, 0.02),
            [(1.0, -0.003, None), (0.97, 0.004, M['chrome']), (0.93, 0.003, M['grille']), (0.5, 0.003, M['grille'])], n=64)
    low = L.chaikin([(-0.47, 0.085), (0.47, 0.085), (0.53, -0.085), (-0.53, -0.085)], 1)
    L.patch(mid, bvh, np.array([0, -2.30, 0.47]), dF, low,
            [(1.0, -0.003, None), (0.975, 0.006, M['trim']), (0.94, 0.0015, M['grille']), (0.5, 0.0015, M['grille'])], n=72)
    for v in (-0.055, -0.02, 0.015, 0.05):
        L.patch(mid, bvh, np.array([0, -2.30, 0.47 + v]), dF, L.rrect(0, 0, 0.92 - abs(v) * 0.6, 0.011, 0.005),
                [(1.0, 0.002, None), (0.7, 0.011, M['housing'])], n=40)
    q, nn = L.surf(bvh, np.array([0, -2.29, 0.692]), dG)
    if q is not None:
        L.revolve(mid, [(0.0, 0.04), (0.012, 0.04), (0.014, 0.033), (0.006, 0.03)], M['chrome'],
                  c=q, axis=nn, seg=28)
        L.sell(mid, q + nn * 0.008, (0.035, 0.035, 0.008), M['chrome'],
               R=L.frame(nn, (0, 0, 1)) @ L.rot('x', 90) @ L.rot('z', 45), n=(2.5, 1.6), seg=12, rings=4)
    q, nn = L.surf(bvh, np.array([0, -2.30, 0.47]), dF)
    if q is not None:
        plate(mid, q + nn * 0.012, nn, 'HA40CE2611')

    # --- side: indicator, door handles, fuel flap, mirror, mud flaps ---
    dS = np.array([-1.0, 0, 0])
    L.patch(side, bvh, np.array([0.92, -1.20, 0.80]), dS, L.rrect(0, 0, 0.055, 0.016, 0.007),
            [(1.0, 0.001, None), (0.6, 0.003, M['signal'])], n=20, side=(0, 1, 0))
    for yh in (0.20, 1.18):
        L.patch(side, bvh, np.array([0.92, yh, 0.895]), dS, L.rrect(0, 0, 0.19, 0.05, 0.02),
                [(1.0, -0.002, None), (0.85, 0.0005, M['black']), (0.5, 0.0005, M['black'])], n=32, side=(0, 1, 0))
        pts = []
        for yy in np.linspace(yh - 0.075, yh + 0.075, 6):
            q, nn = L.surf(bvh, np.array([0.92, yy, 0.90]), dS)
            pts.append(q + nn * (0.012 - 0.006 * ((yy - yh) / 0.075) ** 2))
        L.sweep(side, pts, 0.026, 0.014, (0, 0, 1), M['chrome'], center=True)
    L.patch(side, bvh, np.array([0.92, 1.96, 0.875]), dS, L.rrect(0, 0, 0.15, 0.115, 0.025),
            [(1.0, 0.0, None), (0.965, -0.004, M['paint']), (0.93, 0.0, M['paint']), (0.5, 0.0, M['paint'])],
            n=36, side=(0, 1, 0))
    # mirror: arm from the door skin below the belt, housing with glass and repeater
    q, nn = L.surf(bvh, np.array([0.92, -0.80, 0.945]), dS)
    base = q if q is not None else np.array([0.86, -0.80, 0.945])
    L.sell(side, base + np.array([0.035, 0.0, 0.01]), (0.09, 0.10, 0.05), M['black'], n=(3, 3), seg=12, rings=6)
    L.sell(side, base + np.array([0.08, 0.01, 0.045]), (0.09, 0.05, 0.035), M['black'],
           R=L.rot('y', -25), n=(3, 3), seg=12, rings=6)
    hc = base + np.array([0.135, 0.035, 0.095])

    def taper(P):
        P = P.copy()
        k = 1 - 0.25 * np.clip(-P[..., 1] / 0.06, 0, 1)
        P[..., 0] *= k
        P[..., 2] *= k
        return P
    L.sell(side, hc, (0.19, 0.11, 0.12), M['paint'], R=L.rot('z', -4), n=(3, 3), seg=20, rings=10, deform=taper)
    L.sell(side, hc + np.array([0.0, 0.053, 0.0]), (0.165, 0.012, 0.097), M['chrome'], R=L.rot('z', -4),
           n=(4, 4), seg=16, rings=6)
    L.sell(side, hc + np.array([0.04, -0.035, -0.052]), (0.085, 0.03, 0.012), M['signal'], R=L.rot('z', -4),
           n=(3, 3), seg=12, rings=4)
    # mud flaps
    for ya, z0, z1 in ((-AXLE + 0.43, 0.15, 0.33), (AXLE + 0.43, 0.19, 0.36)):
        L.sell(side, (0.79, ya, (z0 + z1) / 2), (0.15, 0.012, z1 - z0), M['black'], n=(6, 6), seg=12, rings=4)

    # --- wipers on the cowl ---
    for x0, x1, piv in ((-0.66, 0.02, -0.30), (0.04, 0.62, 0.30)):
        pts, ups = [], []
        for x in np.linspace(x0, x1, 9):
            q, nn = L.surf(bvh, np.array([x, -0.905 + 0.02 * (x - x0) / (x1 - x0), 1.0]), (0, 0.25, -1))
            if q is not None:
                pts.append(q + nn * 0.006)
                ups.append(nn)
        if len(pts) > 2:
            L.sweep(mid, pts, 0.014, 0.018, np.array(ups), M['black'])
            q, nn = L.surf(bvh, np.array([piv, -0.99, 1.0]), (0, 0, -1))
            if q is not None:
                mp = pts[len(pts) // 2]
                L.sweep(mid, [q + nn * 0.01, (q + mp) / 2 + nn * 0.018, mp + nn * 0.02], 0.012, 0.008,
                        nn, M['black'])

    # --- roof antenna fin ---
    q, nn = L.surf(bvh, np.array([0, 1.0, 1.6]), (0, 0, -1))
    if q is not None:
        def fin(P):
            P = P.copy()
            k = np.clip((P[..., 1] + 0.08) / 0.16, 0, 1)
            P[..., 2] = (P[..., 2] + 0.035) * (0.35 + 0.65 * k) - 0.035
            P[..., 0] *= 0.6 + 0.4 * k
            return P
        L.sell(mid, q + np.array([0, 0, 0.03]), (0.055, 0.17, 0.07), M['trim'], n=(2.6, 3), seg=14, rings=6, deform=fin)

    # --- tail lamps (left), light strip, CHMSL, rear plate, reflectors, sensors, exhaust, diffuser ---
    dR = L.unit((-0.45, -1.0, -0.25))
    Cr = np.array([0.62, 2.30, 0.93])
    tail = L.chaikin([(-0.30, -0.008), (-0.285, 0.03), (0.10, 0.046), (0.245, 0.04), (0.305, 0.0),
                      (0.275, -0.04), (0.10, -0.046), (-0.20, -0.036)], 2)
    L.patch(side, bvh, Cr, dR, tail, [(1.0, -0.004, None), (0.975, 0.003, M['trim']), (0.94, 0.004, M['brake']),
                                     (0.6, 0.004, M['brake']), (0.25, 0.004, M['brake'])], n=56)
    L.patch(side, bvh, Cr, dR, L.rrect(0.0, 0.0, 0.50, 0.008, 0.003), [(1.0, 0.004, None), (0.6, 0.007, M['housing'])], n=32)
    L.patch(side, bvh, Cr, dR, [(-0.27, 0.022), (0.20, 0.034), (0.24, 0.02), (0.235, -0.024), (0.10, -0.034),
                                (0.10, -0.026), (0.21, -0.018), (0.215, 0.016), (0.19, 0.026), (-0.27, 0.014)],
            [(1.0, 0.0045, None), (0.6, 0.0075, M['brake'])], n=48)
    L.patch(side, bvh, Cr, dR, L.rrect(-0.20, -0.02, 0.12, 0.022, 0.008), [(1.0, 0.004, None), (0.6, 0.006, M['signal'])], n=24)
    L.patch(side, bvh, Cr, dR, L.rrect(-0.04, -0.022, 0.12, 0.02, 0.008), [(1.0, 0.004, None), (0.6, 0.006, M['chrome'])], n=24)
    dB = np.array([0, -1.0, -0.15])
    L.patch(mid, bvh, np.array([0, 2.30, 0.935]), dB, L.rrect(0, 0, 0.66, 0.014, 0.006),
            [(1.0, 0.001, None), (0.9, 0.003, M['trim']), (0.5, 0.004, M['brake'])], n=40)
    q, nn = L.surf(bvh, np.array([0, 1.128, 1.6]), (0, 0, -1))
    if q is not None:
        L.sell(mid, q + nn * 0.01, (0.22, 0.02, 0.014), M['brake'], n=(4, 4), seg=12, rings=4)
    dP = np.array([0, -1.0, 0])
    L.patch(mid, bvh, np.array([0, 2.32, 0.57]), dP, L.rrect(0, 0, 0.56, 0.16, 0.02),
            [(1.0, -0.003, None), (0.95, 0.001, M['black']), (0.5, 0.001, M['black'])], n=40)
    q, nn = L.surf(bvh, np.array([0, 2.32, 0.57]), dP)
    if q is not None:
        plate(mid, q + nn * 0.004, nn, 'HA40CE2611')
    L.patch(side, bvh, np.array([0.74, 2.32, 0.45]), L.unit((-0.2, -1, 0)), L.rrect(0, 0, 0.11, 0.024, 0.01),
            [(1.0, 0.001, None), (0.85, 0.004, M['refl'])], n=24)
    for x in (0.2, 0.52):
        L.patch(side, bvh, np.array([x, 2.32, 0.50]), dP, L.rrect(0, 0, 0.022, 0.022, 0.0105),
                [(1.0, -0.0015, None), (0.75, 0.0005, M['paint'])], n=16)
    for x in (-0.24, -0.08, 0.08, 0.24):
        L.sell(mid, (x, 2.26, 0.36), (0.012, 0.09, 0.05), M['black'], n=(4, 4), seg=8, rings=4)
    L.revolve(mid, [(0.0, 0.036), (0.25, 0.036), (0.255, 0.031), (0.02, 0.029)], [M['chrome'], M['chrome'], M['black']],
              c=(-0.52, 2.07, 0.30), axis=(0, 1, 0), seg=20, cap1=False)
    L.cyl(mid, (-0.52, 2.08, 0.30), (-0.52, 2.28, 0.30), 0.026, M['black'], seg=12, caps=True)
    # trunk badge + script
    q, nn = L.surf(bvh, np.array([0, 2.30, 0.86]), dB)
    if q is not None:
        L.revolve(mid, [(0.0, 0.034), (0.01, 0.034), (0.012, 0.027), (0.005, 0.025)], M['chrome'],
                  c=q, axis=nn, seg=24)
    for kx in range(5):
        x = -0.50 - kx * 0.026
        q, nn = L.surf(bvh, np.array([x, 2.30, 0.86]), dB)
        if q is not None:
            L.box(mid, q + nn * 0.002 + np.array([0, 0, -0.01]), q + nn * 0.002 + np.array([-0.008, 0, 0.012]),
                  0.006, 0.004, nn, M['chrome'])
    # under-body: exhaust pipe + muffler, fuel tank
    L.cyl(mid, (-0.30, -1.30, 0.21), (-0.30, 1.80, 0.21), 0.028, M['housing'], seg=10, caps=False)
    L.sell(mid, (-0.40, 1.95, 0.25), (0.34, 0.30, 0.14), M['housing'], n=(4, 3), seg=14, rings=6)
    L.sell(mid, (0.15, 1.55, 0.26), (0.70, 0.40, 0.14), M['black'], n=(5, 5), seg=14, rings=6)

    side.with_mirror()
    mid.extend(side)
    return mid


# ----------------------------------------------------------------------------- interior
def build_interior(ys, F, N, Mf):
    mb = L.MB()
    NR = F.shape[1]
    hj = lambda k: k if k < NJ else NR - k  # noqa: E731

    # Door cards: inset copies of the body side between the rocker line and the glass.
    off_j = {8: 0.07, 9: 0.068, 10: 0.062, 11: 0.056, 12: 0.052, 13: 0.05, 14: 0.049, 15: 0.044, 16: 0.038,
             17: 0.033, 18: 0.028, 19: 0.02, 20: 0.012}
    sel = [i for i, y in enumerate(ys) if -1.0 <= y <= 1.30]
    i0, i1 = sel[0], sel[-1]
    for ks in (list(range(8, 21)), [NR - j for j in range(8, 21)]):
        Q = np.array([[F[i, k] - N[i, k] * off_j[hj(k)] for k in ks] for i in range(i0, i1 + 1)])

        def dm(ii, jj, ks=ks):
            j = hj(ks[jj])
            return M['iplast'] if j < 13 else (M['leather'] if j < 17 else M['dash'])
        mb.grid(Q, dm)

    # Headliner and pillar trims: inset copies of the non-glass upper body inside the cabin.
    Q = F - N * 0.024
    qb = mb.verts(Q.reshape(-1, 3))
    for i in range(len(ys) - 1):
        yc = 0.5 * (ys[i] + ys[i + 1])
        if not (-0.97 <= yc <= 1.70):
            continue
        for k in range(NR):
            jl = k if k < NJ - 1 else NR - 1 - k
            if SEG[jl] < 7 or Mf[i][k] is M['glass']:
                continue
            k2 = (k + 1) % NR
            mb.face((qb + i * NR + k, qb + (i + 1) * NR + k, qb + (i + 1) * NR + k2, qb + i * NR + k2), M['liner'])

    # Floor carpet with the transmission tunnel and toe board, firewall, sills.
    xs = np.linspace(-0.86, 0.86, 29)
    yf = np.linspace(-1.14, 1.34, 34)
    P = np.zeros((len(yf), len(xs), 3))
    for i, y in enumerate(yf):
        toe = 0.24 * float(L.smoothstep(-0.98, -1.14, y))
        tun = 0.12 if y < 0.5 else 0.05
        for j, x in enumerate(xs):
            bump = tun * (0.5 + 0.5 * math.cos(math.pi * min(abs(x) / 0.17, 1.0))) if abs(x) < 0.17 else 0.0
            P[i, j] = (x, y, 0.215 + toe + bump)
    mb.grid(P, M['carpet'])
    L.sell(mb, (0, -1.15, 0.62), (1.74, 0.03, 0.40), M['carpet'], n=(6, 6), seg=12, rings=4)
    for sx in (1, -1):
        L.sell(mb, (sx * 0.83, 0.10, 0.27), (0.11, 2.48, 0.15), M['iplast'], n=(5, 8), seg=12, rings=6)
        L.sell(mb, (sx * 0.84, -1.08, 0.48), (0.08, 0.14, 0.52), M['iplast'], n=(5, 5), seg=10, rings=5)

    # Dashboard: a loft across the cabin, recessed for the driver's instruments (RHD: x < 0).
    sec = L.chaikin([(-0.95, 0.975), (-0.80, 0.988), (-0.66, 0.99), (-0.595, 0.965), (-0.585, 0.90), (-0.60, 0.83),
                     (-0.65, 0.73), (-0.73, 0.64), (-0.86, 0.54), (-0.98, 0.48), (-1.08, 0.48), (-1.12, 0.62),
                     (-1.08, 0.82), (-1.02, 0.93)], 2)
    xd = np.linspace(-0.80, 0.80, 33)
    D = np.zeros((len(xd), len(sec), 3))
    for i, x in enumerate(xd):
        rec = float(L.smoothstep(0.22, 0.14, abs(x + 0.37)))
        ends = float(L.smoothstep(0.6, 0.8, abs(x)))
        for j, (y, z) in enumerate(sec):
            yy, zz = y, z - 0.02 * ends
            if y > -0.70 and z > 0.84:
                yy = y - 0.09 * rec
            D[i, j] = (x, yy, zz)
    b = mb.grid(D, lambda i, j: M['dash'] if sec[j][1] > 0.80 else M['iplast'], wrap_j=True)
    ns = len(sec)
    mb.fan([b + j for j in range(ns)], D[0].mean(axis=0), M['iplast'])
    mb.fan([b + (len(xd) - 1) * ns + j for j in range(ns)], D[-1].mean(axis=0), M['iplast'], flip=True)
    # instrument binnacle: visor, gauge panel, two dials with ticks and needles, centre display
    L.sell(mb, (-0.37, -0.645, 1.035), (0.40, 0.15, 0.045), M['dash'], R=L.rot('x', -8), n=(3, 5), seg=20, rings=6)
    gp = np.array([-0.37, -0.683, 0.945])
    gn = L.unit((0, 1.0, 0.25))
    Rg = L.frame(gn, (0, 0, 1))
    L.sell(mb, gp, (0.36, 0.02, 0.12), M['screen'], R=Rg, n=(5, 5), seg=16, rings=5)
    gs, gu = Rg[:, 0], Rg[:, 2]
    for cx in (-0.095, 0.095):
        c = gp + gn * 0.011 + gs * cx
        L.revolve(mb, [(-0.004, 0.052), (0.006, 0.05), (0.006, 0.044)], M['chrome'], c=c, axis=gn, seg=28)
        for t in range(11):
            a = math.radians(-135 + 27 * t)
            dd = gs * math.sin(a) + gu * math.cos(a)
            L.box(mb, c + dd * 0.034, c + dd * 0.042, 0.003, 0.002, gn, M['liner'])
        a = math.radians(-60 if cx < 0 else -100)
        dd = gs * math.sin(a) + gu * math.cos(a)
        L.box(mb, c - dd * 0.006 + gn * 0.003, c + dd * 0.037 + gn * 0.003, 0.0035, 0.002, gn, M['accent'])
        L.cyl(mb, c, c + gn * 0.006, 0.007, M['iplast'], seg=10)
    L.sell(mb, gp + gn * 0.008, (0.07, 0.006, 0.05), M['iplast'], R=Rg, n=(5, 5), seg=12, rings=4)
    # centre touchscreen, vents, centre stack and knobs, decor strip
    L.sell(mb, (0, -0.60, 1.055), (0.28, 0.022, 0.16), M['iplast'], R=L.rot('x', -12), n=(6, 6), seg=16, rings=6)
    L.sell(mb, (0, -0.588, 1.057), (0.26, 0.004, 0.14), M['screen'], R=L.rot('x', -12), n=(8, 8), seg=12, rings=4)
    for vx in (-0.70, -0.11, 0.11, 0.70):
        vy = -0.588 - (0.09 * float(L.smoothstep(0.22, 0.14, abs(vx + 0.37))))
        L.sell(mb, (vx, vy, 0.905), (0.13, 0.03, 0.065), M['iplast'], n=(6, 6), seg=12, rings=5)
        for dz in (-0.016, 0.0, 0.016):
            L.box(mb, (vx - 0.055, vy + 0.016, 0.905 + dz), (vx + 0.055, vy + 0.016, 0.905 + dz), 0.008, 0.003,
                  (0, 1, 0), M['black'])
    L.sell(mb, (0, -0.64, 0.73), (0.26, 0.10, 0.25), M['iplast'], R=L.rot('x', 14), n=(5, 5), seg=14, rings=6)
    for kx in (-0.07, 0.0, 0.07):
        L.cyl(mb, (kx, -0.60, 0.76), (kx, -0.575, 0.766), 0.018, M['chrome'], seg=14)
    L.box(mb, (-0.55, -0.592, 0.86), (0.78, -0.592, 0.86), 0.012, 0.006, (0, 1, 0), M['housing'])

    # Centre console, gear lever, handbrake, cup holders.
    L.sell(mb, (0, -0.16, 0.42), (0.24, 0.90, 0.36), M['iplast'], n=(5, 6), seg=16, rings=6)
    L.sell(mb, (0, 0.17, 0.63), (0.20, 0.30, 0.08), M['leather'], n=(4, 4), seg=14, rings=6)
    L.cyl(mb, (0, -0.42, 0.60), (0, -0.38, 0.70), 0.045, M['leather'], seg=14, caps=False, r1=0.015)
    L.cyl(mb, (0, -0.39, 0.69), (0, -0.36, 0.77), 0.008, M['chrome'], seg=8)
    L.sell(mb, (0, -0.355, 0.79), (0.045, 0.05, 0.05), M['leather'], n=(2.2, 2.2), seg=14, rings=7)
    L.sell(mb, (-0.06, -0.08, 0.64), (0.035, 0.24, 0.03), M['iplast'], R=L.rot('x', 22), n=(4, 4), seg=10, rings=5)
    L.sell(mb, (-0.06, 0.03, 0.685), (0.04, 0.07, 0.04), M['leather'], R=L.rot('x', 22), n=(3, 3), seg=10, rings=5)
    for cy in (-0.25, -0.17):
        L.cyl(mb, (0.04, cy, 0.605), (0.04, cy, 0.598), 0.035, M['black'], seg=16)

    # Pedals (right-hand drive: clutch, brake, accelerator from the left).
    for px, w, zc in ((-0.52, 0.07, 0.40), (-0.38, 0.08, 0.40), (-0.22, 0.05, 0.36)):
        L.sell(mb, (px, -0.95, zc), (w, 0.02, 0.07 if px > -0.3 else 0.06), M['alloy'], R=L.rot('x', 25), n=(5, 5), seg=10, rings=4)
        L.box(mb, (px, -0.96, zc + 0.03), (px, -1.0, 0.62), 0.015, 0.012, (0, 1, 0), M['black'])

    # Steering column (static).
    hub = np.array([-0.37, -0.33, 0.86])
    ax = L.unit((0, 0.913, 0.407))
    L.cyl(mb, hub - ax * 0.30, hub - ax * 0.05, 0.045, M['dash'], seg=14, r1=0.04)
    for sxx in (1, -1):
        L.box(mb, hub - ax * 0.10 + np.array([sxx * 0.04, 0, 0]), hub - ax * 0.10 + np.array([sxx * 0.15, 0.02, -0.01]),
              0.012, 0.012, (0, 0, 1), M['black'])

    # Seats.
    for sx in (-0.37, 0.37):
        front_seat(mb, sx)
    rear_bench(mb)

    # Parcel shelf, sun visors, rear-view mirror, grab handles, dome light, belts.
    L.sell(mb, (0, 1.53, 1.02), (1.36, 0.36, 0.025), M['carpet'], R=L.rot('x', 8), n=(6, 6), seg=14, rings=4)
    for sx in (-0.36, 0.36):
        L.sell(mb, (sx, -0.20, 1.385), (0.34, 0.15, 0.022), M['liner'], R=L.rot('x', -12), n=(6, 6), seg=16, rings=4)
        L.cyl(mb, (sx * 1.45, -0.27, 1.40), (sx * 1.45, -0.27, 1.38), 0.008, M['iplast'], seg=8)
    L.cyl(mb, (0, -0.31, 1.395), (0, -0.27, 1.33), 0.009, M['black'], seg=8)
    L.sell(mb, (0, -0.265, 1.315), (0.25, 0.035, 0.07), M['black'], R=L.rot('x', -10), n=(5, 5), seg=16, rings=5)
    L.sell(mb, (0, -0.245, 1.318), (0.23, 0.004, 0.058), M['chrome'], R=L.rot('x', -10), n=(6, 6), seg=12, rings=4)
    L.sell(mb, (0, 0.30, 1.435), (0.20, 0.10, 0.02), M['iplast'], n=(5, 5), seg=12, rings=4)
    for sx in (1, -1):
        for gy, gz in ((0.0, 1.335), (0.85, 1.315)):
            L.sell(mb, (sx * 0.635, gy, gz), (0.025, 0.20, 0.03), M['iplast'], R=L.rot('y', sx * 35), n=(4, 4), seg=10, rings=4)
        # front belt stowed down the B-pillar, rear belt over the C-pillar
        L.sweep(mb, [(sx * 0.73, 0.40, 1.15), (sx * 0.765, 0.43, 0.80), (sx * 0.80, 0.44, 0.42)], 0.045, 0.004,
                (sx * -1, 0, 0), M['black'])
        L.sell(mb, (sx * 0.725, 0.40, 1.16), (0.02, 0.06, 0.05), M['iplast'], n=(4, 4), seg=10, rings=4)
        L.sell(mb, (sx * 0.15, 0.06, 0.52), (0.03, 0.05, 0.08), M['black'], n=(4, 4), seg=8, rings=4)
        L.sweep(mb, [(sx * 0.62, 1.42, 1.04), (sx * 0.55, 1.33, 0.80), (sx * 0.52, 1.20, 0.55)], 0.045, 0.004,
                (0, 1, 0.3), M['black'])

    # Door armrests, pulls, speakers, inner handles.
    for sx in (1, -1):
        for y0, y1 in ((-0.62, -0.08), (0.52, 1.02)):
            L.sell(mb, (sx * 0.80, (y0 + y1) / 2, 0.665), (0.09, y1 - y0, 0.05), M['leather'], n=(4, 6), seg=14, rings=6)
            L.sell(mb, (sx * 0.83, y0 + 0.10, 0.86), (0.02, 0.10, 0.03), M['chrome'], n=(4, 4), seg=10, rings=4)
            L.revolve(mb, [(0.0, 0.075), (0.006, 0.072), (0.006, 0.0)], M['black'],
                      c=(sx * 0.835, (y0 + y1) / 2 - 0.12, 0.43), axis=(-sx, 0, 0), seg=20)
        for wy in (-0.54, -0.49):
            L.sell(mb, (sx * 0.79, wy, 0.693), (0.03, 0.03, 0.012), M['black'], n=(4, 4), seg=8, rings=4)
    return mb


def front_seat(mb, x0):
    blk, fab, lth, pl = M['black'], M['fabric'], M['leather'], M['iplast']
    L.sell(mb, (x0, -0.21, 0.30), (0.44, 0.44, 0.16), blk, n=(6, 6), seg=12, rings=4)
    tilt = L.rot('x', 7)
    L.sell(mb, (x0, -0.33, 0.445), (0.34, 0.20, 0.10), fab, R=tilt, n=(3, 4), seg=16, rings=6)
    L.sell(mb, (x0, -0.11, 0.432), (0.34, 0.215, 0.10), fab, R=tilt, n=(3, 4), seg=16, rings=6)
    for s in (1, -1):
        L.sell(mb, (x0 + s * 0.215, -0.20, 0.455), (0.10, 0.48, 0.13), lth, R=tilt, n=(3, 4), seg=14, rings=6)
    rec = 21.0
    u = np.array([0, math.sin(math.radians(rec)), math.cos(math.radians(rec))])
    f = np.array([0, -math.cos(math.radians(rec)), math.sin(math.radians(rec))])
    base = np.array([x0, 0.10, 0.44])
    Rb = L.rot('x', -rec)
    for k, (uu, hh) in enumerate(((0.13, 0.17), (0.31, 0.17), (0.48, 0.16))):
        L.sell(mb, base + u * uu, (0.32, 0.085, hh), fab, R=Rb, n=(3, 4), seg=16, rings=6)
    for s in (1, -1):
        L.sell(mb, base + u * 0.31 + f * 0.02 + np.array([s * 0.21, 0, 0]), (0.10, 0.12, 0.60), lth, R=Rb,
               n=(3, 4), seg=14, rings=7)
    L.sell(mb, base + u * 0.32 - f * 0.07, (0.52, 0.06, 0.66), pl, R=Rb, n=(4, 5), seg=16, rings=6)
    L.sell(mb, base + u * 0.80 + f * 0.0, (0.26, 0.10, 0.19), lth, R=Rb, n=(3, 3), seg=16, rings=7)
    for s in (1, -1):
        L.cyl(mb, base + u * 0.62 + np.array([s * 0.07, 0, 0]), base + u * 0.71 + np.array([s * 0.07, 0, 0]), 0.006,
              M['chrome'], seg=8)


def rear_bench(mb):
    fab, lth = M['fabric'], M['leather']
    L.sell(mb, (0, 0.80, 0.31), (1.20, 0.50, 0.18), M['carpet'], n=(6, 6), seg=14, rings=4)
    for x, w in ((-0.37, 0.42), (0.0, 0.30), (0.37, 0.42)):
        L.sell(mb, (x, 0.82, 0.44), (w, 0.47, 0.12), fab, R=L.rot('x', 5), n=(3, 4), seg=16, rings=6)
    rec = 25.0
    u = np.array([0, math.sin(math.radians(rec)), math.cos(math.radians(rec))])
    f = np.array([0, -math.cos(math.radians(rec)), math.sin(math.radians(rec))])
    base = np.array([0, 1.10, 0.43])
    Rb = L.rot('x', -rec)
    for x, w in ((-0.37, 0.42), (0.0, 0.30), (0.37, 0.42)):
        L.sell(mb, base + u * 0.30 + np.array([x, 0, 0]), (w, 0.10, 0.58), fab, R=Rb, n=(3, 4), seg=16, rings=7)
        L.sell(mb, base + u * 0.68 + np.array([x * 1.0, 0, 0]) - f * 0.01, (0.22 if x else 0.18, 0.08, 0.13), lth,
               R=Rb, n=(3, 3), seg=14, rings=6)
    L.sell(mb, base + u * 0.30 - f * 0.08, (1.24, 0.05, 0.62), M['carpet'], R=Rb, n=(5, 5), seg=14, rings=5)


# ----------------------------------------------------------------------------- steering wheel
def build_steering(parent):
    hub = np.array([-0.37, -0.33, 0.86])
    ax = L.unit((0, 0.913, 0.407))
    R = L.frame(ax, (0, 0, 1))   # columns: side, axis, up (in the rim plane)
    s, u = R[:, 0], R[:, 2]
    mb = L.MB()
    nseg, nr = 40, 8
    P = np.zeros((nseg, nr, 3))
    for i in range(nseg):
        a = 2 * math.pi * i / nseg
        rd = s * math.cos(a) + u * math.sin(a)
        for j in range(nr):
            b = 2 * math.pi * j / nr
            P[i, j] = hub + rd * (0.183 + 0.017 * math.cos(b)) + ax * (0.014 * math.sin(b))
    mb.grid(P, M['leather'], wrap_i=True, wrap_j=True)
    for a in (0, 180, 270):
        r0 = math.radians(a)
        rd = s * math.cos(r0) + u * math.sin(r0)
        L.box(mb, hub + rd * 0.05 - ax * 0.01, hub + rd * 0.175 - ax * 0.004, 0.045 if a != 270 else 0.03, 0.014,
              ax, M['iplast'])
    L.sell(mb, hub + ax * 0.012, (0.15, 0.06, 0.11), M['dash'], R=R, n=(3, 3), seg=16, rings=6)
    L.revolve(mb, [(0.0, 0.016), (0.003, 0.016), (0.003, 0.0)], M['chrome'], c=hub + ax * 0.042, axis=ax, seg=16)
    sw = mb.build('SteeringWheelMesh', origin=hub)
    sw.parent = parent
    return mb.tris()


# ----------------------------------------------------------------------------- wheels
def wheel_mb():
    """One wheel in hub space (axle along X, outer face +X)."""
    mb = L.MB()
    tread_x = [0.080, 0.060, 0.042, 0.040, 0.026, 0.024, 0.0, -0.024, -0.026, -0.040, -0.042, -0.060, -0.080]
    tread_r = [0.3585, 0.360, 0.360, 0.351, 0.351, 0.360, 0.360, 0.360, 0.351, 0.351, 0.360, 0.360, 0.3585]
    prof = [(0.100, 0.236), (0.108, 0.262), (0.1135, 0.29), (0.112, 0.317), (0.106, 0.338), (0.095, 0.352)]
    prof += list(zip(tread_x, tread_r))
    prof += [(-0.095, 0.352), (-0.110, 0.32), (-0.1135, 0.29), (-0.100, 0.238)]
    blocks = {6, 7, 16, 17, 5, 18}  # shoulder/outer rib vertices that dip in the lateral grooves

    def radial(i, j, r):
        if j in blocks and i % 3 == 2:
            return r - 0.0065
        if j in (9, 10, 11, 12) and i % 3 == 0:  # offset centre-rib sipes
            return r - 0.003
        return r
    L.revolve(mb, [(x, r) for x, r in prof], M['tire'], axis=(1, 0, 0), seg=48, radial=radial)
    # rim barrel and lip
    L.revolve(mb, [(0.098, 0.241), (0.106, 0.236), (0.104, 0.226), (0.092, 0.220), (0.06, 0.214), (-0.095, 0.214),
                   (-0.100, 0.232)], M['alloy'], axis=(1, 0, 0), seg=40)
    # hub face, centre cap, lug nuts
    L.revolve(mb, [(0.064, 0.074), (0.074, 0.066), (0.078, 0.045), (0.079, 0.032), (0.084, 0.028), (0.086, 0.0)],
              [M['alloy'], M['alloy'], M['alloy'], M['chrome'], M['chrome']], axis=(1, 0, 0), seg=24)
    for k in range(5):
        a = 2 * math.pi * k / 5 + math.pi / 5
        c = np.array([0.079, 0.052 * math.cos(a), 0.052 * math.sin(a)])
        L.revolve(mb, [(0.0, 0.0085), (0.012, 0.0085), (0.014, 0.006)], M['chrome'], c=c, axis=(1, 0, 0), seg=6, cap1=True)
    # ten spokes in five V pairs, dished toward the lip
    for k in range(5):
        for sgn in (-1, 1):
            a_hub = 2 * math.pi * k / 5 + sgn * math.radians(5)
            a_rim = 2 * math.pi * k / 5 + sgn * math.radians(13)
            sec = []
            for t in np.linspace(0, 1, 4):
                r = 0.062 + t * (0.217 - 0.062)
                a = a_hub + (a_rim - a_hub) * t ** 0.8
                xf = 0.074 + 0.018 * t - 0.012 * t * (1 - t)
                wf = 0.016 + 0.010 * t
                dirr = np.array([0, math.cos(a), math.sin(a)])
                tan = np.array([0, -math.sin(a), math.cos(a)])
                cc = dirr * r
                sec.append([cc + tan * wf + np.array([xf, 0, 0]), cc + tan * (wf * 0.7) + np.array([xf - 0.03, 0, 0]),
                            cc - tan * (wf * 0.7) + np.array([xf - 0.03, 0, 0]), cc - tan * wf + np.array([xf, 0, 0])])
            mb.grid(np.array(sec), M['alloy'], wrap_j=True)
    # brake disc + hat, caliper (rear-top)
    L.revolve(mb, [(0.002, 0.108), (0.002, 0.172), (-0.024, 0.172), (-0.024, 0.108), (0.002, 0.108)], M['disc'],
              axis=(1, 0, 0), seg=40)
    L.revolve(mb, [(0.03, 0.06), (0.012, 0.075), (0.004, 0.108)], M['disc'], axis=(1, 0, 0), seg=24)
    sec = []
    for a in np.radians(np.linspace(25, 75, 5)):
        d = np.array([0, math.cos(a), math.sin(a)])
        sec.append([d * 0.135 + np.array([0.022, 0, 0]), d * 0.192 + np.array([0.022, 0, 0]),
                    d * 0.192 + np.array([-0.048, 0, 0]), d * 0.135 + np.array([-0.048, 0, 0])])
    sec = np.array(sec)
    b = mb.grid(sec, M['caliper'], wrap_j=True)
    mb.face([b + 3, b + 2, b + 1, b], M['caliper'])
    mb.face([b + 16 + j for j in range(4)], M['caliper'])
    return mb


def build_wheels():
    tri = 0
    for name, sx, sy in (('WheelFrontL', 1, -1), ('WheelFrontR', -1, -1), ('WheelRearL', 1, 1), ('WheelRearR', -1, 1)):
        e = bpy.data.objects.new(name, None)
        e.empty_display_type = 'PLAIN_AXES'
        e.location = (sx * TRACK, sy * AXLE, TYRE_R)
        scene.collection.objects.link(e)
        mb = wheel_mb()
        if sx < 0:
            mb = mb.mirrored()
        mb.build(name + 'Mesh', parent=e, sharp=40)
        tri = mb.tris()
    return tri


def empty(name, loc, parent=None):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = 'PLAIN_AXES'
    e.empty_display_size = 0.1
    scene.collection.objects.link(e)
    if parent is not None:
        e.parent = parent
        e.location = tuple(np.asarray(loc) - np.asarray(parent.location))
    else:
        e.location = tuple(loc)
    return e


# ----------------------------------------------------------------------------- main
def main():
    body, ys, F, N, Mf = build_body()
    bvh = bvh_of(body)
    det = build_details(bvh)
    det_ob = det.build('BodyDetails', sharp=50)
    inter = build_interior(ys, F, N, Mf)
    int_ob = inter.build('Interior', sharp=55)
    wheel_tris = build_wheels()

    # Anchors.
    empty('DriverEye', EYE)
    q, _ = L.surf(bvh, np.array([0, 0.25, 1.6]), (0, 0, -1))
    empty('AnchorRoof', (0, 0.25, float(q[2]) if q is not None else 1.478))
    for name, sx in (('AnchorLiveryL', 1), ('AnchorLiveryR', -1)):
        q, _ = L.surf(bvh, np.array([sx * 1.0, 0.15, 0.66]), (-sx, 0, 0))
        x = float(q[0]) + sx * 0.01 if q is not None else sx * 0.925
        empty(name, (x, 0.15, 0.66))
    hub = np.array([-0.37, -0.33, 0.86])
    ax = L.unit((0, 0.913, 0.407))
    sw = empty('SteeringWheel', hub)
    empty('SteeringAxis', hub + ax * 0.1, parent=sw)
    sw_tris = build_steering(sw)

    body_tris = sum(len(p.vertices) - 2 for p in body.data.polygons)
    det_tris = det.tris()
    int_tris = inter.tris()
    print(f'TRIS body={body_tris} details={det_tris} interior={int_tris} steering={sw_tris} '
          f'total_body={body_tris + det_tris + int_tris + sw_tris} wheel={wheel_tris}')
    print('materials', len(bpy.data.materials), sorted(m.name for m in bpy.data.materials))

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_apply=True, export_yup=True,
                              export_cameras=False, export_lights=False)
    print('wrote', OUT, os.path.getsize(OUT))
    if '--render' in sys.argv:
        render()


# ----------------------------------------------------------------------------- previews
def look_at(cam, target):
    from mathutils import Vector
    d = Vector(target) - cam.location
    cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()


def render():
    os.makedirs(ART, exist_ok=True)
    sc = scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = int(os.environ.get('SAMPLES', 16))
    sc.cycles.use_denoising = True
    sc.render.threads_mode = 'FIXED'
    sc.render.threads = 2
    sc.render.resolution_x, sc.render.resolution_y = 560, 350
    for vt in ('AgX', 'Filmic'):
        try:
            sc.view_settings.view_transform = vt
            break
        except TypeError:
            pass
    w = bpy.data.worlds.new('W')
    sc.world = w
    w.use_nodes = True
    bg = w.node_tree.nodes['Background']
    bg.inputs[0].default_value = (0.42, 0.50, 0.62, 1)
    bg.inputs[1].default_value = 0.9
    sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN'))
    sun.data.energy = 3.5
    sun.data.angle = math.radians(4)
    sun.rotation_euler = (math.radians(50), 0, math.radians(35))
    sc.collection.objects.link(sun)
    gm = bpy.data.meshes.new('Ground')
    gm.from_pydata([(-30, -30, 0), (30, -30, 0), (30, 30, 0), (-30, 30, 0)], [], [(0, 1, 2, 3)])
    gm.materials.append(L.material('GroundMat', (0.32, 0.32, 0.31), 0.0, 0.7))
    ground = bpy.data.objects.new('Ground', gm)
    sc.collection.objects.link(ground)
    cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    paint = M['paint'].node_tree.nodes['Principled BSDF']
    try:
        paint.inputs['Coat Weight'].default_value = 1.0
    except Exception:
        pass
    views = [
        ('front34', (4.3, -5.4, 1.75), (0, -0.25, 0.65), 40, (0.035, 0.08, 0.30)),
        ('rear34', (-4.4, 5.3, 1.9), (0, 0.25, 0.65), 40, (0.85, 0.85, 0.85)),
        ('side', (9.0, 0.0, 0.78), (0, 0.0, 0.74), 'O5.3', (0.035, 0.08, 0.30)),
        ('top', (0.0, 0.0, 9.0), (0, 0.0, 0.0), 'O5.3', (0.85, 0.85, 0.85)),
        ('interior', EYE, (-0.30, -1.5, 0.98), 16, (0.035, 0.08, 0.30)),
        ('wheel', (2.3, -2.95, 0.62), (0.80, -1.72, 0.38), 50, (0.85, 0.85, 0.85)),
    ]
    only = os.environ.get('VIEWS')
    files = []
    for name, loc, tgt, lens, col in views:
        if only and name not in only.split(','):
            continue
        cam.location = loc
        if isinstance(lens, str):
            cam.data.type = 'ORTHO'
            cam.data.ortho_scale = float(lens[1:])
        else:
            cam.data.type = 'PERSP'
            cam.data.lens = lens
        if name == 'top':
            cam.rotation_euler = (0, 0, math.radians(90))
        else:
            look_at(cam, tgt)
        paint.inputs['Base Color'].default_value = (*col, 1)
        path = os.path.join(ART, f'sedan_{name}.png')
        sc.render.filepath = path
        bpy.ops.render.render(write_still=True)
        files.append(path)
        print('rendered', path)
    if len(files) > 1:
        imgs = [bpy.data.images.load(f) for f in files]
        wpx, hpx = imgs[0].size
        cols = 3
        rows = (len(imgs) + cols - 1) // cols
        sheet = np.zeros((rows * hpx, cols * wpx, 4), np.float32)
        for k, im in enumerate(imgs):
            px = np.array(im.pixels[:], np.float32).reshape(hpx, wpx, 4)
            r, c = divmod(k, cols)
            sheet[(rows - 1 - r) * hpx:(rows - r) * hpx, c * wpx:(c + 1) * wpx] = px
        out = bpy.data.images.new('sheet', cols * wpx, rows * hpx, alpha=True)
        out.pixels[:] = sheet.ravel()
        out.filepath_raw = os.path.join(ART, 'sedan_sheet.png')
        out.file_format = 'PNG'
        out.save()


if __name__ == '__main__':
    main()
