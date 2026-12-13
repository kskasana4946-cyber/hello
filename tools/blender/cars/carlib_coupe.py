"""Helpers for the GT coupe build script (coupe.py): mesh construction and preview renders.

Blender axes: the car's front faces -Y, its left side is +X, up is +Z (glTF/three: +Z forward, +X left).
"""
import math
import bpy
import bmesh
from mathutils import Vector, Matrix

# ---------------------------------------------------------------------------------------------
# Materials
# ---------------------------------------------------------------------------------------------

_mats = {}


def mat(name, colour, metal=0.0, rough=0.5, emit=None, alpha=1.0, coat=0.0):
    """Principled material by name (sRGB hex colour). The game keeps only colour + metal/roughness."""
    if name in _mats:
        return _mats[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    r, g, bl = ((colour >> 16) & 255) / 255, ((colour >> 8) & 255) / 255, (colour & 255) / 255
    lin = lambda c: c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    col = (lin(r), lin(g), lin(bl), 1.0)
    b.inputs['Base Color'].default_value = col
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    if coat:
        b.inputs['Coat Weight'].default_value = coat
        b.inputs['Coat Roughness'].default_value = 0.03
    if emit is not None:
        b.inputs['Emission Color'].default_value = col
        b.inputs['Emission Strength'].default_value = emit
    if alpha < 1.0:
        b.inputs['Alpha'].default_value = alpha
        b.inputs['Transmission Weight'].default_value = 0.0
        m.blend_method = 'BLEND' if hasattr(m, 'blend_method') else None
        try:
            m.surface_render_method = 'BLENDED'
        except Exception:
            pass
    m.diffuse_color = col
    _mats[name] = m
    return m


# ---------------------------------------------------------------------------------------------
# Mesh builders (all return bpy objects)
# ---------------------------------------------------------------------------------------------

def link(obj, parent=None, coll=None):
    (coll or bpy.context.scene.collection).objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def mesh_from(name, verts, faces, material, smooth=True, parent=None, mats=None, face_mats=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], [tuple(f) for f in faces])
    me.validate(clean_customdata=False)
    if mats:
        for m in mats:
            me.materials.append(m)
        if face_mats is not None:
            for p, i in zip(me.polygons, face_mats):
                p.material_index = i
    else:
        me.materials.append(material)
    for p in me.polygons:
        p.use_smooth = smooth
    ob = bpy.data.objects.new(name, me)
    link(ob, parent)
    return ob


def grid_faces(rows, cols, close_cols=False, close_rows=False):
    """Quad faces for a rows x cols vertex grid (row-major)."""
    f = []
    cr = cols if close_cols else cols - 1
    rr = rows if close_rows else rows - 1
    for i in range(rr):
        for j in range(cr):
            a = i * cols + j
            b = i * cols + (j + 1) % cols
            c = ((i + 1) % rows) * cols + (j + 1) % cols
            d = ((i + 1) % rows) * cols + j
            f.append((a, b, c, d))
    return f


