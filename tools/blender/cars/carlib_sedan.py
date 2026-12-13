"""Geometry helpers for tools/blender/cars/sedan.py.

A small mesh builder (quads/fans with a material per face), lofts, revolves, rounded boxes
(superellipsoids), swept strips and "patches" projected onto a body surface (lamps, grilles,
recesses). Everything works in Blender space: front of the car is -Y, left +X, up +Z.
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Vector


def _lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def material(name, rgb, metal=0.0, rough=0.5, alpha=1.0):
    """Principled material from an sRGB colour. The game keeps base colour + metal/rough class."""
    m = bpy.data.materials.new(name)
    try:
        m.use_nodes = True
    except Exception:
        pass
    b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    lin = tuple(_lin(c) for c in rgb)
    b.inputs['Base Color'].default_value = (*lin, 1.0)
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    if alpha < 1.0:
        b.inputs['Alpha'].default_value = alpha
    m.diffuse_color = (*lin, alpha)
    return m


def unit(v):
    v = np.asarray(v, float)
    n = np.linalg.norm(v, axis=-1, keepdims=True)
    return v / np.maximum(n, 1e-12)


def smoothstep(e0, e1, x):
    t = np.clip((np.asarray(x, float) - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def rot(axis, deg):
    a = math.radians(deg)
    c, s = math.cos(a), math.sin(a)
    if axis == 'x':
        return np.array([[1, 0, 0], [0, c, -s], [0, s, c]], float)
    if axis == 'y':
        return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]], float)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]], float)


def frame(fwd, up):
    """Rotation whose columns are (side, fwd, up): local x/y/z -> side/fwd/up."""
    f = unit(fwd)
    s = unit(np.cross(f, up))
    u = np.cross(s, f)
    return np.stack([s, f, u], axis=1)


def pchip(pairs):
    """Monotone cubic through (x, y) pairs; returns a vectorised f(x) (clamped at the ends)."""
    xs = np.array([p[0] for p in pairs], float)
    ys = np.array([p[1] for p in pairs], float)
    h = np.diff(xs)
    d = np.diff(ys) / h
    m = np.zeros_like(ys)
    for k in range(1, len(xs) - 1):
        if d[k - 1] * d[k] > 0:
            w1, w2 = 2 * h[k] + h[k - 1], h[k] + 2 * h[k - 1]
            m[k] = (w1 + w2) / (w1 / d[k - 1] + w2 / d[k])
    m[0], m[-1] = d[0], d[-1]

    def f(x):
        x = np.clip(np.asarray(x, float), xs[0], xs[-1])
        k = np.clip(np.searchsorted(xs, x, side='right') - 1, 0, len(xs) - 2)
        t = (x - xs[k]) / h[k]
        t2, t3 = t * t, t * t * t
        return ((2 * t3 - 3 * t2 + 1) * ys[k] + (t3 - 2 * t2 + t) * h[k] * m[k]
                + (-2 * t3 + 3 * t2) * ys[k + 1] + (t3 - t2) * h[k] * m[k + 1])
    return f


def catmull(P, n=32):
    """Centripetal Catmull-Rom through P[1:-1] (P[0], P[-1] are phantom ends): dense segments."""
    P = np.asarray(P, float)
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        t0 = 0.0
        t1 = t0 + max(np.linalg.norm(p1 - p0), 1e-9) ** 0.5
        t2 = t1 + max(np.linalg.norm(p2 - p1), 1e-9) ** 0.5
        t3 = t2 + max(np.linalg.norm(p3 - p2), 1e-9) ** 0.5
        t = np.linspace(t1, t2, n)[:, None]
        a1 = (t1 - t) / (t1 - t0) * p0 + (t - t0) / (t1 - t0) * p1
        a2 = (t2 - t) / (t2 - t1) * p1 + (t - t1) / (t2 - t1) * p2
        a3 = (t3 - t) / (t3 - t2) * p2 + (t - t2) / (t3 - t2) * p3
        b1 = (t2 - t) / (t2 - t0) * a1 + (t - t0) / (t2 - t0) * a2
        b2 = (t3 - t) / (t3 - t1) * a2 + (t - t1) / (t3 - t1) * a3
        out.append((t2 - t) / (t2 - t1) * b1 + (t - t1) / (t2 - t1) * b2)
    return out


def arc_sample(dense, spec):
    """Sample a dense polyline by arc length. spec items: ('f', fraction) | ('m', metres from
    start) | ('me', metres from end)."""
    seg = np.linalg.norm(np.diff(dense, axis=0), axis=1)
    s = np.r_[0.0, np.cumsum(seg)]
    tot = s[-1]
    out = []
    for k, v in spec:
        t = v * tot if k == 'f' else (v if k == 'm' else tot - v)
        t = min(max(t, 0.0), tot)
        out.append([np.interp(t, s, dense[:, c]) for c in range(dense.shape[1])])
    return np.array(out)


def resample_closed(poly, n):
    P = np.asarray(poly, float)
    Q = np.vstack([P, P[:1]])
    d = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(Q, axis=0), axis=1))]
    t = np.linspace(0, d[-1], n, endpoint=False)
    return np.stack([np.interp(t, d, Q[:, k]) for k in range(P.shape[1])], -1)


def chaikin(poly, it=2):
    P = np.asarray(poly, float)
    for _ in range(it):
        Q = np.roll(P, -1, axis=0)
        P = np.stack([0.75 * P + 0.25 * Q, 0.25 * P + 0.75 * Q], 1).reshape(-1, P.shape[1])
    return P


def rrect(cx, cy, w, h, r, n=5):
    """Rounded rectangle outline (counter-clockwise)."""
    r = min(r, w / 2 - 1e-4, h / 2 - 1e-4)
    pts = []
    for (qx, qy, a0) in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90),
                         (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        for k in range(n + 1):
            a = math.radians(a0 + 90 * k / n)
            pts.append((cx + qx + r * math.cos(a), cy + qy + r * math.sin(a)))
    return np.array(pts)


class MB:
    """Mesh builder: vertex chunks + faces with one material each."""

    def __init__(self):
        self.V, self.F, self.M, self.n = [], [], [], 0

    def verts(self, P):
        P = np.asarray(P, float).reshape(-1, 3)
        b = self.n
        self.V.append(P)
        self.n += len(P)
        return b

    def face(self, idx, m):
        if m is not None:
            self.F.append(tuple(int(i) for i in idx))
            self.M.append(m)

    def grid(self, P, m, wrap_i=False, wrap_j=False, flip=False):
        P = np.asarray(P, float)
        ni, nj = P.shape[:2]
        b = self.verts(P)
        for i in range(ni - 1 + int(wrap_i)):
            i2 = (i + 1) % ni
            for j in range(nj - 1 + int(wrap_j)):
                j2 = (j + 1) % nj
                q = (b + i * nj + j, b + i2 * nj + j, b + i2 * nj + j2, b + i * nj + j2)
                mm = m(i, j) if callable(m) else m
                self.face(q[::-1] if flip else q, mm)
        return b

    def fan(self, ring, c, m, flip=False):
        ci = self.verts([c])
        k = len(ring)
        for a in range(k):
            t = (ring[a], ring[(a + 1) % k], ci)
            self.face(t[::-1] if flip else t, m)

    def extend(self, o):
        b = self.n
        for P in o.V:
            self.verts(P)
        for f, m in zip(o.F, o.M):
            self.F.append(tuple(i + b for i in f))
            self.M.append(m)

    def mirrored(self):
        o = MB()
        for P in self.V:
            o.verts(P * np.array([-1.0, 1.0, 1.0]))
        o.F = [f[::-1] for f in self.F]
        o.M = list(self.M)
        return o

    def with_mirror(self):
        self.extend(self.mirrored())
        return self

    def tris(self):
        return sum(len(f) - 2 for f in self.F)

    def build(self, name, parent=None, smooth=True, sharp=None, merge=None, recalc=False, origin=(0, 0, 0)):
        V = np.concatenate(self.V) - np.asarray(origin, float)
        used = np.zeros(len(V), bool)
        for f in self.F:
            used[list(f)] = True
        remap = np.cumsum(used) - 1
        V = V[used]
        F = [tuple(int(remap[i]) for i in f) for f in self.F]
        mats, idx = [], []
        for m in self.M:
            if m not in mats:
                mats.append(m)
            idx.append(mats.index(m))
        me = bpy.data.meshes.new(name)
        me.from_pydata(V.tolist(), [], F)
        for m in mats:
            me.materials.append(m)
        me.polygons.foreach_set('material_index', idx)
        if merge or recalc:
            bm = bmesh.new()
            bm.from_mesh(me)
            if merge:
                bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=merge)
                bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=merge * 0.5)
            if recalc:
                bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(me)
            bm.free()
        me.validate()
        me.update()
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        if parent is not None:
            ob.parent = parent
        if smooth:
            me.shade_smooth()
            if sharp:
                me.set_sharp_from_angle(angle=math.radians(sharp))
        return ob


def sell(mb, c, size, m, R=None, n=(4, 4), seg=16, rings=9, deform=None):
    """Superellipsoid ("rounded box") of full size `size` centred at c, rotated by R.
    n = (vertical, horizontal) exponents: 2 = ellipsoid, higher = boxier."""
    a, b, h = np.asarray(size, float) / 2
    e1, e2 = 2.0 / n[0], 2.0 / n[1]
    ph = np.linspace(-math.pi / 2, math.pi / 2, rings + 1)[1:-1]
    th = np.linspace(0, 2 * math.pi, seg, endpoint=False)

    def sp(x, e):
        return np.sign(x) * np.abs(x) ** e
    cp, spp = sp(np.cos(ph), e1), sp(np.sin(ph), e1)
    ct, st = sp(np.cos(th), e2), sp(np.sin(th), e2)
    P = np.stack([a * cp[:, None] * ct[None, :], b * cp[:, None] * st[None, :],
                  h * spp[:, None] * np.ones_like(ct)[None, :]], -1)
    poles = np.array([[0, 0, -h], [0, 0, h]], float)
    if deform is not None:
        P = deform(P)
        poles = deform(poles)
    R = np.eye(3) if R is None else np.asarray(R, float)
    c = np.asarray(c, float)
    P = P @ R.T + c
    poles = poles @ R.T + c
    base = mb.grid(P, m, wrap_j=True, flip=True)
    nr = P.shape[0]
    mb.fan([base + j for j in range(seg)], poles[0], m, flip=True)
    mb.fan([base + (nr - 1) * seg + j for j in range(seg)], poles[1], m)
    return base


def revolve(mb, prof, m, c=(0, 0, 0), axis=(1, 0, 0), seg=32, ref=(0, 0, 1), a0=0.0,
            cap0=False, cap1=False, flip=False, radial=None):
    """Revolve a profile [(h, r), ...] about `axis` through c. m: material or list per profile edge.
    radial(theta_index, profile_index, r) may perturb radii (tread blocks)."""
    ax = unit(axis)
    rf = np.asarray(ref, float)
    if abs(np.dot(unit(rf), ax)) > 0.95:
        rf = np.array([0.0, 1.0, 0.0]) if abs(ax[1]) < 0.9 else np.array([1.0, 0.0, 0.0])
    u = unit(np.cross(ax, rf))
    v = np.cross(ax, u)
    th = a0 + np.linspace(0, 2 * math.pi, seg, endpoint=False)
    c = np.asarray(c, float)
    P = np.zeros((seg, len(prof), 3))
    for i, t in enumerate(th):
        d = math.cos(t) * u + math.sin(t) * v
        for j, (hh, r) in enumerate(prof):
            rr = radial(i, j, r) if radial else r
            P[i, j] = c + hh * ax + rr * d
    mm = (lambda i, j: m[j]) if isinstance(m, (list, tuple)) else m
    b = mb.grid(P, mm, wrap_i=True, flip=flip)
    npf = len(prof)
    m0 = m[0] if isinstance(m, (list, tuple)) else m
    m1 = m[-1] if isinstance(m, (list, tuple)) else m
    if cap0:
        mb.fan([b + i * npf for i in range(seg)], c + prof[0][0] * ax, m0, flip=not flip)
    if cap1:
        mb.fan([b + i * npf + npf - 1 for i in range(seg)], c + prof[-1][0] * ax, m1, flip=flip)
    return b


def cyl(mb, p0, p1, r, m, seg=12, caps=True, r1=None):
    p0, p1 = np.asarray(p0, float), np.asarray(p1, float)
    L = np.linalg.norm(p1 - p0)
    return revolve(mb, [(0, r), (L, r if r1 is None else r1)], m, c=p0, axis=p1 - p0, seg=seg,
                   cap0=caps, cap1=caps)


def sweep(mb, pts, w, h, ups, m, cap=True, center=False):
    """Rectangular strip w x h swept along pts; `ups` gives the strip's up direction(s)."""
    pts = np.asarray(pts, float)
    k = len(pts)
    ups = np.broadcast_to(np.asarray(ups, float), pts.shape)
    T = unit(np.gradient(pts, axis=0))
    S = unit(np.cross(T, ups))
    U = np.cross(S, T)
    z0 = -h / 2 if center else 0.0
    corners = [(-w / 2, z0), (w / 2, z0), (w / 2, z0 + h), (-w / 2, z0 + h)]
    P = np.stack([pts + S * cx + U * cz for cx, cz in corners], axis=1)
    b = mb.grid(P, m, wrap_j=True)
    if cap:
        mb.face([b + 3, b + 2, b + 1, b + 0], m)
        mb.face([b + (k - 1) * 4 + j for j in range(4)], m)
    return b


