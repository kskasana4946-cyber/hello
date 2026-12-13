"""Geometry helpers for the courier hatchback (tools/blender/cars/hatch.py).

Everything is authored in Blender space: metres, Z up, the car's front faces -Y and its left side is +X.
Parts are accumulated per (group, material) in a Builder and turned into one object per pair at the end.
"""
import math

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils import geometry as mgeo
from mathutils.bvhtree import BVHTree

V = Vector


# ----------------------------------------------------------------------------------------------- curves

def pchip(xs, ys):
    """Monotone cubic interpolation through (xs, ys); clamps outside the range."""
    n = len(xs)
    h = [xs[i + 1] - xs[i] for i in range(n - 1)]
    d = [(ys[i + 1] - ys[i]) / h[i] for i in range(n - 1)]
    m = [0.0] * n
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, n - 1):
        if d[i - 1] * d[i] <= 0:
            m[i] = 0.0
        else:
            w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])

    def f(x):
        if x <= xs[0]:
            return ys[0]
        if x >= xs[-1]:
            return ys[-1]
        lo, hi = 0, n - 1
        while hi - lo > 1:
            mid = (lo + hi) // 2
            if xs[mid] <= x:
                lo = mid
            else:
                hi = mid
        i = lo
        t = (x - xs[i]) / h[i]
        t2, t3 = t * t, t * t * t
        return ((2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i]
                + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1])
    return f


def hermite(p0, p1, t0, t1, n, scale=1.0):
    """n points of a cubic Hermite from p0 (included) towards p1 (excluded); tangents are directions."""
    p0, p1 = V(p0), V(p1)
    L = (p1 - p0).length * scale
    m0, m1 = V(t0).normalized() * L, V(t1).normalized() * L
    out = []
    for k in range(n):
        t = k / n
        t2, t3 = t * t, t * t * t
        out.append((2 * t3 - 3 * t2 + 1) * p0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * p1 + (t3 - t2) * m1)
    return out


def resample(poly, step, closed=False):
    """Resample a 2D/3D polyline to roughly uniform spacing."""
    pts = [V(p) for p in poly]
    if closed:
        pts = pts + [pts[0]]
    out = [pts[0]]
    for a, b in zip(pts, pts[1:]):
        L = (b - a).length
        n = max(1, int(math.ceil(L / step)))
        for k in range(1, n + 1):
            out.append(a.lerp(b, k / n))
    if closed:
        out.pop()
    return out


def rrect(cx, cy, w, h, r, n=4):
    """Rounded rectangle polygon (CCW)."""
    r = min(r, w / 2 - 1e-4, h / 2 - 1e-4)
    pts = []
    for (qx, qy, a0) in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
        ccx, ccy = cx + qx * (w / 2 - r), cy + qy * (h / 2 - r)
        for k in range(n + 1):
            a = math.radians(a0 + 90 * k / n)
            pts.append((ccx + r * math.cos(a), ccy + r * math.sin(a)))
    return pts


def ellipse(cx, cy, rx, ry, n=24, rot=0.0):
    c, s = math.cos(rot), math.sin(rot)
    out = []
    for k in range(n):
        a = 2 * math.pi * k / n
        x, y = rx * math.cos(a), ry * math.sin(a)
        out.append((cx + x * c - y * s, cy + x * s + y * c))
    return out


def poly_area(poly):
    return 0.5 * sum(poly[i][0] * poly[(i + 1) % len(poly)][1] - poly[(i + 1) % len(poly)][0] * poly[i][1]
                     for i in range(len(poly)))


def ccw(poly):
    return list(poly) if poly_area(poly) > 0 else list(reversed(poly))


def offset_poly(poly, d):
    """Offset a closed CCW polygon outward by d (negative: inward), mitred."""
    poly = [V((p[0], p[1])) for p in ccw(poly)]
    n = len(poly)
    out = []
    for i in range(n):
        a, b, c = poly[i - 1], poly[i], poly[(i + 1) % n]
        e1 = (b - a).normalized()
        e2 = (c - b).normalized()
        n1 = V((e1.y, -e1.x))
        n2 = V((e2.y, -e2.x))
        m = (n1 + n2)
        if m.length < 1e-6:
            m = n1
        m.normalize()
        k = max(0.3, m.dot(n1))
        p = b + m * (d / k)
        out.append((p.x, p.y))
    return out


