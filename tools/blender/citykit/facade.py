"""
Bhiwadi facade detail kit: the small things bolted onto Indian street fronts.

Run:  /opt/blender-venv/bin/python tools/blender/citykit/facade.py [--no-preview]
Out:  public/models/city/facade_kit.glb  (one object per part, see PARTS below)
      artifacts/blender/citykit/facade_kit.png  (preview of the kit on a painted wall)

Every part is built in the game's own frame (three.js: +X along the wall, +Y up, +Z out of the
wall) and converted to Blender's Z-up on the way in, so the exporter's +Y-up conversion gives back
exactly these numbers. Parts are instanced thousands of times across the city, so they are tiny
(tens to a couple of hundred triangles) and use only flat base colours.

Material naming is a contract with src/world/FacadeKit.ts:
  * the game bakes each material's base colour into vertex colours and draws a whole part in one
    draw call;
  * materials whose name starts with "Paint" take the per-instance colour (the building's paint, the
    fabricator's grille paint, the shutter or awning colour); the others keep their own colour.

Parts (origin and nominal size; the game scales X, sometimes Y, per instance):
  ac_unit        split-AC outdoor unit, origin at the body centre, with fan grille, brackets, pipe
  balcony        3.0 m wide, 1.2 m deep slab (origin: slab bottom, centre), parapet + MS railing
  chajja         1.0 m wide concrete sunshade with drip lip, origin on the wall at its mid-height
  window_grille  projecting MS grille cage for a 1 x 1 m opening, origin at the opening's centre
  shutter_box    rolling-shutter housing + guide channels, 1.0 m wide, origin at the top of opening
  awning         corrugated fibre/tin awning, 1.0 m wide, origin where it meets the wall
  clothes        washing on a line and over the rail, in the balcony's frame
  dth_dish       satellite TV dish on a wall arm, origin at the mount
  downpipe       rainwater pipe 1.0 m tall (scaled to the building), origin at its foot
  *_lite         far versions of the heavier parts (drawn when an instance is a few pixels big)
"""
import math
import os
import sys

import bpy  # noqa: I001 (bpy first: it makes bmesh importable)
import bmesh
from mathutils import Vector as V

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
OUT = os.path.join(REPO, "public", "models", "city", "facade_kit.glb")
PREVIEW = os.path.join(REPO, "artifacts", "blender", "citykit", "facade_kit.png")

bpy.ops.wm.read_factory_settings(use_empty=True)

# ------------------------------------------------------------------------------------------------
# Materials (base colour only, linear RGB)
# ------------------------------------------------------------------------------------------------
MATS = {}


def mat(name, rgb, rough=0.8, metal=0.0):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    try:
        m.use_nodes = True
    except Exception:
        pass
    bsdf = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    m.diffuse_color = (*rgb, 1.0)
    MATS[name] = m
    return m


PAINT = mat("Paint", (0.9, 0.9, 0.9), 0.9)  # cast concrete, painted the building's colour
PAINT_GRILLE = mat("PaintGrille", (1.0, 1.0, 1.0), 0.55, 0.3)  # MS grille, fabricator's paint
PAINT_SHUTTER = mat("PaintShutter", (1.0, 1.0, 1.0), 0.5, 0.4)
PAINT_SHEET = mat("PaintSheet", (1.0, 1.0, 1.0), 0.6)  # fibreglass / tin sheet
PAINT_PIPE = mat("PaintPipe", (1.0, 1.0, 1.0), 0.6)
AC_BODY = mat("AcBody", (0.66, 0.66, 0.62), 0.5, 0.2)
AC_FAN = mat("AcFan", (0.025, 0.027, 0.03), 0.6)
STEEL = mat("Steel", (0.035, 0.037, 0.04), 0.55, 0.4)  # black MS rails, brackets, black plastic pots
SHEET = mat("Sheet", (0.36, 0.37, 0.37), 0.45, 0.5)  # galvanised sheet
PLANT = mat("Plant", (0.05, 0.16, 0.03), 0.8)
CLOTH_A = mat("ClothRed", (0.42, 0.03, 0.04), 0.9)
CLOTH_B = mat("ClothBlue", (0.03, 0.1, 0.36), 0.9)
CLOTH_C = mat("ClothSaffron", (0.72, 0.36, 0.04), 0.9)
DISH = mat("Dish", (0.62, 0.62, 0.6), 0.5, 0.2)