def box(name, size, loc, material, parent=None, bevel=0.0, segs=2, rot=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(material)
    ob = bpy.data.objects.new(name, me)
    link(ob, parent)
    ob.location = loc
    ob.rotation_euler = rot
    if bevel > 0:
        md = ob.modifiers.new('bev', 'BEVEL')
        md.width = bevel
        md.segments = segs
        md.limit_method = 'NONE'
        md.harden_normals = False
    for p in me.polygons:
        p.use_smooth = bevel > 0
    return ob


def cyl(name, r, depth, loc, material, axis='X', verts=24, parent=None, cap=True, r2=None, smooth=True):
    """Cylinder/cone along an axis, centred at loc."""
    r2 = r if r2 is None else r2
    vs, fs = [], []
    for k, (rr, h) in enumerate(((r, -depth / 2), (r2, depth / 2))):
        for i in range(verts):
            a = 2 * math.pi * i / verts
            vs.append((math.cos(a) * rr, math.sin(a) * rr, h))
    for i in range(verts):
        j = (i + 1) % verts
        fs.append((i, j, verts + j, verts + i))
    if cap:
        fs.append(tuple(reversed(range(verts))))
        fs.append(tuple(range(verts, 2 * verts)))
    ob = mesh_from(name, vs, fs, material, smooth=smooth, parent=parent)
    if axis == 'X':
        ob.rotation_euler = (0, math.pi / 2, 0)
    elif axis == 'Y':
        ob.rotation_euler = (math.pi / 2, 0, 0)
    ob.location = loc
    if smooth:
        sharpen(ob, 40)
    return ob


def sharpen(ob, deg=35):
    """Smooth shading with sharp edges above an angle (baked into the mesh for export)."""
    me = ob.data
    for p in me.polygons:
        p.use_smooth = True
    try:
        me.set_sharp_from_angle(angle=math.radians(deg))
    except Exception:
        pass


def lathe(name, profile, material, segs=32, axis='X', loc=(0, 0, 0), parent=None, mats=None, prof_mats=None, smooth_deg=40):
    """Revolve a profile [(radius, axial)] around the axis. prof_mats: material index per profile segment."""
    vs, fs, fm = [], [], []
    n = len(profile)
    for s in range(segs):
        a = 2 * math.pi * s / segs
        ca, sa = math.cos(a), math.sin(a)
        for (r, h) in profile:
            if axis == 'X':
                vs.append((h, ca * r, sa * r))
            else:
                vs.append((ca * r, sa * r, h))
    for s in range(segs):
        s2 = (s + 1) % segs
        for i in range(n - 1):
            a, b = s * n + i, s * n + i + 1
            c, d = s2 * n + i + 1, s2 * n + i
            if profile[i][0] < 1e-6 and profile[i + 1][0] < 1e-6:
                continue
            fs.append((a, d, c, b) if axis == 'X' else (a, b, c, d))
            fm.append(prof_mats[i] if prof_mats else 0)
    ob = mesh_from(name, vs, fs, material, parent=parent, mats=mats, face_mats=fm if mats else None)
    ob.location = loc
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bm.to_mesh(me)
    bm.free()
    sharpen(ob, smooth_deg)
    return ob


def tube(name, pts, r, material, segs=8, parent=None, closed=False):
    """A round tube along a polyline of Vectors."""
    pts = [Vector(p) for p in pts]
    n = len(pts)
    vs, fs = [], []
    prev_side = None
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]).normalized()
        up = Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((1, 0, 0))
        side = t.cross(up).normalized()
        if prev_side is not None and side.dot(prev_side) < 0:
            side = -side
        prev_side = side
        up2 = side.cross(t).normalized()
        for k in range(segs):
            a = 2 * math.pi * k / segs
            vs.append(p + (side * math.cos(a) + up2 * math.sin(a)) * r)
    for i in range(n - 1 if not closed else n):
        for k in range(segs):
            a = i * segs + k
            b = i * segs + (k + 1) % segs
            c = ((i + 1) % n) * segs + (k + 1) % segs
            d = ((i + 1) % n) * segs + k
            fs.append((a, b, c, d))
    if not closed:
        fs.append(tuple(reversed(range(segs))))
        fs.append(tuple(range((n - 1) * segs, n * segs)))
    return mesh_from(name, vs, fs, material, parent=parent)


def strip(name, pts, normals, width, material, lift=0.0015, parent=None, thick=0.0):
    """A thin ribbon following points on a surface (panel gaps, trims): width across, lifted along normals."""
    pts = [Vector(p) for p in pts]
    normals = [Vector(nn).normalized() for nn in normals]
    vs, fs = [], []
    n = len(pts)
    for i in range(n):
        t = (pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]).normalized()
        side = normals[i].cross(t).normalized()
        base = pts[i] + normals[i] * lift
        vs.append(base + side * width / 2)
        vs.append(base - side * width / 2)
        if thick:
            vs.append(base + side * width / 2 - normals[i] * thick)
            vs.append(base - side * width / 2 - normals[i] * thick)
    k = 4 if thick else 2
    for i in range(n - 1):
        a = i * k
        b = (i + 1) * k
        fs.append((a, b, b + 1, a + 1))
        if thick:
            fs.append((a + 2, a, b, b + 2))
            fs.append((a + 1, b + 1, b + 3, a + 3))
    return mesh_from(name, vs, fs, material, parent=parent)


def empty(name, loc, parent=None, size=0.1):
    e = bpy.data.objects.new(name, None)
    e.empty_display_size = size
    link(e, parent)
    e.location = loc
    return e


