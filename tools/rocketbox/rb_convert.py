"""Rocketbox FBX -> web GLB (run with the bpy module, python -I).

usage: python -I rb_convert.py -- <fbx> <texDir> <out.glb> <out.json>

- Biped bones renamed to the Mixamo-style names the game's retargeter uses.
- New PBR materials from the prepared textures (colour, normal, roughness; hair with alpha).
- Clothing colours sampled per body region (for the far-LOD figures) and the model's height.
"""
import bpy
import json
import sys
import numpy as np

fbx, tex, out_glb, out_json = sys.argv[sys.argv.index('--') + 1:][:4]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=fbx)
arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
mesh = next(o for o in bpy.data.objects if o.type == 'MESH')

SIDE = {'L': 'Left', 'R': 'Right'}
LIMB = {'Clavicle': 'Shoulder', 'UpperArm': 'Arm', 'Forearm': 'ForeArm', 'Hand': 'Hand',
        'Thigh': 'UpLeg', 'Calf': 'Leg', 'Foot': 'Foot', 'Toe0': 'ToeBase'}
FINGER = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']
CORE = {'Pelvis': 'Hips', 'Spine': 'Spine', 'Spine1': 'Spine1', 'Spine2': 'Spine2', 'Neck': 'Neck', 'Head': 'Head'}


def new_name(old):
    n = old.replace('Bip01', '').strip()
    if n in CORE:
        return CORE[n]
    parts = n.split(' ')
    if len(parts) == 2 and parts[0] in SIDE:
        side, rest = SIDE[parts[0]], parts[1]
        if rest in LIMB:
            return side + LIMB[rest]
        if rest.startswith('Finger'):
            d = rest[6:]
            # Finger0 / Finger01 / Finger02: digit then joint.
            return f'{side}Hand{FINGER[int(d[0])]}{1 + (int(d[1]) if len(d) > 1 else 0)}'
    # Face and other helper bones: keep, without spaces.
    return 'RB_' + n.replace(' ', '')


renames = {b.name: new_name(b.name) for b in arm.data.bones}
for b in arm.data.bones:
    b.name = renames[b.name]
# Vertex groups follow bone renames only through the UI operator path; make sure.
for vg in mesh.vertex_groups:
    if vg.name in renames:
        vg.name = renames[vg.name]
assert 'Hips' in arm.data.bones and 'LeftArm' in arm.data.bones, list(arm.data.bones.keys())[:10]


def img(name, colour=True):
    im = bpy.data.images.load(f'{tex}/{name}')
    if not colour:
        im.colorspace_settings.name = 'Non-Color'
    return im


def make_material(name, part):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes['Principled BSDF']
    bsdf.inputs['Metallic'].default_value = 0.0
    if part == 'hair':
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = img('hair.png')
        nt.links.new(t.outputs['Color'], bsdf.inputs['Base Color'])
        nt.links.new(t.outputs['Alpha'], bsdf.inputs['Alpha'])
        bsdf.inputs['Roughness'].default_value = 0.6
        return m
    t = nt.nodes.new('ShaderNodeTexImage')
    t.image = img(f'{part}.jpg')
    nt.links.new(t.outputs['Color'], bsdf.inputs['Base Color'])
    try:
        n = nt.nodes.new('ShaderNodeTexImage')
        n.image = img(f'{part}_n.jpg', False)
        nm = nt.nodes.new('ShaderNodeNormalMap')
        nt.links.new(n.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    except RuntimeError:
        pass
    try:
        r = nt.nodes.new('ShaderNodeTexImage')
        r.image = img(f'{part}_r.jpg', False)
        sep = nt.nodes.new('ShaderNodeSeparateColor')
        nt.links.new(r.outputs['Color'], sep.inputs['Color'])
        nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
    except RuntimeError:
        bsdf.inputs['Roughness'].default_value = 0.7
    return m


me = mesh.data
for i, slot in enumerate(me.materials):
    nm = slot.name.lower()
    part = 'hair' if 'opacity' in nm else 'head' if 'head' in nm else 'body'
    me.materials[i] = make_material(f'rb_{part}', part)

# ---- Height (rest pose, world space).
bpy.context.view_layer.update()
dg = bpy.context.evaluated_depsgraph_get()
ev = mesh.evaluated_get(dg)
mw = np.array(mesh.matrix_world)
co = np.empty(len(ev.data.vertices) * 3)
ev.data.vertices.foreach_get('co', co)
co = co.reshape(-1, 3)
wco = co @ mw[:3, :3].T + mw[:3, 3]
height = float(wco[:, 2].max() - wco[:, 2].min())

# ---- Clothing colours: per face, the dominant bone; sample the colour texture at the face's UV centre.
REGION = {'top': {'Spine', 'Spine1', 'Spine2', 'LeftShoulder', 'RightShoulder', 'LeftArm', 'RightArm'},
          'bottom': {'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg'},
          'shoes': {'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'}}
gname = {g.index: g.name for g in mesh.vertex_groups}
dom = []
for v in me.vertices:
    best = max(v.groups, key=lambda g: g.weight, default=None)
    dom.append(gname.get(best.group) if best else None)


def load_pixels(path):
    im = bpy.data.images.load(path)
    w, h = im.size
    px = np.empty(w * h * 4, dtype=np.float32)
    im.pixels.foreach_get(px)
    return px.reshape(h, w, 4), w, h


body_px, bw, bh = load_pixels(f'{tex}/body.jpg')
import os
skin_mask = None
try:
    skin_px, sw, sh = load_pixels(f'{tex}/body_skin.png')
    skin_mask = (skin_px[..., 0], sw, sh)
except RuntimeError:
    pass
uv = me.uv_layers.active.data
samples = {k: [] for k in REGION}
for poly in me.polygons:
    if me.materials[poly.material_index].name != 'rb_body':
        continue
    bones = [dom[i] for i in poly.vertices]
    for region, names in REGION.items():
        if sum(b in names for b in bones) * 2 > len(bones):
            u = sum(uv[li].uv[0] for li in poly.loop_indices) / poly.loop_total
            vv = sum(uv[li].uv[1] for li in poly.loop_indices) / poly.loop_total
            if skin_mask is not None:
                sm, sw, sh = skin_mask
                if sm[min(sh - 1, int(vv % 1 * sh)), min(sw - 1, int(u % 1 * sw))] > 0.5:
                    continue
            c = body_px[min(bh - 1, int(vv % 1 * bh)), min(bw - 1, int(u % 1 * bw)), :3]
            samples[region].append((c, poly.area))


def avg(lst):
    if not lst:
        return None
    c = np.array([x[0] for x in lst])
    w = np.array([x[1] for x in lst])
    # Byte images come back unconverted (sRGB values).
    srgb = (c * w[:, None]).sum(0) / w.sum()
    return '#%02x%02x%02x' % tuple(int(round(min(1, max(0, x)) * 255)) for x in srgb)


info = {'height': round(height, 3), 'top': avg(samples['top']), 'bottom': avg(samples['bottom']), 'shoes': avg(samples['shoes']),
        'verts': len(me.vertices), 'tris': sum(len(p.vertices) - 2 for p in me.polygons)}

bpy.ops.export_scene.gltf(
    filepath=out_glb, export_format='GLB', export_skins=True, export_animations=False, export_morph=False,
    export_yup=True, export_image_format='AUTO', export_texcoords=True, export_normals=True, export_tangents=False,
    export_materials='EXPORT', export_apply=False, export_cameras=False, export_lights=False,
)
info['bytes'] = os.path.getsize(out_glb)
json.dump(info, open(out_json, 'w'))
print('RESULT', json.dumps(info))