# ------------------------------------------------------------------------------------------------
# A little mesh builder in the game's frame (+Y up, +Z out of the wall)
# ------------------------------------------------------------------------------------------------
def newell(pts):
    n = V((0.0, 0.0, 0.0))
    for i, p in enumerate(pts):
        q = pts[(i + 1) % len(pts)]
        n.x += (p.y - q.y) * (p.z + q.z)
        n.y += (p.z - q.z) * (p.x + q.x)
        n.z += (p.x - q.x) * (p.y + q.y)
    return n


class Part:
    def __init__(self):
        self.verts = []
        self.faces = []  # (indices, material, smooth)

    def face(self, pts, m, n=None, smooth=False):
        pts = [V(p) for p in pts]
        if n is not None and newell(pts).dot(V(n)) < 0:
            pts.reverse()
        base = len(self.verts)
        self.verts += pts
        self.faces.append((list(range(base, base + len(pts))), m, smooth))

    def box(self, x0, x1, y0, y1, z0, z1, m, skip=""):
        if "Z" not in skip:
            self.face([(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)], m, (0, 0, 1))
        if "z" not in skip:
            self.face([(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0)], m, (0, 0, -1))
        if "X" not in skip:
            self.face([(x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1)], m, (1, 0, 0))
        if "x" not in skip:
            self.face([(x0, y0, z0), (x0, y1, z0), (x0, y1, z1), (x0, y0, z1)], m, (-1, 0, 0))
        if "Y" not in skip:
            self.face([(x0, y1, z0), (x1, y1, z0), (x1, y1, z1), (x0, y1, z1)], m, (0, 1, 0))
        if "y" not in skip:
            self.face([(x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1)], m, (0, -1, 0))

    def strip(self, a, c, w, n, m):
        """A flat bar from a to c, w wide, facing n (the game draws the kit double-sided)."""
        a, c, n = V(a), V(c), V(n).normalized()
        s = (c - a).cross(n).normalized() * (w / 2)
        self.face([a - s, c - s, c + s, a + s], m, n)

    def polyline(self, pts, w, n, m):
        for a, c in zip(pts, pts[1:]):
            self.strip(a, c, w, n, m)

    def rod(self, a, c, w, m):
        """A square bar from a to c (four sides, open ends)."""
        a, c = V(a), V(c)
        d = (c - a).normalized()
        u = V((0, 1, 0)) if abs(d.y) < 0.9 else V((1, 0, 0))
        s = d.cross(u).normalized() * (w / 2)
        t = d.cross(s).normalized() * (w / 2)
        q = [s + t, -s + t, -s - t, s - t]
        for k in range(4):
            q0, q1 = q[k], q[(k + 1) % 4]
            self.face([a + q0, c + q0, c + q1, a + q1], m, q0 + q1)

    def cyl_y(self, cx, cz, y0, y1, r0, r1, segs, m, top=False, phase=0.0):
        """A (tapered) vertical cylinder, smooth sides, optional top cap."""
        ring = lambda r, y: [V((cx + r * math.cos(phase + 2 * math.pi * i / segs), y, cz + r * math.sin(phase + 2 * math.pi * i / segs))) for i in range(segs)]
        lo, hi = ring(r0, y0), ring(r1, y1)
        for i in range(segs):
            j = (i + 1) % segs
            mid = (lo[i] + lo[j]) / 2
            self.face([lo[i], lo[j], hi[j], hi[i]], m, (mid.x - cx, 0, mid.z - cz), smooth=True)
        if top:
            self.face(hi, m, (0, 1, 0))

    def extrude_x(self, prof, x0, x1, m, caps=True, skip_edges=()):
        """Extrude a closed (z, y) profile along X. Edges in skip_edges (by start index) are left open."""
        area = sum(prof[i][0] * prof[(i + 1) % len(prof)][1] - prof[(i + 1) % len(prof)][0] * prof[i][1] for i in range(len(prof)))
        sgn = 1 if area > 0 else -1
        for i in range(len(prof)):
            if i in skip_edges:
                continue
            (za, ya), (zb, yb) = prof[i], prof[(i + 1) % len(prof)]
            # Outward normal of edge a->b in the (z, y) plane for a polygon of orientation sgn.
            nz, ny = (yb - ya) * sgn, -(zb - za) * sgn
            self.face([(x0, ya, za), (x1, ya, za), (x1, yb, zb), (x0, yb, zb)], m, (0, ny, nz))
        if caps:
            self.face([(x1, y, z) for z, y in prof], m, (1, 0, 0))
            self.face([(x0, y, z) for z, y in prof], m, (-1, 0, 0))


