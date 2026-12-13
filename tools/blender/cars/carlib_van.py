"""Small procedural-mesh toolkit for the cargo van generator (tools/blender/cars/van.py).

Everything is built as plain vertex/face lists in Blender space (Z up, front of the vehicle
facing -Y, its left side +X) and turned into objects at the end, so the whole model is
reproducible from the script alone.
"""
import math

import bmesh
import bpy
from mathutils import Matrix, Vector

MATS = {}
COLL = None


def set_collection(c):
    global COLL
    COLL = c


def material(name, rgb, metal=0.0, rough=0.5, alpha=1.0):
    m = bpy.data.materials.new(name)
    try:
        m.use_nodes = True
    except Exception:
        pass
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Metallic"].default_value = metal
    bsdf.inputs["Roughness"].default_value = rough
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        for attr, val in (("surface_render_method", "BLENDED"), ("blend_method", "BLEND")):
            try:
                setattr(m, attr, val)
            except Exception:
                pass
    m.diffuse_color = (*rgb, alpha)
    MATS[name] = m
    return m


class Part:
    """Accumulates vertices/faces for one object."""

    def __init__(self):
        self.v = []
        self.f = []

    def add(self, geo, M=None):
        verts, faces = geo
        o = len(self.v)
        if M is not None:
            verts = [M @ Vector(p) for p in verts]
        self.v += [tuple(p) for p in verts]
        self.f += [tuple(i + o for i in f) for f in faces]
        return self


def emit(name, part, mat, parent=None, smooth=True, sharp=40.0, recalc=True, weighted=False):
    if not part.f:
        return None
    me = bpy.data.meshes.new(name)
    me.from_pydata(part.v, [], part.f)
    me.validate(clean_customdata=False)
    me.update()
    if recalc:
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        bm.to_mesh(me)
        bm.free()
    me.materials.append(MATS[mat])
    if smooth:
        me.shade_smooth()
        me.set_sharp_from_angle(angle=math.radians(sharp))
    else:
        me.shade_flat()
    ob = bpy.data.objects.new(name, me)
    COLL.objects.link(ob)
    if parent is not None:
        ob.parent = parent
    if weighted:
        mod = ob.modifiers.new("wn", "WEIGHTED_NORMAL")
        mod.keep_sharp = True
    return ob


def empty(name, loc, parent=None):
    o = bpy.data.objects.new(name, None)
    o.empty_display_type = "PLAIN_AXES"
    o.empty_display_size = 0.1
    COLL.objects.link(o)
    if parent is not None:
        o.parent = parent
    o.location = loc
    return o


# ---------------------------------------------------------------- matrices / helpers

def T(x, y, z):
    return Matrix.Translation((x, y, z))


def RX(deg):
    return Matrix.Rotation(math.radians(deg), 4, "X")


def RY(deg):
    return Matrix.Rotation(math.radians(deg), 4, "Y")


def RZ(deg):
    return Matrix.Rotation(math.radians(deg), 4, "Z")


def align_z(p0, p1):
    """Matrix taking local +Z (length 1) to the segment p0->p1 origin p0."""
    p0, p1 = Vector(p0), Vector(p1)
    d = p1 - p0
    q = Vector((0, 0, 1)).rotation_difference(d.normalized())
    return Matrix.Translation(p0) @ q.to_matrix().to_4x4()


def mirror_x(geo):
    verts, faces = geo
    return [(-v[0], v[1], v[2]) for v in verts], [tuple(reversed(f)) for f in faces]


def newell(verts, f):
    n = Vector((0, 0, 0))
    for i in range(len(f)):
        a, b = Vector(verts[f[i]]), Vector(verts[f[(i + 1) % len(f)]])
        n.x += (a.y - b.y) * (a.z + b.z)
        n.y += (a.z - b.z) * (a.x + b.x)
        n.z += (a.x - b.x) * (a.y + b.y)
    return n


def orient_to(geo, d):
    """Flip all faces if the first face does not face direction d (for flat panels)."""
    verts, faces = geo
    if faces and newell(verts, faces[0]).dot(Vector(d)) < 0:
        faces = [tuple(reversed(f)) for f in faces]
    return verts, faces


# ---------------------------------------------------------------- primitives

def box(c, s):
    x, y, z = c
    a, b, h = s[0] / 2, s[1] / 2, s[2] / 2
    v = [(x - a, y - b, z - h), (x + a, y - b, z - h), (x + a, y + b, z - h), (x - a, y + b, z - h),
         (x - a, y - b, z + h), (x + a, y - b, z + h), (x + a, y + b, z + h), (x - a, y + b, z + h)]
    f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    return v, f


def box2(lo, hi):
    return box([(a + b) / 2 for a, b in zip(lo, hi)], [b - a for a, b in zip(lo, hi)])


