"""
Places kit: low-poly street props for real Bhiwadi places (fuel stations, bus stops, ATMs,
shrines, faith markers, school gates, clinic light boxes, shop signboards, a water tower and a
public toilet block). Everything is built procedurally here, so the kit can be regenerated:

    /opt/blender-venv/bin/python tools/blender/places/places.py [--render]

writes public/models/city/places_kit.glb (and, with --render, preview PNGs under
artifacts/blender/places/).

Conventions (Blender, Z up): each prop is one object named after its kind, origin on the ground
at its centre, width along X, its front (the side facing the road) toward -Y. After glTF export
(+Y up) the front faces +Z. Plain base colours only (the game turns them into vertex colours and
draws every prop in one batch); materials whose names start with "glow" light up at night.
Each prop with a name board has a child plane "<kind>__sign" marking where the board goes (a 4:1
rectangle on the front); the game draws the real name there from its sign atlas.
"""
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
OUT = os.path.join(ROOT, 'public', 'models', 'city', 'places_kit.glb')
ART = os.path.join(ROOT, 'artifacts', 'blender', 'places')

# ---------------------------------------------------------------------------------------------
# Palette
# ---------------------------------------------------------------------------------------------
PALETTE = {
    'concrete': (0.62, 0.60, 0.56),
    'concrete_dark': (0.42, 0.41, 0.39),
    'plaster': (0.86, 0.83, 0.76),
    'white': (0.92, 0.92, 0.90),
    'steel': (0.55, 0.57, 0.60),
    'steel_dark': (0.22, 0.23, 0.25),
    'black': (0.06, 0.06, 0.07),
    'glass': (0.16, 0.24, 0.30),
    'green_paint': (0.13, 0.42, 0.26),
    'yellow_paint': (0.90, 0.68, 0.12),
    'blue_paint': (0.12, 0.30, 0.58),
    'red_paint': (0.70, 0.12, 0.10),
    'saffron': (0.95, 0.52, 0.08),
    'maroon': (0.45, 0.10, 0.09),
    'terracotta': (0.70, 0.36, 0.22),
    'roof_sheet': (0.48, 0.52, 0.50),
    'wood': (0.45, 0.30, 0.18),
    'board_back': (0.30, 0.31, 0.33),
    'door_green': (0.16, 0.33, 0.28),
    'tile_blue': (0.35, 0.55, 0.70),
    'gold': (0.85, 0.66, 0.22),
    'glow_white': (0.96, 0.96, 0.92),
    'glow_red': (0.85, 0.06, 0.06),
    'glow_green': (0.05, 0.62, 0.25),
    'glow_panel': (0.40, 0.75, 0.55),
}


def material(name):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    c = PALETTE[name]
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*c, 1)
    bsdf.inputs['Roughness'].default_value = 0.35 if name in ('glass', 'steel') else 0.8
    if name.startswith('glow'):
        bsdf.inputs['Emission Color'].default_value = (*c, 1)
        bsdf.inputs['Emission Strength'].default_value = 1.5
    m.diffuse_color = (*c, 1)
    return m


