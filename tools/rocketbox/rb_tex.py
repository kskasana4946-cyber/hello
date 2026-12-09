"""Prepare Rocketbox textures for the web: downsize, warm the skin tone, roughness from specular.

usage: python3 -I rb_tex.py <avatarDir> <code> <outDir> <r,g,b target skin> [hairDarken]
"""
import os
import sys
import numpy as np
from PIL import Image, ImageFilter

src, code, out = sys.argv[1], sys.argv[2], sys.argv[3]
target = np.array([float(v) for v in sys.argv[4].split(',')]) / 255.0
hair_dark = float(sys.argv[5]) if len(sys.argv) > 5 else 0.0
os.makedirs(out, exist_ok=True)
T = os.path.join(src, 'Textures')


def load(name, mode='RGB'):
    p = os.path.join(T, f'{code}_{name}.tga')
    return Image.open(p).convert(mode) if os.path.exists(p) else None


def hsv(a):
    mx, mn = a.max(-1), a.min(-1)
    d = mx - mn + 1e-6
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    h = np.where(mx == r, (g - b) / d % 6, np.where(mx == g, (b - r) / d + 2, (r - g) / d + 4)) * 60
    s = d / (mx + 1e-6)
    return h, s, mx


head = load('head_color')
H = np.asarray(head, dtype=np.float32) / 255
n = H.shape[0]
# Reference skin: median of the skin-coloured pixels in the middle of the face (beard, hair,
# eyes and shadow excluded by hue, saturation and brightness).
c = H[int(n * .25):int(n * .55), int(n * .3):int(n * .7)].reshape(-1, 3)
ch, cs, cv = hsv(c)
sel = (ch > 3) & (ch < 40) & (cs > 0.12) & (cs < 0.65) & (cv > 0.35)
ref = np.median(c[sel], 0)
rh, rs, rv = hsv(ref[None, None, :])
rh, rs, rv = float(rh.item()), float(rs.item()), float(rv.item())
gain = target / np.maximum(ref, 1e-3)
print(code, 'ref skin', (ref * 255).round(), 'gain', gain.round(3))


def smooth(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def skin_mask(a):
    h, s, v = hsv(a)
    dh = np.abs((h - rh + 180) % 360 - 180)
    m = smooth(18, 10, dh) * smooth(rs * 0.3, rs * 0.55, s) * smooth(rs * 2.2, rs * 1.7, s)
    m *= smooth(rv * 0.3, rv * 0.5, v) * smooth(rv * 1.6, rv * 1.4, v)
    # Feather to avoid speckle at the edges of clothes.
    img = Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.2))
    return np.asarray(img, dtype=np.float32)[..., None] / 255


def tint(a):
    m = skin_mask(a)
    t = a * gain
    out_ = a * (1 - m) + t * m
    if hair_dark > 0:
        # Darken non-skin, low-saturation dark-to-mid pixels (brown hair) toward near-black.
        h, s, v = hsv(a)
        hm = (1 - m[..., 0]) * smooth(0.55, 0.3, v) * smooth(0.12, 0.25, s) * hair_dark
        out_ = out_ * (1 - hm[..., None] * 0.55)
    return np.clip(out_, 0, 1), m


def save_rgb(a, name, size, q=86):
    Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)).resize((size, size), Image.LANCZOS).save(os.path.join(out, name), quality=q, optimize=True)


def rough_from_spec(spec, mask, size, spec_name):
    s = np.asarray(spec.convert('L'), dtype=np.float32) / 255
    # Shiny (bright specular) -> smooth; skin kept in a believable 0.5..0.62 band.
    r = np.clip(0.95 - s * 0.75, 0.32, 0.95)
    if mask is not None:
        r = r * (1 - mask[..., 0]) + np.clip(r, 0.5, 0.62) * mask[..., 0]
    rgb = np.stack([np.ones_like(r), r, np.zeros_like(r)], -1)
    Image.fromarray((rgb * 255).astype(np.uint8)).resize((size, size), Image.LANCZOS).save(os.path.join(out, f'{spec_name}_r.jpg'), quality=88)


for part in ('head', 'body'):
    col = load(f'{part}_color')
    a = np.asarray(col, dtype=np.float32) / 255
    a, m = tint(a)
    save_rgb(a, f'{part}.jpg', 1024)
    Image.fromarray((m[..., 0] * 255).astype(np.uint8)).resize((256, 256)).save(os.path.join(out, f'{part}_skin.png'))
    nm = load(f'{part}_normal')
    if nm is not None:
        nm.resize((512, 512), Image.LANCZOS).save(os.path.join(out, f'{part}_n.jpg'), quality=90)
    sp = load(f'{part}_specular')
    if sp is not None:
        rough_from_spec(sp, m, 512, part)

op = load('opacity_color', 'RGBA')
if op is not None:
    w, h = op.size
    a = np.asarray(op, dtype=np.float32) / 255
    rgb, _ = tint(a[..., :3])
    if hair_dark > 0:
        rgb = rgb * (1 - 0.45 * hair_dark)
    rgba = np.concatenate([rgb, a[..., 3:]], -1)
    Image.fromarray((rgba * 255).astype(np.uint8), 'RGBA').resize((max(64, w // 4), max(64, h // 4)), Image.LANCZOS).save(os.path.join(out, 'hair.png'), optimize=True)
print('ok', sorted(os.listdir(out)))