def build(name, part):
    me = bpy.data.meshes.new(name)
    verts = [(v.x, -v.z, v.y) for v in part.verts]  # game (x, y, z) -> Blender (x, -z, y)
    mats = []
    for _, m, _ in part.faces:
        if m not in mats:
            mats.append(m)
    me.from_pydata(verts, [], [f for f, _, _ in part.faces])
    for m in mats:
        me.materials.append(m)
    for poly, (_, m, smooth) in zip(me.polygons, part.faces):
        poly.material_index = mats.index(m)
        poly.use_smooth = smooth
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bm.to_mesh(me)
    bm.free()
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def tris(ob):
    ob.data.calc_loop_triangles()
    return len(ob.data.loop_triangles)


# ------------------------------------------------------------------------------------------------
# Parts
# ------------------------------------------------------------------------------------------------
def ac_unit():
    p = Part()
    p.box(-0.41, 0.41, -0.275, 0.275, -0.14, 0.14, AC_BODY, skip="z")
    cx, cy, R, zf = 0.11, 0.0, 0.2, 0.1415
    seg = 10
    circ = lambda r, z: [(cx + r * math.cos(2 * math.pi * i / seg), cy + r * math.sin(2 * math.pi * i / seg), z) for i in range(seg)]
    p.face(circ(R, zf), AC_FAN, (0, 0, 1))
    # Raised bezel round the fan opening and the wire guard over it.
    for r0, r1, z in ((R, R + 0.026, 0.143), (0.07, 0.082, 0.145), (0.135, 0.147, 0.145)):
        a, b = circ(r0, z), circ(r1, z)
        for i in range(seg):
            j = (i + 1) % seg
            p.face([a[i], a[j], b[j], b[i]], AC_BODY, (0, 0, 1))
    p.strip((cx - R, cy, 0.146), (cx + R, cy, 0.146), 0.012, (0, 0, 1), AC_BODY)
    p.strip((cx, cy - R, 0.146), (cx, cy + R, 0.146), 0.012, (0, 0, 1), AC_BODY)
    # Two MS angle brackets bolted to the wall: arm under the unit, raking brace, wall leg.
    for x in (-0.3, 0.3):
        p.rod((x, -0.295, -0.17), (x, -0.295, 0.13), 0.035, STEEL)
        p.strip((x, -0.64, -0.165), (x, -0.3, 0.07), 0.03, (1, 0, 0), STEEL)
        p.strip((x, -0.68, -0.165), (x, -0.28, -0.165), 0.035, (1, 0, 0), STEEL)
    # Insulated refrigerant pipe out of the side and into the wall.
    p.rod((-0.41, -0.16, 0.03), (-0.48, -0.16, 0.03), 0.045, AC_BODY)
    p.rod((-0.48, -0.16, 0.05), (-0.48, -0.16, -0.17), 0.045, AC_BODY)
    return p