def inside(poly, p):
    x, y = p
    c = False
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        if (y1 > y) != (y2 > y):
            xi = x1 + (y - y1) * (x2 - x1) / (y2 - y1)
            if xi > x:
                c = not c
    return c


def seg_dist(p, a, b):
    p, a, b = V(p), V(a), V(b)
    ab = b - a
    t = 0.0 if ab.length_squared < 1e-12 else max(0.0, min(1.0, (p - a).dot(ab) / ab.length_squared))
    return (p - (a + ab * t)).length


# ----------------------------------------------------------------------------------------------- meshes
# A "mesh" here is a (verts, faces) tuple: verts a list of Vectors, faces tuples of indices.

def xf(mesh, M):
    vs, fs = mesh
    return [M @ V(v) for v in vs], list(fs)


def mirror_x(mesh):
    vs, fs = mesh
    return [V((-v[0], v[1], v[2])) for v in vs], [tuple(reversed(f)) for f in fs]


def flip(mesh):
    vs, fs = mesh
    return list(vs), [tuple(reversed(f)) for f in fs]


def join(*meshes):
    V_, F_ = [], []
    for vs, fs in meshes:
        o = len(V_)
        V_.extend(vs)
        F_.extend(tuple(i + o for i in f) for f in fs)
    return V_, F_


def loft(rings, close_u=False, close_v=True, cap0=False, cap1=False):
    """Quads between consecutive rings (lists of equal length). close_v closes each ring."""
    m, n = len(rings[0]), len(rings)
    verts = [V(p) for r in rings for p in r]
    faces = []
    for i in range(n - 1 + (1 if close_u else 0)):
        i2 = (i + 1) % n
        for j in range(m if close_v else m - 1):
            j2 = (j + 1) % m
            faces.append((i * m + j, i2 * m + j, i2 * m + j2, i * m + j2))
    if cap0:
        faces.append(tuple(reversed(range(m))))
    if cap1:
        faces.append(tuple(range((n - 1) * m, n * m)))
    return verts, faces


def fan_cap(ring, centre, reverse=False):
    vs = [V(p) for p in ring] + [V(centre)]
    c = len(ring)
    fs = [(j, (j + 1) % c, c) for j in range(c)]
    if reverse:
        fs = [tuple(reversed(f)) for f in fs]
    return vs, fs


def basis(d):
    d = V(d).normalized()
    a = V((1, 0, 0)) if abs(d.x) < 0.9 else V((0, 1, 0))
    u = d.cross(a).normalized()
    w = d.cross(u).normalized()
    return u, w


def frame_matrix(origin, x_axis, y_axis):
    """Matrix whose local X/Y/Z map to x_axis, y_axis and their cross product, at origin."""
    x = V(x_axis).normalized()
    y = V(y_axis)
    y = (y - x * y.dot(x)).normalized()
    z = x.cross(y)
    M = Matrix((x, y, z)).transposed().to_4x4()
    M.translation = V(origin)
    return M