def box(mb, p0, p1, w, h, up, m):
    """Straight bar from p0 to p1 (w wide, h tall, centred)."""
    return sweep(mb, [p0, p1], w, h, up, m, cap=True, center=True)


def ray(bvh, p, d, dist=3.0):
    """First hit of a ray (origin p, direction d) -> (point, outward normal) or (None, None)."""
    hit = bvh.ray_cast(Vector(tuple(p)), Vector(tuple(unit(d))), dist)
    if hit[0] is None:
        return None, None
    q, nn = np.array(hit[0]), np.array(hit[1])
    if np.dot(nn, d) > 0:
        nn = -nn
    return q, nn


def surf(bvh, p, d, back=0.6):
    """Project p onto the surface along d (starting `back` metres before p)."""
    d = unit(d)
    return ray(bvh, np.asarray(p, float) - d * back, d, back + 1.5)


def patch(mb, bvh, C, d, outline, layers, n=48, side=(1, 0, 0), up=(0, 0, 1)):
    """Project an outline (u, v metres in a plane through C facing -d) onto the surface.
    layers: [(scale, offset, material), ...] outer->inner rings; each band takes the inner ring's
    material and the centre fan the last one's. Returns the hit rings."""
    d = unit(d)
    e1 = np.asarray(side, float)
    e1 = unit(e1 - d * np.dot(e1, d))
    e2 = np.asarray(up, float)
    e2 = unit(e2 - d * np.dot(e2, d) - e1 * np.dot(e2, e1))
    O = resample_closed(outline, n)
    cen = O.mean(0)
    C = np.asarray(C, float)
    rings = []
    for s, off, _m in layers:
        ring = []
        for uv in cen + s * (O - cen):
            p = C + uv[0] * e1 + uv[1] * e2
            q, nn = surf(bvh, p, d)
            if q is None:
                q, nn = p, -d
            ring.append(q + nn * off)
        rings.append(ring)
    rings = np.array(rings)
    b = mb.grid(rings, lambda i, j: layers[i + 1][2], wrap_j=True, flip=True)
    pc = C + cen[0] * e1 + cen[1] * e2
    q, nn = surf(bvh, pc, d)
    if q is None:
        q, nn = pc, -d
    last = len(layers) - 1
    mb.fan([b + last * n + j for j in range(n)], q + nn * layers[-1][1], layers[-1][2], flip=True)
    return rings


def dome(mb, c, nrm, r, h, m, seg=16, rings=3, rim=None):
    """Lens dome of radius r and height h on a surface point c with normal nrm (optional chrome
    rim ring material)."""
    prof = []
    if rim is not None:
        prof += [(-0.004, r * 1.25), (0.004, r * 1.22), (0.003, r * 1.02)]
    for k in range(rings + 1):
        a = (math.pi / 2) * k / (rings + 1)
        prof.append((h * math.sin(a), r * math.cos(a)))
    mats = ([rim, rim, m] if rim is not None else []) + [m] * (len(prof) - (3 if rim is not None else 1))
    return revolve(mb, prof, mats[:len(prof) - 1], c=c, axis=nrm, seg=seg, cap1=True)