def apply_all(obj):
    bpy.context.view_layer.objects.active = obj
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    obj.select_set(True)
    for md in list(obj.modifiers):
        try:
            bpy.ops.object.modifier_apply(modifier=md.name)
        except Exception as e:
            print('modifier apply failed', md.name, e)


def boolean(target, cutter, op='DIFFERENCE'):
    md = target.modifiers.new('bool', 'BOOLEAN')
    md.object = cutter
    md.operation = op
    md.solver = 'EXACT'
    apply_all(target)


def mirror_x(obj, merge=True):
    md = obj.modifiers.new('mir', 'MIRROR')
    md.use_axis[0] = True
    md.use_clip = merge
    md.use_mirror_merge = merge
    md.merge_threshold = 1e-4
    apply_all(obj)


# ---------------------------------------------------------------------------------------------
# Preview renders
# ---------------------------------------------------------------------------------------------

def setup_studio(samples=16, res=(640, 400), floor=True):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    try:
        sc.cycles.denoiser = 'OPENIMAGEDENOISE'
    except Exception:
        pass
    sc.cycles.max_bounces = 6
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast' if 'AgX - Medium High Contrast' in [i.identifier for i in sc.view_settings.bl_rna.properties['look'].enum_items] else 'None'
    w = bpy.data.worlds.new('w')
    sc.world = w
    w.use_nodes = True
    nt = w.node_tree
    bg = nt.nodes['Background']
    # Soft sky gradient: bright horizon, bluish zenith.
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.45
    ramp.color_ramp.elements[0].color = (0.55, 0.55, 0.55, 1)
    ramp.color_ramp.elements[1].position = 0.9
    ramp.color_ramp.elements[1].color = (0.35, 0.5, 0.8, 1)
    mp = nt.nodes.new('ShaderNodeMapRange')
    mp.inputs['From Min'].default_value = -1
    mp.inputs['From Max'].default_value = 1
    nt.links.new(tc.outputs['Generated'], sep.inputs[0])
    nt.links.new(tc.outputs['Normal'], sep.inputs[0])
    nt.links.new(sep.outputs['Z'], mp.inputs['Value'])
    nt.links.new(mp.outputs['Result'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], bg.inputs['Color'])
    bg.inputs['Strength'].default_value = 1.0
    sun = bpy.data.lights.new('sun', 'SUN')
    sun.energy = 3.2
    sun.angle = math.radians(8)
    so = bpy.data.objects.new('sun', sun)
    sc.collection.objects.link(so)
    so.rotation_euler = (math.radians(50), math.radians(10), math.radians(35))
    ar = bpy.data.lights.new('soft', 'AREA')
    ar.energy = 900
    ar.size = 6
    ao = bpy.data.objects.new('soft', ar)
    sc.collection.objects.link(ao)
    ao.location = (0, 0, 6)
    if floor:
        bpy.ops.mesh.primitive_plane_add(size=60, location=(0, 0, 0))
        fl = bpy.context.active_object
        fl.name = '_floor'
        fm = bpy.data.materials.new('_floor')
        fm.use_nodes = True
        p = fm.node_tree.nodes['Principled BSDF']
        p.inputs['Base Color'].default_value = (0.32, 0.32, 0.33, 1)
        p.inputs['Roughness'].default_value = 0.35
        fl.data.materials.append(fm)
    return sc


def camera_at(loc, target, lens=40, name='cam'):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens
    cd.clip_start = 0.02
    co = bpy.data.objects.new(name, cd)
    bpy.context.scene.collection.objects.link(co)
    co.location = loc
    d = Vector(target) - Vector(loc)
    co.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    bpy.context.scene.camera = co
    return co


def render(path):
    bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


STANDARD_VIEWS = {
    # name: (camera location, target, lens)
    'front34': ((-4.6, -5.6, 1.7), (0, -0.2, 0.55), 45),
    'rear34': ((4.4, 5.6, 1.9), (0, 0.2, 0.6), 45),
    'side': ((-8.5, 0, 0.75), (0, 0, 0.62), 45),
    'top': ((0, 0.0, 10.0), (0, 0.0, 0), 38),
    'front': ((0, -8, 0.8), (0, 0, 0.62), 48),
    'rear': ((0, 8, 0.9), (0, 0, 0.62), 48),
}