# ---------------------------------------------------------------------------------------------
# A tiny mesh builder: primitives with a material each, collected into one object per prop
# ---------------------------------------------------------------------------------------------
class Builder:
    def __init__(self):
        self.verts = []
        self.faces = []
        self.mats = []
        self.smooth = []
        self.names = []

    def _mat(self, name):
        if name not in self.names:
            self.names.append(name)
        return self.names.index(name)

    def add(self, verts, faces, mat, m=None, smooth=False):
        base = len(self.verts)
        mi = self._mat(mat)
        for v in verts:
            v = Vector(v)
            if m is not None:
                v = m @ v
            self.verts.append(tuple(v))
        for f in faces:
            self.faces.append(tuple(base + i for i in f))
            self.mats.append(mi)
            self.smooth.append(smooth)

    def box(self, mat, c, s, rz=0.0, rx=0.0, ry=0.0):
        """Box with centre c and size s, turned rx then ry then rz (radians) about its centre."""
        hx, hy, hz = s[0] / 2, s[1] / 2, s[2] / 2
        v = [(-hx, -hy, -hz), (hx, -hy, -hz), (hx, hy, -hz), (-hx, hy, -hz),
             (-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz)]
        f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        m = Matrix.Translation(c) @ Matrix.Rotation(rz, 4, 'Z') @ Matrix.Rotation(ry, 4, 'Y') @ Matrix.Rotation(rx, 4, 'X')
        self.add(v, f, mat, m)

    def frustum(self, mat, c, z0, z1, r0, r1, n=8, caps=True, smooth=False, sx=1.0, sy=1.0, rot=0.0):
        """Round (n-sided) frustum along Z from z0 (radius r0) to z1 (radius r1) at (c.x, c.y)."""
        v, f = [], []
        for i in range(n):
            a = rot + 2 * math.pi * i / n
            v.append((c[0] + math.cos(a) * r0 * sx, c[1] + math.sin(a) * r0 * sy, z0))
        for i in range(n):
            a = rot + 2 * math.pi * i / n
            v.append((c[0] + math.cos(a) * r1 * sx, c[1] + math.sin(a) * r1 * sy, z1))
        if r1 <= 1e-6:
            v = v[:n] + [(c[0], c[1], z1)]
            for i in range(n):
                f.append((i, (i + 1) % n, n))
            if caps:
                f.append(tuple(reversed(range(n))))
        else:
            for i in range(n):
                j = (i + 1) % n
                f.append((i, j, n + j, n + i))
            if caps:
                f.append(tuple(reversed(range(n))))
                f.append(tuple(range(n, 2 * n)))
        self.add(v, f, mat, smooth=smooth)

    def dome(self, mat, c, z0, r, h, n=10, rings=4, smooth=True, pointed=0.0):
        """Half dome (optionally an onion with a point) from z0 up, radius r, height h."""
        v, f = [], []
        for k in range(rings):
            t = k / rings
            ang = t * math.pi / 2
            rr = r * math.cos(ang) * (1 + 0.18 * pointed * math.sin(ang * 2))
            z = z0 + h * math.sin(ang)
            for i in range(n):
                a = 2 * math.pi * i / n
                v.append((c[0] + math.cos(a) * rr, c[1] + math.sin(a) * rr, z))
        top = len(v)
        v.append((c[0], c[1], z0 + h * (1 + 0.35 * pointed)))
        for k in range(rings - 1):
            for i in range(n):
                j = (i + 1) % n
                f.append((k * n + i, k * n + j, (k + 1) * n + j, (k + 1) * n + i))
        k = rings - 1
        for i in range(n):
            f.append((k * n + i, k * n + (i + 1) % n, top))
        f.append(tuple(reversed(range(n))))
        self.add(v, f, mat, smooth=smooth)

    def prism(self, mat, c, w, d, h):
        """Triangular gable prism: base width w along X, depth d along Y, apex h above c.z."""
        x, y, z = c
        v = [(x - w / 2, y - d / 2, z), (x + w / 2, y - d / 2, z), (x, y - d / 2, z + h),
             (x - w / 2, y + d / 2, z), (x + w / 2, y + d / 2, z), (x, y + d / 2, z + h)]
        f = [(0, 1, 2), (5, 4, 3), (0, 3, 4, 1), (1, 4, 5, 2), (2, 5, 3, 0)]
        self.add(v, f, mat)

    def flag(self, mat, x, y, z, length, height, t=0.02):
        """A triangular pennant from a pole at (x, y), top edge at z, pointing +X."""
        v = [(x, y - t, z), (x, y - t, z - height), (x + length, y - t, z - height * 0.35),
             (x, y + t, z), (x, y + t, z - height), (x + length, y + t, z - height * 0.35)]
        f = [(0, 1, 2), (5, 4, 3), (0, 2, 5, 3), (1, 4, 5, 2), (0, 3, 4, 1)]
        self.add(v, f, mat)

    def build(self, name):
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.verts, [], self.faces)
        me.update()
        for n in self.names:
            me.materials.append(material(n))
        for p, mi, sm in zip(me.polygons, self.mats, self.smooth):
            p.material_index = mi
            p.use_smooth = sm
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        return ob


def sign_slot(parent, kind, cx, cy, cz, w):
    """A 4:1 plane facing -Y, centred at (cx, cy, cz): where the name board is drawn."""
    h = w / 4
    me = bpy.data.meshes.new(f'{kind}__sign')
    me.from_pydata([(cx - w / 2, cy, cz - h / 2), (cx + w / 2, cy, cz - h / 2), (cx + w / 2, cy, cz + h / 2), (cx - w / 2, cy, cz + h / 2)], [], [(0, 1, 2, 3)])
    me.update()
    me.materials.append(material('white'))
    ob = bpy.data.objects.new(f'{kind}__sign', me)
    bpy.context.scene.collection.objects.link(ob)
    ob.parent = parent
    return ob