def ac_unit_lite():
    p = Part()
    p.box(-0.41, 0.41, -0.275, 0.275, -0.14, 0.14, AC_BODY, skip="zy")
    p.face([(-0.09, -0.2, 0.142), (0.31, -0.2, 0.142), (0.31, 0.2, 0.142), (-0.09, 0.2, 0.142)], AC_FAN, (0, 0, 1))
    return p


BW, BD = 1.5, 0.6  # balcony half width, half depth


def balcony(lite=False):
    p = Part()
    p.box(-BW, BW, 0.0, 0.15, -BD, BD, PAINT, skip="z")  # cantilevered slab
    p.box(-BW, BW, 0.15, 0.6, BD - 0.1, BD, PAINT, skip="yz" if lite else "y")  # front parapet
    if lite:
        # Railing as a dark band, front and sides.
        p.face([(-BW, 0.6, BD - 0.05), (BW, 0.6, BD - 0.05), (BW, 1.0, BD - 0.05), (-BW, 1.0, BD - 0.05)], STEEL, (0, 0, 1))
        for x in (-BW + 0.05, BW - 0.05):
            p.face([(x, 0.15, -BD), (x, 0.15, BD), (x, 1.0, BD), (x, 1.0, -BD)], STEEL, (1 if x > 0 else -1, 0, 0))
        return p
    for x0, x1 in ((-BW, -BW + 0.1), (BW - 0.1, BW)):
        p.box(x0, x1, 0.15, 0.6, -BD, BD - 0.1, PAINT, skip="yzZ")  # side parapets
    # MS railing on the parapet: top rail, balusters and a band of zigzag (the fabricator's motif).
    zr, xr, y0, y1 = BD - 0.045, BW - 0.05, 0.6, 1.0
    p.rod((-xr - 0.02, y1, zr), (xr + 0.02, y1, zr), 0.045, STEEL)
    for x in (-xr, xr):
        p.rod((x, y1, -BD), (x, y1, zr + 0.02), 0.045, STEEL)
    nb = 23
    xs = [-xr + (2 * xr) * i / (nb - 1) for i in range(nb)]
    for x in xs:
        p.strip((x, y0, zr), (x, y1, zr), 0.016, (0, 0, 1), STEEL)
    for y in (0.7, 0.88):
        p.strip((-xr, y, zr + 0.003), (xr, y, zr + 0.003), 0.018, (0, 0, 1), STEEL)
    p.polyline([(x, 0.7 if i % 2 == 0 else 0.88, zr + 0.004) for i, x in enumerate(xs)], 0.014, (0, 0, 1), STEEL)
    zs = [-BD + 0.1 + (2 * BD - 0.2) * i / 5 for i in range(6)]
    for x in (-xr, xr):
        n = (1 if x > 0 else -1, 0, 0)
        for z in zs:
            p.strip((x, y0, z), (x, y1, z), 0.016, n, STEEL)
        for y in (0.7, 0.88):
            p.strip((x, y, -BD), (x, y, zr), 0.018, n, STEEL)
        p.polyline([(x, 0.7 if i % 2 == 0 else 0.88, z) for i, z in enumerate(zs)], 0.014, n, STEEL)
    # Two potted plants (black nursery pots) standing on the floor, tops showing over the parapet.
    for x, z, h in ((-1.18, 0.28, 0.82), (1.12, 0.2, 0.7)):
        p.cyl_y(x, z, 0.15, 0.5, 0.1, 0.13, 6, STEEL)
        c, r = V((x, h, z)), 0.24
        oct_pts = [c + V((r, 0, 0)), c + V((0, 0, r * 0.9)), c + V((-r, 0, 0)), c + V((0, 0, -r * 0.9))]
        topp, bot = c + V((0, r * 1.1, 0)), c + V((0, -r * 0.9, 0))
        for i in range(4):
            a, b = oct_pts[i], oct_pts[(i + 1) % 4]
            mid = (a + b) / 2 - c
            p.face([a, b, topp], PLANT, mid + V((0, 0.5, 0)))
            p.face([b, a, bot], PLANT, mid - V((0, 0.5, 0)))
    return p


