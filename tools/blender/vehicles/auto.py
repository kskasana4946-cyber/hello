"""Indian three-wheeler auto-rickshaw (original design) -> public/models/vehicles/auto.glb

Run:  /opt/blender-venv/bin/python tools/blender/vehicles/auto.py [--render]

Follows the detailed-vehicle contract in src/vehicles/glbDetail.ts. Everything is authored in game
coordinates (metres, x = vehicle's LEFT, y up, z forward) and turned into Blender's Z-up frame at the
end, so that the glTF export (+Y up) lands back in game coordinates.
Livery: "Paint 1" body (green or black in game), "Paint 2" canvas hood and accent stripes (yellow),
"Paint 3" seat upholstery. No "People" node: the game seats its own driver and passengers.
"""
import math
import os
import sys

import bpy  # noqa: I001  (bpy must come before bmesh)
import bmesh
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
OUT = os.path.join(ROOT, 'public', 'models', 'vehicles', 'auto.glb')
ART = os.path.join(ROOT, 'artifacts', 'blender', 'vehicles')

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
coll = scene.collection
TO_BLENDER = Matrix.Rotation(math.pi / 2, 4, 'X')  # game (x, y, z) -> Blender (x, -z, y)


# ---- materials ------------------------------------------------------------------------------
def lin(h):
    c = [(h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c] + [1]


MAT = {}


def mat(name, hexcol, metal=0.0, rough=0.5, emit=0.0, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.use_backface_culling = True  # single-sided in glTF (the game doubles double-sided parts)
    bsdf = m.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = lin(hexcol)
    bsdf.inputs['Metallic'].default_value = metal
    bsdf.inputs['Roughness'].default_value = rough
    if emit:
        bsdf.inputs['Emission Color'].default_value = lin(hexcol)
        bsdf.inputs['Emission Strength'].default_value = emit
    if alpha < 1:
        bsdf.inputs['Alpha'].default_value = alpha
    MAT[name] = m
    return m


mat('Paint 1', 0x1e8449, rough=0.3)
mat('Paint 2', 0xf4d03f, rough=0.45)
mat('Paint 3', 0x6b3a2e, rough=0.55)
mat('Glass', 0x1a2328, rough=0.05)
mat('Headlight', 0xfff6e0, rough=0.1)
mat('Brakelight', 0xc81e14, rough=0.2)
mat('Signallight', 0xffa23a, rough=0.2)
mat('Chrome', 0xc8ccd0, metal=1.0, rough=0.18)
mat('Steel', 0x8d9399, metal=0.8, rough=0.4)
mat('Frame', 0x18191b, rough=0.45)          # black painted tubes, satin
mat('Black Plastic', 0x141516, rough=0.55)
mat('Rubber', 0x121212, rough=0.85)
mat('Tyre', 0x151515, rough=0.9)
mat('Floor Mat', 0x1d1d1f, rough=0.9)
mat('Engine', 0x2a2c2e, metal=0.6, rough=0.55)
mat('Plate', 0xf2c400, rough=0.45)          # commercial plates: black on yellow
mat('Plate Text', 0x101010, rough=0.6)
mat('Mirror', 0xb8c4cc, metal=1.0, rough=0.05)
mat('Dial', 0xe8e8e0, rough=0.4)


# ---- mesh helpers (game coordinates) ----------------------------------------------------------
def V(*a):
    return Vector(a)


def make(name, bm, m, parent=None, sharp=35, bevel=0.0, bseg=2, subsurf=0, solid=0.0, loc=None):
    me = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    me.materials.append(MAT[m])
    me.shade_smooth()
    if sharp and not subsurf:
        me.set_sharp_from_angle(angle=math.radians(sharp))
    if parent:
        ob.parent = parent
    if loc is not None:
        ob.location = loc
    if subsurf:
        md = ob.modifiers.new('sub', 'SUBSURF')
        md.levels = md.render_levels = subsurf
    if solid:
        md = ob.modifiers.new('sol', 'SOLIDIFY')
        md.thickness = solid
        md.offset = -1
        md.use_even_offset = True
    if bevel:
        md = ob.modifiers.new('bev', 'BEVEL')
        md.width = bevel
        md.segments = bseg
        md.limit_method = 'ANGLE'
        md.angle_limit = math.radians(40)
        md.harden_normals = True
    return ob


def box(name, size, c, m, bevel=0.0, **kw):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co = V(v.co.x * size[0] + c[0], v.co.y * size[1] + c[1], v.co.z * size[2] + c[2])
    return make(name, bm, m, bevel=bevel, **kw)


def frame_for(axis):
    axis = axis.normalized()
    up = V(0, 1, 0) if abs(axis.y) < 0.9 else V(1, 0, 0)
    u = axis.cross(up).normalized()
    w = axis.cross(u).normalized()
    return u, w


def cyl(name, a, b, r, m, segs=16, r2=None, caps=True, **kw):
    """Cylinder (or cone) from point a to point b."""
    a, b = V(*a), V(*b)
    u, w = frame_for(b - a)
    bm = bmesh.new()
    rings = []
    for p, rr in ((a, r), (b, r if r2 is None else r2)):
        rings.append([bm.verts.new(p + (u * math.cos(t) + w * math.sin(t)) * rr)
                      for t in (2 * math.pi * i / segs for i in range(segs))])
    for i in range(segs):
        j = (i + 1) % segs
        bm.faces.new((rings[0][i], rings[0][j], rings[1][j], rings[1][i]))
    if caps:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return make(name, bm, m, **kw)


def fillet(pts, rad, n=4):
    pts = [V(*p) for p in pts]
    out = [pts[0]]
    for i in range(1, len(pts) - 1):
        p0, p, p1 = pts[i - 1], pts[i], pts[i + 1]
        d = min(rad, (p0 - p).length * 0.45, (p1 - p).length * 0.45)
        a = p + (p0 - p).normalized() * d
        b = p + (p1 - p).normalized() * d
        for k in range(n + 1):
            t = k / n
            out.append(a * (1 - t) ** 2 + p * 2 * t * (1 - t) + b * t * t)
    out.append(pts[-1])
    return out


def tube(name, pts, r, m, segs=8, rad=0.06, caps=True, **kw):
    """Round tube along a polyline, corners filleted."""
    P = fillet(pts, rad) if rad else [V(*p) for p in pts]
    bm = bmesh.new()
    T = []
    for i in range(len(P)):
        t = (P[min(i + 1, len(P) - 1)] - P[max(i - 1, 0)]).normalized()
        T.append(t)
    u, _ = frame_for(T[0])
    rings = []
    for i, p in enumerate(P):
        # parallel transport of u
        if i:
            u = (u - T[i] * u.dot(T[i])).normalized()
        w = T[i].cross(u).normalized()
        rings.append([bm.verts.new(p + (u * math.cos(2 * math.pi * k / segs) + w * math.sin(2 * math.pi * k / segs)) * r)
                      for k in range(segs)])
    for i in range(len(rings) - 1):
        for k in range(segs):
            j = (k + 1) % segs
            bm.faces.new((rings[i][k], rings[i][j], rings[i + 1][j], rings[i + 1][k]))
    if caps:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return make(name, bm, m, **kw)


def side_panel(name, prof, x0, x1, m, **kw):
    """A flat panel: polygon in the (z, y) plane extruded across x0..x1."""
    bm = bmesh.new()
    a = [bm.verts.new(V(x0, y, z)) for z, y in prof]
    b = [bm.verts.new(V(x1, y, z)) for z, y in prof]
    bm.faces.new(a)
    bm.faces.new(list(reversed(b)))
    n = len(prof)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((a[i], b[i], b[j], a[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return make(name, bm, m, **kw)


def xy_panel(name, prof, z0, z1, m, **kw):
    """A flat panel: polygon in the (x, y) plane extruded along z0..z1."""
    bm = bmesh.new()
    a = [bm.verts.new(V(x, y, z0)) for x, y in prof]
    b = [bm.verts.new(V(x, y, z1)) for x, y in prof]
    bm.faces.new(a)
    bm.faces.new(list(reversed(b)))
    n = len(prof)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((a[i], b[i], b[j], a[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return make(name, bm, m, **kw)


def loft(name, rings, m, cap_end=False, cap_start=False, closed=False, **kw):
    bm = bmesh.new()
    R = [[bm.verts.new(V(*p)) for p in ring] for ring in rings]
    n = len(rings[0])
    for i in range(len(R) - 1):
        for k in range(n if closed else n - 1):
            j = (k + 1) % n
            bm.faces.new((R[i][k], R[i][j], R[i + 1][j], R[i + 1][k]))
    if cap_end:
        bm.faces.new(R[-1])
    if cap_start:
        bm.faces.new(list(reversed(R[0])))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return make(name, bm, m, **kw)


def revolve(name, prof, m, segs=24, parent=None, **kw):
    """Revolve (radius, x) points round the X axis (local to the parent wheel hub)."""
    bm = bmesh.new()
    R = []
    for i in range(segs):
        t = 2 * math.pi * i / segs
        R.append([bm.verts.new(V(x, r * math.cos(t), r * math.sin(t))) for r, x in prof])
    for i in range(segs):
        j = (i + 1) % segs
        for k in range(len(prof) - 1):
            bm.faces.new((R[i][k], R[i][k + 1], R[j][k + 1], R[j][k]))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return make(name, bm, m, parent=parent, **kw)


def arc(cz, cy, r, a0, a1, n):
    """Points (z, y) on an arc in the side plane; angle 0 = forward, 90 = up."""
    return [(cz + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)),
             cy + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]


def text(name, s, size, c, facing, m, align='CENTER'):
    cu = bpy.data.curves.new(name, 'FONT')
    cu.body = s
    cu.size = size
    cu.align_x = align
    cu.align_y = 'CENTER'
    cu.resolution_u = 2
    tmp = bpy.data.objects.new(name + '_c', cu)
    coll.objects.link(tmp)
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg))
    bpy.data.objects.remove(tmp)
    # Font is in the XY plane facing +Z: face it along +z (front) or -z (rear) in game space.
    rot = Matrix.Identity(4) if facing > 0 else Matrix.Rotation(math.pi, 4, 'Y')
    me.transform(Matrix.Translation(V(*c)) @ rot)
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    me.materials.clear()
    me.materials.append(MAT[m])
    return ob


# ---- wheels -----------------------------------------------------------------------------------
def wheel(name, c, r, w, outer):
    """Wheel node at the hub; `outer` = +1 if its outside face looks along +x."""
    hub = bpy.data.objects.new(name, None)
    coll.objects.link(hub)
    hub.location = V(*c)
    h = w / 2
    s = outer
    # Tyre: rounded section, bead at r * 0.6.
    rb = r * 0.6
    prof = [(rb, -h * 0.8 * s), (r * 0.8, -h * 1.0 * s), (r * 0.93, -h * 0.98 * s), (r * 0.99, -h * 0.8 * s), (r, -h * 0.4 * s),
            (r, h * 0.4 * s), (r * 0.99, h * 0.8 * s), (r * 0.93, h * 0.98 * s), (r * 0.8, h * 1.0 * s), (rb, h * 0.8 * s)]
    revolve(name + '_tyre', prof, 'Tyre', segs=28, parent=hub, sharp=0)
    # Tread lugs: alternating blocks across the crown.
    bm = bmesh.new()
    n = 28
    for i in range(n):
        t = 2 * math.pi * (i + 0.5) / n
        off = (h * 0.42) * (1 if i % 2 else -1)
        geom = bmesh.ops.create_cube(bm, size=1.0)['verts']
        for v in geom:
            v.co = V(v.co.x * h * 0.9, v.co.y * 0.012, v.co.z * 0.035)
            v.co.x += off * 0.5
            v.co.y += r + 0.004
            v.co = Matrix.Rotation(t, 3, 'X') @ v.co
    make(name + '_tread', bm, 'Tyre', parent=hub, sharp=30)
    # Pressed-steel rim: dished disc with a raised centre and lug nuts.
    rp = [(rb + 0.004, -h * 0.82 * s), (rb, -h * 0.5 * s), (rb * 0.86, -h * 0.45 * s), (rb * 0.8, -h * 0.1 * s),
          (rb * 0.55, h * 0.15 * s), (rb * 0.42, h * 0.35 * s), (rb * 0.42, h * 0.55 * s), (rb, h * 0.5 * s), (rb + 0.004, h * 0.82 * s)]
    revolve(name + '_rim', rp, 'Steel', segs=24, parent=hub, sharp=40)
    revolve(name + '_cap', [(rb * 0.42, h * 0.55 * s), (rb * 0.3, h * 0.62 * s), (rb * 0.12, h * 0.66 * s), (0.0, h * 0.67 * s)],
            'Chrome', segs=16, parent=hub, sharp=0)
    for k in range(4):
        t = 2 * math.pi * k / 4 + math.pi / 4
        p = V(h * 0.6 * s, math.cos(t) * rb * 0.6, math.sin(t) * rb * 0.6)
        cyl(name + f'_nut{k}', p, p + V(0.014 * s, 0, 0), 0.011, 'Chrome', segs=6, parent=hub, sharp=30)
    # Brake drum on the inside.
    cyl(name + '_drum', (-h * 0.5 * s, 0, 0), (-h * 1.3 * s, 0, 0), rb * 0.8, 'Engine', segs=16, parent=hub, sharp=30)
    return hub


FRONT = (0.0, 0.22, 1.05)
REAR_X, REAR_Z, WR = 0.59, -0.78, 0.22
wheel('Wheel_F', FRONT, WR, 0.11, -1)  # drum on the left (+x) where the fork is; hubcap on the right
wheel('Wheel_RL', (REAR_X, WR, REAR_Z), WR, 0.13, 1)
wheel('Wheel_RR', (-REAR_X, WR, REAR_Z), WR, 0.13, -1)

# ---- front cowl -------------------------------------------------------------------------------
def u_ring(z, hw, yb, yt):
    h = yt - yb
    half = [(hw, yb), (hw * 1.0, yb + 0.38 * h), (hw * 0.97, yb + 0.72 * h), (hw * 0.86, yt - 0.06 * h), (hw * 0.5, yt - 0.005)]
    pts = [(x, y) for x, y in half] + [(0.0, yt)] + [(-x, y) for x, y in reversed(half)]
    return [(x, y, z) for x, y in pts]


cowl = [u_ring(*s) for s in ((0.46, 0.50, 0.34, 1.13), (0.70, 0.50, 0.36, 1.14), (0.92, 0.47, 0.42, 1.13),
                             (1.06, 0.43, 0.47, 1.07), (1.18, 0.37, 0.52, 0.97), (1.27, 0.31, 0.56, 0.84),
                             (1.335, 0.25, 0.585, 0.72))]
loft('Cowl', cowl, 'Paint 1', cap_end=True, subsurf=2, solid=0.022)
# Yellow accent band round the cowl, a little proud of the paint.
for sx in (1, -1):
    pts = []
    for z, hw, yb, yt in ((0.47, 0.505, 0.34, 1.13), (0.70, 0.505, 0.36, 1.14), (0.92, 0.475, 0.42, 1.13), (1.06, 0.436, 0.47, 1.07), (1.17, 0.38, 0.515, 0.98)):
        y = yb + 0.38 * (yt - yb)
        pts.append((z, y))
    bm = bmesh.new()
    a = [bm.verts.new(V(sx * (0.505 if z < 0.8 else 0.505 - (z - 0.8) * 0.36), y - 0.025, z)) for z, y in pts]
    b = [bm.verts.new(V(sx * (0.505 if z < 0.8 else 0.505 - (z - 0.8) * 0.36), y + 0.025, z)) for z, y in pts]
    for i in range(len(pts) - 1):
        bm.faces.new((a[i], a[i + 1], b[i + 1], b[i]) if sx > 0 else (a[i], b[i], b[i + 1], a[i + 1]))
    make(f'CowlStripe{sx}', bm, 'Paint 2', solid=0.004)

# Headlamp pod on the face, chrome bezel, lens.
cyl('LampPod', (0, 0.885, 1.17), (0, 0.885, 1.285), 0.115, 'Paint 1', segs=24, bevel=0.012)
cyl('LampBezel', (0, 0.885, 1.28), (0, 0.885, 1.31), 0.1, 'Chrome', segs=24, bevel=0.006)
revolve('LampLens', [(0.088, 0), (0.07, 0.008), (0.035, 0.014), (0.0, 0.016)], 'Headlight', segs=24, sharp=0).location = (0, 0.885, 1.305)
bpy.data.objects['LampLens'].rotation_euler = (0, -math.pi / 2, 0)
cyl('LampVisor', (0, 0.985, 1.24), (0, 0.985, 1.33), 0.02, 'Chrome', segs=8)
# Indicators at the top corners of the face, small ones low on the nose.
for sx in (1, -1):
    box(f'IndTop{sx}', (0.09, 0.045, 0.05), (sx * 0.33, 0.985, 1.195), 'Signallight', bevel=0.012)
    box(f'IndTopRim{sx}', (0.1, 0.055, 0.03), (sx * 0.33, 0.985, 1.175), 'Black Plastic', bevel=0.008)
# Horn grille and front plate on the nose.
box('HornGrille', (0.18, 0.05, 0.03), (0, 0.72, 1.325), 'Black Plastic', bevel=0.008)
for i in range(4):
    box(f'HornSlat{i}', (0.16, 0.006, 0.012), (0, 0.705 + i * 0.011, 1.342), 'Chrome')
box('PlateF', (0.27, 0.075, 0.012), (0, 0.635, 1.35), 'Plate', bevel=0.004)
text('PlateFText', 'RJ40 TA 2178', 0.042, (0, 0.635, 1.3575), 1, 'Plate Text')
# Under-nose: wheel housing roof and toe board (closes the cowl over the front wheel).
side_panel('WheelHouse', [(0.86, 0.40), (0.96, 0.56), (1.30, 0.6), (1.30, 0.63), (0.95, 0.59), (0.84, 0.43)], -0.3, 0.3, 'Black Plastic')
# Dashboard: a panel closing the cowl in front of the driver's knees.
xy_panel('Dash', [(-0.46, 0.62), (0.46, 0.62), (0.47, 1.0), (0.43, 1.1), (-0.43, 1.1), (-0.47, 1.0)], 0.86, 0.9, 'Black Plastic', bevel=0.01)
box('DashGlovebox', (0.26, 0.14, 0.03), (0.26, 0.9, 0.85), 'Black Plastic', bevel=0.01)
box('DashKey', (0.03, 0.03, 0.03), (-0.14, 0.98, 0.85), 'Chrome', bevel=0.006)

# ---- front wheel: mudguard, fork, shock ------------------------------------------------------
mg = []
for (z, y) in arc(FRONT[2], FRONT[1], 0.262, 18, 165, 12):
    d = V(0, y - FRONT[1], z - FRONT[2]).normalized()
    mg.append([(0.082, y - d.y * 0.025, z - d.z * 0.025), (0.085, y, z), (0.04, y + d.y * 0.012, z + d.z * 0.012),
               (-0.04, y + d.y * 0.012, z + d.z * 0.012), (-0.085, y, z), (-0.082, y - d.y * 0.025, z - d.z * 0.025)])
loft('Mudguard', mg, 'Paint 1', solid=0.006, sharp=0)
tube('ForkLeg', [(0.085, 0.62, 0.985), (0.085, 0.36, 1.0), (0.082, 0.22, 1.05)], 0.022, 'Frame', segs=10, rad=0.05)
tube('ForkLink', [(-0.085, 0.62, 0.985), (-0.085, 0.42, 1.0)], 0.018, 'Frame', segs=8)
cyl('Shock', (0.115, 0.24, 1.08), (0.115, 0.56, 1.05), 0.016, 'Chrome', segs=8)
cyl('ShockBody', (0.115, 0.42, 1.063), (0.115, 0.56, 1.05), 0.024, 'Frame', segs=10)
helix = [(0.115 + 0.032 * math.cos(t), 0.27 + 0.14 * t / (10 * math.pi), 1.077 + 0.032 * math.sin(t) - 0.02 * t / (10 * math.pi))
         for t in (i * math.pi / 6 for i in range(61))]
tube('ShockSpring', helix, 0.006, 'Paint 2', segs=5, rad=0, caps=False)
cyl('SteerHead', (0, 0.6, 0.99), (0, 1.0, 0.93), 0.035, 'Frame', segs=10)
tube('ForkCrown', [(0.085, 0.62, 0.985), (-0.085, 0.62, 0.985)], 0.026, 'Frame', segs=8, rad=0)

# ---- floor, sills, rear tub -----------------------------------------------------------------
plan = [(0.645, -1.31), (0.645, -0.44), (0.52, 0.42), (0.47, 0.86), (-0.47, 0.86), (-0.52, 0.42), (-0.645, -0.44), (-0.645, -1.31)]
bm = bmesh.new()
a = [bm.verts.new(V(x, 0.31, z)) for x, z in plan]
b = [bm.verts.new(V(x, 0.36, z)) for x, z in plan]
bm.faces.new(a)
bm.faces.new(list(reversed(b)))
for i in range(len(plan)):
    j = (i + 1) % len(plan)
    bm.faces.new((a[i], b[i], b[j], a[j]))
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
make('Floor', bm, 'Paint 1', bevel=0.01)
box('FloorMat', (1.0, 0.008, 0.82), (0, 0.364, -0.02), 'Floor Mat')
box('FootMat', (0.6, 0.008, 0.36), (0, 0.364, 0.66), 'Floor Mat')
# Door sills: a step running from the rear tub forward into the cowl.
for sx in (1, -1):
    bm = bmesh.new()
    pts = [(0.645, -0.46), (0.6, 0.0), (0.52, 0.42), (0.5, 0.5)]
    a = [bm.verts.new(V(sx * x, 0.27, z)) for x, z in pts]
    b = [bm.verts.new(V(sx * x, 0.46, z)) for x, z in pts]
    for i in range(len(pts) - 1):
        bm.faces.new((a[i], a[i + 1], b[i + 1], b[i]) if sx < 0 else (a[i], b[i], b[i + 1], a[i + 1]))
    make(f'Sill{sx}', bm, 'Paint 1', solid=0.025)
    box(f'SillRub{sx}', (0.03, 0.02, 0.6), (sx * 0.6, 0.47, -0.1), 'Rubber', bevel=0.006)
    tube(f'SillTrim{sx}', [(sx * 0.648, 0.43, -0.44), (sx * 0.604, 0.43, 0.0), (sx * 0.525, 0.43, 0.42)], 0.007, 'Chrome', segs=6, rad=0)

# Rear tub sides: flat panels with the wheel arch cut in, curved entry edge.
ra = arc(REAR_Z, WR, 0.285, 180 - 16.3, 16.3, 14)
tub = [(-1.3, 0.29)] + [(z, y) for z, y in ra] + [(-0.43, 0.29), (-0.43, 0.47)] + \
      [(z, y) for z, y in arc(-0.66, 0.47, 0.23, 0, 90, 6)][1:] + [(-1.22, 0.76), (-1.29, 0.745), (-1.325, 0.69), (-1.33, 0.34)]
for sx in (1, -1):
    side_panel(f'TubSide{sx}', tub, sx * 0.63, sx * 0.665, 'Paint 1', bevel=0.012)
    # Accent stripe along the shoulder.
    side_panel(f'TubStripe{sx}', [(-1.27, 0.63), (-0.56, 0.63), (-0.53, 0.66), (-1.27, 0.66)], sx * 0.664, sx * 0.669, 'Paint 2')
    # Wheel well behind the arch.
    bm = bmesh.new()
    pts = arc(REAR_Z, WR, 0.29, 180 - 17, 17, 12)
    a = [bm.verts.new(V(sx * 0.49, y, z)) for z, y in pts]
    b = [bm.verts.new(V(sx * 0.635, y, z)) for z, y in pts]
    for i in range(len(pts) - 1):
        bm.faces.new((a[i], a[i + 1], b[i + 1], b[i]) if sx > 0 else (a[i], b[i], b[i + 1], a[i + 1]))
    bm.faces.new(a if sx > 0 else list(reversed(a)))
    make(f'WheelWell{sx}', bm, 'Black Plastic', solid=0.01)
    # Mud flap.
    box(f'MudFlap{sx}', (0.12, 0.2, 0.01), (sx * 0.59, 0.2, -1.1), 'Rubber', bevel=0.003)
    # Tail lamps at the rear corners.
    box(f'TailLamp{sx}', (0.075, 0.13, 0.03), (sx * 0.55, 0.62, -1.335), 'Brakelight', bevel=0.012)
    box(f'TailHouse{sx}', (0.095, 0.15, 0.02), (sx * 0.55, 0.62, -1.325), 'Chrome', bevel=0.008)
    box(f'TailInd{sx}', (0.075, 0.05, 0.03), (sx * 0.55, 0.49, -1.335), 'Signallight', bevel=0.01)
    # Rounded rear corner post.
    cyl(f'TubCorner{sx}', (sx * 0.6, 0.32, -1.285), (sx * 0.6, 0.72, -1.285), 0.05, 'Paint 1', segs=14, bevel=0.01)
# Back panel / engine cover.
xy_panel('TubBack', [(-0.62, 0.3), (0.62, 0.3), (0.62, 0.76), (-0.62, 0.76)], -1.345, -1.3, 'Paint 1', bevel=0.012)
xy_panel('TubTop', [(-0.64, 0.74), (0.64, 0.74), (0.64, 0.775), (-0.64, 0.775)], -1.34, -1.2, 'Paint 1', bevel=0.008)
xy_panel('EngineLid', [(-0.38, 0.38), (0.38, 0.38), (0.4, 0.42), (0.4, 0.7), (0.37, 0.72), (-0.37, 0.72), (-0.4, 0.7), (-0.4, 0.42)],
         -1.365, -1.34, 'Paint 1', bevel=0.008)
for i in range(6):
    box(f'Louvre{i}', (0.56, 0.012, 0.02), (0, 0.6 + i * 0.019, -1.372), 'Black Plastic', bevel=0.004)
box('LidHandle', (0.14, 0.018, 0.02), (0, 0.575, -1.38), 'Chrome', bevel=0.006)
box('PlateR', (0.3, 0.15, 0.012), (0, 0.46, -1.375), 'Plate', bevel=0.005)
text('PlateRText1', 'RJ 40 TA', 0.06, (0, 0.49, -1.3815), -1, 'Plate Text')
text('PlateRText2', '2178', 0.06, (0, 0.43, -1.3815), -1, 'Plate Text')
for sx in (1, -1):
    tube(f'BumperArm{sx}', [(sx * 0.42, 0.3, -1.25), (sx * 0.42, 0.28, -1.43)], 0.014, 'Frame', segs=8, rad=0)
tube('Bumper', [(0.6, 0.27, -1.39), (0.48, 0.27, -1.43), (-0.48, 0.27, -1.43), (-0.6, 0.27, -1.39)], 0.02, 'Chrome', segs=10, rad=0.08)
# Engine and gearbox under the bench, axle tubes to the rear wheels, exhaust.
box('Engine', (0.42, 0.22, 0.42), (0.08, 0.2, -0.95), 'Engine', bevel=0.03)
cyl('EngineCyl', (0.08, 0.25, -0.75), (0.08, 0.3, -0.56), 0.075, 'Engine', segs=12)
for i in range(4):
    cyl(f'Fin{i}', (0.08, 0.27 + i * 0.008, -0.72 + i * 0.04), (0.08, 0.275 + i * 0.008, -0.705 + i * 0.04), 0.1, 'Engine', segs=12)
cyl('Axle', (-0.5, 0.22, REAR_Z), (0.5, 0.22, REAR_Z), 0.035, 'Frame', segs=10)
box('Gearbox', (0.3, 0.16, 0.2), (-0.12, 0.22, REAR_Z), 'Engine', bevel=0.02)
tube('Exhaust', [(0.0, 0.2, -0.62), (-0.3, 0.16, -0.66), (-0.36, 0.16, -1.05), (-0.36, 0.14, -1.25)], 0.022, 'Steel', segs=8, rad=0.08)
cyl('Muffler', (-0.36, 0.16, -0.85), (-0.36, 0.16, -1.18), 0.055, 'Frame', segs=14, bevel=0.01)
cyl('Tailpipe', (-0.36, 0.14, -1.24), (-0.36, 0.12, -1.33), 0.018, 'Steel', segs=8)
box('Chassis', (0.16, 0.05, 2.0), (0, 0.27, -0.25), 'Frame')

# ---- seats ----------------------------------------------------------------------------------
box('BenchBase', (1.24, 0.3, 0.06), (0, 0.51, -0.6), 'Paint 1', bevel=0.012)
box('BenchKick', (1.16, 0.12, 0.012), (0, 0.44, -0.565), 'Black Plastic', bevel=0.003)
box('Bench', (1.2, 0.12, 0.54), (0, 0.72, -0.88), 'Paint 3', bevel=0.04, bseg=3)
box('BenchFrame', (1.22, 0.06, 0.56), (0, 0.64, -0.88), 'Black Plastic', bevel=0.01)
for i in range(5):
    box(f'BenchPleat{i}', (0.006, 0.006, 0.5), (-0.4 + i * 0.2, 0.781, -0.88), 'Black Plastic')
bb = bmesh.new()
bmesh.ops.create_cube(bb, size=1.0)
for v in bb.verts:
    v.co = V(v.co.x * 1.18, v.co.y * 0.46 + 1.07, v.co.z * 0.1 - 1.2)
    v.co.z -= (v.co.y - 0.84) * 0.2
make('Backrest', bb, 'Paint 3', bevel=0.035, bseg=3)
for i in range(5):
    tube(f'BackPleat{i}', [(-0.4 + i * 0.2, 0.86, -1.148), (-0.4 + i * 0.2, 1.28, -1.232)], 0.004, 'Black Plastic', segs=4, rad=0)
# Spare wheel behind the backrest.
cyl('SpareTyre', (0, 1.09, -1.255), (0, 1.09, -1.32), 0.2, 'Tyre', segs=20, bevel=0.02)
cyl('SpareRim', (0, 1.09, -1.252), (0, 1.09, -1.323), 0.13, 'Steel', segs=16)
# Driver's seat on its pedestal, with a small back pad on the partition bar.
box('DriverBase', (0.4, 0.34, 0.34), (0, 0.55, 0.42), 'Paint 1', bevel=0.015)
box('DriverSeat', (0.5, 0.1, 0.44), (0, 0.8, 0.42), 'Paint 3', bevel=0.035, bseg=3)
box('DriverPad', (0.36, 0.2, 0.06), (0, 1.0, 0.17), 'Paint 3', bevel=0.025, bseg=3)
tube('StarterLever', [(-0.27, 0.5, 0.36), (-0.27, 0.6, 0.48), (-0.27, 0.75, 0.56)], 0.012, 'Chrome', segs=6, rad=0.05)
cyl('StarterKnob', (-0.27, 0.74, 0.55), (-0.27, 0.8, 0.59), 0.025, 'Black Plastic', segs=8)

# ---- handlebar and controls ------------------------------------------------------------------
cyl('Column', (0, 0.98, 0.9), (0, 1.13, 0.83), 0.028, 'Frame', segs=10)
tube('Handlebar', [(0.34, 1.16, 0.75), (0.24, 1.15, 0.8), (0.12, 1.13, 0.83), (-0.12, 1.13, 0.83), (-0.24, 1.15, 0.8), (-0.34, 1.16, 0.75)],
     0.012, 'Chrome', segs=8, rad=0.06)
for sx in (1, -1):
    cyl(f'Grip{sx}', (sx * 0.24, 1.15, 0.8), (sx * 0.355, 1.162, 0.745), 0.019, 'Rubber', segs=10, bevel=0.005)
    tube(f'Lever{sx}', [(sx * 0.2, 1.17, 0.83), (sx * 0.27, 1.19, 0.86), (sx * 0.36, 1.19, 0.81)], 0.006, 'Chrome', segs=5, rad=0.03)
    box(f'Switch{sx}', (0.05, 0.04, 0.04), (sx * 0.2, 1.16, 0.81), 'Black Plastic', bevel=0.008)
cyl('GearCollar', (0.205, 1.15, 0.81), (0.24, 1.15, 0.8), 0.026, 'Black Plastic', segs=10)
cyl('SpeedoPod', (0, 1.19, 0.88), (0, 1.25, 0.84), 0.06, 'Black Plastic', segs=16, bevel=0.01)
cyl('SpeedoDial', (0, 1.249, 0.839), (0, 1.253, 0.836), 0.048, 'Dial', segs=16)
cyl('SpeedoGlass', (0, 1.254, 0.835), (0, 1.256, 0.834), 0.05, 'Glass', segs=16)
cyl('Horn', (0.0, 1.05, 0.92), (0.0, 1.06, 0.95), 0.03, 'Black Plastic', segs=10)

# ---- windscreen and hood frame ---------------------------------------------------------------
WS_B, WS_T = (0.925, 1.12), (0.80, 1.63)  # (z, y) of the screen's bottom and top edges
def ws(x, t):
    return (x, WS_B[1] + (WS_T[1] - WS_B[1]) * t, WS_B[0] + (WS_T[0] - WS_B[0]) * t)


bm = bmesh.new()
g = [bm.verts.new(V(*p)) for p in (ws(0.47, 0), ws(-0.47, 0), ws(-0.52, 1), ws(0.52, 1))]
bm.faces.new(g)
make('Windscreen', bm, 'Glass', solid=0.008)
tube('ScreenFrame', [ws(0.47, 0), ws(0.52, 1), ws(-0.52, 1), ws(-0.47, 0), ws(0.47, 0)], 0.014, 'Rubber', segs=6, rad=0.04, caps=False)
tube('Wiper', [ws(0.02, 0.05), ws(-0.34, 0.5)], 0.006, 'Black Plastic', segs=4, rad=0)
tube('WiperBlade', [ws(-0.3, 0.44), ws(-0.38, 0.56)], 0.008, 'Rubber', segs=4, rad=0)
cyl('WiperHub', ws(0.02, 0.0), (0.02, 1.15, 0.95), 0.018, 'Black Plastic', segs=8)
for sx in (1, -1):
    # A pillar from the cowl up the screen side to the roof, then the roof side rail back to the B pillar.
    tube(f'APillar{sx}', [(sx * 0.5, 1.08, 0.94), ws(sx * 0.545, 1.0)], 0.02, 'Frame', segs=8, rad=0)
    tube(f'RoofRail{sx}', [ws(sx * 0.545, 1.0), (sx * 0.64, 1.63, 0.6), (sx * 0.655, 1.62, -1.3)], 0.018, 'Frame', segs=8, rad=0.1)
    tube(f'BPillar{sx}', [(sx * 0.65, 0.74, -0.5), (sx * 0.655, 1.62, -0.5)], 0.022, 'Frame', segs=8, rad=0)
    # Grab rail from the B pillar forward to the A pillar, at shoulder height.
    tube(f'GrabRail{sx}', [(sx * 0.66, 1.3, -0.5), (sx * 0.64, 1.33, 0.2), (sx * 0.555, 1.37, ws(0, 0.49)[2])], 0.014, 'Chrome', segs=8, rad=0.12)
    # Partition bar behind the driver.
    tube(f'PartPost{sx}', [(sx * 0.42, 0.36, 0.17), (sx * 0.42, 1.06, 0.17)], 0.014, 'Chrome', segs=8, rad=0)
    # Mirror on a stalk.
    tube(f'MirrorStalk{sx}', [ws(sx * 0.53, 0.4), (sx * 0.66, 1.36, 0.9), (sx * 0.74, 1.4, 0.92)], 0.008, 'Frame', segs=6, rad=0.04)
    cyl(f'MirrorHead{sx}', (sx * 0.78, 1.42, 0.93), (sx * 0.78, 1.42, 0.9), 0.065, 'Black Plastic', segs=14, bevel=0.008)
    cyl(f'MirrorGlass{sx}', (sx * 0.78, 1.42, 0.899), (sx * 0.78, 1.42, 0.896), 0.055, 'Mirror', segs=14)
tube('PartBar', [(0.42, 1.06, 0.17), (-0.42, 1.06, 0.17)], 0.016, 'Chrome', segs=8, rad=0)
# Roof bows under the canvas.
for z in (0.25, -0.5, -1.28):
    tube(f'RoofBow{z}', [(0.65, 1.62, z), (0.5, 1.72, z), (0, 1.775, z), (-0.5, 1.72, z), (-0.65, 1.62, z)], 0.012, 'Frame', segs=6, rad=0.12)
# Fare meter on a bracket to the driver's left.
tube('MeterArm', [ws(0.52, 0.25), (0.48, 1.24, 0.85)], 0.01, 'Frame', segs=6, rad=0)
box('FareMeter', (0.12, 0.15, 0.08), (0.44, 1.28, 0.84), 'Black Plastic', bevel=0.01)
box('FareMeterFace', (0.08, 0.05, 0.004), (0.44, 1.3, 0.798), 'Signallight')
box('FareFlag', (0.02, 0.1, 0.04), (0.51, 1.37, 0.84), 'Chrome', bevel=0.004)

# ---- canvas hood ----------------------------------------------------------------------------
def hood_ring(z, k=1.0, dy=0.0):
    half = [(0.69, 1.585), (0.69, 1.64), (0.66, 1.72), (0.52, 1.785), (0.28, 1.815)]
    pts = [(x * k, y + dy) for x, y in half] + [(0.0, 1.822 + dy)] + [(-x * k, y + dy) for x, y in reversed(half)]
    return [(x, y, z) for x, y in pts]


hood = [hood_ring(0.98, 0.92, -0.05), hood_ring(0.95, 0.985, -0.01), hood_ring(0.85), hood_ring(0.3), hood_ring(-0.5),
        hood_ring(-1.25), hood_ring(-1.335, 0.99, -0.01), hood_ring(-1.365, 0.93, -0.05)]
loft('Hood', hood, 'Paint 2', subsurf=1, solid=0.02)
# Canvas side panels behind the passengers, each with a small window, and the back with its window.
for sx in (1, -1):
    side_panel(f'CanvasSide{sx}', [(-1.33, 0.75), (-0.52, 0.75), (-0.52, 1.62), (-1.33, 1.62)], sx * 0.655, sx * 0.672, 'Paint 2', bevel=0.006)
    side_panel(f'SideWin{sx}', [(-1.12, 1.2), (-0.72, 1.2), (-0.7, 1.45), (-1.1, 1.45)], sx * 0.671, sx * 0.676, 'Glass', bevel=0.003)
    side_panel(f'SideWinRim{sx}', [(-1.135, 1.185), (-0.705, 1.185), (-0.685, 1.465), (-1.115, 1.465)], sx * 0.669, sx * 0.674, 'Rubber')
    tube(f'CanvasHem{sx}', [(sx * 0.675, 1.58, 0.9), (sx * 0.675, 1.585, -1.3)], 0.009, 'Frame', segs=6, rad=0)
    tube(f'CanvasEdge{sx}', [(sx * 0.672, 0.76, -0.515), (sx * 0.672, 1.6, -0.515)], 0.01, 'Frame', segs=6, rad=0)
    tube(f'Strap{sx}', [(sx * 0.68, 1.6, -0.9), (sx * 0.68, 0.8, -0.9)], 0.006, 'Frame', segs=4, rad=0)
xy_panel('CanvasBack', [(-0.66, 0.75), (0.66, 0.75), (0.66, 1.6), (-0.66, 1.6)], -1.35, -1.335, 'Paint 2', bevel=0.005)
xy_panel('RearWin', [(-0.34, 1.18), (0.34, 1.18), (0.32, 1.44), (-0.32, 1.44)], -1.357, -1.35, 'Glass', bevel=0.003)
xy_panel('RearWinRim', [(-0.36, 1.165), (0.36, 1.165), (0.34, 1.455), (-0.34, 1.455)], -1.354, -1.349, 'Rubber')

# ---- finish: to Blender's frame, count, export ------------------------------------------------
for ob in list(coll.objects):
    if ob.type == 'MESH':
        if ob.parent is None:
            ob.data.transform(ob.matrix_basis)  # fold any loose transform into the mesh
            ob.matrix_basis = Matrix.Identity(4)
        ob.data.transform(TO_BLENDER)
    else:
        ob.location = TO_BLENDER @ ob.location  # wheel hubs: translation only

dg = bpy.context.evaluated_depsgraph_get()
tris = 0
for ob in coll.objects:
    if ob.type == 'MESH':
        e = ob.evaluated_get(dg)
        me = e.to_mesh()
        me.calc_loop_triangles()
        tris += len(me.loop_triangles)
        e.to_mesh_clear()
print('TRIANGLES', tris)

os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_apply=True, export_yup=True,
                          export_texcoords=False, export_cameras=False, export_lights=False, export_extras=False)
print('GLB', OUT, os.path.getsize(OUT))

# ---- preview renders --------------------------------------------------------------------------
if '--render' in sys.argv:
    os.makedirs(ART, exist_ok=True)
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 16
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 640, 400
    scene.view_settings.view_transform = 'AgX'
    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.62, 0.72, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.9
    scene.world = world
    bpy.ops.mesh.primitive_plane_add(size=30)
    gm = mat('Ground', 0x8a857c, rough=0.9)
    bpy.context.object.data.materials.append(gm)
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 4.0
    sun.data.angle = 0.1
    sun.rotation_euler = (math.radians(50), 0, math.radians(-35))
    coll.objects.link(sun)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    coll.objects.link(cam)
    scene.camera = cam
    views = {  # name: (game-space eye, game-space target, lens)
        'front34': ((2.6, 1.5, 3.3), (0, 0.85, 0.1), 35),
        'rear34': ((-2.6, 1.6, -3.3), (0, 0.85, -0.2), 35),
        'side': ((4.6, 1.0, 0.0), (0, 0.85, 0.0), 40),
        'interior': ((0.95, 1.55, -0.2), (-0.1, 0.95, 0.35), 20),
    }
    only = [a for a in sys.argv if a.startswith('--view=')]
    for name, (eye, tgt, lens) in views.items():
        if only and only[0][7:] != name:
            continue
        e, t = TO_BLENDER @ V(*eye), TO_BLENDER @ V(*tgt)
        cam.location = e
        cam.rotation_euler = (t - e).to_track_quat('-Z', 'Y').to_euler()
        cam.data.lens = lens
        scene.render.filepath = os.path.join(ART, f'auto_{name}.png')
        bpy.ops.render.render(write_still=True)