# ---------------------------------------------------------------------------------------------
# Props
# ---------------------------------------------------------------------------------------------

def fuel():
    """Forecourt canopy on four columns over two pump islands, the name on the front fascia."""
    b = Builder()
    W, D, H = 11.0, 7.4, 5.2
    for x in (-3.4, 3.4):
        for y in (-1.9, 1.9):
            b.box('white', (x, y, H / 2), (0.42, 0.42, H))
            b.box('red_paint', (x, y, 0.5), (0.46, 0.46, 1.0))  # painted foot band
    # Canopy: deck, deep fascia (two bands of colour) and lights underneath.
    b.box('white', (0, 0, H + 0.1), (W - 0.2, D - 0.2, 0.2))
    b.box('white', (0, 0, H + 0.55), (W, D, 0.5))
    b.box('blue_paint', (0, 0, H + 0.15), (W + 0.04, D + 0.04, 0.32))
    b.box('red_paint', (0, 0, H + 0.87), (W + 0.04, D + 0.04, 0.14))
    for x in (-3.8, -1.3, 1.3, 3.8):
        for y in (-2.2, 2.2):
            b.box('glow_white', (x, y, H - 0.01), (1.2, 0.35, 0.04))
    # Two islands, a pump on each, hoses hanging.
    for x in (-3.4, 3.4):
        b.box('concrete', (x, 0, 0.1), (1.2, 5.2, 0.2))
        b.box('yellow_paint', (x, -2.62, 0.1), (1.22, 0.06, 0.2))
        b.box('white', (x, 0, 0.2 + 0.8), (0.6, 1.1, 1.6))
        b.box('blue_paint', (x, 0, 1.75), (0.62, 1.12, 0.3))
        for s in (-1, 1):
            b.box('glow_panel', (x + s * 0.31, 0, 1.25), (0.02, 0.5, 0.35))
            b.box('black', (x + s * 0.32, -0.35, 0.95), (0.04, 0.06, 0.6))
            b.box('black', (x + s * 0.34, 0.35, 0.95), (0.08, 0.12, 0.12))
        b.frustum('yellow_paint', (x, 1.9, 0), 0.2, 1.0, 0.12, 0.12, n=6)  # bollards
        b.frustum('yellow_paint', (x, -1.9, 0), 0.2, 1.0, 0.12, 0.12, n=6)
    # Air/water point at the side.
    b.box('steel', (5.0, -2.8, 0.55), (0.35, 0.25, 1.1))
    ob = b.build('fuel')
    sign_slot(ob, 'fuel', 0, -D / 2 - 0.03, H + 0.55, 2.0)
    return ob


def bus_stop():
    """Painted steel shelter with a sloping sheet roof, a back panel, a bench and a name board."""
    b = Builder()
    W, D = 4.4, 1.7
    for x in (-W / 2 + 0.1, W / 2 - 0.1):
        for y, h in ((-D / 2 + 0.15, 2.55), (D / 2 - 0.1, 2.3)):
            b.box('yellow_paint', (x, y, h / 2), (0.09, 0.09, h))
    # Roof: a sheet sloping back, with a front fascia that carries the stop name.
    b.box('roof_sheet', (0, 0.05, 2.47), (W + 0.4, D + 0.5, 0.05), rx=math.radians(-8))
    b.box('green_paint', (0, -D / 2 - 0.18, 2.62), (W + 0.4, 0.06, 0.55))
    # Back panel: solid lower half, rail and an advert frame.
    b.box('green_paint', (0, D / 2 - 0.1, 0.65), (W - 0.2, 0.05, 0.9))
    b.box('yellow_paint', (0, D / 2 - 0.1, 1.15), (W - 0.2, 0.08, 0.08))
    b.box('steel_dark', (0, D / 2 - 0.1, 1.7), (2.2, 0.06, 1.0))
    b.box('glow_white', (0, D / 2 - 0.14, 1.7), (2.0, 0.02, 0.85))
    # Side panels.
    for x in (-W / 2 + 0.1, W / 2 - 0.1):
        b.box('green_paint', (x, 0.1, 0.65), (0.04, D - 0.4, 0.9))
    # Bench: steel slats on legs.
    for i in range(3):
        b.box('steel', (0, 0.15 + i * 0.13, 0.48), (W - 0.6, 0.1, 0.04))
    for x in (-1.5, 0, 1.5):
        b.box('steel_dark', (x, 0.28, 0.24), (0.06, 0.4, 0.48))
    b.box('concrete', (0, 0.05, 0.05), (W + 0.3, D + 0.3, 0.1))
    ob = b.build('bus_stop')
    sign_slot(ob, 'bus_stop', 0, -D / 2 - 0.22, 2.62, 2.0)
    return ob