def rbox(size, r=0.01, segs=2, center=(0, 0, 0), M=None):
    """Rounded box of size (sx, sy, sz) centred on center; optional matrix applied after."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co = V((v.co.x * size[0], v.co.y * size[1], v.co.z * size[2]))
    r = min(r, min(size) * 0.49)
    if r > 0 and segs > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=r, offset_type='OFFSET', segments=segs, profile=0.5,
                        affect='EDGES', clamp_overlap=True)
    vs = [v.co + V(center) for v in bm.verts]
    idx = {v: i for i, v in enumerate(bm.verts)}
    fs = [tuple(idx[v] for v in f.verts) for f in bm.faces]
    bm.free()
    if M is not None:
        vs = [M @ v for v in vs]
    return vs, fs


def tube(points, radius, segs=8, cap=True, radii=None, up=None):
    """Sweep a circle along a polyline (parallel transport)."""
    pts = [V(p) for p in points]
    n = len(pts)
    tans = []
    for i in range(n):
        a = pts[max(0, i - 1)]
        b = pts[min(n - 1, i + 1)]
        tans.append((b - a).normalized())
    u, _ = basis(tans[0]) if up is None else (V(up).cross(tans[0]).normalized(), None)
    rings = []
    for i in range(n):
        t = tans[i]
        u = (u - t * u.dot(t)).normalized()
        w = t.cross(u)
        r = radii[i] if radii else radius
        rings.append([pts[i] + (u * math.cos(2 * math.pi * k / segs) + w * math.sin(2 * math.pi * k / segs)) * r
                      for k in range(segs)])
    vs, fs = loft(rings)
    if cap:
        c0 = len(vs)
        vs.append(pts[0])
        vs.append(pts[-1])
        for k in range(segs):
            fs.append((k, c0, (k + 1) % segs)[::-1])
            fs.append(((n - 1) * segs + k, (n - 1) * segs + (k + 1) % segs, c0 + 1)[::-1][::-1])
    return vs, fs


def cyl(p0, p1, r, segs=12, cap=True, r1=None):
    return tube([p0, p1], r, segs, cap, radii=[r, r if r1 is None else r1])


def lathe_x(profile, segs, a0=0.0, a1=2 * math.pi, closed=True):
    """Revolve a profile of (x, r) points about the X axis. Rings per angle."""
    rings = []
    count = segs if closed else segs + 1
    for k in range(count):
        a = a0 + (a1 - a0) * k / segs
        c, s = math.cos(a), math.sin(a)
        rings.append([V((x, r * c, r * s)) for (x, r) in profile])
    return rings


def torus(center, axis, R, r, nu=32, nv=8, ry=None):
    """Torus around axis through center; optional oval tube (r across, ry along axis)."""
    ax = V(axis).normalized()
    u, w = basis(ax)
    ry = r if ry is None else ry
    rings = []
    for i in range(nu):
        a = 2 * math.pi * i / nu
        radial = u * math.cos(a) + w * math.sin(a)
        c = V(center) + radial * R
        rings.append([c + radial * (r * math.cos(2 * math.pi * k / nv)) + ax * (ry * math.sin(2 * math.pi * k / nv))
                      for k in range(nv)])
    return loft(rings, close_u=True)


def sphere(center, r, nu=12, nv=8, scale=(1, 1, 1)):
    rings = []
    for i in range(1, nv):
        th = math.pi * i / nv
        rings.append([V(center) + V((r * math.sin(th) * math.cos(2 * math.pi * k / nu) * scale[0],
                                     r * math.sin(th) * math.sin(2 * math.pi * k / nu) * scale[1],
                                     r * math.cos(th) * scale[2])) for k in range(nu)])
    vs, fs = loft(rings)
    top, bot = len(vs), len(vs) + 1
    vs += [V(center) + V((0, 0, r * scale[2])), V(center) - V((0, 0, r * scale[2]))]
    for k in range(nu):
        fs.append((top, k, (k + 1) % nu)[::-1])
        last = (nv - 2) * nu
        fs.append((bot, last + (k + 1) % nu, last + k)[::-1])
    return vs, fs


def disc(center, normal, r, segs=16, r_in=0.0):
    u, w = basis(normal)
    ring = [V(center) + (u * math.cos(2 * math.pi * k / segs) + w * math.sin(2 * math.pi * k / segs)) * r
            for k in range(segs)]
    if r_in <= 0:
        return fan_cap(ring, center, reverse=True)
    inner = [V(center) + (u * math.cos(2 * math.pi * k / segs) + w * math.sin(2 * math.pi * k / segs)) * r_in
             for k in range(segs)]
    return loft([inner, ring])


def quad_strip(left, right):
    """Quads between two polylines of equal length."""
    return loft([left, right], close_v=False)


# ----------------------------------------------------------------------------------------------- builder

class Builder:
    def __init__(self):
        self.parts = {}

    def add(self, mat, mesh, group='body'):
        vs, fs = mesh
        V_, F_ = self.parts.setdefault((group, mat), ([], []))
        o = len(V_)
        V_.extend(V(v) for v in vs)
        F_.extend(tuple(i + o for i in f) for f in fs)

    def tri_count(self, group=None):
        n = 0
        for (g, _m), (_vs, fs) in self.parts.items():
            if group is None or g == group or (callable(group) and group(g)):
                n += sum(len(f) - 2 for f in fs)
        return n

    def build(self, materials, sharp_deg=None, offsets=None, parents=None):
        """Create one object per (group, material). offsets[group] is subtracted from the verts (local space)."""
        objs = []
        sharp_deg = sharp_deg or {}
        for (group, mname), (vs, fs) in self.parts.items():
            if not fs:
                continue
            off = V(offsets.get(group, (0, 0, 0))) if offsets else V((0, 0, 0))
            bm = bmesh.new()
            bv = [bm.verts.new(v - off) for v in vs]
            for f in fs:
                if len(set(f)) < 3:
                    continue
                try:
                    bm.faces.new([bv[i] for i in f])
                except ValueError:
                    pass
            bmesh.ops.remove_doubles(bm, verts=[v for v in bm.verts if not v.link_faces], dist=0.0)
            loose = [v for v in bm.verts if not v.link_faces]
            bmesh.ops.delete(bm, geom=loose, context='VERTS')
            bm.normal_update()
            ang = math.radians(sharp_deg.get(mname, 38))
            for f in bm.faces:
                f.smooth = True
            for e in bm.edges:
                lf = e.link_faces
                if len(lf) == 2:
                    if lf[0].normal.length < 1e-9 or lf[1].normal.length < 1e-9:
                        continue
                    if lf[0].normal.angle(lf[1].normal, 0.0) > ang:
                        e.smooth = False
            me = bpy.data.meshes.new(f'{group}_{mname}')
            bm.to_mesh(me)
            bm.free()
            me.materials.append(materials[mname])
            ob = bpy.data.objects.new(f'{group}_{mname}', me)
            bpy.context.scene.collection.objects.link(ob)
            if parents and group in parents:
                ob.parent = parents[group]
            objs.append(ob)
        return objs


# ----------------------------------------------------------------------------------------------- projection

class Projector:
    """Ray casts onto a reference surface (the outer body shell) to lay parts onto it."""

    def __init__(self, verts, faces):
        self.bvh = BVHTree.FromPolygons([tuple(v) for v in verts], [tuple(f) for f in faces], epsilon=0.0)

    def hit(self, frame, a, b):
        O, U, W, D = frame
        o = O + U * a + W * b
        loc, nor, _i, _d = self.bvh.ray_cast(o, D, 20.0)
        if loc is None:
            return None, None
        if nor.dot(D) > 0:
            nor = -nor
        return loc, nor

    def patch(self, frame, poly, offset=0.002, res=0.02, rim=0.0, bulge=None, holes=()):
        """Triangulated patch of a 2D outline (frame coords) laid on the surface, lifted by offset.
        rim > 0 adds a skirt from the outline down into the surface. Returns a mesh."""
        poly = ccw(resample(poly, res * 0.7, closed=True))
        pts2 = [tuple(p[:2]) for p in poly]
        nb = len(pts2)
        edges = [(i, (i + 1) % nb) for i in range(nb)]
        for h in holes:
            h = ccw(resample(h, res * 0.7, closed=True))
            o = len(pts2)
            pts2 += [tuple(p[:2]) for p in h]
            edges += [(o + i, o + (i + 1) % len(h)) for i in range(len(h))]
        xs = [p[0] for p in poly]
        ys = [p[1] for p in poly]
        x = min(xs) + res * 0.5
        while x < max(xs):
            y = min(ys) + res * 0.5
            while y < max(ys):
                if inside(poly, (x, y)) and not any(inside(h, (x, y)) for h in holes):
                    if min(seg_dist((x, y), poly[i], poly[(i + 1) % nb]) for i in range(nb)) > res * 0.45:
                        pts2.append((x, y))
                y += res
            x += res
        out = mgeo.delaunay_2d_cdt([V(p) for p in pts2], edges, [], 0, 1e-7)
        verts2, faces2, orig = out[0], out[2], out[3]
        inp2out = {}
        for oi, ins in enumerate(orig):
            for ii in ins:
                inp2out.setdefault(ii, oi)
        vs, ns, miss = [], [], set()
        for k, p in enumerate(verts2):
            loc, nor = self.hit(frame, p.x, p.y)
            if loc is None:
                loc, nor = V((0, 0, 0)), V((0, 0, 1))
                miss.add(k)
            lift = offset + (bulge(p.x, p.y) if bulge else 0.0)
            vs.append(loc + nor * lift)
            ns.append(nor)
        keep = []
        for f in faces2:
            c = sum((verts2[i] for i in f), V((0, 0))) / len(f)
            if inside(poly, c) and not any(inside(h, c) for h in holes) and not (set(f) & miss):
                keep.append(f)
        fs = [tuple(f) for f in keep]
        # Orient along the surface normal.
        if fs:
            f = fs[len(fs) // 2]
            fn = (vs[f[1]] - vs[f[0]]).cross(vs[f[2]] - vs[f[0]])
            if fn.dot(ns[f[0]]) < 0:
                fs = [tuple(reversed(f)) for f in fs]
        if rim > 0:
            # Skirt along the outer boundary (vertex ids of the original outline are kept first by the CDT).
            ids = [inp2out.get(i, i) for i in range(nb)]
            base = len(vs)
            for i in ids:
                vs.append(vs[i] - ns[i] * (rim + offset))
            for k in range(nb):
                a, b = ids[k], ids[(k + 1) % nb]
                if a in miss or b in miss:
                    continue
                fs.append((a, base + k, base + (k + 1) % nb, b))
        return vs, fs

    def ribbon(self, frame, path, width, lift=0.001, step=0.012, closed=False, depth=0.0):
        """A strip of given width laid along a 2D path (frame coords). depth>0 adds a sunk centre (groove)."""
        pts = resample(path, step, closed=closed)
        hits = [self.hit(frame, p[0], p[1]) for p in pts]
        P = [h[0] for h in hits if h[0] is not None]
        N = [h[1] for h in hits if h[0] is not None]
        n = len(P)
        if n < 2:
            return [], []
        L, C, R = [], [], []
        for i in range(n):
            if closed:
                t = (P[(i + 1) % n] - P[i - 1])
            else:
                t = P[min(n - 1, i + 1)] - P[max(0, i - 1)]
            t.normalize()
            s = N[i].cross(t).normalized()
            L.append(P[i] + s * width / 2 + N[i] * lift)
            R.append(P[i] - s * width / 2 + N[i] * lift)
            C.append(P[i] + N[i] * (lift - depth))
        if closed:
            L.append(L[0])
            R.append(R[0])
            C.append(C[0])
        if depth > 0:
            return loft([L, C, R], close_v=False)
        return loft([L, R], close_v=False)


def make_material(name, color, metal=0.0, rough=0.5, emit=None, alpha=None, coat=0.0):
    m = bpy.data.materials.new(name)
    try:
        m.use_nodes = True
    except Exception:
        pass
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (*color, 1.0)
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    if coat and 'Coat Weight' in b.inputs:
        b.inputs['Coat Weight'].default_value = coat
        b.inputs['Coat Roughness'].default_value = 0.05
    if emit is not None:
        b.inputs['Emission Color'].default_value = (*emit[0], 1.0)
        b.inputs['Emission Strength'].default_value = emit[1]
    if alpha is not None:
        b.inputs['Alpha'].default_value = alpha
        try:
            m.surface_render_method = 'BLENDED'
        except Exception:
            pass
    m.diffuse_color = (*color, 1.0 if alpha is None else alpha)
    return m


def srgb(h):
    """Hex sRGB -> linear RGB tuple."""
    def c(v):
        v /= 255.0
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return (c((h >> 16) & 255), c((h >> 8) & 255), c(h & 255))