def chajja():
    p = Part()
    # (z, y): sloping top, front fascia with a drip lip, flat soffit back to the wall.
    prof = [(0.0, 0.05), (0.46, 0.0), (0.46, -0.09), (0.42, -0.09), (0.42, -0.035), (0.0, -0.04)]
    p.extrude_x(prof, -0.5, 0.5, PAINT, skip_edges=(5,))
    return p


def window_grille(lite=False):
    """Projecting MS grille cage for a 1 x 1 opening; D deep, a sloped sheet on top."""
    p = Part()
    D, w = 0.2, 0.03
    f = (0, 0, 1)
    # Front frame.
    for a, c in (((-0.5, 0.5, D), (0.5, 0.5, D)), ((-0.5, -0.5, D), (0.5, -0.5, D)), ((-0.5, -0.5, D), (-0.5, 0.5, D)), ((0.5, -0.5, D), (0.5, 0.5, D))):
        p.strip(a, c, w, f, PAINT_GRILLE)
    if lite:
        for y in (-0.17, 0.17):
            p.strip((-0.5, y, D), (0.5, y, D), 0.02, f, PAINT_GRILLE)
        return p
    # Sides of the cage.
    for x in (-0.5, 0.5):
        n = (1 if x > 0 else -1, 0, 0)
        for y in (-0.5, 0.5):
            p.strip((x, y, 0), (x, y, D), w, n, PAINT_GRILLE)
        p.strip((x, -0.5, D * 0.5), (x, 0.5, D * 0.5), 0.016, n, PAINT_GRILLE)
        p.strip((x, 0.0, 0), (x, 0.0, D), 0.016, n, PAINT_GRILLE)
    # Front: four uprights, two rails and a chain of diamonds in the middle band.
    for x in (-0.375, -0.125, 0.125, 0.375):
        p.strip((x, -0.5, D), (x, 0.5, D), 0.014, f, PAINT_GRILLE)
    for y in (-0.17, 0.17):
        p.strip((-0.5, y, D + 0.002), (0.5, y, D + 0.002), 0.016, f, PAINT_GRILLE)
    xs = [-0.5, -0.25, 0.0, 0.25, 0.5]
    p.polyline([(x, -0.17 if i % 2 == 0 else 0.17, D + 0.004) for i, x in enumerate(xs)], 0.014, f, PAINT_GRILLE)
    p.polyline([(x, 0.17 if i % 2 == 0 else -0.17, D + 0.004) for i, x in enumerate(xs)], 0.014, f, PAINT_GRILLE)
    # A tray at the foot (pots and the odd bucket stand on it) and a galvanised sheet over the top.
    p.face([(-0.5, -0.5, 0), (0.5, -0.5, 0), (0.5, -0.5, D), (-0.5, -0.5, D)], PAINT_GRILLE, (0, 1, 0))
    p.face([(-0.53, 0.6, 0), (0.53, 0.6, 0), (0.53, 0.5, D + 0.05), (-0.53, 0.5, D + 0.05)], SHEET, (0, 1, 0.4))
    return p


def shutter_box():
    p = Part()
    prof = [(0.0, 0.0), (0.19, 0.0), (0.25, 0.05), (0.27, 0.13), (0.24, 0.21), (0.16, 0.26), (0.0, 0.27)]
    p.extrude_x(prof, -0.5, 0.5, PAINT_SHUTTER, skip_edges=(6,))
    # Guide channels down both sides of the opening.
    for x0, x1 in ((-0.5, -0.46), (0.46, 0.5)):
        p.box(x0, x1, -2.6, 0.0, 0.0, 0.06, PAINT_SHUTTER, skip="zyY")
    return p