def atm():
    """A small cash kiosk: glazed front, a lit band with the name, the machine inside."""
    b = Builder()
    W, D, H = 1.9, 1.9, 2.75
    b.box('concrete', (0, 0, 0.1), (W + 0.3, D + 0.3, 0.2))
    b.box('plaster', (0, 0.05, H / 2 + 0.1), (W, D - 0.1, H))
    b.box('glass', (0, -D / 2 + 0.02, 1.2), (W - 0.3, 0.04, 1.9))
    b.box('steel', (0, -D / 2 + 0.01, 1.2), (0.05, 0.05, 1.9))
    b.box('blue_paint', (0, -D / 2 + 0.03, H - 0.05), (W + 0.06, 0.12, 0.55))
    b.box('white', (0, 0, H + 0.2), (W + 0.15, D + 0.05, 0.1))
    b.box('steel_dark', (0, 0.4, 0.95), (0.7, 0.6, 1.5))
    b.box('glow_panel', (0, 0.09, 1.3), (0.4, 0.02, 0.3))
    b.box('steel', (W / 2 + 0.25, 0.4, 0.45), (0.3, 0.5, 0.7))  # AC unit
    ob = b.build('atm')
    sign_slot(ob, 'atm', 0, -D / 2 - 0.04, H - 0.05, 1.6)
    return ob


def shrine():
    """A small roadside mandir: plinth, a little cella with a spire, a kalash and a pennant."""
    b = Builder()
    b.box('white', (0, 0, 0.25), (1.5, 1.5, 0.5))
    b.box('saffron', (0, 0, 0.53), (1.56, 1.56, 0.06))
    b.box('white', (0, 0.05, 0.95), (1.05, 1.0, 0.8))
    b.box('maroon', (0, -0.46, 0.9), (0.55, 0.04, 0.6))  # the niche
    b.box('glow_white', (0, -0.44, 0.95), (0.25, 0.02, 0.3))  # lamp in the niche
    # Shikhara: stepped, tapering spire.
    b.box('saffron', (0, 0.05, 1.42), (1.15, 1.1, 0.14))
    b.frustum('saffron', (0, 0.05), 1.49, 2.45, 0.62, 0.16, n=4, rot=math.pi / 4)
    b.frustum('white', (0, 0.05), 1.49, 1.62, 0.66, 0.6, n=4, rot=math.pi / 4)
    b.frustum('gold', (0, 0.05), 2.45, 2.62, 0.14, 0.06, n=6)
    b.dome('gold', (0, 0.05), 2.62, 0.09, 0.12, n=6, rings=2)
    b.frustum('steel_dark', (0.45, 0.4), 0.5, 3.3, 0.02, 0.02, n=4, caps=False)
    b.flag('saffron', 0.45, 0.4, 3.28, 0.55, 0.35)
    ob = b.build('temple')
    sign_slot(ob, 'temple', 0, -0.77, 0.27, 1.1)
    return ob


def nishan():
    """A Nishan Sahib: a tall cloth-wrapped flagpole on a stepped white plinth."""
    b = Builder()
    b.box('white', (0, 0, 0.2), (2.0, 2.0, 0.4))
    b.box('white', (0, 0, 0.55), (1.4, 1.4, 0.3))
    b.box('tile_blue', (0, 0, 0.72), (1.0, 1.0, 0.04))
    b.frustum('saffron', (0, 0), 0.7, 10.0, 0.13, 0.09, n=8, smooth=True)
    b.frustum('steel', (0, 0), 10.0, 10.25, 0.1, 0.1, n=8)
    # A simple steel spearhead finial.
    b.frustum('steel', (0, 0), 10.25, 10.85, 0.12, 0.0, n=4)
    b.flag('saffron', 0.09, 0, 9.8, 1.9, 1.25, t=0.015)
    ob = b.build('gurudwara')
    sign_slot(ob, 'gurudwara', 0, -1.02, 0.22, 1.4)
    return ob


