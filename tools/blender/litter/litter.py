"""
Street litter and rubbish kit for Bhiwadi -> public/models/city/litter_kit.glb

Run:  /opt/blender-venv/bin/python tools/blender/litter/litter.py [--render]

Everything is built procedurally from low-poly primitives with per-face (corner) vertex colours,
so the game can draw the whole kit with one vertex-coloured material per pass. One object per
kit piece, origin at the centre of its base, +X along the kerb for the strip-shaped pieces.

Pieces (names are what src/world/Litter.ts looks up):
  heap_a, heap_b, heap_c   garbage heaps (mixed bags, plastics, cardboard, organic muck)
  litter_a, litter_b, litter_c   near-flat scattered litter strips (bottles, bags, cups, wrappers)
  dhalao                   masonry garbage enclosure (open front) overflowing onto the ground
  bin_green, bin_blue      large wheeled community bins with bags piled on top and around
  rubble                   construction rubble with broken bricks and concrete lumps
  scrap                    drums, pallets, corrugated sheet and slag (industrial yards)
  burnt                    burnt patch of ash and charred scraps (decal, flat)
"""
import math
import os
import random
import sys

import bpy  # noqa: I001 (bpy must load before bmesh/mathutils)
import bmesh
from mathutils import Euler, Matrix, Vector, noise

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
OUT = os.path.join(REPO, 'public', 'models', 'city', 'litter_kit.glb')
ART = os.path.join(REPO, 'artifacts', 'blender', 'litter')


def hexc(h, k=1.0):
    return ((h >> 16 & 255) / 255 * k, (h >> 8 & 255) / 255 * k, (h & 255) / 255 * k, 1.0)


# Palette (sRGB). Dusty, sun-faded: nothing at full saturation except a few fresh wrappers.
DUST = [0x6e5d48, 0x5f503e, 0x7a6a55, 0x66594a]
MUCK = [0x3b3328, 0x463b2c, 0x2f2a22, 0x4f4636]
ASH = [0x5e5a55, 0x4a4743, 0x6b665f]
BAG_BLACK = 0x26262a
BAG_WHITE = 0xd8d5cc
PLASTIC = [0x2f6fb5, 0xd35a8a, 0x3f9a4e, 0xd8b52e, 0xb53a2e, 0xdf7a28, 0x68b6d6, 0x8a4fa8, 0xe8e4da, 0x2a2a2e]
CARD = [0xa8845a, 0x9c7a50, 0xb89466]
PAPER = [0xd8d0b8, 0xcfc6ae, 0xe6e0cc]
BOTTLE = [0x9cc9d6, 0xb9dde6, 0x7fb08c, 0xe0e4e2]
VEG = [0x5a6e2c, 0x6b7a33, 0x7c5a2a]