def awning():
    p = Part()
    # Corrugated sheet from the wall (y 0) down to the front edge, 8 ridges across.
    z1, y1 = 0.62, -0.28
    sl = V((0, y1, z1)).normalized()
    nrm = V((0, z1, -y1)).normalized()  # up and out
    k = 16
    pts = []
    for i in range(k + 1):
        x = -0.5 + i / k
        o = nrm * (0.014 if i % 2 else -0.014)
        pts.append((V((x, 0, 0)) + o, V((x, y1, z1)) + o))
    for i in range(k):
        (a0, a1), (b0, b1) = pts[i], pts[i + 1]
        p.face([a0, b0, b1, a1], PAINT_SHEET, nrm)
    # A front edge strip and two raking steel brackets.
    p.face([(-0.5, y1, z1 + 0.005), (0.5, y1, z1 + 0.005), (0.5, y1 - 0.07, z1 + 0.012), (-0.5, y1 - 0.07, z1 + 0.012)], PAINT_SHEET, (0, 0, 1))
    for x in (-0.46, 0.46):
        p.strip((x, -0.45, 0.0), (x, y1 - 0.02, z1 - 0.04), 0.03, (1, 0, 0), STEEL)
        p.strip((x, -0.48, 0.01), (x, 0.0, 0.01), 0.03, (1, 0, 0), STEEL)
    del sl
    return p


def clothes():
    """Washing in the balcony's frame (slab bottom at y 0, railing front at z 0.555)."""
    p = Part()
    f = (0, 0, 1)
    yl, zl = 1.95, -0.05
    p.strip((-1.38, yl, zl), (1.38, yl, zl), 0.012, f, CLOTH_C)
    # (x centre, width, drop, material, shirt?)
    items = [(-1.05, 0.5, 0.62, CLOTH_B, True), (-0.48, 0.42, 1.05, CLOTH_C, False), (0.02, 0.5, 0.55, CLOTH_A, True),
             (0.5, 0.36, 0.42, CLOTH_C, False), (0.98, 0.55, 0.75, CLOTH_B, False)]
    for x, w, h, m, shirt in items:
        z = zl + 0.01
        if shirt:  # shoulders and short sleeves
            p.face([(x - w / 2 - 0.12, yl - 0.02, z), (x + w / 2 + 0.12, yl - 0.02, z), (x + w / 2 + 0.1, yl - 0.2, z),
                    (x + w / 2, yl - 0.22, z), (x + w / 2, yl - h, z), (x - w / 2, yl - h, z), (x - w / 2, yl - 0.22, z),
                    (x - w / 2 - 0.1, yl - 0.2, z)], m, f)
        else:
            p.face([(x - w / 2, yl, z), (x + w / 2, yl, z), (x + w / 2, yl - h, z), (x - w / 2, yl - h, z)], m, f)
    # A sari airing over the front rail: down the outside of the parapet and a little way inside.
    x0, x1, zr = 0.15, 1.0, BD - 0.045
    p.face([(x0, 1.03, zr + 0.06), (x1, 1.03, zr + 0.06), (x1 + 0.04, 0.42, zr + 0.07), (x0 - 0.03, 0.46, zr + 0.07)], CLOTH_A, f)
    p.face([(x0, 1.03, zr + 0.06), (x1, 1.03, zr + 0.06), (x1, 1.03, zr - 0.05), (x0, 1.03, zr - 0.05)], CLOTH_A, (0, 1, 0))
    p.face([(x0, 1.03, zr - 0.05), (x1, 1.03, zr - 0.05), (x1, 0.72, zr - 0.06), (x0, 0.7, zr - 0.06)], CLOTH_A, (0, 0, -1))
    return p