def rbox(c, s, r, seg=2):
    """Box with bevelled (rounded) edges."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=s, verts=bm.verts[:])
    r = min(r, min(s) * 0.49)
    if r > 0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=r, offset_type="OFFSET", segments=seg, profile=0.5,
                        affect="EDGES", clamp_overlap=True)
    bmesh.ops.translate(bm, vec=c, verts=bm.verts[:])
    bm.verts.index_update()
    v = [tuple(x.co) for x in bm.verts]
    f = [tuple(x.index for x in face.verts) for face in bm.faces]
    bm.free()
    return v, f


def frustum(n, r0, r1, length, caps=True, a0=0.0):
    """Along +Z from 0 to length."""
    v, f = [], []
    for k in range(n):
        a = a0 + 2 * math.pi * k / n
        v.append((r0 * math.cos(a), r0 * math.sin(a), 0.0))
    for k in range(n):
        a = a0 + 2 * math.pi * k / n
        v.append((r1 * math.cos(a), r1 * math.sin(a), length))
    for k in range(n):
        f.append((k, (k + 1) % n, n + (k + 1) % n, n + k))
    if caps:
        f.append(tuple(reversed(range(n))))
        f.append(tuple(range(n, 2 * n)))
    return v, f


def cyl(p0, p1, r, n=12, r1=None, caps=True):
    p0, p1 = Vector(p0), Vector(p1)
    g = frustum(n, r, r if r1 is None else r1, (p1 - p0).length, caps)
    M = align_z(p0, p1)
    return [tuple(M @ Vector(p)) for p in g[0]], g[1]


def lathe(profile, n, a0=0.0, a1=2 * math.pi, closed=True):
    """Revolve a (radius, x) profile around the X axis."""
    m = len(profile)
    v, f = [], []
    count = n if closed else n + 1
    for k in range(count):
        a = a0 + (a1 - a0) * k / n
        ca, sa = math.cos(a), math.sin(a)
        for r, x in profile:
            v.append((x, r * ca, r * sa))
    for k in range(n):
        k2 = (k + 1) % count if closed else k + 1
        for i in range(m - 1):
            f.append((k * m + i, k * m + i + 1, k2 * m + i + 1, k2 * m + i))
    return v, f


def sweep(path, prof, ups=None, closed=False, cap=True):
    """Sweep a closed 2D profile [(side, up)] along a 3D path."""
    path = [Vector(p) for p in path]
    n, m = len(path), len(prof)
    v, f = [], []
    for i in range(n):
        if closed:
            t = path[(i + 1) % n] - path[i - 1]
        else:
            t = path[min(i + 1, n - 1)] - path[max(i - 1, 0)]
        t.normalize()
        up = Vector(ups[i]) if ups else Vector((0, 0, 1))
        side = t.cross(up)
        if side.length < 1e-6:
            side = t.cross(Vector((1, 0, 0)))
        side.normalize()
        u = side.cross(t).normalized()
        for a, b in prof:
            v.append(tuple(path[i] + side * a + u * b))
    segs = n if closed else n - 1
    for i in range(segs):
        i2 = (i + 1) % n
        for j in range(m):
            j2 = (j + 1) % m
            f.append((i * m + j, i * m + j2, i2 * m + j2, i2 * m + j))
    if cap and not closed:
        f.append(tuple(reversed(range(m))))
        f.append(tuple(range((n - 1) * m, n * m)))
    return v, f


def rect_prof(w, h, cx=0.0, cy=0.0):
    return [(cx - w / 2, cy - h / 2), (cx + w / 2, cy - h / 2), (cx + w / 2, cy + h / 2), (cx - w / 2, cy + h / 2)]


def circ_prof(r, n=8):
    return [(r * math.cos(2 * math.pi * k / n), r * math.sin(2 * math.pi * k / n)) for k in range(n)]


def loft(rings, cap0=True, cap1=True):
    m = len(rings[0])
    v = [tuple(p) for r in rings for p in r]
    f = []
    for j in range(len(rings) - 1):
        for i in range(m):
            i2 = (i + 1) % m
            f.append((j * m + i, j * m + i2, (j + 1) * m + i2, (j + 1) * m + i))
    if cap0:
        f.append(tuple(reversed(range(m))))
    if cap1:
        f.append(tuple(range((len(rings) - 1) * m, len(rings) * m)))
    return v, f


def ribbon(pts, normals, w):
    """Flat strip of width w through pts, lying in the surface with the given normals."""
    v, f = [], []
    n = len(pts)
    for i in range(n):
        p = Vector(pts[i])
        t = Vector(pts[min(i + 1, n - 1)]) - Vector(pts[max(i - 1, 0)])
        b = Vector(normals[i]).cross(t).normalized() * (w / 2)
        v += [tuple(p + b), tuple(p - b)]
    for i in range(n - 1):
        f.append((2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2))
    return v, f


def bridge(ring_a, ring_b, closed=True):
    m = len(ring_a)
    v = [tuple(p) for p in ring_a] + [tuple(p) for p in ring_b]
    f = []
    for i in range(m if closed else m - 1):
        i2 = (i + 1) % m
        f.append((i, i2, m + i2, m + i))
    return v, f


def fan(ring, centre):
    v = [tuple(p) for p in ring] + [tuple(centre)]
    c = len(ring)
    return v, [(i, (i + 1) % c, c) for i in range(c)]


# ---------------------------------------------------------------- 2D polygons

def area2(pts):
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, pts[1:] + pts[:1])) / 2


def offset_poly(pts, d):
    """Offset a convex polygon (any winding) outward by d (negative: inward), mitred corners."""
    if area2(pts) < 0:
        return list(reversed(offset_poly(list(reversed(pts)), d)))
    n = len(pts)
    lines = []
    for i in range(n):
        a, b = Vector(pts[i]), Vector(pts[(i + 1) % n])
        e = (b - a).normalized()
        nrm = Vector((e.y, -e.x))
        lines.append((a + nrm * d, e))
    out = []
    for i in range(n):
        p1, d1 = lines[i - 1]
        p2, d2 = lines[i]
        den = d1.x * d2.y - d1.y * d2.x
        if abs(den) < 1e-9:
            out.append(tuple(p2))
            continue
        t = ((p2.x - p1.x) * d2.y - (p2.y - p1.y) * d2.x) / den
        q = p1 + d1 * t
        out.append((q.x, q.y))
    return out


def fillet(pts, r, n=4):
    """Round every corner of a polygon with radius r (n segments per corner)."""
    out = []
    m = len(pts)
    for i in range(m):
        p = Vector(pts[i])
        a, b = Vector(pts[i - 1]), Vector(pts[(i + 1) % m])
        u, w = (a - p).normalized(), (b - p).normalized()
        ang = math.acos(max(-1.0, min(1.0, u.dot(w))))
        if ang < 1e-3 or r <= 0:
            out.append(tuple(p))
            continue
        t = r / math.tan(ang / 2)
        lim = min((a - p).length, (b - p).length) * 0.48
        rr = r
        if t > lim:
            t = lim
            rr = t * math.tan(ang / 2)
        s, e = p + u * t, p + w * t
        c = p + (u + w).normalized() * (rr / math.sin(ang / 2))
        a0 = math.atan2(s.y - c.y, s.x - c.x)
        a1 = math.atan2(e.y - c.y, e.x - c.x)
        da = a1 - a0
        while da > math.pi:
            da -= 2 * math.pi
        while da < -math.pi:
            da += 2 * math.pi
        for k in range(n + 1):
            aa = a0 + da * k / n
            out.append((c.x + rr * math.cos(aa), c.y + rr * math.sin(aa)))
    return out


def rrect(cx, cy, hx, hy, r, n=4):
    return fillet([(cx - hx, cy - hy), (cx + hx, cy - hy), (cx + hx, cy + hy), (cx - hx, cy + hy)], r, n)


def scale_about(pts, c, s):
    return [(c[0] + (p[0] - c[0]) * s, c[1] + (p[1] - c[1]) * s) for p in pts]


def centroid(pts):
    return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))


def disc_rings(outline, mapf, rings=(1.0, 0.66, 0.33)):
    """Concentric-ring panel filling a 2D outline, mapped to 3D with mapf(u, v)."""
    c = centroid(outline)
    rs = [[mapf(*p) for p in scale_about(outline, c, s)] for s in rings]
    m = len(outline)
    v = [tuple(p) for r in rs for p in r] + [tuple(mapf(*c))]
    f = []
    for j in range(len(rs) - 1):
        for i in range(m):
            i2 = (i + 1) % m
            f.append((j * m + i, j * m + i2, (j + 1) * m + i2, (j + 1) * m + i))
    last = (len(rs) - 1) * m
    ci = len(v) - 1
    for i in range(m):
        f.append((last + i, last + (i + 1) % m, ci))
    return v, f


def prism(outline, map_out, map_in):
    """Closed prism between two mapped copies of an outline (boolean cutters, lamp housings)."""
    a = [map_out(*p) for p in outline]
    b = [map_in(*p) for p in outline]
    m = len(outline)
    ca = sum(a, Vector((0, 0, 0))) / m
    cb = sum(b, Vector((0, 0, 0))) / m
    v = [tuple(p) for p in a] + [tuple(p) for p in b] + [tuple(ca), tuple(cb)]
    f = []
    for i in range(m):
        i2 = (i + 1) % m
        f.append((i, i2, m + i2, m + i))
        f.append((i2, i, 2 * m))
        f.append((m + i, m + i2, 2 * m + 1))
    return v, f