class Part:
    """A mesh being assembled: geometry plus one colour per face corner."""

    def __init__(self, name, seed):
        self.name = name
        self.bm = bmesh.new()
        self.col = self.bm.loops.layers.color.new('Col')
        self.r = random.Random(seed)

    def pick(self, pal):
        return pal[self.r.randrange(len(pal))]

    def add(self, verts, faces, colours, m=Matrix.Identity(4)):
        """verts: list of Vector; faces: tuples of indices; colours: one hex per face (or one for all)."""
        vs = [self.bm.verts.new(m @ Vector(v)) for v in verts]
        for i, f in enumerate(faces):
            try:
                face = self.bm.faces.new([vs[k] for k in f])
            except ValueError:
                continue
            c = colours[i] if isinstance(colours, (list, tuple)) else colours
            rgba = hexc(c) if isinstance(c, int) else c
            for loop in face.loops:
                loop[self.col] = rgba
        return vs

    # ---- primitives -----------------------------------------------------------------------
    def box(self, sx, sy, sz, m, colour, shade=True):
        x, y, z = sx / 2, sy / 2, sz / 2
        v = [(-x, -y, -z), (x, -y, -z), (x, y, -z), (-x, y, -z), (-x, -y, z), (x, -y, z), (x, y, z), (-x, y, z)]
        f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        cols = [colour] * 6
        if shade and isinstance(colour, int):
            # Slightly darker bottom and sides, so instanced boxes do not read as flat stickers.
            cols = [shade_hex(colour, 0.7), colour, shade_hex(colour, 0.9), shade_hex(colour, 0.85), shade_hex(colour, 0.92), shade_hex(colour, 0.88)]
        self.add(v, f, cols, m)

    def cyl(self, r0, r1, h, n, m, colour, cap_top=True, cap_bot=True, cap_col=None):
        v = []
        for k in range(n):
            a = 2 * math.pi * k / n
            v.append((math.cos(a) * r0, math.sin(a) * r0, 0))
        for k in range(n):
            a = 2 * math.pi * k / n
            v.append((math.cos(a) * r1, math.sin(a) * r1, h))
        f = [(k, (k + 1) % n, n + (k + 1) % n, n + k) for k in range(n)]
        cols = [colour] * n
        if cap_top:
            f.append(tuple(n + k for k in range(n)))
            cols.append(cap_col if cap_col is not None else colour)
        if cap_bot:
            f.append(tuple(reversed(range(n))))
            cols.append(cap_col if cap_col is not None else colour)
        self.add(v, f, cols, m)

    def lump(self, rx, ry, rz, m, colour, jitter=0.22, tint=None):
        """A squashed, jittered icosahedron (20 triangles): a tied bag, a lump of muck or slag."""
        t = (1 + 5 ** 0.5) / 2
        base = [(-1, t, 0), (1, t, 0), (-1, -t, 0), (1, -t, 0), (0, -1, t), (0, 1, t), (0, -1, -t), (0, 1, -t), (t, 0, -1), (t, 0, 1), (-t, 0, -1), (-t, 0, 1)]
        f = [(0, 11, 5), (0, 5, 1), (0, 1, 7), (0, 7, 10), (0, 10, 11), (1, 5, 9), (5, 11, 4), (11, 10, 2), (10, 7, 6), (7, 1, 8),
             (3, 9, 4), (3, 4, 2), (3, 2, 6), (3, 6, 8), (3, 8, 9), (4, 9, 5), (2, 4, 11), (6, 2, 10), (8, 6, 7), (9, 8, 1)]
        v = []
        for (x, y, z) in base:
            l = math.sqrt(x * x + y * y + z * z)
            j = 1 + (self.r.random() - 0.5) * 2 * jitter
            v.append((x / l * rx * j, y / l * ry * j, z / l * rz * j))
        cols = []
        for k in range(len(f)):
            c = colour
            if tint and self.r.random() < 0.3:
                c = tint
            cols.append(shade_hex(c, 0.82 + self.r.random() * 0.3))
        self.add(v, f, cols, m)

    def quad(self, sx, sy, m, colour, bend=0.0):
        """A flat scrap (wrapper, paper, flattened carton), optionally creased along its middle."""
        x, y = sx / 2, sy / 2
        v = [(-x, -y, 0), (0, -y, bend), (x, -y, 0), (x, y, 0), (0, y, bend), (-x, y, 0)]
        self.add(v, [(0, 1, 4, 5), (1, 2, 3, 4)], [colour, shade_hex(colour, 0.85)], m)

    def tri(self, pts, colour):
        self.add([Vector(p) for p in pts], [(0, 1, 2)], colour)

    def finish(self):
        bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts, dist=1e-5)
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)
        me = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(me)
        self.bm.free()
        for p in me.polygons:
            p.use_smooth = False
        col = me.color_attributes.get('Col')
        if col is not None:
            me.color_attributes.active_color = col
            me.color_attributes.render_color_index = me.color_attributes.find('Col')
        ob = bpy.data.objects.new(self.name, me)
        bpy.context.scene.collection.objects.link(ob)
        me.materials.append(MATERIAL)
        return ob


def shade_hex(h, k):
    r, g, b = (h >> 16 & 255), (h >> 8 & 255), (h & 255)
    r, g, b = (min(255, int(c * k)) for c in (r, g, b))
    return (r << 16) | (g << 8) | b


def mix_hex(a, b, t):
    ca = [(a >> s & 255) for s in (16, 8, 0)]
    cb = [(b >> s & 255) for s in (16, 8, 0)]
    c = [int(ca[i] + (cb[i] - ca[i]) * t) for i in range(3)]
    return (c[0] << 16) | (c[1] << 8) | c[2]


def M(loc=(0, 0, 0), rot=(0, 0, 0), scale=1.0):
    return Matrix.Translation(Vector(loc)) @ Euler(rot).to_matrix().to_4x4() @ Matrix.Scale(scale, 4)


# ------------------------------------------------------------------------------------------
# Mounds: lobed, multi-peaked surfaces (not blobs), with items strewn over them
# ------------------------------------------------------------------------------------------
class Mound:
    def __init__(self, cx, cy, rx, ry, h, lobes, phase, seed, rough=0.22, peak=(0.0, 0.0)):
        self.c = Vector((cx, cy))
        self.rx, self.ry, self.h = rx, ry, h
        self.lobes, self.phase, self.seed, self.rough = lobes, phase, seed, rough
        self.peak = Vector(peak)

    def radius(self, a):
        return 1 + 0.16 * math.sin(self.lobes * a + self.phase) + 0.09 * math.sin((self.lobes + 3) * a + self.phase * 2.3)

    def height(self, x, y):
        dx, dy = (x - self.c.x) / self.rx, (y - self.c.y) / self.ry
        a = math.atan2(dy, dx)
        t = math.hypot(dx, dy) / self.radius(a)
        if t >= 1:
            return -1.0
        # Peak pushed off-centre: heaps are tipped from one side.
        off = (Vector((dx, dy)) - self.peak * (1 - t)).length / self.radius(a)
        prof = max(0.0, 1 - min(1.0, off) ** 1.7) ** 0.85
        n = noise.noise(Vector((x * 1.9 + self.seed, y * 1.9, self.seed * 0.37)))
        return self.h * prof * (1 + self.rough * n) - 0.04 * t


def surface(mounds, x, y):
    return max(m.height(x, y) for m in mounds)


