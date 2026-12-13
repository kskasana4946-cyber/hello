"""Cargo van (cab-forward panel van, high roof, sliding side door, twin rear doors) for Harbor Vale.

Run:  /opt/blender-venv/bin/python tools/blender/cars/van.py [--render]
Writes public/models/cars/van.glb (and with --render, previews to artifacts/blender/cars/van_*.png).

Blender space: Z up, front faces -Y, the van's left side is +X (right-hand drive: driver at -X).
Wheelbase 3.8 m centred on y=0 (front axle y=-1.9), track 1.73 m, tyre radius 0.38 m.
Original design; no real make is modelled.
"""
import math
import os
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import carlib_van as L  # noqa: E402
from carlib_van import Part, T, RX, RZ, box, box2, rbox, cyl, emit, orient_to  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
OUT = os.path.join(ROOT, "public", "models", "cars", "van.glb")
ART = os.path.join(ROOT, "artifacts", "blender", "cars")

bpy.ops.wm.read_factory_settings(use_empty=True)
COLL = bpy.data.collections.new("Van")
bpy.context.scene.collection.children.link(COLL)
L.set_collection(COLL)

# ------------------------------------------------------------------ materials (24)
M = L.material
M("Paint 1", (0.9, 0.9, 0.9), 0.0, 0.25)
M("Window Glass", (0.05, 0.07, 0.08), 0.0, 0.03, alpha=0.3)
M("Headlight", (0.95, 0.95, 0.92), 0.0, 0.1)
M("Brakelight", (0.6, 0.03, 0.02), 0.0, 0.2)
M("Signallight", (0.95, 0.45, 0.05), 0.0, 0.2)
M("Tire", (0.03, 0.03, 0.03), 0.0, 0.9)
M("Disc", (0.35, 0.35, 0.36), 0.9, 0.4)
M("Trim Black", (0.03, 0.03, 0.032), 0.0, 0.75)
M("Gloss Black", (0.01, 0.01, 0.012), 0.0, 0.2)
M("Chrome", (0.9, 0.9, 0.92), 1.0, 0.12)
M("Rim Alloy", (0.62, 0.63, 0.65), 0.9, 0.35)
M("Rubber Black", (0.012, 0.012, 0.012), 0.0, 0.95)
M("Dash Plastic", (0.04, 0.04, 0.045), 0.0, 0.7)
M("Interior Grey", (0.22, 0.22, 0.23), 0.0, 0.7)
M("Seat Fabric", (0.07, 0.075, 0.09), 0.0, 0.95)
M("Headliner", (0.55, 0.55, 0.53), 0.0, 0.9)
M("Gauge White", (0.85, 0.85, 0.85), 0.0, 0.5)
M("Plate Yellow", (0.9, 0.65, 0.05), 0.0, 0.4)
M("Reflector Red", (0.4, 0.02, 0.02), 0.0, 0.3)
M("Lamp Clear", (0.8, 0.8, 0.8), 0.0, 0.15)
M("Cargo Ply", (0.45, 0.33, 0.2), 0.0, 0.8)
M("Cardboard", (0.55, 0.38, 0.22), 0.0, 0.9)
M("Parcel Tape", (0.72, 0.58, 0.36), 0.0, 0.45)
M("Metal Grey", (0.45, 0.46, 0.48), 0.8, 0.45)

# ------------------------------------------------------------------ body surface definition
YF, YR = -2.47, 2.43
ZB = 0.42
TOP = [(YF, 0.95), (-2.43, 0.99), (-2.39, 1.03), (-2.36, 1.06), (-2.33, 1.08), (-1.80, 1.862), (-1.76, 1.915),
       (-1.72, 1.955), (-1.66, 1.99), (-1.58, 2.02), (-1.45, 2.05), (-1.25, 2.077), (-1.0, 2.093), (-0.7, 2.10),
       (YR, 2.10)]
RT = [(YF, 0.08), (-2.33, 0.085), (-1.75, 0.10), (-1.45, 0.13), (YR, 0.13)]
CROWN = [(YF, 0.015), (-2.33, 0.03), (-1.75, 0.035), (-1.4, 0.03), (YR, 0.03)]
WS_SLOPE = 1.475  # dz/dy of the windscreen


def interp(tab, y):
    if y <= tab[0][0]:
        return tab[0][1]
    for (y0, v0), (y1, v1) in zip(tab, tab[1:]):
        if y <= y1:
            return v0 + (v1 - v0) * (y - y0) / (y1 - y0)
    return tab[-1][1]


def clamp(x, a=0.0, b=1.0):
    return max(a, min(b, x))


def W_of(y):
    w = 0.99
    if y < -1.95:
        w -= 0.045 * ((-1.95 - y) / 0.52) ** 2
    if y > 2.05:
        w -= 0.01 * ((y - 2.05) / 0.38) ** 2
    return w


def tum(z):
    return 0.07 * clamp((z - 1.55) / 0.55) ** 1.6


def low(z):
    return 0.025 * clamp((0.70 - z) / 0.28) ** 2


def section_half(y, inset=0.0):
    W = W_of(y) - inset
    Zb = ZB + inset
    Zt = interp(TOP, y) - inset
    Rb = max(0.05 - inset, 0.006)
    Rt = max(interp(RT, y) - inset, 0.01)
    cr = interp(CROWN, y)

    def xs(z):
        return W - tum(z) - low(z)

    pts = []
    xb = xs(Zb + Rb)
    for t in (0.0, 0.4, 0.75):
        pts.append(((xb - Rb) * t, Zb))
    for a in (-90, -60, -30):
        a = math.radians(a)
        pts.append((xb - Rb + Rb * math.cos(a), Zb + Rb + Rb * math.sin(a)))
    z0, z1 = Zb + Rb, Zt - Rt
    for i in range(9):
        z = z0 + (z1 - z0) * i / 8
        pts.append((xs(z), z))
    xt = xs(z1)
    for a in (18, 36, 54, 72, 90):
        a = math.radians(a)
        pts.append((xt - Rt + Rt * math.cos(a), z1 + Rt * math.sin(a)))
    for t in (0.75, 0.5, 0.25, 0.0):
        pts.append(((xt - Rt) * t, Zt + cr * (1 - t * t)))
    return pts


def side_x(y, z, inset=0.0):
    pts = section_half(y, inset)
    best = None
    for (x0, z0), (x1, z1) in zip(pts, pts[1:]):
        if (z0 - z) * (z1 - z) <= 0 and z0 != z1:
            x = x0 + (x1 - x0) * (z - z0) / (z1 - z0)
            if best is None or x > best:
                best = x
    if best is None:
        best = max(p[0] for p in pts)
    return best


def top_z(y, x, inset=0.0):
    pts = section_half(y, inset)
    x = abs(x)
    for i in range(len(pts) - 1, 0, -1):
        (x0, z0), (x1, z1) = pts[i], pts[i - 1]
        if (x0 - x) * (x1 - x) <= 0 and x0 != x1:
            return z0 + (z1 - z0) * (x - x0) / (x1 - x0)
    return pts[-1][1]


E = 0.003


def top_P(x, y, off=0.0, inset=0.0):
    z = top_z(y, x, inset)
    zx = (top_z(y, x + E, inset) - top_z(y, x - E, inset)) / (2 * E)
    zy = (top_z(y + E, x, inset) - top_z(y - E, x, inset)) / (2 * E)
    n = Vector((-zx, -zy, 1)).normalized()
    return Vector((x, y, z)) + n * off


def side_n(y, z, sgn=1):
    xy = (side_x(y + E, z) - side_x(y - E, z)) / (2 * E)
    xz = (side_x(y, z + E) - side_x(y, z - E)) / (2 * E)
    n = Vector((1, -xy, -xz)).normalized()
    return Vector((sgn * n.x, n.y, n.z))