def minaret():
    """A small minaret on a square base with a balcony and a little dome."""
    b = Builder()
    b.box('white', (0, 0, 0.7), (1.6, 1.6, 1.4))
    b.box('green_paint', (0, 0, 1.45), (1.7, 1.7, 0.1))
    b.frustum('white', (0, 0), 1.5, 5.2, 0.55, 0.45, n=8)
    b.frustum('green_paint', (0, 0), 3.4, 3.55, 0.48, 0.48, n=8)
    # Balcony and lantern.
    b.frustum('white', (0, 0), 5.2, 5.4, 0.7, 0.75, n=8)
    b.frustum('white', (0, 0), 5.4, 5.65, 0.75, 0.75, n=8, caps=False)
    b.frustum('white', (0, 0), 5.4, 6.25, 0.4, 0.4, n=8)
    b.box('black', (0, -0.38, 5.85), (0.18, 0.06, 0.4))
    b.dome('green_paint', (0, 0), 6.25, 0.48, 0.55, n=10, rings=4, pointed=1.0)
    b.frustum('gold', (0, 0), 6.95, 7.4, 0.03, 0.03, n=4, caps=False)
    b.dome('gold', (0, 0), 7.4, 0.07, 0.08, n=6, rings=2)
    # Arched niche on the base.
    b.box('green_paint', (0, -0.81, 0.85), (0.6, 0.04, 0.9))
    ob = b.build('mosque')
    sign_slot(ob, 'mosque', 0, -0.83, 0.25, 1.2)
    return ob


def chapel_gable():
    """A small gable front with an arched niche, topped by a cross."""
    b = Builder()
    W = 2.6
    b.box('plaster', (0, 0, 1.0), (W, 0.6, 2.0))
    b.prism('plaster', (0, 0, 2.0), W + 0.1, 0.62, 1.1)
    b.prism('terracotta', (0, 0.02, 2.03), W + 0.3, 0.7, 1.2)
    b.box('plaster', (0, 0, 2.0), (W - 0.6, 0.6, 0.05))
    b.box('blue_paint', (0, -0.31, 1.15), (0.8, 0.04, 1.3))
    b.dome('blue_paint', (0, -0.31), 1.8, 0.4, 0.4, n=8, rings=2, smooth=False)  # round arch head
    b.box('glow_white', (0, -0.33, 1.15), (0.3, 0.02, 0.5))
    # The cross.
    b.box('white', (0, 0, 3.6), (0.12, 0.12, 0.95))
    b.box('white', (0, 0, 3.75), (0.55, 0.12, 0.12))
    b.box('concrete', (0, 0, 0.08), (W + 0.4, 0.9, 0.16))
    ob = b.build('church')
    sign_slot(ob, 'church', 0, -0.32, 0.55, 1.4)
    return ob


def school_gate():
    """Two masonry pillars and a beam across with the school's name: the gateway to the compound."""
    b = Builder()
    for x in (-3.6, 3.6):
        b.box('plaster', (x, 0, 1.75), (0.7, 0.7, 3.5))
        b.box('terracotta', (x, 0, 3.58), (0.85, 0.85, 0.16))
        b.frustum('white', (x, 0), 3.66, 4.0, 0.25, 0.08, n=4, rot=math.pi / 4)
        b.box('terracotta', (x, 0, 0.12), (0.8, 0.8, 0.24))
    b.box('plaster', (0, 0, 3.05), (6.5, 0.4, 0.9))
    b.box('blue_paint', (0, -0.21, 3.05), (6.3, 0.04, 0.8))
    # Gates swung open against the pillars: frame and bars.
    for s in (-1, 1):
        x0 = s * 3.15
        b.box('steel_dark', (x0, -0.9, 1.0), (0.05, 1.8, 0.05))
        b.box('steel_dark', (x0, -0.9, 0.15), (0.05, 1.8, 0.05))
        b.box('steel_dark', (x0, -0.9, 1.4), (0.05, 1.8, 0.05))
        for k in range(7):
            b.box('steel_dark', (x0, -0.05 - k * 0.28, 0.78), (0.04, 0.04, 1.3))
    ob = b.build('school')
    sign_slot(ob, 'school', 0, -0.24, 3.05, 3.0)
    return ob