def mound_mesh(p, mounds, rx, ry, cx=0.0, cy=0.0, n=9, palette=None, sink=0.05):
    """A height-field grid over the mounds' bounds, keeping only cells that rise above the ground."""
    xs = [cx - rx + 2 * rx * i / n for i in range(n + 1)]
    ys = [cy - ry + 2 * ry * j / n for j in range(n + 1)]
    H = [[surface(mounds, x, y) for x in xs] for y in ys]
    verts, faces, cols, idx = [], [], [], {}

    def vid(i, j):
        if (i, j) not in idx:
            # Irregular grid: nudge interior points so the facets do not line up.
            jx = (p.r.random() - 0.5) * (2 * rx / n) * 0.25
            jy = (p.r.random() - 0.5) * (2 * ry / n) * 0.25
            x, y = xs[i] + jx, ys[j] + jy
            z = max(-sink, surface(mounds, x, y))
            idx[(i, j)] = len(verts)
            verts.append((x, y, z))
        return idx[(i, j)]

    for j in range(n):
        for i in range(n):
            hs = [H[j][i], H[j][i + 1], H[j + 1][i + 1], H[j + 1][i]]
            if max(hs) <= 0:
                continue
            q = [vid(i, j), vid(i + 1, j), vid(i + 1, j + 1), vid(i, j + 1)]
            # Split each cell along a random diagonal: two triangles, each with its own colour.
            if p.r.random() < 0.5:
                tris = [(q[0], q[1], q[2]), (q[0], q[2], q[3])]
            else:
                tris = [(q[0], q[1], q[3]), (q[1], q[2], q[3])]
            for t in tris:
                faces.append(t)
                cx_ = sum(verts[k][0] for k in t) / 3
                cy_ = sum(verts[k][1] for k in t) / 3
                cols.append(palette(cx_, cy_, max(hs)))
    p.add([Vector(v) for v in verts], faces, cols)


def on_surface(p, mounds, rx, ry, cx=0.0, cy=0.0, inner=0.85):
    for _ in range(40):
        x = cx + (p.r.random() * 2 - 1) * rx * inner
        y = cy + (p.r.random() * 2 - 1) * ry * inner
        z = surface(mounds, x, y)
        if z > 0.02:
            return x, y, z
    return cx, cy, 0.0


def garbage_palette(p, plastic_share=0.14, seed=0.0):
    """Rotting muck, dust and ash in patches, with bits of plastic, bags and paper showing through."""
    def f(x, y, h):
        r = p.r.random()
        if r < plastic_share:
            return shade_hex(p.pick(PLASTIC), 0.6 + p.r.random() * 0.25)
        if r < plastic_share + 0.1:
            return shade_hex(p.pick([BAG_BLACK, BAG_BLACK, BAG_WHITE]), 0.8 + p.r.random() * 0.2)
        if r < plastic_share + 0.16:
            return p.pick(CARD + PAPER)
        n = noise.noise(Vector((x * 0.9 + seed, y * 0.9, 3.7 + seed)))
        base = p.pick(MUCK) if n > 0.12 else p.pick(ASH) if n < -0.35 else p.pick(DUST)
        return shade_hex(base, 0.9 + p.r.random() * 0.2)
    return f


def strew_garbage(p, mounds, rx, ry, n_bags, n_boxes, n_bits, n_bottles, cx=0.0, cy=0.0):
    for _ in range(n_bags):
        x, y, z = on_surface(p, mounds, rx, ry, cx, cy)
        s = 0.13 + p.r.random() * 0.13
        c = p.pick([BAG_BLACK, BAG_BLACK, BAG_BLACK, BAG_WHITE, BAG_WHITE, 0x2f6fb5, 0xb0587e, 0x3f8a4e, 0x9a8a3a])
        p.lump(s * 1.2, s, s * 0.75, M((x, y, z + s * 0.25), (p.r.random() * 0.6, p.r.random() * 0.6, p.r.random() * 6)), shade_hex(c, 0.85), 0.3)
    for _ in range(n_boxes):
        x, y, z = on_surface(p, mounds, rx, ry, cx, cy)
        p.box(0.3 + p.r.random() * 0.3, 0.25 + p.r.random() * 0.2, 0.08 + p.r.random() * 0.12,
              M((x, y, z + 0.03), ((p.r.random() - 0.5) * 0.8, (p.r.random() - 0.5) * 0.8, p.r.random() * 6)), p.pick(CARD))
    for _ in range(n_bits):
        x, y, z = on_surface(p, mounds, rx, ry, cx, cy)
        p.quad(0.12 + p.r.random() * 0.22, 0.1 + p.r.random() * 0.16,
               M((x, y, z + 0.03), ((p.r.random() - 0.5) * 1.2, (p.r.random() - 0.5) * 1.2, p.r.random() * 6)),
               p.pick(PLASTIC + PAPER), bend=0.03)
    for _ in range(n_bottles):
        x, y, z = on_surface(p, mounds, rx, ry, cx, cy)
        p.cyl(0.045, 0.045, 0.26, 5, M((x, y, z + 0.03), (math.pi / 2, 0, p.r.random() * 6)), p.pick(BOTTLE), cap_top=False, cap_bot=False)