def side_P(y, z, sgn=1, off=0.0):
    x = side_x(y, z)
    return Vector((sgn * x, y, z)) + side_n(y, z, sgn) * off


def y_front(z):  # side-window front edge (parallel to the A-pillar)
    return -2.33 + (z - 1.08) / WS_SLOPE + 0.11


# ------------------------------------------------------------------ body shell
ys = [-2.40, -2.36, -2.33, -2.27, -2.20, -2.12, -2.04, -1.96, -1.88, -1.80, -1.76, -1.72, -1.66, -1.58, -1.45,
      -1.30, -1.10, -0.85, -0.55, -0.25, 0.05, 0.35, 0.65, 0.95, 1.25, 1.55, 1.85, 2.10, 2.25, 2.37]
sections = []
for phi in (90, 60, 30):
    r = 0.07
    sections.append((YF + r - r * math.sin(math.radians(phi)), r * (1 - math.cos(math.radians(phi)))))
sections += [(y, 0.0) for y in ys]
for phi in (30, 60, 90):
    r = 0.06
    sections.append((YR - r + r * math.sin(math.radians(phi)), r * (1 - math.cos(math.radians(phi)))))

rings = []
for y, ins in sections:
    h = section_half(y, ins)
    full = h + [(-x, z) for x, z in reversed(h[1:-1])]
    rings.append([(x, y, z) for x, z in full])
shell = emit("Body", Part().add(L.loft(rings)), "Paint 1", smooth=False)