def cross_box(kind, glow):
    """A double-sided light box with a cross on a pole, the name board below it."""
    b = Builder()
    b.frustum('steel_dark', (0, 0), 0, 3.6, 0.05, 0.05, n=6)
    b.box('concrete', (0, 0, 0.12), (0.4, 0.4, 0.24))
    b.box('white', (0, 0, 3.15), (0.95, 0.22, 0.95))
    for y in (-0.115, 0.115):
        b.box(glow, (0, y, 3.15), (0.7, 0.02, 0.22))
        b.box(glow, (0, y, 3.15), (0.22, 0.02, 0.7))
    # Name board on a bracket below.
    b.box('steel_dark', (0, 0, 2.3), (0.08, 0.08, 0.6))
    b.box('board_back', (0, 0.02, 2.2), (1.7, 0.06, 0.48))
    ob = b.build(kind)
    sign_slot(ob, kind, 0, -0.015, 2.2, 1.6)
    return ob


def shop_sign():
    """A shop signboard on two posts: steel frame, solid back, the name on the front."""
    b = Builder()
    W, H, Z = 2.9, 0.78, 2.35
    for x in (-W / 2 + 0.08, W / 2 - 0.08):
        b.box('steel_dark', (x, 0.05, Z / 2), (0.07, 0.07, Z + H / 2))
        b.box('concrete', (x, 0.05, 0.08), (0.22, 0.22, 0.16))
    b.box('board_back', (0, 0.05, Z), (W, 0.06, H))
    b.box('steel', (0, 0.0, Z + H / 2), (W + 0.04, 0.09, 0.05))
    b.box('steel', (0, 0.0, Z - H / 2), (W + 0.04, 0.09, 0.05))
    b.box('steel', (-W / 2, 0.0, Z), (0.05, 0.09, H))
    b.box('steel', (W / 2, 0.0, Z), (0.05, 0.09, H))
    ob = b.build('shop')
    sign_slot(ob, 'shop', 0, -0.035, Z, 2.72)
    return ob


def water_tower():
    """An elevated concrete reservoir: a ring of columns with bracing, a round tank on top."""
    b = Builder()
    n, R, Hc = 6, 2.7, 12.0
    pts = [(math.cos(2 * math.pi * i / n) * R, math.sin(2 * math.pi * i / n) * R) for i in range(n)]
    for x, y in pts:
        b.box('concrete', (x, y, Hc / 2), (0.5, 0.5, Hc))
        b.box('concrete_dark', (x, y, 0.3), (0.8, 0.8, 0.6))
    # Ring beams at three levels.
    for z in (4.0, 8.0, Hc):
        for i in range(n):
            (x0, y0), (x1, y1) = pts[i], pts[(i + 1) % n]
            L = math.hypot(x1 - x0, y1 - y0)
            b.box('concrete', ((x0 + x1) / 2, (y0 + y1) / 2, z), (L, 0.35, 0.45), rz=math.atan2(y1 - y0, x1 - x0))
    # Central shaft with the pipes, and a ladder up one column.
    b.frustum('concrete_dark', (0, 0), 0, Hc, 0.6, 0.6, n=8)
    for k in range(int(Hc / 0.5)):
        b.box('steel_dark', (R + 0.35, 0, 0.3 + k * 0.5), (0.04, 0.5, 0.04))
    b.box('steel_dark', (R + 0.35, -0.25, Hc / 2), (0.04, 0.04, Hc))
    b.box('steel_dark', (R + 0.35, 0.25, Hc / 2), (0.04, 0.04, Hc))
    # Tank: conical bottom, cylinder walls with a lip, shallow dome roof.
    b.frustum('concrete', (0, 0), Hc - 0.2, Hc + 1.2, 2.4, 4.3, n=16, smooth=True)
    b.frustum('plaster', (0, 0), Hc + 1.2, Hc + 4.4, 4.3, 4.3, n=16, smooth=True, caps=False)
    b.frustum('concrete_dark', (0, 0), Hc + 1.15, Hc + 1.45, 4.45, 4.45, n=16)
    b.frustum('concrete_dark', (0, 0), Hc + 4.3, Hc + 4.55, 4.5, 4.5, n=16)
    b.dome('concrete', (0, 0), Hc + 4.55, 4.5, 1.1, n=16, rings=3)
    b.frustum('concrete_dark', (0, 0), Hc + 5.55, Hc + 6.0, 0.6, 0.6, n=8)
    # Railing round the walkway at the base of the tank.
    b.frustum('steel_dark', (0, 0), Hc + 2.2, Hc + 2.25, 4.75, 4.75, n=16, caps=False)
    b.frustum('concrete_dark', (0, 0), Hc + 1.45, Hc + 1.55, 4.8, 4.8, n=16)
    ob = b.build('water_tower')
    return ob