def heap(name, seed, rx, ry, h, bags, boxes, bits, bottles, sub=2):
    p = Part(name, seed)
    r = p.r
    mounds = [Mound(0, 0, rx * 0.8, ry * 0.8, h, 3 + r.randrange(3), r.random() * 6, seed, peak=(r.uniform(-0.3, 0.3), r.uniform(-0.3, 0.3)))]
    for k in range(sub):
        a = r.random() * 6.28
        mounds.append(Mound(math.cos(a) * rx * 0.45, math.sin(a) * ry * 0.45, rx * r.uniform(0.35, 0.5), ry * r.uniform(0.35, 0.5),
                            h * r.uniform(0.45, 0.8), 3, r.random() * 6, seed + k + 1))
    mound_mesh(p, mounds, rx * 1.05, ry * 1.05, n=10, palette=garbage_palette(p, seed=seed))
    strew_garbage(p, mounds, rx, ry, bags, boxes, bits, bottles)
    # Spill around the foot of the heap: a few loose scraps on the ground.
    for _ in range(6):
        a = r.random() * 6.28
        d = r.uniform(1.0, 1.35)
        p.quad(0.15 + r.random() * 0.2, 0.1 + r.random() * 0.15, M((math.cos(a) * rx * d, math.sin(a) * ry * d, 0.015), (0, 0, r.random() * 6)), p.pick(PLASTIC + PAPER))
    return p.finish()


def litter(name, seed, length, width, n):
    """A strip of near-flat litter along a kerb (the kerb line is y = 0, the verge is +y)."""
    p = Part(name, seed)
    r = p.r
    for _ in range(n):
        x = (r.random() * 2 - 1) * length / 2
        # Most of it lies in the gutter, thinning out across the verge.
        y = width * (r.random() ** 1.8) - 0.15
        yaw = r.random() * 6.28
        k = r.random()
        if k < 0.22:  # flattened PET bottle (crushed, lying)
            p.cyl(0.05, 0.04, 0.3, 5, M((x, y, 0.03), (math.pi / 2, 0, yaw)) @ Matrix.Diagonal((1, 0.45, 1, 1)), p.pick(BOTTLE), cap_top=False, cap_bot=False)
        elif k < 0.45:  # plastic bag, rumpled
            c = p.pick([BAG_WHITE, BAG_WHITE, BAG_BLACK, 0x2f6fb5, 0xd35a8a, 0x3f9a4e, 0x68b6d6, 0xdf7a28])
            s = 0.28 + r.random() * 0.25
            v = [(-s, -s * 0.7, 0.01), (0, -s * 0.8, 0.05), (s, -s * 0.6, 0.01), (s * 0.9, s * 0.6, 0.02), (0, s * 0.7, 0.07), (-s * 0.8, s * 0.6, 0.01), (0, 0, 0.09)]
            f = [(0, 1, 6), (1, 2, 6), (2, 3, 6), (3, 4, 6), (4, 5, 6), (5, 0, 6)]
            p.add([Vector(q) for q in v], f, [shade_hex(c, 0.8 + 0.2 * r.random()) for _ in f], M((x, y, 0.005), (0, 0, yaw)))
        elif k < 0.58:  # tea cup / disposable cup, on its side
            p.cyl(0.035, 0.05, 0.11, 5, M((x, y, 0.045), (math.pi / 2, 0, yaw)), p.pick([0xe8e4da, 0xe8e4da, 0xc96a3a, 0xd8d0b8]), cap_top=False, cap_bot=True)
        elif k < 0.66:  # juice carton / tetra pack, squashed
            p.box(0.1, 0.06, 0.03, M((x, y, 0.015), (0, 0, yaw)), p.pick([0xd8b52e, 0x3f9a4e, 0xb53a2e, 0x2f6fb5]))
        else:  # wrappers, paper, gutka sachets
            c = p.pick(PLASTIC + PAPER + PAPER)
            p.quad(0.08 + r.random() * 0.22, 0.05 + r.random() * 0.14, M((x, y, 0.012), (0, 0, yaw)), c, bend=0.02)
    return p.finish()


def dhalao():
    """A municipal masonry garbage enclosure (dhalao): three plastered walls, open to the street, overflowing."""
    p = Part('dhalao', 71)
    r = p.r
    W, D, Hh, T = 5.0, 3.4, 1.8, 0.24
    plaster, stain, band = 0xc8bda4, 0x6b5f4e, 0x3d6b4a
    # Back wall (along x at y = D), side walls (along y at x = +-W/2). Front (y = 0) open to the road.
    for (cx, cy, sx, sy) in [(0, D - T / 2, W, T), (-W / 2 + T / 2, D / 2, T, D), (W / 2 - T / 2, D / 2, T, D)]:
        p.box(sx, sy, 0.55, M((cx, cy, 0.275)), stain)
        p.box(sx, sy, Hh - 0.75, M((cx, cy, 0.55 + (Hh - 0.75) / 2)), plaster)
        p.box(sx, sy, 0.2, M((cx, cy, Hh - 0.1)), band)
    # Pillars at the open ends, a touch proud of the walls.
    for sx in (-1, 1):
        p.box(0.36, 0.36, Hh + 0.12, M((sx * (W / 2 - T / 2), 0.1, (Hh + 0.12) / 2)), shade_hex(plaster, 0.92))
    # The heap inside, spilling out across the open front onto the road edge.
    mounds = [Mound(0, D * 0.55, W * 0.46, D * 0.5, 1.25, 4, 1.3, 71, peak=(0.1, 0.35)),
              Mound(-0.6, 0.1, 1.5, 1.1, 0.55, 3, 0.4, 72),
              Mound(1.1, -0.2, 1.1, 0.9, 0.38, 3, 2.2, 73)]
    pal = garbage_palette(p, 0.16, seed=7.0)
    mound_mesh(p, mounds, W / 2 - 0.05, 1.5 + D / 2, 0, D / 2 - 1.3, n=10, palette=pal)
    strew_garbage(p, mounds, W / 2 - 0.3, 1.3 + D / 2, 12, 4, 8, 4, 0, D / 2 - 1.0)
    for _ in range(8):
        p.quad(0.15 + r.random() * 0.2, 0.1 + r.random() * 0.15, M((r.uniform(-3, 3), r.uniform(-2.0, -1.0), 0.015), (0, 0, r.random() * 6)), p.pick(PLASTIC + PAPER))
    ob = p.finish()
    return ob