def dth_dish():
    p = Part()
    p.rod((0, 0, 0), (0, 0, 0.24), 0.035, STEEL)  # wall arm
    p.rod((0, -0.12, 0.24), (0, 0.3, 0.24), 0.035, STEEL)  # mast
    # Offset-feed dish facing out and tilted up ~28 degrees, a shallow paraboloid.
    th = math.radians(-28)
    ctr = V((0, 0.32, 0.31))

    def place(x, y, z):
        return ctr + V((x, y * math.cos(th) - z * math.sin(th), y * math.sin(th) + z * math.cos(th)))

    seg = 10
    rim = [place(0.31 * math.cos(2 * math.pi * i / seg), 0.28 * math.sin(2 * math.pi * i / seg), 0.06) for i in range(seg)]
    mid = [place(0.155 * math.cos(2 * math.pi * i / seg), 0.14 * math.sin(2 * math.pi * i / seg), 0.015) for i in range(seg)]
    c0 = place(0, 0, 0)
    axis = place(0, 0, 1) - c0
    for i in range(seg):
        j = (i + 1) % seg
        p.face([c0, mid[i], mid[j]], DISH, axis, smooth=True)
        p.face([mid[i], rim[i], rim[j], mid[j]], DISH, axis, smooth=True)
    # Feed arm from the dish's lower edge up to the LNB at the focus.
    foot = place(0, -0.24, 0.04)
    lnb = place(0, 0.02, 0.36)
    p.rod(foot, lnb, 0.02, STEEL)
    p.rod(lnb, lnb + (c0 - lnb).normalized() * 0.1, 0.055, DISH)
    return p


def downpipe():
    p = Part()
    p.cyl_y(0.0, 0.075, 0.0, 1.0, 0.05, 0.05, 6, PAINT_PIPE, phase=math.pi / 6)
    return p


PARTS = {
    "ac_unit": ac_unit(),
    "ac_unit_lite": ac_unit_lite(),
    "balcony": balcony(),
    "balcony_lite": balcony(lite=True),
    "chajja": chajja(),
    "window_grille": window_grille(),
    "window_grille_lite": window_grille(lite=True),
    "shutter_box": shutter_box(),
    "awning": awning(),
    "clothes": clothes(),
    "dth_dish": dth_dish(),
    "downpipe": downpipe(),
}
objs = {name: build(name, part) for name, part in PARTS.items()}
for name, ob in objs.items():
    print(f"{name:20s} {tris(ob):4d} tris  {len(ob.data.materials)} materials")

os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.object.select_all(action="DESELECT")
bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", export_apply=True, export_yup=True, export_normals=True,
                          export_texcoords=False, export_materials="EXPORT")
print("wrote", OUT, os.path.getsize(OUT), "bytes")

if "--no-preview" in sys.argv:
    sys.exit(0)

# ------------------------------------------------------------------------------------------------
# Preview: the kit on a painted three-storey street front
# ------------------------------------------------------------------------------------------------
for o in list(objs.values()):
    o.hide_render = True