def apply_mods(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    old = ob.data
    ob.modifiers.clear()
    ob.data = me
    bpy.data.meshes.remove(old)


sol = shell.modifiers.new("solid", "SOLIDIFY")
sol.thickness = 0.025
sol.offset = -1.0
sol.use_even_offset = True
apply_mods(shell)

# window / arch cutters
cut_coll = bpy.data.collections.new("Cutters")
bpy.context.scene.collection.children.link(cut_coll)
cut_part = Part()
WS_HOLE = L.rrect(0.0, -2.0375, 0.85, 0.2475, 0.07, 4)  # (x, y)
cut_part.add(L.prism(WS_HOLE, lambda x, y: top_P(x, y, 0.10), lambda x, y: top_P(x, y, -0.10)))
SW_BASE = [(-1.08, 1.22), (y_front(1.22), 1.22), (y_front(1.84), 1.84), (-1.08, 1.84)]
SW_HOLE = L.fillet(SW_BASE, 0.045, 4)  # (y, z)
for s in (1, -1):
    cut_part.add(L.prism(SW_HOLE, lambda y, z, s=s: side_P(y, z, s, 0.10), lambda y, z, s=s: side_P(y, z, s, -0.10)))
RW_HOLES = [L.rrect(s * 0.415, 1.66, 0.345, 0.26, 0.05, 4) for s in (1, -1)]  # (x, z)
for h in RW_HOLES:
    cut_part.add(L.prism(h, lambda x, z: Vector((x, YR + 0.1, z)), lambda x, z: Vector((x, YR - 0.1, z))))
ARCH_R = 0.445
for yc in (-1.9, 1.9):
    for s in (1, -1):
        cut_part.add(cyl((s * 0.56, yc, 0.38), (s * 1.3, yc, 0.38), ARCH_R, 48))
L.COLL = cut_coll
cutter = emit("Cutter", cut_part, "Trim Black", smooth=False)
L.COLL = COLL
bo = shell.modifiers.new("cut", "BOOLEAN")
bo.operation = "DIFFERENCE"
bo.solver = "EXACT"
bo.object = cutter
apply_mods(shell)
bpy.data.objects.remove(cutter)
shell.data.shade_smooth()
shell.data.set_sharp_from_angle(angle=math.radians(40))
wn = shell.modifiers.new("wn", "WEIGHTED_NORMAL")
wn.keep_sharp = True

# ------------------------------------------------------------------ glazing
glass, frit = Part(), Part()


def glaze(outline, mapf, outward, r_in=0.03):
    big = L.offset_poly(outline, 0.012)
    glass.add(orient_to(L.disc_rings(big, lambda u, v: mapf(u, v, -0.007)), outward))
    inner = L.offset_poly(outline, -r_in)
    a = [mapf(u, v, -0.0058) for u, v in L.offset_poly(outline, 0.004)]
    b = [mapf(u, v, -0.0058) for u, v in inner]
    frit.add(orient_to(L.bridge(a, b), outward))


glaze(WS_HOLE, lambda x, y, o: top_P(x, y, o), (0, -0.83, 0.56), 0.04)
for s in (1, -1):
    glaze(SW_HOLE, lambda y, z, o, s=s: side_P(y, z, s, o), (s, 0, 0))
for h in RW_HOLES:
    glaze(h, lambda x, z, o: Vector((x, YR + o, z)), (0, 1, 0))
# mirror sails (black triangles in the front corner of the door glass)
for s in (1, -1):
    tri = [(y_front(1.22) - 0.01, 1.212), (-1.93, 1.212), (y_front(1.42) - 0.005, 1.42)]
    frit.add(orient_to(L.disc_rings(L.fillet(tri, 0.01, 2), lambda y, z, s=s: side_P(y, z, s, 0.002), (1.0,)),
                       (s, 0, 0)))

# ------------------------------------------------------------------ panel gaps
gaps = Part()
GW = 0.007


def side_gap(path, s):
    pts = [side_P(y, z, s, 0.0015) for y, z in path]
    ns = [side_n(y, z, s) for y, z in path]
    gaps.add(L.ribbon(pts, ns, GW))


def line(a, b, n):
    return [(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(n + 1)]


r_door = 0.475
th0 = math.atan2(0.06, math.sqrt(r_door ** 2 - 0.06 ** 2))
th1 = math.atan2(math.sqrt(r_door ** 2 - 0.28 ** 2), -0.28)
arc = [(-1.9 + r_door * math.cos(th0 + (th1 - th0) * i / 20), 0.38 + r_door * math.sin(th0 + (th1 - th0) * i / 20))
       for i in range(21)]
zv = arc[-1][1]
front_door = arc + line((-2.18, zv), (-2.18, 1.19), 6)[1:] + line((-2.18, 1.19), (y_front(1.90) - 0.035, 1.90), 10)[1:] \
    + line((y_front(1.90) - 0.035, 1.90), (-1.03, 1.90), 12)[1:] + line((-1.03, 1.90), (-1.03, 0.47), 10)[1:]
for s in (1, -1):
    side_gap(front_door, s)
# sliding door (left / kerb side)
side_gap(line((-0.90, 0.47), (-0.90, 1.90), 10) + line((-0.90, 1.90), (0.42, 1.90), 10)[1:]
         + line((0.42, 1.90), (0.42, 0.47), 10)[1:], 1)
# fuel flap (right side)
side_gap(L.fillet([(1.115, 0.915), (1.285, 0.915), (1.285, 1.045), (1.115, 1.045)], 0.02, 3) + [(1.115, 0.94)], -1)
# rear doors
for path in ([(0.80, 0.62), (0.80, 2.00), (-0.80, 2.00), (-0.80, 0.62)], [(0.0, 0.62), (0.0, 2.0)]):
    pts = [Vector((x, YR + 0.0015, z)) for x, z in path]
    gaps.add(L.ribbon(pts, [(0, 1, 0)] * len(pts), GW))

# ------------------------------------------------------------------ exterior trim
trim, gloss, chrome, rubber, paint = Part(), Part(), Part(), Part(), Part()
head, brake, signal, clear, refl, plate, metal = Part(), Part(), Part(), Part(), Part(), Part(), Part()

# cowl panel at the windscreen base
cowl = [[top_P(x, y, 0.003) for x in [i / 8 * 1.76 - 0.88 for i in range(9)]] for y in (-2.375, -2.33, -2.295)]
v = [tuple(p) for r in cowl for p in r]
f = [(j * 9 + i, j * 9 + i + 1, (j + 1) * 9 + i + 1, (j + 1) * 9 + i) for j in range(2) for i in range(8)]
trim.add(orient_to((v, f), (0, -0.5, 0.8)))

# wheel arch flares + liners
for yc in (-1.9, 1.9):
    for s in (1, -1):
        a0 = math.asin((0.44 - 0.38) / 0.475)
        n = 26
        ring = []
        for i in range(n + 1):
            th = (math.pi - a0) - (math.pi - 2 * a0) * i / n
            e = Vector((0, math.cos(th), math.sin(th)))
            y, z = yc + 0.475 * e.y, 0.38 + 0.475 * e.z
            x = side_x(y, z)
            c = Vector((s * x, yc, 0.38))
            pin, pout = c + e * 0.44, c + e * 0.515
            ring.append([pin + Vector((s * 0.022, 0, 0)), pout + Vector((s * 0.022, 0, 0)),
                         pout - Vector((s * 0.012, 0, 0)), pin - Vector((s * 0.012, 0, 0))])
        trim.add(L.loft(ring))
        # liner (inside the cut) and its inner wall
        lr = 0.442
        a1 = math.asin(0.02 / lr)
        prof = [(lr, s * 0.56), (lr, s * 0.975)]
        trim.add(L.lathe(prof, 28, -a1, math.pi + a1, closed=False), T(0, yc, 0.38))
        wall = [(s * 0.56, yc + lr * math.cos(-a1 + (math.pi + 2 * a1) * i / 28), 0.38 + lr * math.sin(-a1 + (math.pi + 2 * a1) * i / 28)) for i in range(29)]
        trim.add((wall, [tuple(range(29))]))
        # mud flap
        yf = yc + (0.455 if yc > 0 else 0.455)
        trim.add(box2((min(s * 0.74, s * 0.975), yf, 0.12 if yc > 0 else 0.16), (max(s * 0.74, s * 0.975), yf + 0.01, 0.43)))

# side rubbing strips and door steps
for s in (1, -1):
    path = [side_P(y, 0.64, s, 0.004) for y in [-1.40 + i * 0.28 for i in range(11)]]
    trim.add(L.sweep(path, L.rect_prof(0.026, 0.075, s * 0.011, 0), ups=[(s, 0, 0)] * 11))
    trim.add(box2((min(s * 0.86, s * 0.995), -1.40, 0.35), (max(s * 0.86, s * 0.995), -1.06, 0.39)))
# sliding door rail cover (left)
path = [side_P(y, 1.235, 1, 0.003) for y in [0.42 + i * 0.235 for i in range(9)]]
gloss.add(L.sweep(path, L.rect_prof(0.016, 0.03, 0.007, 0), ups=[(1, 0, 0)] * 9))

# front bumper: loft along x of a profile, swept back at the corners
def bumper(face_y, dirn, prof, half=0.985, back=0.07):
    rr = []
    for i in range(17):
        x = -half + 2 * half * i / 16
        yy = face_y - dirn * back * (abs(x) / half) ** 3
        rr.append([(x, yy + dirn * dy, z) for dy, z in prof])
    v, f = L.loft(rr)
    return v, f


trim.add(bumper(-2.53, -1, [(0, 0.36), (0, 0.55), (-0.012, 0.60), (-0.045, 0.625), (-0.12, 0.625), (-0.12, 0.27),
                            (-0.05, 0.27), (-0.012, 0.29)]))
# lower intake + slats, skid plate
rubber.add(orient_to(box2((-0.40, -2.535, 0.30), (0.40, -2.531, 0.405)), (0, -1, 0)))
for z in (0.325, 0.355, 0.385):
    trim.add(box2((-0.40, -2.545, z - 0.006), (0.40, -2.53, z + 0.006)))
metal.add(box2((-0.34, -2.545, 0.268), (0.34, -2.50, 0.29)))
# fog lamps
for s in (1, -1):
    x = s * 0.70
    yy = -2.53 + 0.07 * (0.70 / 0.985) ** 3
    chrome.add(cyl((x, yy + 0.002, 0.43), (x, yy - 0.006, 0.43), 0.045, 16))
    head.add(cyl((x, yy - 0.005, 0.43), (x, yy - 0.010, 0.43), 0.034, 16))
# rear bumper with step
trim.add(bumper(2.50, 1, [(0, 0.40), (0, 0.585), (-0.01, 0.605), (-0.04, 0.612), (-0.10, 0.612), (-0.10, 0.38),
                           (-0.03, 0.38), (-0.008, 0.39)], back=0.05))
for i in range(5):
    rubber.add(box2((-0.55, 2.42 + i * 0.016, 0.612), (0.55, 2.428 + i * 0.016, 0.618)))
for s in (1, -1):  # rear reflectors in the bumper corners
    refl.add(box2((min(s * 0.78, s * 0.93), 2.497, 0.46), (max(s * 0.78, s * 0.93), 2.505, 0.50)))

# grille + emblem
gr = L.rrect(0, 0.75, 0.42, 0.12, 0.04, 3)
gri = L.offset_poly(gr, -0.022)
gloss.add(orient_to(L.bridge([(x, YF - 0.012, z) for x, z in gr], [(x, YF - 0.012, z) for x, z in gri]), (0, -1, 0)))
gloss.add(L.sweep([(x, YF, z) for x, z in gr], L.rect_prof(0.012, 0.02), ups=[(0, -1, 0)] * len(gr), closed=True))
rubber.add(orient_to(L.disc_rings(gri, lambda x, z: (x, YF - 0.003, z), (1.0,)), (0, -1, 0)))
for z in (0.68, 0.73, 0.82):
    gloss.add(rbox((0, YF - 0.012, z), (0.80, 0.014, 0.022), 0.006, 1))
chrome.add(rbox((0, YF - 0.016, 0.775), (0.80, 0.008, 0.012), 0.003, 1))
chrome.add(cyl((0, YF - 0.012, 0.775), (0, YF - 0.026, 0.775), 0.058, 24))
gloss.add(cyl((0, YF - 0.026, 0.775), (0, YF - 0.028, 0.775), 0.048, 24))
for s in (1, -1):  # generic chevron emblem
    chrome.add(L.sweep([(0, YF - 0.03, 0.745), (s * 0.03, YF - 0.03, 0.79)], L.rect_prof(0.006, 0.01), ups=[(0, -1, 0)] * 2))

# headlights (cab-forward corner units)
for s in (1, -1):
    outline = [(s * 0.47, 0.745), (s * 0.86, 0.725), (s * 0.88, 0.80), (s * 0.87, 0.925), (s * 0.50, 0.905)]
    gloss.add(L.prism(outline, lambda x, z: Vector((x, YF - 0.014, z)), lambda x, z: Vector((x, YF + 0.05, z))))
    chrome.add(L.sweep([(x, YF - 0.014, z) for x, z in outline], L.rect_prof(0.008, 0.006), ups=[(0, -1, 0)] * 5, closed=True))
    for x, rr in ((0.58, 0.05), (0.72, 0.05)):
        c0 = Vector((s * x, YF - 0.014, 0.815))
        chrome.add(cyl(c0, c0 + Vector((0, -0.016, 0)), rr * 0.55, 20, r1=rr, caps=False))
        head.add(cyl(c0 + Vector((0, -0.002, 0)), c0 + Vector((0, -0.012, 0)), rr * 0.45, 16))
    head.add(L.sweep([(s * 0.48, YF - 0.018, 0.889), (s * 0.85, YF - 0.018, 0.905), (s * 0.865, YF - 0.018, 0.85)],
                     L.rect_prof(0.012, 0.008), ups=[(0, -1, 0)] * 3))
    signal.add(rbox((s * 0.835, YF - 0.016, 0.77), (0.06, 0.01, 0.06), 0.008, 1))

# tail lamps on the rear pillars, high stop lamp
for s in (1, -1):
    x0, x1 = sorted((s * 0.83, s * 0.925))
    gloss.add(box2((x0, YR - 0.04, 0.61), (x1, YR + 0.016, 1.33)))
    for (z0, z1, part) in ((1.06, 1.31, brake), (0.93, 1.04, signal), (0.79, 0.91, clear), (0.635, 0.77, brake)):
        chrome.add(box2((x0 + 0.006, YR + 0.016, z0), (x1 - 0.006, YR + 0.019, z1)))
        part.add(rbox(((x0 + x1) / 2, YR + 0.022, (z0 + z1) / 2), (x1 - x0 - 0.026, 0.008, z1 - z0 - 0.02), 0.006, 1))
    for y in (-1.15, 0.95):  # side marker lamps
        p = side_P(y, 0.56, s, 0.004)
        signal.add(rbox(p, (0.012, 0.07, 0.025), 0.004, 1))
gloss.add(box2((-0.17, YR - 0.02, 2.015), (0.17, YR + 0.012, 2.055)))
brake.add(box2((-0.15, YR + 0.012, 2.022), (0.15, YR + 0.016, 2.048)))
clear.add(box2((-0.05, 2.49, 0.565), (0.05, 2.505, 0.58)))  # plate lamp

# mirrors
for s in (1, -1):
    base = side_P(-2.03, 1.30, s, 0.0)
    head_c = Vector((s * 1.17, -2.02, 1.42))
    trim.add(cyl(base, Vector((s * 1.12, -2.02, 1.34)), 0.014, 8))
    trim.add(cyl(base + Vector((0, 0, 0.1)), Vector((s * 1.12, -2.02, 1.52)), 0.012, 8))
    trim.add(rbox(head_c, (0.20, 0.07, 0.32), 0.025, 2))
    chrome.add(rbox(head_c + Vector((0, 0.036, 0.055)), (0.17, 0.004, 0.19), 0.01, 1))
    chrome.add(rbox(head_c + Vector((0, 0.036, -0.10)), (0.17, 0.004, 0.08), 0.01, 1))
    signal.add(rbox(head_c + Vector((s * 0.06, -0.036, 0.11)), (0.06, 0.006, 0.02), 0.004, 1))
    trim.add(rbox(base + Vector((s * 0.01, 0.01, 0.05)), (0.03, 0.09, 0.16), 0.01, 1))

# door handles
for s, y in ((1, -1.18), (-1, -1.18), (1, -0.78)):
    p = side_P(y, 1.06, s, 0.0)
    gloss.add(rbox(p + Vector((s * 0.002, 0, 0)), (0.008, 0.18, 0.06), 0.004, 1))
    trim.add(rbox(p + Vector((s * 0.016, 0, 0)), (0.022, 0.15, 0.034), 0.008, 2))
gloss.add(box2((-0.30, YR, 1.08), (-0.10, YR + 0.006, 1.15)))
trim.add(rbox((-0.20, YR + 0.018, 1.115), (0.16, 0.022, 0.032), 0.008, 2))
chrome.add(cyl((-0.08, YR + 0.004, 1.115), (-0.08, YR + 0.012, 1.115), 0.009, 10))
# rear door hinges, emblem, badge
for s in (1, -1):
    for z in (0.85, 1.78):
        trim.add(rbox((s * 0.81, YR + 0.012, z), (0.05, 0.026, 0.10), 0.008, 1))
chrome.add(cyl((0.3, YR, 1.32), (0.3, YR + 0.012, 1.32), 0.05, 24))
gloss.add(cyl((0.3, YR + 0.012, 1.32), (0.3, YR + 0.014, 1.32), 0.04, 24))
for i, w in enumerate((0.05, 0.03, 0.05, 0.04, 0.06)):
    chrome.add(box2((-0.62 + i * 0.07, YR, 1.30), (-0.62 + i * 0.07 + w, YR + 0.006, 1.325)))
# fuel flap panel
paint.add(rbox(side_P(1.20, 0.98, -1, 0.002), (0.004, 0.16, 0.12), 0.002, 1))
# roof ribs and antenna
for i in range(7):
    y = -0.75 + i * 0.45
    path = [top_P(x, y, 0.004) for x in [-0.80 + j * 0.16 for j in range(11)]]
    paint.add(L.sweep(path, L.rect_prof(0.05, 0.01), ups=[(0, 0, 1)] * 11))
ant = top_P(0, -1.30, 0.0)
trim.add(([(-0.03, -0.08, 0), (0.03, -0.08, 0), (0.03, 0.08, 0), (-0.03, 0.08, 0), (-0.008, 0.0, 0.065), (0.008, 0.0, 0.065),
           (0.008, 0.07, 0.065), (-0.008, 0.07, 0.065)], [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]),
         T(*ant))
# wipers
for x0, x1 in ((-0.66, 0.06), (0.10, 0.78)):
    path = [top_P(x0 + (x1 - x0) * i / 8, -2.27 + 0.025 * i / 8, 0.014) for i in range(9)]
    trim.add(L.sweep(path, L.rect_prof(0.012, 0.008), ups=[(0, -0.83, 0.56)] * 9))
    path2 = [top_P(x0 + 0.04 + (x1 - x0 - 0.02) * i / 8, -2.262 + 0.025 * i / 8, 0.006) for i in range(9)]
    trim.add(L.sweep(path2, L.rect_prof(0.016, 0.006), ups=[(0, -0.83, 0.56)] * 9))
    trim.add(cyl(top_P(x0, -2.27, 0.0), top_P(x0, -2.27, 0.03), 0.015, 10))

# number plates (Indian commercial: yellow, black characters)
SEG = {"0": "abcdef", "1": "bc", "2": "abdeg", "3": "abcdg", "4": "bcfg", "7": "abc", "9": "abcdfg",
       "A": "abcefg", "G": "acdef", "J": "bcde", "R": "abefgh"}


def plate_at(cx, y, cz, d):
    plate.add(orient_to(box2((cx - 0.25, y - 0.004, cz - 0.06), (cx + 0.25, y + 0.004, cz + 0.06)), (0, d, 0)))
    gloss.add(box2((cx - 0.255, y - d * 0.006, cz - 0.065), (cx + 0.255, y - d * 0.002, cz + 0.065)))
    text = "RJ40GA2731"
    cw, ch, t = 0.027, 0.072, 0.007
    x = cx - 0.205
    txt = Part()
    for i, c in enumerate(text):
        if i in (2, 4, 6):
            x += 0.016
        segs = {"a": (0, 1, 1, 1), "b": (1, 0.5, 1, 1), "c": (1, 0, 1, 0.5), "d": (0, 0, 1, 0), "e": (0, 0, 0, 0.5),
                "f": (0, 0.5, 0, 1), "g": (0, 0.5, 1, 0.5), "h": (0.4, 0.5, 1, 0)}
        for s_ in SEG[c]:
            ax, ay, bx, by = segs[s_]
            p0 = Vector((x + ax * cw, y + d * 0.0045, cz - ch / 2 + ay * ch))
            p1 = Vector((x + bx * cw, y + d * 0.0045, cz - ch / 2 + by * ch))
            mid, dv = (p0 + p1) / 2, p1 - p0
            sx = abs(dv.x) + t
            sz = abs(dv.z) + t
            if s_ == "h":
                txt.add(L.sweep([p0, p1], L.rect_prof(t, 0.002), ups=[(0, d, 0)] * 2))
            else:
                txt.add(box(mid, (sx, 0.002, sz)))
        x += cw + 0.011
    gloss.add(L.mirror_x((txt.v, txt.f)) if d > 0 else (txt.v, txt.f))


plate_at(0, -2.536, 0.495, -1)
plate_at(0, 2.506, 0.495, 1)

# underbody: tray, chassis rails, axle, springs, tank, exhaust
trim.add(box2((-0.96, -1.44, 0.405), (0.96, 1.44, 0.418)))
trim.add(box2((-0.55, -2.45, 0.405), (0.55, -1.44, 0.418)))
trim.add(box2((-0.55, 1.44, 0.405), (0.55, 2.42, 0.418)))
for s in (1, -1):
    metal.add(box2((s * 0.46 - 0.04, -2.25, 0.31), (s * 0.46 + 0.04, 2.35, 0.405)))
    for k in range(3):
        pts = [(s * 0.62, 1.35 + 1.05 * i / 8, 0.30 - k * 0.014 + 0.05 * (((i / 8) - 0.5) * 2) ** 2) for i in range(9)]
        metal.add(L.sweep(pts, L.rect_prof(0.06, 0.012), ups=[(0, 0, 1)] * 9))
    metal.add(cyl((s * 0.30, -1.9, 0.30), (s * 0.70, -1.9, 0.34), 0.025, 8))
metal.add(cyl((-0.80, 1.9, 0.38), (0.80, 1.9, 0.38), 0.045, 12))
metal.add(L.lathe([(0.0, -0.08), (0.11, -0.06), (0.12, 0.0), (0.11, 0.06), (0.0, 0.08)], 14), T(0, 1.9, 0.38) @ RZ(90))
trim.add(rbox((-0.58, 0.60, 0.31), (0.48, 0.70, 0.18), 0.03, 2))
metal.add(L.sweep([(0.28, -1.6, 0.33), (0.30, 0.3, 0.30), (0.32, 1.25, 0.30), (0.50, 2.1, 0.32), (0.55, 2.38, 0.31)],
                  L.circ_prof(0.025, 8), ups=[(0, 0, 1)] * 5))
metal.add(rbox((0.30, 0.75, 0.29), (0.30, 0.65, 0.13), 0.04, 2))
chrome.add(cyl((0.55, 2.38, 0.31), (0.56, 2.47, 0.30), 0.034, 12, caps=False))
rubber.add(cyl((0.555, 2.46, 0.30), (0.555, 2.465, 0.30), 0.028, 12))
metal.add(box2((-0.6, -1.62, 0.30), (0.6, -1.50, 0.40)))

# ------------------------------------------------------------------ interior
dash, igrey, seatp, liner, white, cargo, card, tape = Part(), Part(), Part(), Part(), Part(), Part(), Part(), Part()
EYE = Vector((-0.42, -1.42, 1.55))

# floors, wheel tubs, plinth, toe board
rubber.add(box2((-0.555, -2.28, 0.47), (0.555, -0.93, 0.50)))
for s in (1, -1):
    rubber.add(box2((min(s * 0.555, s * 0.955), -1.445, 0.47), (max(s * 0.555, s * 0.955), -0.93, 0.50)))
    for yc in (-1.9, 1.9):  # wheel humps inside the cab / cargo bay (sit over the arch liners)
        tr = 0.47
        ta = math.asin((0.50 - 0.38) / tr)
        igrey.add(L.lathe([(tr, s * 0.545), (tr, s * 0.958)], 24, ta, math.pi - ta, closed=False), T(0, yc, 0.38))
        igrey.add(([(s * 0.545, yc + tr * math.cos(ta + (math.pi - 2 * ta) * i / 24),
                     0.38 + tr * math.sin(ta + (math.pi - 2 * ta) * i / 24)) for i in range(25)], [tuple(range(25))]))
    cargo.add(box2((min(s * 0.555, s * 0.955), -0.93, 0.50), (max(s * 0.555, s * 0.955), 1.445, 0.58)))
    cargo.add(box2((min(s * 0.555, s * 0.955), 2.355, 0.50), (max(s * 0.555, s * 0.955), 2.40, 0.58)))
cargo.add(box2((-0.555, -0.93, 0.50), (0.555, 2.40, 0.58)))
igrey.add(rbox((0, -1.61, 0.62), (1.16, 0.62, 0.24), 0.03, 2))
rubber.add(([(-0.555, -2.28, 0.50), (0.555, -2.28, 0.50), (0.555, -2.40, 0.82), (-0.555, -2.40, 0.82)], [(0, 1, 2, 3)]))

# dashboard
dprof = [(-2.27, 1.12), (-2.00, 1.19), (-1.96, 1.185), (-1.935, 1.16), (-1.935, 1.10), (-1.97, 0.98), (-2.05, 0.86),
         (-2.12, 0.80), (-2.30, 0.78), (-2.40, 0.86), (-2.34, 1.04)]
dash.add(L.loft([[(x, y, z) for y, z in dprof] for x in (-0.94, -0.5, 0.0, 0.5, 0.94)]))
# binnacle hood + cluster
dash.add(rbox((-0.42, -1.975, 1.262), (0.46, 0.17, 0.03), 0.012, 2))
for x in (-0.64, -0.20):
    dash.add(rbox((x, -1.97, 1.22), (0.025, 0.15, 0.09), 0.008, 1))
gloss.add(box2((-0.63, -1.96, 1.14), (-0.21, -1.95, 1.25)))
for cx in (-0.535, -0.305):
    c = Vector((cx, -1.948, 1.195))
    chrome.add(orient_to(L.bridge([c + Vector((0.048 * math.cos(a), 0, 0.048 * math.sin(a))) for a in [k * math.pi / 12 for k in range(24)]],
                                  [c + Vector((0.042 * math.cos(a), 0, 0.042 * math.sin(a))) for a in [k * math.pi / 12 for k in range(24)]]), (0, 1, 0)))
    for k in range(11):
        a = math.radians(225 - k * 27)
        p = c + Vector((0.036 * math.cos(a), 0.0005, 0.036 * math.sin(a)))
        white.add(L.sweep([p, p + Vector((0.006 * math.cos(a), 0, 0.006 * math.sin(a)))], L.rect_prof(0.003, 0.001),
                          ups=[(0, 1, 0)] * 2))
    a = math.radians(160)
    refl.add(L.sweep([c + Vector((0, 0.001, 0)), c + Vector((0.032 * math.cos(a), 0.001, 0.032 * math.sin(a)))],
                     L.rect_prof(0.003, 0.001), ups=[(0, 1, 0)] * 2))
white.add(box2((-0.46, -1.9485, 1.17), (-0.38, -1.947, 1.225)))
# centre stack, screen, vents, knobs
dash.add(rbox((0, -2.01, 0.97), (0.34, 0.17, 0.38), 0.02, 2))
gloss.add(box2((-0.13, -1.93, 1.04), (0.13, -1.92, 1.14)))
for vx in (-0.08, 0.08, -0.84, 0.84):
    vz = 1.01 if abs(vx) < 0.5 else 1.10
    vy = -1.925 if abs(vx) < 0.5 else -1.938
    gloss.add(rbox((vx, vy, vz), (0.10, 0.01, 0.045), 0.006, 1))
    for k in range(3):
        dash.add(box((vx, vy - 0.006, vz - 0.014 + k * 0.014), (0.09, 0.004, 0.005)))
for kx in (-0.08, 0.0, 0.08):
    chrome.add(cyl((kx, -1.925, 0.93), (kx, -1.905, 0.93), 0.02, 14))
    dash.add(cyl((kx, -1.905, 0.93), (kx, -1.90, 0.93), 0.017, 14))
# glovebox lid
dash.add(L.sweep([(0.30, -1.955, 1.03), (0.82, -1.955, 1.03)], L.rect_prof(0.12, 0.012), ups=[(0, 0.95, 0.3)] * 2))
chrome.add(box2((0.52, -1.95, 1.06), (0.60, -1.94, 1.07)))
# gear lever (on the stack) and console with handbrake
rubber.add(cyl((0, -1.925, 0.85), (0, -1.88, 0.88), 0.045, 12, r1=0.02))
chrome.add(cyl((0, -1.89, 0.875), (0, -1.80, 0.99), 0.008, 8))
dash.add(rbox((0, -1.795, 1.0), (0.045, 0.05, 0.05), 0.02, 2))
dash.add(rbox((0, -1.62, 0.80), (0.28, 0.56, 0.12), 0.03, 2))
for cy in (-1.82, -1.73):
    rubber.add(cyl((0, cy, 0.861), (0, cy, 0.858), 0.035, 14))
dash.add(cyl((0.0, -1.60, 0.86), (0.0, -1.42, 0.93), 0.02, 8))
dash.add(rbox((0.0, -1.43, 0.93), (0.04, 0.10, 0.04), 0.015, 2))
chrome.add(cyl((0.0, -1.38, 0.95), (0.0, -1.37, 0.952), 0.009, 8))

# steering column + wheel
BETA = math.radians(38)
C = Vector((0, math.cos(BETA), math.sin(BETA)))  # column direction toward the driver
U = Vector((0, -math.sin(BETA), math.cos(BETA)))  # "up" in the wheel plane
HUB = Vector((-0.42, -1.80, 1.05))
dash.add(cyl(HUB - C * 0.42, HUB - C * 0.07, 0.055, 8, r1=0.045))
for s in (1, -1):
    dash.add(cyl(HUB - C * 0.12 + Vector((s * 0.04, 0, 0)), HUB - C * 0.12 + Vector((s * 0.15, 0, -0.01)), 0.007, 6))
sw = L.empty("SteeringWheel", HUB)
L.empty("SteeringAxis", C * 0.1, parent=sw)
X = Vector((1, 0, 0))
rim = []
for k in range(28):
    a = 2 * math.pi * k / 28
    rim.append(X * (0.19 * math.cos(a)) + U * (0.19 * math.sin(a)))
swp, swd, swc = Part(), Part(), Part()
swp.add(L.sweep(rim, L.circ_prof(0.017, 8), ups=[C] * 28, closed=True))
for a in (0, 180, 270):
    d = X * math.cos(math.radians(a)) + U * math.sin(math.radians(a))
    swd.add(L.sweep([d * 0.05 - C * 0.03, d * 0.18 - C * 0.005], L.rect_prof(0.045, 0.016), ups=[C] * 2))
swd.add(L.lathe([(0.0, 0.0), (0.06, 0.0), (0.065, -0.02), (0.06, -0.05)], 18), L.align_z((0, 0, 0), tuple(C)) @ L.RY(-90))
swc.add(L.cyl(C * 0.001, C * 0.003, 0.018, 12))
emit("SteerRim", swp, "Dash Plastic", parent=sw)
emit("SteerSpokes", swd, "Dash Plastic", parent=sw)
emit("SteerBadge", swc, "Chrome", parent=sw)
# pedals
for x, w, top in ((-0.52, 0.065, 0.80), (-0.36, 0.10, 0.80), (-0.20, 0.08, 0.80)):
    rubber.add(rbox((x, -2.17, 0.64), (w, 0.02, 0.09), 0.006, 1), T(x, -2.17, 0.64) @ RX(-30) @ T(-x, 2.17, -0.64))
    metal.add(cyl((x, -2.165, 0.67), (x, -2.24, top), 0.009, 6))

# seats
def seat(xc):
    seatp.add(rbox((xc, -1.64, 0.845), (0.46, 0.46, 0.11), 0.035, 2))
    for s in (1, -1):
        seatp.add(rbox((xc + s * 0.195, -1.64, 0.905), (0.075, 0.44, 0.06), 0.025, 2))
    rubber.add(box2((xc - 0.16, -1.86, 0.902), (xc + 0.16, -1.42, 0.904)))
    dash.add(box2((xc - 0.2, -1.84, 0.74), (xc + 0.2, -1.44, 0.79)))
    R = T(xc, -1.42, 0.86) @ RX(-14)
    seatp.add(rbox((0, 0.0, 0.33), (0.46, 0.11, 0.64), 0.035, 2), R)
    for s in (1, -1):
        seatp.add(rbox((s * 0.20, -0.05, 0.30), (0.07, 0.07, 0.56), 0.025, 2), R)
    rubber.add(box2((-0.15, -0.0565, 0.30), (0.15, -0.0555, 0.303)), R)
    for s in (1, -1):
        rubber.add(box2((s * 0.15 - 0.0015, -0.0565, 0.05), (s * 0.15 + 0.0015, -0.0555, 0.60)), R)
    seatp.add(rbox((0, 0.01, 0.75), (0.27, 0.08, 0.17), 0.03, 2), R)
    for s in (1, -1):
        chrome.add(cyl((s * 0.08, 0.01, 0.63), (s * 0.08, 0.01, 0.68), 0.006, 6), R)
    # seat belt hanging on the B-pillar + buckle
    sg = 1 if xc > 0 else -1
    rubber.add(L.sweep([(sg * 0.905, -1.06, 1.80), (sg * 0.90, -1.10, 1.30), (sg * 0.885, -1.20, 0.80)],
                       L.rect_prof(0.004, 0.048), ups=[(0, 1, 0)] * 3))
    dash.add(rbox((sg * 0.91, -1.06, 1.80), (0.02, 0.05, 0.08), 0.008, 1))
    dash.add(rbox((xc - sg * 0.26, -1.45, 0.89), (0.03, 0.04, 0.09), 0.01, 1))
    refl.add(box2((xc - sg * 0.26 - 0.008, -1.47, 0.93), (xc - sg * 0.26 + 0.008, -1.455, 0.935)))


seat(-0.42)
seat(0.42)

# door cards, B-pillars, A-pillar trims
for s in (1, -1):
    def cardx(y, z):
        return s * (side_x(y, z) - 0.025 - 0.02)
    igrey.add(box(((cardx(-1.6, 1.0) - s * 0.015), -1.60, 1.045), (0.03, 1.08, 0.33)))
    igrey.add(box((cardx(-1.25, 0.7) - s * 0.015, -1.25, 0.70), (0.03, 0.38, 0.36)))
    dash.add(box((cardx(-1.6, 1.0) - s * 0.03, -1.58, 1.215), (0.05, 1.10, 0.02)))
    dash.add(rbox((cardx(-1.6, 1.0) - s * 0.05, -1.55, 1.0), (0.07, 0.60, 0.05), 0.02, 2))
    chrome.add(rbox((cardx(-1.6, 1.0) - s * 0.032, -1.98, 1.09), (0.012, 0.09, 0.025), 0.006, 1))
    rubber.add(cyl((cardx(-1.25, 0.7) - s * 0.03, -1.25, 0.68), (cardx(-1.25, 0.7) - s * 0.034, -1.25, 0.68), 0.07, 16))
    dash.add(rbox((cardx(-1.25, 0.7) - s * 0.04, -1.25, 0.56), (0.05, 0.34, 0.08), 0.01, 1))
    igrey.add(box((s * (side_x(-0.97, 1.3) - 0.045), -0.97, 1.22), (0.04, 0.13, 1.36)))
    pa = []
    ups = []
    for i in range(7):
        y = -2.30 + 0.50 * i / 6
        h = section_half(y, 0.045)
        p = h[17]
        pa.append((s * p[0], y, p[1]))
        q = h[16]
        ups.append(Vector((s * (p[0] - q[0]), 0, p[1] - q[1])).cross(Vector((0, 1, 0))) * -s)
    igrey.add(L.sweep(pa, L.rect_prof(0.10, 0.02), ups=ups))
# headliner, sun visors, interior mirror
hl = []
for y in [-1.80 + i * 0.087 for i in range(11)]:
    h = section_half(y, 0.04)[14:]
    full = [(-x, z) for x, z in reversed(h[1:])] + h
    hl.append([(x, y, z) for x, z in full])
liner.add(L.loft(hl, False, False))
for s in (1, -1):
    liner.add(rbox((s * 0.45, -1.70, 1.92), (0.62, 0.17, 0.025), 0.01, 2))
    chrome.add(cyl((s * 0.14, -1.75, 1.93), (s * 0.76, -1.75, 1.93), 0.006, 6))
dash.add(cyl((0, -1.76, 1.97), (0, -1.73, 1.90), 0.01, 8))
dash.add(rbox((0, -1.73, 1.875), (0.26, 0.035, 0.07), 0.015, 2))
chrome.add(box2((-0.12, -1.712, 1.85), (0.12, -1.71, 1.90)))

# bulkhead with window
YB = -0.93
bh_out = section_half(YB, 0.04)
bh_ring = bh_out + [(-x, z) for x, z in reversed(bh_out[1:-1])]
win = L.rrect(0, 1.57, 0.40, 0.21, 0.06, 4)
cw = (0.0, 1.57)


def ray_hit(poly, c, ang):
    d = Vector((math.cos(ang), math.sin(ang)))
    best = None
    for a, b in zip(poly, poly[1:] + poly[:1]):
        a, b = Vector(a), Vector(b)
        e = b - a
        den = d.x * e.y - d.y * e.x
        if abs(den) < 1e-9:
            continue
        w = a - Vector(c)
        t = (w.x * e.y - w.y * e.x) / den
        u = (w.x * d.y - w.y * d.x) / den
        if t > 0 and -1e-6 <= u <= 1 + 1e-6 and (best is None or t < best):
            best = t
    return Vector(c) + d * best


outer = [ray_hit(bh_ring, cw, math.atan2(p[1] - cw[1], p[0] - cw[0])) for p in win]
for yy in (YB, YB + 0.02):
    igrey.add(L.bridge([(p.x, yy, p.y) for p in outer], [(x, yy, z) for x, z in win]))
igrey.add(L.bridge([(x, YB, z) for x, z in win], [(x, YB + 0.02, z) for x, z in win]))
glass.add(orient_to(L.disc_rings(L.offset_poly(win, 0.01), lambda x, z: (x, YB + 0.01, z), (1.0,)), (0, -1, 0)))

# cargo bay: linings, rails, shelving, parcels, lamps
for s in (1, -1):
    xin = side_x(0.6, 1.0) - 0.025
    xa, xb = sorted((s * (xin - 0.014), s * xin))
    cargo.add(box2((xa, -0.90, 0.58), (xb, 1.40, 1.30)))
    cargo.add(box2((xa, 1.40, 0.87), (xb, 2.38, 1.30)))
    for y in (0.1, 1.1):
        xa, xb = sorted((s * (xin - 0.016), s * (xin - 0.013)))
        rubber.add(box2((xa, y - 0.004, 0.58), (xb, y + 0.004, 1.30)))
    y0 = 0.45 if s > 0 else -0.85
    for z in (0.98, 1.58):
        xr = s * (xin - (0.028 if z < 1.3 else 0.014))
        metal.add(box2((min(xr, xr + s * 0.014), y0, z - 0.02), (max(xr, xr + s * 0.014), 2.30, z + 0.02)))
        rubber.add(box2((min(xr - s * 0.001, xr), y0, z - 0.006), (max(xr - s * 0.001, xr), 2.30, z + 0.006)))
    for y in (-0.5, 0.7, 2.1):
        metal.add(box2((s * 0.50 - 0.04, y - 0.03, 0.58), (s * 0.50 + 0.04, y + 0.03, 0.586)))
        chrome.add(cyl((s * 0.50, y - 0.022, 0.592), (s * 0.50, y + 0.022, 0.592), 0.006, 6))
for s in (1, -1):  # inner rear door linings
    cargo.add(box2((min(s * 0.06, s * 0.78), YR - 0.045, 0.62), (max(s * 0.06, s * 0.78), YR - 0.031, 1.30)))
metal.add(cyl((-0.20, YR - 0.05, 1.10), (-0.05, YR - 0.05, 1.10), 0.01, 6))
metal.add(box2((-0.96, 2.32, 0.58), (0.96, 2.41, 0.59)))
for y in (0.2, 1.6):
    clear.add(rbox((0, y, 2.06), (0.28, 0.10, 0.02), 0.006, 1))
# shelving on the right-hand wall
SX0, SX1 = -0.94, -0.565
for y in (-0.80, -0.07, 0.65, 1.38):
    for x in (SX0 + 0.015, SX1 - 0.015):
        metal.add(box((x, y, 1.25), (0.03, 0.03, 1.34)))
for z in (0.70, 1.10, 1.50, 1.90):
    metal.add(box2((SX0, -0.81, z - 0.008), (SX1, 1.39, z + 0.008)))
    metal.add(box2((SX1 - 0.012, -0.81, z), (SX1, 1.39, z + 0.055)))
import random  # noqa: E402

rng = random.Random(7)


def parcel(c, s, rot=0.0):
    Mx = T(*c) @ RZ(rot)
    card.add(rbox((0, 0, s[2] / 2), s, 0.01, 1), Mx)
    tape.add(box((0, 0, s[2] + 0.001), (0.055, s[1] + 0.004, 0.003)), Mx)
    for d in (1, -1):
        tape.add(box((0, d * (s[1] / 2 + 0.001), s[2] - 0.04), (0.055, 0.003, 0.08)), Mx)
    white.add(box((s[0] / 2 + 0.001, 0.0, s[2] * 0.55), (0.002, 0.10, 0.07)), Mx)


for z, items in ((0.708, [(-0.55, 0.30, 0.34, 0.25), (0.05, 0.32, 0.40, 0.32), (0.90, 0.33, 0.45, 0.22)]),
                 (1.108, [(-0.50, 0.28, 0.30, 0.20), (0.40, 0.30, 0.50, 0.28), (1.05, 0.25, 0.25, 0.18)]),
                 (1.508, [(-0.30, 0.30, 0.60, 0.22), (0.80, 0.26, 0.30, 0.24)])):
    for y, a, b, h in items:
        parcel((-0.75, y, z), (a, b, h), rng.uniform(-6, 6))
parcel((0.30, 1.85, 0.58), (0.55, 0.45, 0.40), 3)
parcel((0.28, 1.83, 0.98), (0.42, 0.38, 0.30), -8)
parcel((-0.25, 2.05, 0.58), (0.45, 0.40, 0.35), 5)
parcel((0.05, 1.30, 0.58), (0.30, 0.30, 0.25), 20)
parcel((0.30, 0.50, 0.58), (0.35, 0.60, 0.12), -4)

# ------------------------------------------------------------------ emit body parts
emit("Glass", glass, "Window Glass", recalc=False, smooth=True, sharp=60)
emit("Frit", frit, "Gloss Black", recalc=False)
emit("PanelGaps", gaps, "Rubber Black", recalc=False)
for name, part, mat in (("Trim", trim, "Trim Black"), ("GlossTrim", gloss, "Gloss Black"), ("Chrome", chrome, "Chrome"),
                        ("Rubber", rubber, "Rubber Black"), ("PaintParts", paint, "Paint 1"), ("Headlights", head, "Headlight"),
                        ("Brakelights", brake, "Brakelight"), ("Signals", signal, "Signallight"), ("ClearLamps", clear, "Lamp Clear"),
                        ("Reflectors", refl, "Reflector Red"), ("Plates", plate, "Plate Yellow"), ("Metal", metal, "Metal Grey"),
                        ("Dash", dash, "Dash Plastic"), ("InteriorGrey", igrey, "Interior Grey"), ("Seats", seatp, "Seat Fabric"),
                        ("Headliner", liner, "Headliner"), ("Markings", white, "Gauge White"), ("CargoPly", cargo, "Cargo Ply"),
                        ("Parcels", card, "Cardboard"), ("Tape", tape, "Parcel Tape")):
    emit(name, part, mat, recalc=name not in ("Plates", "Markings"))

# ------------------------------------------------------------------ wheels
def wheel_geo():
    tyre, rimp, disc, cal = Part(), Part(), Part(), Part()
    N = 36
    side = [(0.214, 0.100), (0.300, 0.118), (0.345, 0.114), (0.366, 0.102), (0.372, 0.088)]
    prof = side + [(0.373, 0.0)] + [(r, -x) for r, x in reversed(side)]
    tyre.add(L.lathe(prof, N))
    tyre.add(L.lathe([(0.372, 0.024), (0.380, 0.020), (0.380, -0.020), (0.372, -0.024)], N))
    nb = 28
    for k in range(nb):
        a0 = 2 * math.pi * k / nb
        a1 = a0 + 2 * math.pi / nb * 0.68
        for x0, x1 in ((0.034, 0.090), (-0.090, -0.034)):
            sh = 0.004 if k % 2 else -0.004
            vs = []
            for r, ins in ((0.370, 0.0), (0.380, 0.004)):
                for a, x in ((a0 + ins * 2, x0 + ins + sh), (a1 - ins * 2, x0 + ins + sh), (a1 - ins * 2, x1 - ins), (a0 + ins * 2, x1 - ins)):
                    vs.append((x, r * math.cos(a), r * math.sin(a)))
            tyre.add((vs, [(4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]))
    rimp.add(L.lathe([(0.213, 0.096), (0.218, 0.104), (0.223, 0.098), (0.200, 0.088), (0.190, 0.075), (0.190, -0.100)], N))
    for k in range(10):
        a = 2 * math.pi * (k // 2) / 5 + (0.17 if k % 2 else -0.17)
        d = Vector((0, math.cos(a), math.sin(a)))
        tt = Vector((0, -math.sin(a), math.cos(a)))
        pts = [(0.070, 0.077, 0.016), (0.135, 0.070, 0.013), (0.195, 0.088, 0.011)]
        rr = []
        for r, x, w in pts:
            c = d * r + Vector((x, 0, 0))
            rr.append([c + tt * w, c - tt * w, c - tt * w - Vector((0.028, 0, 0)), c + tt * w - Vector((0.028, 0, 0))])
        rimp.add(L.loft(rr))
    rimp.add(L.lathe([(0.0, 0.082), (0.03, 0.082), (0.05, 0.078), (0.085, 0.074), (0.09, 0.05)], 20))
    for k in range(5):
        a = 2 * math.pi * k / 5 + 0.6
        c = Vector((0.078, 0.052 * math.cos(a), 0.052 * math.sin(a)))
        rimp.add(cyl(c, c + Vector((0.014, 0, 0)), 0.011, 6, r1=0.009))
    disc.add(L.lathe([(0.075, -0.012), (0.165, -0.012), (0.165, -0.040), (0.075, -0.040)] + [(0.075, -0.012)], 28))
    a = math.radians(40)
    cal.add(rbox((0, 0, 0), (0.06, 0.05, 0.10), 0.012, 1), T(-0.026, 0.15 * math.cos(a), 0.15 * math.sin(a)) @ RX(-50))
    return tyre, rimp, disc, cal


WG = wheel_geo()
for name, x, y in (("WheelFrontL", 0.865, -1.9), ("WheelFrontR", -0.865, -1.9), ("WheelRearL", 0.865, 1.9), ("WheelRearR", -0.865, 1.9)):
    w = L.empty(name, (x, y, 0.38))
    for part, mat in zip(WG, ("Tire", "Rim Alloy", "Disc", "Metal Grey")):
        p = Part().add(L.mirror_x((part.v, part.f)) if x < 0 else (part.v, part.f))
        emit(name + "_" + mat.replace(" ", ""), p, mat, parent=w, sharp=50)

# ------------------------------------------------------------------ anchors
L.empty("DriverEye", tuple(EYE))
L.empty("AnchorRoof", (0.0, 0.35, 2.135))
L.empty("AnchorLiveryL", (side_x(0.70, 1.46) + 0.01, 0.70, 1.46))
L.empty("AnchorLiveryR", (-side_x(0.70, 1.46) - 0.01, 0.70, 1.46))

bpy.data.collections.remove(cut_coll)
os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", export_apply=True, export_yup=True, export_cameras=False,
                          export_lights=False, export_draco_mesh_compression_enable="--draco" in sys.argv,
                          export_draco_mesh_compression_level=6, export_draco_position_quantization=14,
                          export_draco_normal_quantization=10)
tris = 0
dg = bpy.context.evaluated_depsgraph_get()
for ob in COLL.objects:
    if ob.type == "MESH":
        me = ob.evaluated_get(dg).to_mesh()
        me.calc_loop_triangles()
        tris += len(me.loop_triangles)
print("VAN tris", tris, "size", os.path.getsize(OUT))

# ------------------------------------------------------------------ previews
if "--render" in sys.argv:
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = 12
    sc.cycles.use_denoising = True
    sc.render.resolution_x, sc.render.resolution_y = 640, 400
    sc.view_settings.view_transform = "AgX" if "AgX" in [i.identifier for i in sc.view_settings.bl_rna.properties["view_transform"].enum_items] else "Standard"
    world = bpy.data.worlds.new("w")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.55, 0.65, 0.8, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.8
    sc.world = world
    MATS = L.MATS
    MATS["Paint 1"].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.85, 0.86, 0.88, 1)
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 3.5
    sun.rotation_euler = (math.radians(50), 0, math.radians(35))
    sc.collection.objects.link(sun)
    lamp = bpy.data.objects.new("in", bpy.data.lights.new("in", "POINT"))
    lamp.data.energy = 60
    lamp.location = (0, 0.8, 1.9)
    sc.collection.objects.link(lamp)
    lamp2 = bpy.data.objects.new("in2", bpy.data.lights.new("in2", "POINT"))
    lamp2.data.energy = 25
    lamp2.location = (0, -1.3, 1.85)
    sc.collection.objects.link(lamp2)
    gm = bpy.data.meshes.new("g")
    gm.from_pydata([(-30, -30, 0), (30, -30, 0), (30, 30, 0), (-30, 30, 0)], [], [(0, 1, 2, 3)])
    g = bpy.data.objects.new("ground", gm)
    gmat = L.material("ground", (0.3, 0.3, 0.3), 0, 0.8)
    gm.materials.append(gmat)
    sc.collection.objects.link(g)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    sc.collection.objects.link(cam)
    sc.camera = cam
    views = {
        "front34": ((4.4, -5.6, 1.8), (0, -0.4, 1.0), 40),
        "rear34": ((-4.2, 5.8, 2.1), (0, 0.4, 1.0), 40),
        "side": ((9.0, 0.0, 1.2), (0, 0, 1.0), 45),
        "top": ((0.01, 0.0, 11.0), (0, 0, 0), 40),
        "interior": (tuple(EYE), (-0.42, -3.0, 1.30), 16),
        "cargo": ((0.25, 2.28, 1.75), (-0.1, -0.9, 1.0), 14),
        "wheel": ((2.1, -2.9, 0.55), (0.9, -1.9, 0.40), 50),
    }
    want = [a.split("=", 1)[1].split(",") for a in sys.argv if a.startswith("--views=")]
    want = want[0] if want else list(views)
    for name in want:
        loc, tgt, lens = views[name]
        cam.location = loc
        cam.data.lens = lens
        d = Vector(tgt) - Vector(loc)
        cam.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
        sc.render.filepath = os.path.join(ART, f"van_{name}.png")
        bpy.ops.render.render(write_still=True)
        print("rendered", name)