def community_bin(name, body, seed):
    """A big wheeled community bin (about 1100 l), lid flipped open, bags heaped in and around it."""
    p = Part(name, seed)
    r = p.r
    bw, bd, bh = 1.35, 1.05, 1.15
    z0 = 0.18
    # Tapered body: wider at the rim.
    v = [(-bw / 2 + 0.07, -bd / 2 + 0.06, z0), (bw / 2 - 0.07, -bd / 2 + 0.06, z0), (bw / 2 - 0.07, bd / 2 - 0.06, z0), (-bw / 2 + 0.07, bd / 2 - 0.06, z0),
         (-bw / 2, -bd / 2, z0 + bh), (bw / 2, -bd / 2, z0 + bh), (bw / 2, bd / 2, z0 + bh), (-bw / 2, bd / 2, z0 + bh)]
    f = [(0, 3, 2, 1), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    p.add([Vector(q) for q in v], f, [shade_hex(body, 0.6), body, shade_hex(body, 0.86), shade_hex(body, 0.92), shade_hex(body, 0.8)])
    # Rim and a grime band.
    p.box(bw + 0.06, bd + 0.06, 0.07, M((0, 0, z0 + bh - 0.02)), shade_hex(body, 0.75))
    p.box(bw - 0.1, 0.02, 0.25, M((0, -bd / 2 - 0.005 + 0.03, z0 + 0.2)), 0x3a352c)
    # Lid flipped back over the rear edge.
    p.box(bw + 0.04, bd * 0.98, 0.05, M((0, bd / 2 + 0.1, z0 + bh + 0.45), (1.9, 0, 0)), shade_hex(body, 0.9))
    # Wheels and the push bar.
    for sx in (-1, 1):
        for sy in (-1, 1):
            p.cyl(0.09, 0.09, 0.06, 6, M((sx * (bw / 2 - 0.15), sy * (bd / 2 - 0.13), 0.09), (0, math.pi / 2, 0)) @ Matrix.Translation((0, 0, -0.03)), 0x1e1e1e)
    p.box(0.04, 0.04, 0.5, M((-bw / 2 - 0.03, 0, z0 + bh - 0.35)), 0x4a4a4a)
    # Overflowing bags on top and spilled round the base.
    mounds = [Mound(0, 0, bw * 0.52, bd * 0.52, 0.45, 3, 0.8, seed)]
    for _ in range(7):
        x, y = r.uniform(-bw * 0.38, bw * 0.38), r.uniform(-bd * 0.35, bd * 0.35)
        s = r.uniform(0.17, 0.27)
        p.lump(s * 1.2, s, s * 0.85, M((x, y, z0 + bh + max(0, mounds[0].height(x, y)) * 0.5 + 0.05), (r.random(), r.random(), r.random() * 6)),
               p.pick([BAG_BLACK, BAG_BLACK, BAG_WHITE, 0x2f6fb5, 0x3f9a4e, 0xd35a8a]), 0.25)
    for _ in range(4):
        a = r.uniform(-2.6, -0.5)
        s = r.uniform(0.16, 0.24)
        p.lump(s * 1.2, s, s * 0.8, M((math.cos(a) * 1.0, math.sin(a) * 0.9, s * 0.55), (r.random(), 0, r.random() * 6)),
               p.pick([BAG_BLACK, BAG_WHITE, 0xd8b52e, 0x2f6fb5]), 0.25)
    for _ in range(7):
        p.quad(0.12 + r.random() * 0.2, 0.08 + r.random() * 0.15, M((r.uniform(-1.4, 1.4), r.uniform(-1.4, -0.6), 0.015), (0, 0, r.random() * 6)), p.pick(PLASTIC + PAPER))
    return p.finish()


def rubble():
    """Construction debris (malba): broken brick, concrete lumps and sand, tipped on a vacant plot."""
    p = Part('rubble', 303)
    r = p.r
    rx, ry = 1.9, 1.4
    mounds = [Mound(0, 0, rx * 0.85, ry * 0.85, 0.85, 4, 0.9, 303, rough=0.3, peak=(-0.2, 0.1)),
              Mound(1.0, -0.5, 0.9, 0.7, 0.45, 3, 2.0, 304), Mound(-1.0, 0.5, 0.8, 0.7, 0.35, 3, 4.0, 305)]
    SAND = [0x9a8466, 0x8a7458, 0xa08b6c, 0x7b6b58]
    BRICK = [0xa4563a, 0x9c4f36, 0xb3603f, 0x8a4a33]
    CONC = [0x9a968e, 0x8a867e, 0xa8a39a]

    def pal(x, y, h):
        k = r.random()
        if k < 0.16:
            return shade_hex(p.pick(BRICK), 0.85 + r.random() * 0.2)
        n = noise.noise(Vector((x * 1.1, y * 1.1, 9.1)))
        return shade_hex(p.pick(CONC) if n > 0.2 else p.pick(SAND), 0.88 + r.random() * 0.18)
    mound_mesh(p, mounds, rx * 1.05, ry * 1.05, n=10, palette=pal)
    for _ in range(14):  # broken bricks
        x, y, z = on_surface(p, mounds, rx, ry)
        p.box(0.23 * r.uniform(0.5, 1), 0.11, 0.075, M((x, y, z + 0.03), (r.uniform(-0.6, 0.6), r.uniform(-0.6, 0.6), r.random() * 6)), p.pick(BRICK))
    for _ in range(7):  # concrete lumps
        x, y, z = on_surface(p, mounds, rx, ry)
        s = r.uniform(0.15, 0.3)
        p.lump(s * 1.3, s, s * 0.7, M((x, y, z + s * 0.2), (r.random(), r.random(), r.random() * 6)), p.pick(CONC), 0.3)
    for _ in range(3):  # a slab with rebar stubs
        x, y, z = on_surface(p, mounds, rx, ry)
        rot = (r.uniform(-0.4, 0.4), r.uniform(-0.4, 0.4), r.random() * 6)
        p.box(0.7, 0.45, 0.1, M((x, y, z + 0.05), rot), p.pick(CONC))
        p.cyl(0.012, 0.012, 0.5, 3, M((x, y, z + 0.08), (rot[0] + 0.9, rot[1], rot[2])), 0x5a3a28, cap_top=False, cap_bot=False)
    for _ in range(5):  # a little household rubbish always ends up on it
        x, y, z = on_surface(p, mounds, rx, ry)
        p.quad(0.18, 0.12, M((x, y, z + 0.03), (0.3, 0.2, r.random() * 6)), p.pick(PLASTIC + PAPER))
    return p.finish()


def scrap():
    """Industrial yard scrap: oil drums, broken pallets, a bent corrugated sheet and slag lumps."""
    p = Part('scrap', 404)
    r = p.r
    DRUM = [0x2f5f9a, 0x8a3a22, 0xc89a2a, 0x3d6b3d, 0x7a3020, 0x5a5f66]
    drums = [(-1.2, 0.6, 0), (-0.55, 0.75, 0), (-0.9, 0.05, 0), (0.1, 0.9, 0)]
    for (x, y, _) in drums:
        c = p.pick(DRUM)
        p.cyl(0.29, 0.29, 0.88, 8, M((x, y, 0)), c, cap_col=shade_hex(c, 0.7))
        p.cyl(0.3, 0.3, 0.04, 8, M((x, y, 0.3)), shade_hex(c, 0.8), cap_top=False, cap_bot=False)
    # Two lying on their side, one rusted through.
    for (x, y, yaw) in [(0.9, -0.3, 0.4), (0.4, -0.95, 1.9)]:
        c = p.pick(DRUM)
        p.cyl(0.29, 0.29, 0.88, 8, M((x, y, 0.29), (0, math.pi / 2, yaw)) @ Matrix.Translation((0, 0, -0.44)), c, cap_col=shade_hex(c, 0.7))
    # Pallets: deck boards on runners, one leaning on the drums.
    WOOD = [0x9a7a52, 0x8a6a46, 0xa88a60]
    for (x, y, z, rot) in [(1.6, 0.6, 0.0, (0, 0, 0.3)), (1.62, 0.62, 0.14, (0, 0, 0.5)), (-1.75, -0.4, 0.55, (0, 1.1, 1.57))]:
        m = M((x, y, z), rot)
        c = p.pick(WOOD)
        for k in (-0.45, 0, 0.45):
            p.box(0.1, 1.2, 0.08, m @ M((k, 0, 0.04)), shade_hex(c, 0.85))
        p.box(1.0, 1.2, 0.025, m @ M((0, 0, 0.095)), c)
    # Corrugated sheet, bent.
    v, f, cols = [], [], []
    n = 8
    for i in range(n + 1):
        x = -0.9 + 1.8 * i / n
        z = 0.06 * math.sin(i * math.pi) + 0.15 * (i / n) ** 2
        v += [Vector((x, -0.55, z)), Vector((x, 0.55, z + 0.05))]
    for i in range(n):
        f.append((2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1))
        cols.append(0x7c6a5a if i % 2 else 0x8e8a84)
    p.add(v, f, cols, M((0.2, 0.0, 0.05), (0.05, 0, 0.2)))
    # Slag and swarf lumps, and the usual plastic.
    for _ in range(9):
        s = r.uniform(0.12, 0.28)
        a = r.random() * 6.28
        d = r.uniform(0.7, 1.9)
        p.lump(s * 1.3, s, s * 0.6, M((math.cos(a) * d, math.sin(a) * d * 0.7, s * 0.3), (r.random(), 0, r.random() * 6)), p.pick([0x3a3836, 0x4a4540, 0x5a4a3c, 0x2e2c2a]), 0.35)
    for _ in range(8):
        p.quad(0.15 + r.random() * 0.2, 0.1 + r.random() * 0.12, M((r.uniform(-2, 2), r.uniform(-1.4, 1.4), 0.015), (0, 0, r.random() * 6)), p.pick(PLASTIC + PAPER))
    return p.finish()


def burnt():
    """A patch where rubbish was burnt: grey ash in the middle, char, then scorched dust that fades out."""
    p = Part('burnt', 505)
    r = p.r
    n = 14
    rings = [(0.0, 0x34312e), (0.45, 0x5d5953), (0.8, 0x262321), (1.15, 0x3e352c), (1.55, 0x8a7a62)]
    v, cols = [], []
    for ri, (rad, _) in enumerate(rings):
        for k in range(n if ri else 1):
            a = 2 * math.pi * k / n
            w = rad * (1 + 0.25 * math.sin(3 * a + 1.3) + 0.15 * math.sin(5 * a + 0.4) + 0.2 * (r.random() - 0.5))
            # The ash lies off-centre, where the pile was.
            ox, oy = 0.25 * (1 - rad / 1.55), -0.15 * (1 - rad / 1.55)
            v.append(Vector((math.cos(a) * w * 1.15 + ox, math.sin(a) * w * 0.9 + oy, 0.012 - 0.003 * ri)))
    faces, fc = [], []
    for k in range(n):
        faces.append((0, 1 + k, 1 + (k + 1) % n))
        fc.append(rings[0][1])
    for ri in range(1, len(rings) - 1):
        b0, b1 = 1 + (ri - 1) * n, 1 + ri * n
        for k in range(n):
            k1 = (k + 1) % n
            faces.append((b0 + k, b1 + k, b1 + k1, b0 + k1))
            fc.append(mix_hex(rings[ri][1], rings[ri + 1][1], r.random() * 0.4))
    p.add(v, faces, fc)
    # Charred scraps and a melted bottle in the ash.
    for _ in range(12):
        a = r.random() * 6.28
        d = r.uniform(0.3, 1.3)
        p.quad(0.1 + r.random() * 0.15, 0.08 + r.random() * 0.1, M((math.cos(a) * d, math.sin(a) * d * 0.8, 0.02), (0, 0, r.random() * 6)), p.pick([0x151413, 0x2a2724, 0x6a645c, 0x3a2f28]), bend=0.02)
    return p.finish()


# ------------------------------------------------------------------------------------------
def make_material():
    mat = bpy.data.materials.new('litter')
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    attr = nt.nodes.new('ShaderNodeVertexColor')
    attr.layer_name = 'Col'
    nt.links.new(attr.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.85
    return mat


def tris_of(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    global MATERIAL
    MATERIAL = make_material()
    obs = [
        heap('heap_a', 11, 1.6, 1.2, 0.85, 10, 3, 10, 4),
        heap('heap_b', 12, 2.3, 1.5, 1.05, 12, 4, 10, 4, sub=3),
        heap('heap_c', 13, 1.1, 0.8, 0.5, 6, 2, 6, 3, sub=1),
        litter('litter_a', 21, 3.2, 1.3, 22),
        litter('litter_b', 22, 2.4, 1.0, 16),
        litter('litter_c', 23, 4.0, 1.6, 20),
        dhalao(),
        community_bin('bin_green', 0x2e7346, 31),
        community_bin('bin_blue', 0x2c5a8c, 32),
        rubble(),
        scrap(),
        burnt(),
    ]
    for ob in obs:
        print(f'{ob.name:10s} tris {tris_of(ob):4d}  dims {tuple(round(d, 2) for d in ob.dimensions)}')
    return obs


def export(obs):
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    for ob in obs:
        ob.select_set(True)
    bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_apply=True, export_yup=True, use_selection=True,
                              export_vertex_color='ACTIVE', export_normals=True, export_texcoords=False, export_materials='EXPORT')
    slim(OUT)
    print('wrote', OUT, os.path.getsize(OUT), 'bytes')


def slim(path):
    """
    Rewrites the GLB smaller: vertex colours as normalised bytes instead of floats, and no normals
    (every face is flat and has its own vertices, so the game recomputes them exactly on load);
    only POSITION and COLOR_0 are kept.
    """
    import json
    import struct
    with open(path, 'rb') as fh:
        data = fh.read()
    jlen = struct.unpack_from('<I', data, 12)[0]
    gj = json.loads(data[20:20 + jlen])
    blen = struct.unpack_from('<I', data, 20 + jlen)[0]
    binary = data[28 + jlen:28 + jlen + blen]
    comp = {5120: 'b', 5121: 'B', 5122: 'h', 5123: 'H', 5125: 'I', 5126: 'f'}
    width = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}
    keep = set()
    def spread(i):
        """How much a colour accessor varies (a placeholder layer is all white)."""
        acc = gj['accessors'][i]
        bv = gj['bufferViews'][acc['bufferView']]
        n = min(acc['count'], 400) * width[acc['type']]
        vals = struct.unpack_from('<%d%s' % (n, comp[acc['componentType']]), binary, bv.get('byteOffset', 0) + acc.get('byteOffset', 0))
        return max(vals) - min(vals)
    for mesh in gj['meshes']:
        for prim in mesh['primitives']:
            at = prim['attributes']
            cols = sorted((k for k in at if k.startswith('COLOR_')), key=lambda k: -spread(at[k]))
            prim['attributes'] = {'POSITION': at['POSITION'], **({'COLOR_0': at[cols[0]]} if cols else {})}
            keep.update(prim['attributes'].values())
            if 'indices' in prim:
                keep.add(prim['indices'])
    colour_acc = {prim['attributes']['COLOR_0'] for mesh in gj['meshes'] for prim in mesh['primitives'] if 'COLOR_0' in prim['attributes']}
    out, views, remap, accs = bytearray(), [], {}, []
    for i, acc in enumerate(gj['accessors']):
        if i not in keep:
            continue
        bv = gj['bufferViews'][acc['bufferView']]
        n = acc['count'] * width[acc['type']]
        vals = struct.unpack_from('<%d%s' % (n, comp[acc['componentType']]), binary, bv.get('byteOffset', 0) + acc.get('byteOffset', 0))
        if i in colour_acc and acc['componentType'] in (5126, 5123):
            k = width[acc['type']]
            unit = 1.0 if acc['componentType'] == 5126 else 65535.0
            rgba = []
            for v in range(acc['count']):
                c = [x / unit for x in vals[v * k:v * k + k]] + [1.0] * (4 - k)
                rgba += [max(0, min(255, round(x * 255))) for x in c[:4]]
            raw = struct.pack('<%dB' % len(rgba), *rgba)
            acc = dict(acc, componentType=5121, normalized=True, type='VEC4')
        else:
            raw = struct.pack('<%d%s' % (n, comp[acc['componentType']]), *vals)
        while len(out) % 4:
            out.append(0)
        view = {'buffer': 0, 'byteOffset': len(out), 'byteLength': len(raw)}
        if bv.get('target'):
            view['target'] = bv['target']
        out += raw
        acc = dict(acc, bufferView=len(views), byteOffset=0)
        views.append(view)
        remap[i] = len(accs)
        accs.append(acc)
    for mesh in gj['meshes']:
        for prim in mesh['primitives']:
            prim['attributes'] = {k: remap[v] for k, v in prim['attributes'].items()}
            if 'indices' in prim:
                prim['indices'] = remap[prim['indices']]
    while len(out) % 4:
        out.append(0)
    gj['accessors'], gj['bufferViews'] = accs, views
    gj['buffers'] = [{'byteLength': len(out)}]
    js = json.dumps(gj, separators=(',', ':')).encode()
    js += b' ' * ((4 - len(js) % 4) % 4)
    total = 12 + 8 + len(js) + 8 + len(out)
    with open(path, 'wb') as fh:
        fh.write(struct.pack('<III', 0x46546C67, 2, total))
        fh.write(struct.pack('<II', len(js), 0x4E4F534A) + js)
        fh.write(struct.pack('<II', len(out), 0x004E4942) + bytes(out))


def render(obs):
    os.makedirs(ART, exist_ok=True)
    sc = bpy.context.scene
    # Lay the pieces out in a grid on dusty ground.
    cols = 4
    for i, ob in enumerate(obs):
        ob.location = ((i % cols) * 6.5 - 9.75, -(i // cols) * 6.5 + 6.5, 0)
    bpy.ops.mesh.primitive_plane_add(size=60)
    ground = bpy.context.active_object
    gm = bpy.data.materials.new('ground')
    gm.use_nodes = True
    gm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.42, 0.33, 0.23, 1)
    gm.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 1
    ground.data.materials.append(gm)
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 4.5
    sun.rotation_euler = (0.75, 0.2, 0.9)
    sc.collection.objects.link(sun)
    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.75, 0.78, 0.82, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.9
    sc.world = world
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = 12
    try:
        sc.cycles.use_denoising = True
    except Exception:
        pass
    sc.render.resolution_x, sc.render.resolution_y = 800, 500
    sc.view_settings.view_transform = 'Standard'

    def shot(path, loc, target, lens):
        cam.location = Vector(loc)
        cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
        cam.data.lens = lens
        sc.render.filepath = path
        bpy.ops.render.render(write_still=True)
        print('rendered', path)

    shot(os.path.join(ART, 'kit_overview.png'), (0, -24, 17), (0, 0.5, 0), 30)
    # Close-ups at street eye height.
    shot(os.path.join(ART, 'kit_heaps_close.png'), (-6.5, 1.0, 1.7), (-6.5, 6.5, 0.4), 30)


if __name__ == '__main__':
    obs = build()
    export(obs)
    if '--render' in sys.argv:
        render(obs)