def toilet_block():
    """A public toilet block: two doors, a lit sign above them, a tank on the roof."""
    b = Builder()
    W, D, H = 4.6, 3.0, 2.9
    b.box('concrete', (0, 0, 0.12), (W + 0.4, D + 0.6, 0.24))
    b.box('plaster', (0, 0, H / 2 + 0.2), (W, D, H))
    b.box('tile_blue', (0, -D / 2 - 0.01, 0.75), (W, 0.02, 1.1))
    b.box('white', (0, 0, H + 0.28), (W + 0.5, D + 0.5, 0.16))
    for x in (-1.1, 1.1):
        b.box('door_green', (x, -D / 2 - 0.03, 1.2), (0.9, 0.04, 2.0))
        b.box('black', (x, -D / 2 - 0.02, 2.55), (0.9, 0.04, 0.22))  # vent slit
    b.box('plaster', (0, -D / 2 - 0.4, 0.3), (W - 0.6, 0.6, 0.15))  # step
    b.frustum('black', (1.2, 0.5), H + 0.36, H + 1.4, 0.55, 0.55, n=10, smooth=True)
    b.dome('black', (1.2, 0.5), H + 1.4, 0.55, 0.18, n=10, rings=2)
    ob = b.build('toilets')
    sign_slot(ob, 'toilets', 0, -D / 2 - 0.04, 2.55 + 0.0, 1.2)
    return ob


PROPS = [fuel, bus_stop, atm, shrine, nishan, minaret, chapel_gable, school_gate,
         lambda: cross_box('hospital', 'glow_red'), lambda: cross_box('pharmacy', 'glow_green'),
         shop_sign, water_tower, toilet_block]


def triangles(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    obs = [f() for f in PROPS]
    for ob in obs:
        print(f'{ob.name:12s} {triangles(ob):5d} tris')
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_apply=True, export_yup=True,
                              export_materials='EXPORT', export_normals=True, export_texcoords=False)
    print('wrote', OUT, os.path.getsize(OUT), 'bytes')
    if '--render' in sys.argv:
        render(obs)


def render(obs):
    """A line-up of every prop, lit by a sun, for checking the look."""
    os.makedirs(ART, exist_ok=True)
    sc = bpy.context.scene
    x = 0.0
    tops = [o for o in obs if o.parent is None]
    for o in tops:
        w = o.dimensions.x
        o.location.x = x + w / 2
        x += w + 1.5
    total = x
    ground = bpy.data.meshes.new('ground')
    ground.from_pydata([(-20, -30, 0), (total + 20, -30, 0), (total + 20, 30, 0), (-20, 30, 0)], [], [(0, 1, 2, 3)])
    g = bpy.data.objects.new('ground', ground)
    sc.collection.objects.link(g)
    gm = bpy.data.materials.new('ground')
    gm.use_nodes = True
    gm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.55, 0.48, 0.38, 1)
    ground.materials.append(gm)
    sun = bpy.data.lights.new('sun', 'SUN')
    sun.energy = 4.0
    so = bpy.data.objects.new('sun', sun)
    so.rotation_euler = (math.radians(50), 0, math.radians(-35))
    sc.collection.objects.link(so)
    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.65, 0.8, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8
    sc.world = world
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = 12
    sc.cycles.use_denoising = True
    sc.render.resolution_x, sc.render.resolution_y = 1280, 480
    sc.view_settings.view_transform = 'AgX'

    def shoot(name, loc, target, lens):
        cam = bpy.data.cameras.new(name)
        cam.lens = lens
        co = bpy.data.objects.new(name, cam)
        sc.collection.objects.link(co)
        co.location = loc
        d = Vector(target) - Vector(loc)
        co.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
        sc.camera = co
        sc.render.filepath = os.path.join(ART, name + '.png')
        bpy.ops.render.render(write_still=True)

    # Front view of the whole kit, then two closer views.
    shoot('kit_front', (total / 2, -62, 14), (total / 2, 0, 4), 32)
    half = total * 0.45
    shoot('kit_left', (half * 0.45, -24, 5), (half * 0.45, 0, 2.2), 26)
    shoot('kit_right', (total - half * 0.55, -26, 6), (total - half * 0.55, 0, 3.5), 26)


main()