def inst(name, pos, scale=(1, 1, 1), tint=None):
    """Place a part at a game-frame position (x, y, z) with a game-frame scale."""
    src = objs[name]
    ob = src.copy()
    ob.data = src.data
    if tint:
        ob.data = src.data.copy()
        for i, m in enumerate(ob.data.materials):
            if m.name.startswith("Paint"):
                t = m.copy()
                bsdf = next(n for n in t.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
                base = bsdf.inputs["Base Color"].default_value
                bsdf.inputs["Base Color"].default_value = (base[0] * tint[0], base[1] * tint[1], base[2] * tint[2], 1)
                ob.data.materials[i] = t
    ob.hide_render = False
    x, y, z = pos
    ob.location = (x, -z, y)
    ob.scale = (scale[0], scale[2], scale[1])
    bpy.context.scene.collection.objects.link(ob)
    return ob


def quad(name, x0, x1, y0, y1, z, rgb):
    p = Part()
    p.face([(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)], mat(name, rgb, 0.9), (0, 0, 1))
    return build(name + "_q", p)


wall_col = (0.62, 0.42, 0.2)
quad("PrevWall", -5, 5, 0, 9.6, 0, wall_col)
gp = Part()
gp.face([(-8, 0, 0), (8, 0, 0), (8, 0, 9), (-8, 0, 9)], mat("PrevGround", (0.25, 0.22, 0.18), 0.95), (0, 1, 0))
build("PrevGround_q", gp)
shade = (0.7, 0.55, 0.32)
grille = (0.05, 0.16, 0.08)
# Ground floor: a shop with a rolled-up shutter and awning, a caged window.
quad("PrevShop", -4.4, -0.8, 0.05, 2.6, 0.003, (0.03, 0.025, 0.02))
quad("PrevSign", -4.6, -0.6, 2.7, 3.4, 0.003, (0.6, 0.05, 0.03))
inst("shutter_box", (-2.6, 2.6, 0), (3.5, 1, 1), (0.55, 0.57, 0.58))
inst("awning", (-2.6, 2.58, 0), (3.7, 1, 1.4), (0.12, 0.35, 0.18))
for x in (1.2, 3.4):
    quad(f"PrevWin{x}", x - 0.65, x + 0.65, 1.0, 2.3, 0.003, (0.02, 0.025, 0.03))
    inst("window_grille", (x, 1.65, 0), (1.4, 1.4, 1), grille)
    inst("chajja", (x, 2.55, 0), (1.6, 1, 1), shade)
# First floor: a balcony with washing and a dish; a window with an AC under it.
inst("balcony", (-2.6, 3.4, 0.62), (0.95, 1, 1), shade)
inst("clothes", (-2.6, 3.4, 0.62), (0.95, 1, 1))
inst("dth_dish", (-1.35, 4.35, 1.2))
quad("PrevWinU", 1.6, 2.9, 4.1, 5.5, 0.003, (0.02, 0.025, 0.03))
inst("chajja", (2.25, 5.75, 0), (1.6, 1, 1), shade)
inst("ac_unit", (2.25, 3.75, 0.18))
# Second floor: a window under a fibre awning, another with a chajja and a dish beside it.
quad("PrevWinT", -3.3, -2.0, 7.2, 8.6, 0.003, (0.02, 0.025, 0.03))
inst("awning", (-2.65, 8.95, 0), (1.6, 1, 1), (0.1, 0.25, 0.55))
quad("PrevWinT2", 1.6, 2.9, 7.2, 8.6, 0.003, (0.02, 0.025, 0.03))
inst("chajja", (2.25, 8.85, 0), (1.6, 1, 1), shade)
inst("window_grille", (2.25, 7.9, 0), (1.4, 1.5, 1), grille)
inst("dth_dish", (3.5, 7.6, 0))
inst("downpipe", (4.6, 0, 0), (1, 9.6, 1), (0.3, 0.31, 0.32))

scene = bpy.context.scene
cam_data = bpy.data.cameras.new("cam")
cam_data.lens = 30
cam = bpy.data.objects.new("cam", cam_data)
scene.collection.objects.link(cam)
cam.location = (-6.5, -11.5, 3.0)
target = V((0.2, 0.0, 4.4))
cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
scene.camera = cam
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
sun.data.energy = 4.0
sun.rotation_euler = (math.radians(50), math.radians(-25), math.radians(-35))
scene.collection.objects.link(sun)
world = bpy.data.worlds.new("w")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.45, 0.55, 0.7, 1)
world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.9
scene.world = world
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 16
try:
    scene.cycles.use_denoising = True
except Exception:
    pass
scene.render.resolution_x, scene.render.resolution_y = 640, 400
scene.render.filepath = PREVIEW
os.makedirs(os.path.dirname(PREVIEW), exist_ok=True)
bpy.ops.render.render(write_still=True)
print("preview", PREVIEW)
