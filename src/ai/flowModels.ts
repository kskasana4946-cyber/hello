import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Detailed models for the street traffic, used within a few dozen metres of the camera (further
 * out the simple block models take over). Everything is built facing +Z with the origin on the
 * ground, from bevelled side profiles, so bodies have real curves, wheel arches and soft edges.
 *
 * Each vertex carries:
 *  - a colour slot: 0 fixed colour, 1 paint (instance colour), 2 alt1, 3 alt2 (instance attributes),
 *  - a glow amount (head and tail lamps light up at night),
 *  - a surface: 0 paint, 1 glass, 2 chrome / bright metal, 3 rubber, cloth, skin (matte).
 */

export const M_PAINT = 0, M_GLASS = 1, M_CHROME = 2, M_MATTE = 3;

/** While set, wheels and seated people are collected separately (drivable vehicles). */
let wheelSink: { geos: THREE.BufferGeometry[]; centre: THREE.Vector3; r: number }[] | null = null;
let peopleSink: THREE.BufferGeometry[] | null = null;

export interface DetailParts {
  body: THREE.BufferGeometry;
  /** Driver and passengers (shown while someone drives it). */
  people: THREE.BufferGeometry | null;
  /** Each wheel centred on its hub. */
  wheels: { geo: THREE.BufferGeometry; centre: THREE.Vector3; r: number }[];
}

/** Build a detailed model with separate wheels and occupants, for a physics vehicle. */
export function detailParts(build: () => THREE.BufferGeometry): DetailParts {
  wheelSink = [];
  peopleSink = [];
  try {
    const body = build();
    return {
      body,
      people: peopleSink.length ? merge(peopleSink) : null,
      wheels: wheelSink.map((w) => ({ geo: merge(w.geos), centre: w.centre, r: w.r })),
    };
  } finally {
    wheelSink = null;
    peopleSink = null;
  }
}

export function vp(g: THREE.BufferGeometry, color: number, slot = 0, glow = 0, surface = M_PAINT) {
  const out = g.index ? g.toNonIndexed() : g;
  if (out.getAttribute('uv')) out.deleteAttribute('uv');
  if (out.getAttribute('uv1')) out.deleteAttribute('uv1');
  if (!out.getAttribute('normal')) out.computeVertexNormals();
  const n = out.getAttribute('position').count;
  const c = new THREE.Color(color);
  const col = new Float32Array(n * 3), sl = new Float32Array(n), gl = new Float32Array(n), sf = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    col[i * 3] = slot ? 1 : c.r; col[i * 3 + 1] = slot ? 1 : c.g; col[i * 3 + 2] = slot ? 1 : c.b;
    sl[i] = slot; gl[i] = glow; sf[i] = surface;
  }
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setAttribute('aSlot', new THREE.BufferAttribute(sl, 1));
  out.setAttribute('aGlow', new THREE.BufferAttribute(gl, 1));
  out.setAttribute('aSurf', new THREE.BufferAttribute(sf, 1));
  out.clearGroups();
  return out;
}

// ---- Shape helpers ---------------------------------------------------------------------------

type P = [number, number];

/** Extrude a side profile (points in (z, y)) across `width`, centred on `x`. */
export function side(pts: P[], width: number, bevel = 0.04, x = 0, segs = 2) {
  return extrudeShape(new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y))), width, bevel, x, segs);
}

function extrudeShape(shape: THREE.Shape, width: number, bevel: number, x: number, segs = 2) {
  const depth = Math.max(0.004, width - bevel * 2);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: segs, curveSegments: 7,
  });
  g.rotateY(-Math.PI / 2).translate(depth / 2 + x, 0, 0);
  g.deleteAttribute('uv');
  return toCreasedNormals(g, 0.75);
}

/**
 * A body side profile with wheel arches cut out of its bottom edge. `top` runs from the front
 * bottom corner over the top to the rear bottom corner; arches are (z, centre y, radius).
 */
export function archedSide(top: P[], bottomY: number, arches: [number, number, number][], width: number, bevel = 0.05, x = 0) {
  const s = new THREE.Shape();
  const rearZ = top[top.length - 1][0], frontZ = top[0][0];
  s.moveTo(rearZ, bottomY);
  for (const [z, y, r] of [...arches].sort((a, b) => a[0] - b[0])) {
    s.lineTo(z - r, bottomY);
    s.lineTo(z - r, y);
    s.absarc(z, y, r, Math.PI, 0, true);
    s.lineTo(z + r, bottomY);
  }
  s.lineTo(frontZ, bottomY);
  for (const [z, y] of top) s.lineTo(z, y);
  s.closePath();
  return extrudeShape(s, width, bevel, x);
}

export const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
export const cyl = (r0: number, r1: number, h: number, seg = 10) => new THREE.CylinderGeometry(r0, r1, h, seg);
/** A tube from a to b. */
function rod(r: number, a: [number, number, number], b: [number, number, number], seg = 6) {
  const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const g = new THREE.CylinderGeometry(r, r, len, seg, 1, true);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
  g.applyQuaternion(q);
  const m = va.add(vb).multiplyScalar(0.5);
  return g.translate(m.x, m.y, m.z);
}
const sphere = (r: number, x: number, y: number, z: number, w = 10, h = 8) => new THREE.SphereGeometry(r, w, h).translate(x, y, z);
const rbox = (w: number, h: number, d: number, r: number, x: number, y: number, z: number) => side([[-d / 2 + r, -h / 2 + r], [d / 2 - r, -h / 2 + r], [d / 2 - r, h / 2 - r], [-d / 2 + r, h / 2 - r]], w, r * 0.9, x).translate(0, y, z);

/** Tyre, rim and hub on an axle along x. `spokes` draws a wire-spoke (motorcycle) wheel. */
function wheel(dest: THREE.BufferGeometry[], r: number, w: number, x: number, y: number, z: number, opts: { rim?: number; rimR?: number; spokes?: boolean; tread?: boolean } = {}) {
  // Drivable builds take each wheel as its own part, centred on its hub, so it can spin and steer.
  const p: THREE.BufferGeometry[] = wheelSink ? [] : dest;
  wheelParts(p, r, w, x, y, z, opts);
  if (wheelSink) wheelSink.push({ geos: p.map((g) => g.translate(-x, -y, -z)), centre: new THREE.Vector3(x, y, z), r });
}
function wheelParts(p: THREE.BufferGeometry[], r: number, w: number, x: number, y: number, z: number, opts: { rim?: number; rimR?: number; spokes?: boolean; tread?: boolean }) {
  const put = (g: THREE.BufferGeometry) => g.rotateZ(Math.PI / 2).translate(x, y, z);
  const rimR = opts.rimR ?? 0.62;
  if (opts.spokes) {
    p.push(vp(new THREE.TorusGeometry(r - w * 0.42, w * 0.42, 6, 18).rotateY(Math.PI / 2).translate(x, y, z), 0x141414, 0, 0, M_MATTE));
    p.push(vp(new THREE.TorusGeometry(r * rimR + 0.04, 0.012, 4, 18).rotateY(Math.PI / 2).translate(x, y, z), 0xc8ccd0, 0, 0, M_CHROME));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI;
      const dy = Math.sin(a) * (r * rimR + 0.04), dz = Math.cos(a) * (r * rimR + 0.04);
      p.push(vp(rod(0.005, [x, y - dy, z - dz], [x, y + dy, z + dz], 3), 0xc8ccd0, 0, 0, M_CHROME));
    }
    p.push(vp(put(cyl(0.05, 0.05, w * 1.2, 8)), 0x8a8e92, 0, 0, M_CHROME));
    return;
  }
  p.push(vp(put(cyl(r, r, w, 18)), 0x151515, 0, 0, M_MATTE));
  // Rounded shoulders.
  for (const sx of [-1, 1]) p.push(vp(new THREE.TorusGeometry(r - 0.03, 0.03, 4, 18).rotateY(Math.PI / 2).translate(x + sx * (w / 2 - 0.012), y, z), 0x151515, 0, 0, M_MATTE));
  if (opts.tread) for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    p.push(vp(box(w * 0.9, 0.05, 0.09, 0, r + 0.01, 0).rotateZ(0.3 * (i % 2 ? 1 : -1)).rotateX(a).translate(x, y, z), 0x151515, 0, 0, M_MATTE));
  }
  p.push(vp(put(cyl(r * rimR, r * rimR, w + 0.014, 14)), opts.rim ?? 0xa9aeb4, 0, 0, M_CHROME));
  p.push(vp(put(cyl(r * 0.2, r * 0.24, w + 0.04, 8)), 0x3a3d40, 0, 0, M_CHROME));
}

/** Indian number plate: white (private) or yellow (commercial), with a dark text band. */
function plate(p: THREE.BufferGeometry[], x: number, y: number, z: number, facing: 1 | -1, commercial: boolean, w = 0.34, h = 0.1) {
  p.push(vp(box(w, h, 0.012, x, y, z), commercial ? 0xf4c20d : 0xf2f2ee));
  p.push(vp(box(w * 0.8, h * 0.4, 0.004, x, y, z + facing * 0.008), 0x1a1a1a));
}

const SKIN = 0x8d5524;
const SKIN2 = 0x6b4226;
const HAIR = 0x161210;

/**
 * A seated person (rider, driver, passenger) facing +Z, hips at (x, y, z). Shirt in `shirtSlot`;
 * a sari or dupatta drapes the head and legs in the same colour.
 */
export function seated(parts: THREE.BufferGeometry[], x: number, y: number, z: number, shirtSlot: number,
  opts: { helmet?: boolean | number; sari?: boolean; side?: boolean; arms?: 'bar' | 'lap' | 'wheel'; reach?: number; dark?: boolean } = {}) {
  const out = peopleSink ?? parts;
  const yaw = opts.side ? Math.PI / 2 : 0;
  const tr = (g: THREE.BufferGeometry) => g.rotateY(yaw).translate(x, y, z);
  const skin = opts.dark ? SKIN2 : SKIN;
  const cloth = (g: THREE.BufferGeometry, slot = shirtSlot) => out.push(vp(tr(g), 0xffffff, slot, 0, M_MATTE));
  // Pelvis and torso, leaning a little forward to the bars.
  const lean = opts.arms === 'bar' ? 0.22 : 0.05;
  const pelvis = new THREE.CapsuleGeometry(0.15, 0.06, 3, 10).scale(1.15, 1, 0.85).translate(0, 0.05, 0);
  if (opts.sari) cloth(pelvis);
  else out.push(vp(tr(pelvis), 0x2c2c34, 0, 0, M_MATTE));
  cloth(new THREE.CapsuleGeometry(0.16, 0.3, 4, 10).scale(1.12, 1, 0.72).rotateX(lean).translate(0, 0.36, 0.06 * lean / 0.22));
  const sh = 0.58, shz = 0.13 * lean / 0.22;
  // Neck and head.
  out.push(vp(tr(cyl(0.05, 0.055, 0.1, 8).translate(0, sh + 0.06, shz + 0.02)), skin, 0, 0, M_MATTE));
  out.push(vp(tr(new THREE.SphereGeometry(0.105, 12, 10).scale(0.92, 1.08, 1).translate(0, sh + 0.2, shz + 0.03)), skin, 0, 0, M_MATTE));
  out.push(vp(tr(box(0.03, 0.05, 0.04, 0, sh + 0.19, shz + 0.135)), skin, 0, 0, M_MATTE)); // nose
  if (opts.helmet) {
    const fixed = typeof opts.helmet === 'number';
    out.push(vp(tr(new THREE.SphereGeometry(0.14, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.6).scale(1, 1.05, 1.12).translate(0, sh + 0.21, shz + 0.01)), fixed ? opts.helmet as number : 0xffffff, fixed ? 0 : 3));
    out.push(vp(tr(new THREE.SphereGeometry(0.143, 12, 6, -0.9, 1.8, Math.PI * 0.38, Math.PI * 0.2).scale(1, 1.05, 1.12).translate(0, sh + 0.21, shz + 0.01)), 0x101418, 0, 0, M_GLASS));
  } else if (opts.sari) {
    out.push(vp(tr(new THREE.SphereGeometry(0.125, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.62).scale(1, 1.1, 1.08).translate(0, sh + 0.21, shz)), 0xffffff, shirtSlot, 0, M_MATTE));
    out.push(vp(tr(box(0.24, 0.32, 0.03, 0, sh + 0.02, shz - 0.13).rotateX(-0.12)), 0xffffff, shirtSlot, 0, M_MATTE)); // pallu
  } else {
    out.push(vp(tr(new THREE.SphereGeometry(0.112, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.45).scale(1, 1, 1.05).translate(0, sh + 0.215, shz + 0.01)), HAIR, 0, 0, M_MATTE));
  }
  // Legs: thighs forward, shins down, shoes.
  const legC = opts.sari ? 0xffffff : 0x2c2c34, legS = opts.sari ? shirtSlot : 0;
  for (const sx of [-0.1, 0.1]) {
    out.push(vp(tr(new THREE.CapsuleGeometry(0.068, 0.32, 3, 8).rotateX(Math.PI / 2 - 0.12).translate(sx * 1.1, 0.04, 0.2)), legC, legS, 0, M_MATTE));
    out.push(vp(tr(new THREE.CapsuleGeometry(0.056, 0.32, 3, 8).rotateX(-0.12).translate(sx * 1.15, -0.2, 0.4)), legC, legS, 0, M_MATTE));
    out.push(vp(tr(box(0.09, 0.07, 0.2, sx * 1.15, -0.4, 0.45)), 0x1e1a17, 0, 0, M_MATTE));
  }
  // Arms: to the handlebar / steering wheel, or resting on the lap.
  for (const sx of [-1, 1]) {
    const sxw = sx * 0.2;
    if (opts.arms === 'bar' || opts.arms === 'wheel') {
      const reach = opts.reach ?? 0.42;
      const hand: [number, number, number] = [sx * (opts.arms === 'wheel' ? 0.16 : 0.28), opts.arms === 'wheel' ? 0.42 : 0.36, reach];
      const elbow: [number, number, number] = [sx * 0.25, 0.3, (shz + reach) * 0.5];
      out.push(vp(tr(rod(0.048, [sxw, sh - 0.02, shz], elbow, 7)), 0xffffff, shirtSlot, 0, M_MATTE));
      out.push(vp(tr(rod(0.04, elbow, hand, 7)), skin, 0, 0, M_MATTE));
      out.push(vp(tr(sphere(0.045, ...hand, 6, 5)), skin, 0, 0, M_MATTE));
    } else {
      out.push(vp(tr(rod(0.048, [sxw, sh - 0.02, 0.02], [sx * 0.2, 0.25, 0.12], 7)), 0xffffff, shirtSlot, 0, M_MATTE));
      out.push(vp(tr(rod(0.04, [sx * 0.2, 0.25, 0.12], [sx * 0.1, 0.12, 0.3], 7)), skin, 0, 0, M_MATTE));
    }
  }
}

const merge = (p: THREE.BufferGeometry[]) => mergeGeometries(p)!;
const HEAD = 0xfff4d6, TAIL = 0xd41414, AMBER = 0xff9a1a;
const DARK = 0x16181b, BLACKPLASTIC = 0x202225, GLASS = 0x18242c;

// ---- Two-wheelers ----------------------------------------------------------------------------

/** Automatic scooter, one rider in a helmet. */
export function scooterDetail() {
  const p: THREE.BufferGeometry[] = [];
  wheel(p, 0.26, 0.1, 0, 0.26, 0.6, { rim: 0x2a2c2e, rimR: 0.55 });
  wheel(p, 0.26, 0.11, 0, 0.26, -0.6, { rim: 0x2a2c2e, rimR: 0.55 });
  // Front shield (the painted apron) and leg shield behind it.
  p.push(vp(side([[0.42, 0.42], [0.66, 0.46], [0.74, 0.74], [0.66, 1.02], [0.54, 1.08], [0.46, 0.8]], 0.36, 0.05), 0xffffff, 1));
  p.push(vp(side([[0.34, 0.4], [0.44, 0.42], [0.5, 0.95], [0.4, 0.92]], 0.32, 0.03), BLACKPLASTIC, 0, 0, M_MATTE));
  // Floorboard.
  p.push(vp(side([[-0.2, 0.32], [0.42, 0.32], [0.42, 0.42], [-0.2, 0.42]], 0.34, 0.03), 0x2a2b2d, 0, 0, M_MATTE));
  // Rear body under the seat, swept up to the tail.
  p.push(vp(side([[-0.88, 0.56], [-0.6, 0.4], [-0.15, 0.36], [0.02, 0.42], [0.04, 0.74], [-0.55, 0.8], [-0.86, 0.76], [-0.95, 0.68]], 0.38, 0.07), 0xffffff, 1));
  p.push(vp(side([[-0.84, 0.8], [-0.1, 0.76], [0.04, 0.8], [-0.02, 0.88], [-0.55, 0.92], [-0.82, 0.88]], 0.32, 0.05), 0x141414, 0, 0, M_MATTE)); // seat
  // Front fender, fork, handlebar cowl with the headlamp.
  p.push(vp(new THREE.TorusGeometry(0.3, 0.05, 5, 12, Math.PI * 0.7).scale(1, 1, 1.35).rotateY(Math.PI / 2).rotateX(-0.25).translate(0, 0.27, 0.6), 0xffffff, 1));
  for (const sx of [-0.06, 0.06]) p.push(vp(rod(0.022, [sx, 0.28, 0.62], [sx, 0.95, 0.55], 6), 0x8a8e92, 0, 0, M_CHROME));
  p.push(vp(side([[0.4, 0.98], [0.66, 1.0], [0.68, 1.12], [0.55, 1.2], [0.4, 1.16]], 0.5, 0.06), 0xffffff, 1));
  p.push(vp(side([[0.6, 1.02], [0.7, 1.04], [0.7, 1.12], [0.6, 1.14]], 0.2, 0.02), HEAD, 0, 1, M_GLASS));
  p.push(vp(rod(0.016, [-0.33, 1.12, 0.48], [0.33, 1.12, 0.48], 6), DARK));
  for (const sx of [-1, 1]) {
    p.push(vp(rod(0.024, [sx * 0.26, 1.12, 0.48], [sx * 0.36, 1.12, 0.48], 6), 0x111111, 0, 0, M_MATTE)); // grips
    p.push(vp(rod(0.008, [sx * 0.2, 1.14, 0.5], [sx * 0.27, 1.38, 0.5], 4), 0x222222)); // mirror stalks
    p.push(vp(new THREE.SphereGeometry(0.05, 8, 6).scale(1.2, 0.8, 0.3).translate(sx * 0.28, 1.4, 0.5), 0x1c1c1c));
    p.push(vp(box(0.05, 0.03, 0.03, sx * 0.13, 1.0, 0.7), AMBER, 0, 0.6, M_GLASS)); // indicators
  }
  p.push(vp(side([[-0.97, 0.66], [-0.9, 0.66], [-0.88, 0.74], [-0.96, 0.74]], 0.22, 0.02), TAIL, 0, 0.75, M_GLASS));
  plate(p, 0, 0.5, -0.9, -1, false, 0.22, 0.12);
  p.push(vp(rod(0.03, [0.15, 0.32, -0.3], [0.15, 0.38, -0.85], 8), 0x6d7175, 0, 0, M_CHROME)); // silencer
  seated(p, 0, 0.84, -0.32, 2, { helmet: true, arms: 'bar', reach: 0.72 });
  return merge(p);
}

/** Commuter motorcycle; with `pillion`, a passenger rides side-saddle behind the rider. */
export function motorcycleDetail(pillion = true) {
  const p: THREE.BufferGeometry[] = [];
  wheel(p, 0.32, 0.09, 0, 0.32, 0.66, { spokes: true });
  wheel(p, 0.32, 0.1, 0, 0.32, -0.66, { spokes: true });
  // Engine and exhaust.
  p.push(vp(rbox(0.26, 0.26, 0.34, 0.06, 0, 0.42, 0.08), 0x55595e, 0, 0, M_CHROME));
  p.push(vp(rod(0.035, [0.13, 0.32, 0.2], [0.16, 0.36, -0.82], 8), 0xb8bcc0, 0, 0, M_CHROME));
  p.push(vp(rod(0.05, [0.16, 0.37, -0.45], [0.17, 0.41, -0.9], 10), 0x26282b, 0, 0, M_MATTE));
  // Frame, tank, side panels, seat.
  p.push(vp(rod(0.03, [0, 0.95, 0.5], [0, 0.42, -0.1], 6), DARK));
  p.push(vp(side([[-0.06, 0.82], [0.22, 0.86], [0.5, 0.96], [0.5, 1.02], [0.25, 1.1], [-0.05, 1.04]], 0.32, 0.09), 0xffffff, 1));
  p.push(vp(side([[-0.48, 0.66], [-0.08, 0.62], [-0.06, 0.84], [-0.45, 0.86]], 0.24, 0.04), 0xffffff, 1));
  p.push(vp(side([[-0.9, 0.86], [-0.08, 0.9], [-0.02, 0.98], [-0.6, 1.0], [-0.92, 0.94]], 0.28, 0.06), 0x111111, 0, 0, M_MATTE));
  p.push(vp(side([[-1.0, 0.74], [-0.55, 0.74], [-0.55, 0.84], [-0.98, 0.86]], 0.22, 0.03), 0xffffff, 1)); // tail cowl
  p.push(vp(rod(0.014, [-0.2, 0.96, 0.15], [-0.92, 0.95, 0.15], 5), 0xb8bcc0, 0, 0, M_CHROME)); // grab rail
  p.push(vp(rod(0.014, [-0.2, 0.96, -0.15], [-0.92, 0.95, -0.15], 5), 0xb8bcc0, 0, 0, M_CHROME));
  // Rear shocks and swingarm, chain guard.
  for (const sx of [-0.12, 0.12]) {
    p.push(vp(rod(0.025, [sx, 0.34, -0.62], [sx, 0.84, -0.42], 6), 0xb8bcc0, 0, 0, M_CHROME));
    p.push(vp(rod(0.022, [sx, 0.32, -0.64], [sx, 0.4, -0.05], 6), DARK));
  }
  p.push(vp(box(0.03, 0.08, 0.6, -0.12, 0.38, -0.35), 0x111111));
  // Fork, fenders, headlamp, bars, mirrors.
  for (const sx of [-0.07, 0.07]) p.push(vp(rod(0.024, [sx, 0.34, 0.68], [sx, 1.06, 0.5], 6), 0xc8ccd0, 0, 0, M_CHROME));
  p.push(vp(new THREE.TorusGeometry(0.34, 0.035, 4, 10, Math.PI * 0.6).scale(1, 1, 1.4).rotateY(Math.PI / 2).rotateX(-0.1).translate(0, 0.33, 0.66), 0x26282b));
  p.push(vp(new THREE.TorusGeometry(0.36, 0.04, 4, 10, Math.PI * 0.55).scale(1, 1, 1.5).rotateY(Math.PI / 2).rotateX(1.35).translate(0, 0.33, -0.66), 0x26282b));
  p.push(vp(cyl(0.085, 0.075, 0.1, 14).rotateX(Math.PI / 2).translate(0, 1.02, 0.6), DARK));
  p.push(vp(cyl(0.075, 0.075, 0.02, 14).rotateX(Math.PI / 2).translate(0, 1.02, 0.66), HEAD, 0, 1, M_GLASS));
  p.push(vp(rod(0.014, [-0.36, 1.13, 0.48], [0.36, 1.13, 0.48], 6), 0xc8ccd0, 0, 0, M_CHROME));
  for (const sx of [-1, 1]) {
    p.push(vp(rod(0.022, [sx * 0.28, 1.13, 0.48], [sx * 0.37, 1.13, 0.48], 6), 0x111111, 0, 0, M_MATTE));
    p.push(vp(rod(0.007, [sx * 0.22, 1.15, 0.5], [sx * 0.28, 1.38, 0.5], 4), 0xc8ccd0, 0, 0, M_CHROME));
    p.push(vp(new THREE.SphereGeometry(0.045, 8, 6).scale(1.2, 0.8, 0.3).translate(sx * 0.29, 1.4, 0.5), 0x1c1c1c));
    p.push(vp(box(0.05, 0.03, 0.04, sx * 0.13, 1.0, 0.58), AMBER, 0, 0.6, M_GLASS));
    p.push(vp(box(0.05, 0.03, 0.04, sx * 0.13, 0.82, -0.98), AMBER, 0, 0.6, M_GLASS));
  }
  p.push(vp(box(0.14, 0.06, 0.04, 0, 0.82, -1.0), TAIL, 0, 0.75, M_GLASS));
  plate(p, 0, 0.66, -0.98, -1, false, 0.22, 0.12);
  seated(p, 0, 0.92, -0.2, 2, { helmet: 0x1b1d20, arms: 'bar', reach: 0.68 });
  if (pillion) seated(p, 0, 0.96, -0.62, 3, { sari: true, side: true, arms: 'lap' });
  return merge(p);
}

// ---- Three-wheelers --------------------------------------------------------------------------

/** CNG autorickshaw: green tub, yellow canvas hood, open sides, a driver and three passengers. */
export function autoDetail() {
  const p: THREE.BufferGeometry[] = [];
  wheel(p, 0.22, 0.12, 0, 0.22, 1.05, { rim: 0x2c2e30, rimR: 0.6 });
  for (const sx of [-0.6, 0.6]) wheel(p, 0.22, 0.14, sx, 0.22, -0.78, { rim: 0x2c2e30, rimR: 0.6 });
  // Rear tub, open-sided over the doorway.
  p.push(vp(archedSide([[0.5, 0.28], [0.5, 0.66], [-0.5, 0.7], [-0.8, 1.0], [-1.28, 1.02], [-1.3, 0.28]], 0.28, [[-0.78, 0.22, 0.27]], 1.3, 0.07), 0xffffff, 1));
  p.push(vp(box(1.2, 0.06, 1.75, 0, 0.3, -0.4), DARK, 0, 0, M_MATTE)); // floor
  // Front cowl around the driver, narrower, with the front wheel's fender under it.
  p.push(vp(side([[0.3, 0.42], [1.12, 0.46], [1.32, 0.62], [1.27, 0.92], [1.0, 1.16], [0.3, 1.16]], 0.86, 0.09), 0xffffff, 1));
  p.push(vp(new THREE.TorusGeometry(0.27, 0.055, 5, 12, Math.PI * 0.75).scale(1, 1, 1.3).rotateY(Math.PI / 2).rotateX(-0.2).translate(0, 0.24, 1.07), 0xffffff, 1));
  p.push(vp(cyl(0.1, 0.1, 0.06, 16).rotateX(Math.PI / 2).translate(0, 0.86, 1.3), 0xb8bcc0, 0, 0, M_CHROME)); // lamp bezel
  p.push(vp(cyl(0.085, 0.085, 0.02, 16).rotateX(Math.PI / 2).translate(0, 0.86, 1.335), HEAD, 0, 1, M_GLASS));
  for (const sx of [-1, 1]) p.push(vp(box(0.08, 0.05, 0.04, sx * 0.3, 0.72, 1.26), AMBER, 0, 0.6, M_GLASS));
  p.push(vp(rod(0.015, [0, 0.95, 1.3], [0, 0.6, 1.34], 4), 0xb8bcc0, 0, 0, M_CHROME)); // nose trim
  // Windscreen, wiper, pillars.
  p.push(vp(box(1.02, 0.5, 0.02, 0, 1.4, 0.98).rotateX(-0.2).translate(0, 0, -0.08), GLASS, 0, 0, M_GLASS));
  p.push(vp(box(1.1, 0.05, 0.06, 0, 1.16, 0.95), DARK));
  p.push(vp(rod(0.008, [-0.05, 1.18, 0.95], [-0.38, 1.38, 0.9], 3), 0x111111));
  for (const sx of [-0.62, 0.62]) {
    p.push(vp(rod(0.025, [sx, 1.12, 0.92], [sx * 0.97, 1.66, 0.82], 6), DARK));
    p.push(vp(rod(0.022, [sx, 1.0, -0.5], [sx, 1.66, -0.5], 6), DARK));
  }
  // Canvas hood: domed roof, rear and rear-quarter panels in the hood colour.
  p.push(vp(side([[-1.32, 1.6], [0.95, 1.62], [1.04, 1.68], [0.9, 1.8], [-1.1, 1.82], [-1.34, 1.72]], 1.38, 0.08), 0xffffff, 2, 0, M_MATTE));
  p.push(vp(side([[-1.3, 1.0], [-0.52, 1.0], [-0.52, 1.62], [-1.3, 1.62]], 1.34, 0.03), 0xffffff, 2, 0, M_MATTE));
  for (const sx of [-1, 1]) p.push(vp(box(0.02, 0.22, 0.4, sx * 0.665, 1.36, -0.95), 0x1a1d20, 0, 0, M_GLASS)); // small side windows
  p.push(vp(box(0.6, 0.2, 0.02, 0, 1.36, -1.3), 0x1a1d20, 0, 0, M_GLASS)); // rear window
  p.push(vp(box(1.3, 0.04, 0.06, 0, 1.02, -1.29), 0x111111)); // rear trim
  // Seats and handlebar.
  p.push(vp(side([[-1.2, 0.62], [-0.45, 0.62], [-0.45, 0.82], [-1.2, 0.82]], 1.14, 0.05), 0x2b1d16, 0, 0, M_MATTE));
  p.push(vp(side([[-1.25, 0.82], [-1.1, 0.82], [-1.18, 1.3], [-1.3, 1.3]], 1.14, 0.04), 0x2b1d16, 0, 0, M_MATTE));
  p.push(vp(side([[0.2, 0.72], [0.62, 0.72], [0.62, 0.86], [0.2, 0.86]], 0.4, 0.04), 0x2b1d16, 0, 0, M_MATTE));
  p.push(vp(rod(0.016, [-0.3, 1.12, 0.84], [0.3, 1.12, 0.84], 6), DARK));
  p.push(vp(rod(0.025, [0, 0.95, 1.0], [0, 1.12, 0.84], 6), DARK));
  for (const sx of [-1, 1]) {
    p.push(vp(rod(0.008, [sx * 0.62, 1.3, 0.9], [sx * 0.78, 1.36, 0.95], 4), 0x222222));
    p.push(vp(new THREE.SphereGeometry(0.06, 8, 6).scale(0.4, 0.9, 0.9).translate(sx * 0.8, 1.36, 0.95), 0x1c1c1c));
    p.push(vp(box(0.1, 0.12, 0.04, sx * 0.5, 0.62, -1.31), TAIL, 0, 0.75, M_GLASS));
  }
  plate(p, 0, 0.5, -1.31, -1, true, 0.3, 0.12);
  p.push(vp(box(1.0, 0.1, 0.02, 0, 0.82, -1.31), 0xffffff, 2)); // bumper paint band
  seated(p, 0, 0.88, 0.4, 3, { arms: 'bar', reach: 0.46 });
  seated(p, -0.36, 0.84, -0.85, 2, { sari: true, arms: 'lap' });
  seated(p, 0.02, 0.84, -0.85, 3, { arms: 'lap', dark: true });
  seated(p, 0.38, 0.84, -0.85, 2, { arms: 'lap' });
  return merge(p);
}

/** Battery e-rickshaw: steel frame, flat roof, back-to-back benches packed with passengers. */
export function erickDetail() {
  const p: THREE.BufferGeometry[] = [];
  wheel(p, 0.25, 0.1, 0, 0.25, 1.02, { rim: 0x9aa0a6 });
  for (const sx of [-0.5, 0.5]) wheel(p, 0.25, 0.12, sx, 0.25, -0.78, { rim: 0x9aa0a6 });
  // Floor, side skirts and the front cowl.
  p.push(vp(box(1.0, 0.08, 2.1, 0, 0.5, -0.25), 0x2b2b2b, 0, 0, M_MATTE));
  p.push(vp(archedSide([[0.65, 0.42], [0.65, 0.78], [-1.32, 0.78], [-1.36, 0.42]], 0.42, [[-0.78, 0.26, 0.3]], 1.04, 0.05), 0xffffff, 1));
  p.push(vp(side([[0.55, 0.46], [1.12, 0.5], [1.32, 0.66], [1.26, 0.98], [1.04, 1.2], [0.55, 1.2]], 0.74, 0.08), 0xffffff, 1));
  p.push(vp(new THREE.TorusGeometry(0.29, 0.05, 5, 12, Math.PI * 0.75).scale(1, 1, 1.3).rotateY(Math.PI / 2).rotateX(-0.2).translate(0, 0.27, 1.04), 0xffffff, 1));
  p.push(vp(cyl(0.09, 0.09, 0.05, 14).rotateX(Math.PI / 2).translate(0, 0.92, 1.3), 0xb8bcc0, 0, 0, M_CHROME));
  p.push(vp(cyl(0.075, 0.075, 0.02, 14).rotateX(Math.PI / 2).translate(0, 0.92, 1.33), HEAD, 0, 1, M_GLASS));
  for (const sx of [-1, 1]) p.push(vp(box(0.07, 0.05, 0.04, sx * 0.26, 0.76, 1.28), AMBER, 0, 0.6, M_GLASS));
  // Roof with a little overhang and a fringe of trim.
  p.push(vp(side([[-1.52, 1.9], [1.28, 1.9], [1.38, 1.96], [1.26, 2.02], [-1.46, 2.02]], 1.18, 0.05), 0xffffff, 1));
  p.push(vp(box(1.2, 0.05, 2.9, 0, 1.86, -0.12), 0xffffff, 2, 0, M_MATTE));
  // Frame tubes.
  for (const [sx, z, y0] of [[-0.5, 1.0, 1.18], [0.5, 1.0, 1.18], [-0.5, -0.25, 0.78], [0.5, -0.25, 0.78], [-0.5, -1.32, 0.78], [0.5, -1.32, 0.78]] as [number, number, number][]) {
    p.push(vp(rod(0.024, [sx, y0, z], [sx, 1.88, z === 1.0 ? 0.95 : z], 6), 0xc2c7cc, 0, 0, M_CHROME));
  }
  for (const sx of [-0.52, 0.52]) p.push(vp(rod(0.016, [sx, 1.12, -1.32], [sx, 1.12, 0.55], 6), 0xc2c7cc, 0, 0, M_CHROME)); // grab rails
  p.push(vp(rod(0.016, [-0.5, 1.05, -1.4], [0.5, 1.05, -1.4], 6), 0xc2c7cc, 0, 0, M_CHROME)); // rear rail
  // Windscreen and wiper.
  p.push(vp(box(0.92, 0.6, 0.02, 0, 1.52, 0.98).rotateX(-0.1), GLASS, 0, 0, M_GLASS));
  p.push(vp(rod(0.008, [0.05, 1.24, 1.01], [0.35, 1.5, 0.98], 3), 0x111111));
  // Benches: driver, forward bench, rear-facing bench.
  p.push(vp(side([[0.25, 0.86], [0.7, 0.86], [0.7, 0.98], [0.25, 0.98]], 0.5, 0.04), 0x7b1e1e, 0, 0, M_MATTE));
  p.push(vp(side([[-0.48, 0.86], [0.0, 0.86], [0.0, 0.98], [-0.48, 0.98]], 0.96, 0.04), 0x7b1e1e, 0, 0, M_MATTE));
  p.push(vp(side([[-0.56, 0.98], [-0.46, 0.98], [-0.46, 1.4], [-0.56, 1.4]], 0.96, 0.03), 0x7b1e1e, 0, 0, M_MATTE));
  p.push(vp(side([[-1.1, 0.86], [-0.62, 0.86], [-0.62, 0.98], [-1.1, 0.98]], 0.96, 0.04), 0x7b1e1e, 0, 0, M_MATTE));
  p.push(vp(rod(0.016, [-0.28, 1.22, 0.82], [0.28, 1.22, 0.82], 6), DARK));
  for (const sx of [-1, 1]) {
    p.push(vp(rod(0.008, [sx * 0.5, 1.4, 0.98], [sx * 0.66, 1.45, 1.02], 4), 0x222222));
    p.push(vp(new THREE.SphereGeometry(0.055, 8, 6).scale(0.4, 0.9, 0.9).translate(sx * 0.68, 1.45, 1.02), 0x1c1c1c));
    p.push(vp(box(0.1, 0.1, 0.04, sx * 0.4, 0.66, -1.38), TAIL, 0, 0.75, M_GLASS));
  }
  plate(p, 0, 0.6, -1.39, -1, true, 0.3, 0.12);
  seated(p, 0, 1.02, 0.46, 3, { arms: 'bar', reach: 0.38 });
  seated(p, -0.24, 1.02, -0.28, 2, { sari: true, arms: 'lap' });
  seated(p, 0.24, 1.02, -0.28, 3, { arms: 'lap', dark: true });
  const back: THREE.BufferGeometry[] = [];
  // Rear-facing pair: built locally, then turned round (into the occupants when collecting them).
  const sink = peopleSink;
  peopleSink = null;
  seated(back, -0.24, 1.02, 0, 3, { arms: 'lap' });
  seated(back, 0.24, 1.02, 0, 2, { sari: true, arms: 'lap' });
  peopleSink = sink;
  (peopleSink ?? p).push(merge(back).rotateY(Math.PI).translate(0, 0, -0.86));
  return merge(p);
}

// ---- Four-wheelers and heavies ---------------------------------------------------------------

/** Small Indian hatchback: rounded body, glasshouse with pillars, alloy wheels, white plates. */
export function hatchDetail() {
  const p: THREE.BufferGeometry[] = [];
  const W = 1.62, wz = 1.18, wr = 0.3;
  for (const sx of [-0.71, 0.71]) for (const z of [-wz, wz]) wheel(p, wr, 0.19, sx, wr, z, { rim: 0xb4b9be, rimR: 0.62 });
  for (const sx of [-0.71, 0.71]) for (const z of [-wz, wz]) p.push(vp(cyl(wr + 0.04, wr + 0.04, 0.16, 12).rotateZ(Math.PI / 2).translate(sx * 0.9, wr + 0.02, z), 0x0b0b0c, 0, 0, M_MATTE)); // wheel wells
  // Lower body up to the beltline.
  p.push(vp(archedSide([[1.86, 0.24], [1.9, 0.52], [1.84, 0.76], [1.55, 0.88], [0.9, 0.98], [-1.55, 1.02], [-1.82, 0.98], [-1.86, 0.6], [-1.84, 0.24]], 0.22, [[-wz, wr, 0.37], [wz, wr, 0.37]], W, 0.1), 0xffffff, 1));
  // Glasshouse (tinted glass, narrower: tumblehome), roof and pillars over it.
  p.push(vp(side([[0.92, 0.96], [0.12, 1.4], [-1.32, 1.42], [-1.72, 1.0]], W - 0.18, 0.05), 0x141c22, 0, 0, M_GLASS));
  p.push(vp(side([[0.2, 1.4], [0.12, 1.47], [-1.3, 1.5], [-1.42, 1.42]], W - 0.14, 0.06), 0xffffff, 1));
  for (const sx of [-1, 1]) {
    const x = sx * (W / 2 - 0.1);
    p.push(vp(rod(0.035, [x, 0.98, 0.86], [x * 0.98, 1.42, 0.14], 6), 0xffffff, 1)); // A pillar
    p.push(vp(box(0.03, 0.44, 0.1, x * 1.01, 1.2, -0.4), 0xffffff, 1)); // B pillar
    p.push(vp(side([[-1.2, 1.02], [-1.0, 1.02], [-1.32, 1.44], [-1.48, 1.42], [-1.72, 1.04]], 0.04, 0.01, x * 1.0), 0xffffff, 1)); // C pillar
    // Door shut lines, handles, mirrors, side indicator.
    p.push(vp(box(0.01, 0.7, 0.012, sx * (W / 2 + 0.02), 0.62, 0.68), 0x0c0c0c));
    p.push(vp(box(0.01, 0.7, 0.012, sx * (W / 2 + 0.02), 0.62, -0.42), 0x0c0c0c));
    p.push(vp(box(0.01, 0.7, 0.012, sx * (W / 2 + 0.02), 0.64, -1.2), 0x0c0c0c));
    p.push(vp(box(0.02, 0.03, 0.12, sx * (W / 2 + 0.03), 0.86, 0.3), 0x1c1c1c));
    p.push(vp(box(0.02, 0.03, 0.12, sx * (W / 2 + 0.03), 0.88, -0.72), 0x1c1c1c));
    p.push(vp(side([[0.62, 1.0], [0.78, 1.0], [0.8, 1.12], [0.64, 1.14]], 0.18, 0.03, sx * (W / 2 + 0.06)), 0xffffff, 1));
    p.push(vp(box(0.02, 0.025, 0.06, sx * (W / 2 + 0.02), 0.78, 1.2), AMBER, 0, 0.6, M_GLASS));
    // Headlamps and tail lamps wrap round the corners.
    p.push(vp(side([[1.68, 0.72], [1.86, 0.66], [1.86, 0.78], [1.66, 0.84]], 0.42, 0.03, sx * 0.55), HEAD, 0, 1, M_GLASS));
    p.push(vp(side([[-1.86, 0.8], [-1.74, 0.8], [-1.74, 1.0], [-1.83, 0.98]], 0.3, 0.03, sx * 0.62), TAIL, 0, 0.75, M_GLASS));
  }
  // Windscreen and rear glass faces, grille, bumpers, plates.
  p.push(vp(side([[1.75, 0.44], [1.92, 0.44], [1.92, 0.6], [1.75, 0.62]], 0.8, 0.03), BLACKPLASTIC, 0, 0, M_MATTE)); // grille
  p.push(vp(box(0.5, 0.025, 0.02, 0, 0.66, 1.91), 0xc8ccd0, 0, 0, M_CHROME));
  p.push(vp(side([[1.6, 0.18], [1.96, 0.2], [1.96, 0.36], [1.6, 0.36]], W - 0.02, 0.06), 0xffffff, 1)); // front bumper
  p.push(vp(side([[-1.94, 0.2], [-1.6, 0.18], [-1.6, 0.4], [-1.94, 0.42]], W - 0.02, 0.06), 0xffffff, 1));
  p.push(vp(box(1.5, 0.06, 0.04, 0, 0.22, -1.95), BLACKPLASTIC, 0, 0, M_MATTE));
  plate(p, 0, 0.36, 1.97, 1, false, 0.44, 0.11);
  plate(p, 0, 0.66, -1.88, -1, false, 0.44, 0.11);
  p.push(vp(box(0.03, 0.03, 0.5, 0.3, 1.53, -0.6), 0x111111)); // roof antenna base
  p.push(vp(box(W - 0.3, 0.12, 3.2, 0, 0.14, 0), 0x0d0d0e, 0, 0, M_MATTE)); // underbody
  // Driver behind the wheel.
  seated(p, 0.35, 0.5, -0.12, 2, { arms: 'wheel', reach: 0.42 });
  p.push(vp(new THREE.TorusGeometry(0.17, 0.018, 4, 14).rotateX(-1.1).translate(0.35, 1.0, 0.34), 0x111111));
  return merge(p);
}

/** State roadways bus: rounded front, long window band, roof carrier, doors on the kerb side. */
export function busDetail() {
  const p: THREE.BufferGeometry[] = [];
  for (const sx of [-1.02, 1.02]) for (const z of [-3.4, 3.6]) wheel(p, 0.52, 0.34, sx, 0.52, z, { rim: 0x8e949a, rimR: 0.6 });
  // Lower body up to the window sills, the cab and rear ends full height, the roof on pillars:
  // city buses here run with their windows open, so you see in to the seats and the passengers,
  // and out through the far side.
  const SILL = 1.78, HEAD_Y = 2.62;
  p.push(vp(archedSide([[5.58, 0.42], [5.64, 0.7], [5.64, SILL], [-5.62, SILL], [-5.62, 0.42]], 0.42, [[-3.4, 0.52, 0.62], [3.6, 0.52, 0.62]], 2.5, 0.08), 0xffffff, 1));
  p.push(vp(side([[5.64, SILL - 0.02], [5.56, 2.7], [5.3, 3.0], [4.95, 3.0], [4.95, SILL - 0.02]], 2.5, 0.06), 0xffffff, 1));
  p.push(vp(side([[-5.05, SILL - 0.02], [-5.05, 3.0], [-5.4, 3.0], [-5.6, 2.8], [-5.62, SILL - 0.02]], 2.5, 0.06), 0xffffff, 1));
  p.push(vp(side([[4.97, HEAD_Y], [4.97, 3.0], [-5.07, 3.0], [-5.07, HEAD_Y]], 2.5, 0.05), 0xffffff, 1));
  p.push(vp(box(2.3, 0.03, 10.0, 0, HEAD_Y - 0.01, -0.05), 0xd8d4c8, 0, 0, M_MATTE)); // ceiling
  for (const sx of [-1, 1]) {
    // Window pillars, a rain gutter over the openings, and a few panes slid half shut.
    for (let z = -5.0; z <= 4.9; z += 1.1) p.push(vp(box(0.07, HEAD_Y - SILL, 0.1, sx * 1.2, (SILL + HEAD_Y) / 2, z), 0xffffff, 1));
    p.push(vp(box(0.06, 0.05, 10.1, sx * 1.27, HEAD_Y + 0.03, -0.05), 0xffffff, 1));
    for (let z = -5.0, i = 0; z < 4.8; z += 1.1, i++) {
      if ((i * 5 + (sx > 0 ? 2 : 0)) % 3 === 0) p.push(vp(box(0.015, HEAD_Y - SILL - 0.06, 0.52, sx * 1.17, (SILL + HEAD_Y) / 2, z + 0.3), 0x2a3a40, 0, 0, M_GLASS));
    }
    p.push(vp(box(0.03, 0.18, 11.0, sx * 1.26, 1.55, 0), 0xffffff, 2)); // livery stripe
    p.push(vp(box(0.03, 0.08, 11.0, sx * 1.26, 1.3, 0), 0xffffff, 3));
    p.push(vp(rod(0.02, [sx * 1.2, 2.6, 5.4], [sx * 1.45, 2.4, 5.9], 4), 0x1a1a1a)); // mirror arm
    p.push(vp(box(0.06, 0.32, 0.16, sx * 1.46, 2.2, 5.92), 0x1a1a1a));
    // Tube lights along the ceiling, lit at night.
    p.push(vp(box(0.06, 0.04, 8.6, sx * 0.62, HEAD_Y - 0.04, -0.2), 0xeef4ff, 0, 0.7, M_GLASS));
  }
  // Inside: seat rows either side of the aisle, the driver's cab, and passengers in about half the
  // seats (the lower body hides everything below the sills).
  const seatCol = 0x7a2430;
  let k = 0;
  for (let z = -4.4; z <= 3.9; z += 0.92) {
    for (const sx of [-0.62, 0.62]) {
      p.push(vp(rbox(0.86, 0.62, 0.09, 0.03, sx, SILL + 0.22, z - 0.3), seatCol, 0, 0, M_MATTE));
      p.push(vp(box(0.8, 0.05, 0.06, sx, SILL + 0.54, z - 0.3), 0x8e949a, 0, 0, M_CHROME)); // grab rail
      for (const px of [-0.21, 0.21]) {
        k++;
        if ((k * 7 + Math.floor(z * 3)) % 5 < 2) continue;
        seated(p, sx + px, SILL - 0.08, z - 0.12, k % 2 ? 2 : 3, { arms: 'lap', sari: k % 4 === 1, dark: k % 3 === 0 });
      }
    }
  }
  p.push(vp(rod(0.02, [0, HEAD_Y - 0.12, -4.8], [0, HEAD_Y - 0.12, 4.6], 5), 0x8e949a, 0, 0, M_CHROME)); // standing rail
  seated(p, 0.7, SILL - 0.25, 4.6, 3, { arms: 'wheel', reach: 0.5 });
  p.push(vp(cyl(0.22, 0.22, 0.04, 14).rotateX(-1.1).translate(0.7, SILL + 0.15, 5.12), 0x161616));
  // Kerb-side doors (dark recesses), front and middle.
  for (const z of [4.6, 0.2]) p.push(vp(box(0.03, 1.9, 0.9, 1.26, 1.4, z), 0x111417, 0, 0, M_GLASS));
  // Windscreen in two halves, destination board, grille, bumper and lamps.
  for (const sx of [-1, 1]) p.push(vp(box(1.08, 1.0, 0.03, sx * 0.56, 2.15, 5.64).rotateX(-0.05), 0x141c22, 0, 0, M_GLASS));
  p.push(vp(box(0.05, 1.0, 0.04, 0, 2.15, 5.66), 0x111111));
  p.push(vp(box(2.1, 0.3, 0.05, 0, 2.82, 5.4), 0x101010));
  p.push(vp(box(1.5, 0.16, 0.04, 0, 2.82, 5.43), 0xffb03b, 0, 1, M_GLASS));
  p.push(vp(box(1.4, 0.4, 0.04, 0, 1.05, 5.66), 0x1a1c1e, 0, 0, M_MATTE));
  p.push(vp(side([[5.55, 0.42], [5.78, 0.44], [5.78, 0.68], [5.55, 0.7]], 2.48, 0.05), 0x2a2c2e));
  for (const sx of [-1, 1]) {
    p.push(vp(cyl(0.11, 0.11, 0.05, 14).rotateX(Math.PI / 2).translate(sx * 0.95, 0.95, 5.66), HEAD, 0, 1, M_GLASS));
    p.push(vp(box(0.16, 0.3, 0.04, sx * 1.05, 1.0, -5.64), TAIL, 0, 0.75, M_GLASS));
    p.push(vp(box(0.1, 0.06, 0.04, sx * 1.1, 1.3, 5.66), AMBER, 0, 0.6, M_GLASS));
  }
  p.push(vp(box(2.1, 0.8, 0.03, 0, 2.2, -5.63), 0x141c22, 0, 0, M_GLASS));
  plate(p, 0, 0.82, 5.8, 1, true, 0.5, 0.13);
  plate(p, 0, 0.85, -5.64, -1, true, 0.5, 0.13);
  // Roof carrier with luggage, and a rear ladder.
  for (const sx of [-1.05, 1.05]) p.push(vp(rod(0.025, [sx, 3.2, -4.6], [sx, 3.2, 3.4], 5), 0x8e949a, 0, 0, M_CHROME));
  for (let z = -4.6; z <= 3.4; z += 1.0) p.push(vp(rod(0.02, [-1.05, 3.2, z], [1.05, 3.2, z], 4), 0x8e949a, 0, 0, M_CHROME));
  p.push(vp(rbox(1.4, 0.4, 2.0, 0.1, 0, 3.25, -2.0), 0x6d4c33, 0, 0, M_MATTE));
  p.push(vp(rbox(1.2, 0.3, 1.2, 0.08, 0.2, 3.2, 0.8), 0x3b5d7a, 0, 0, M_MATTE));
  for (const sx of [-0.3, 0.3]) p.push(vp(rod(0.02, [sx, 1.2, -5.66], [sx, 3.15, -5.66], 4), 0x8e949a, 0, 0, M_CHROME));
  for (let y = 1.4; y < 3.1; y += 0.3) p.push(vp(rod(0.015, [-0.3, y, -5.66], [0.3, y, -5.66], 4), 0x8e949a, 0, 0, M_CHROME));
  p.push(vp(box(2.3, 0.2, 10.6, 0, 0.42, 0), 0x0d0d0e, 0, 0, M_MATTE));
  return merge(p);
}

/** Tata-style goods truck: painted cab with the decorated crown, wooden high-sided body, tarp. */
export function truckDetail() {
  const p: THREE.BufferGeometry[] = [];
  for (const sx of [-0.98, 0.98]) {
    wheel(p, 0.5, 0.3, sx, 0.5, 2.6, { rim: 0x9a2a22, rimR: 0.55 });
    for (const z of [-2.6, -1.5]) for (const dx of [0, -0.32]) wheel(p, 0.5, 0.28, sx + Math.sign(sx) * dx, 0.5, z, { rim: 0x9a2a22, rimR: 0.55 });
  }
  p.push(vp(box(1.2, 0.28, 7.8, 0, 0.82, -0.05), 0x1e1f21, 0, 0, M_MATTE)); // chassis rails
  // Cab: flat front, rounded roof, wraparound windscreen, crown above.
  p.push(vp(archedSide([[4.02, 0.7], [4.06, 1.4], [3.98, 2.3], [3.78, 2.82], [3.4, 2.94], [2.2, 2.94], [2.2, 0.7]], 0.7, [[2.6, 0.5, 0.6]], 2.32, 0.1), 0xffffff, 1));
  p.push(vp(box(2.06, 0.74, 0.03, 0, 2.2, 3.99).rotateX(-0.12).translate(0, 0, 0.05), 0x141c22, 0, 0, M_GLASS));
  p.push(vp(box(0.05, 0.74, 0.05, 0, 2.2, 4.03), 0x111111));
  for (const sx of [-1, 1]) {
    p.push(vp(box(0.03, 0.6, 0.85, sx * 1.165, 2.25, 3.0), 0x141c22, 0, 0, M_GLASS)); // door windows
    p.push(vp(box(0.02, 1.2, 0.02, sx * 1.17, 1.5, 2.35), 0x0c0c0c)); // door line
    p.push(vp(rod(0.02, [sx * 1.15, 2.5, 3.8], [sx * 1.45, 2.4, 4.0], 4), 0x1a1a1a));
    p.push(vp(box(0.06, 0.36, 0.16, sx * 1.46, 2.2, 4.02), 0x1a1a1a));
    p.push(vp(cyl(0.12, 0.12, 0.05, 14).rotateX(Math.PI / 2).translate(sx * 0.82, 1.18, 4.08), HEAD, 0, 1, M_GLASS));
    p.push(vp(cyl(0.135, 0.135, 0.04, 14).rotateX(Math.PI / 2).translate(sx * 0.82, 1.18, 4.06), 0xc8ccd0, 0, 0, M_CHROME));
    p.push(vp(box(0.12, 0.08, 0.04, sx * 1.02, 1.42, 4.06), AMBER, 0, 0.6, M_GLASS));
    // Mud flaps.
    p.push(vp(box(0.5, 0.5, 0.02, sx * 0.95, 0.42, -3.25), 0xffffff, 3, 0, M_MATTE));
    p.push(vp(box(0.5, 0.45, 0.02, sx * 0.95, 0.45, 1.9), 0x111111, 0, 0, M_MATTE));
  }
  p.push(vp(side([[3.2, 2.88], [3.95, 2.9], [4.14, 2.96], [4.16, 3.18], [3.8, 3.24], [3.2, 3.12]], 2.36, 0.06), 0xffffff, 3)); // crown
  for (const sx of [-0.7, 0, 0.7]) p.push(vp(sphere(0.06, sx, 3.06, 4.16, 8, 6), 0xffd34d, 0, 0.8, M_GLASS)); // crown marker lamps
  p.push(vp(box(1.5, 0.42, 0.05, 0, 1.6, 4.07), 0x2a2c2e, 0, 0, M_MATTE)); // grille
  for (let y = 1.45; y < 1.8; y += 0.07) p.push(vp(box(1.4, 0.02, 0.02, 0, y, 4.1), 0xc8ccd0, 0, 0, M_CHROME));
  p.push(vp(side([[3.96, 0.78], [4.22, 0.8], [4.22, 1.02], [3.96, 1.04]], 2.4, 0.04), 0xc8ccd0, 0, 0, M_CHROME)); // bumper
  plate(p, 0, 0.92, 4.24, 1, true, 0.5, 0.13);
  // Wooden high-sided body with plank lines, painted panels, and a tarp over the load.
  p.push(vp(box(2.44, 0.12, 5.9, 0, 1.0, -0.95), 0x3d2b1a, 0, 0, M_MATTE));
  for (const sx of [-1, 1]) {
    p.push(vp(box(0.06, 1.5, 5.9, sx * 1.2, 1.8, -0.95), 0xffffff, 2, 0, M_MATTE));
    for (let y = 1.25; y < 2.55; y += 0.25) p.push(vp(box(0.07, 0.03, 5.9, sx * 1.2, y, -0.95), 0x3a2615, 0, 0, M_MATTE));
    for (let z = -3.7; z <= 1.9; z += 0.93) p.push(vp(box(0.09, 1.55, 0.09, sx * 1.21, 1.8, z), 0x5a3d22, 0, 0, M_MATTE));
    p.push(vp(box(0.08, 0.22, 5.9, sx * 1.22, 2.5, -0.95), 0xffffff, 3, 0, M_MATTE)); // painted top band
  }
  p.push(vp(box(2.44, 1.5, 0.06, 0, 1.8, 1.95), 0xffffff, 2, 0, M_MATTE));
  p.push(vp(box(2.44, 1.5, 0.08, 0, 1.8, -3.88), 0xffffff, 2, 0, M_MATTE)); // tailboard
  p.push(vp(box(2.0, 0.5, 0.02, 0, 1.75, -3.93), 0xffffff, 3, 0, M_MATTE)); // "Horn OK Please" panel
  for (const sx of [-1, 1]) p.push(vp(box(0.18, 0.12, 0.04, sx * 0.95, 1.15, -3.94), TAIL, 0, 0.75, M_GLASS));
  plate(p, 0, 1.2, -3.94, -1, true, 0.5, 0.13);
  p.push(vp(new THREE.CylinderGeometry(1.15, 1.15, 5.7, 14, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).scale(1, 0.42, 1).translate(0, 2.55, -0.95), 0x2d5a3d, 0, 0, M_MATTE));
  for (let z = -3.2; z <= 1.4; z += 1.15) p.push(vp(new THREE.TorusGeometry(1.15, 0.015, 3, 14, Math.PI).scale(1, 0.43, 1).translate(0, 2.55, z), 0x111111, 0, 0, M_MATTE)); // ropes
  // Fuel tank and diesel exhaust.
  p.push(vp(cyl(0.25, 0.25, 0.9, 12).rotateX(Math.PI / 2).translate(-0.9, 0.85, 1.4), 0xb8bcc0, 0, 0, M_CHROME));
  p.push(vp(rod(0.05, [1.05, 1.2, 2.1], [1.05, 3.1, 2.1], 8), 0x2a2a2a));
  return merge(p);
}

/** Tractor (blue, red or green) towing a trolley heaped with fodder, sand or bricks. */
export function tractorDetail() {
  const p: THREE.BufferGeometry[] = [];
  // Tractor: big treaded rear wheels, small front wheels.
  for (const sx of [-0.72, 0.72]) wheel(p, 0.68, 0.38, sx, 0.68, 1.55, { rim: 0xf0b323, rimR: 0.52, tread: true });
  for (const sx of [-0.55, 0.55]) wheel(p, 0.34, 0.18, sx, 0.34, 3.1, { rim: 0xf0b323, rimR: 0.55, tread: true });
  p.push(vp(side([[2.0, 0.72], [3.28, 0.74], [3.42, 0.9], [3.4, 1.3], [3.25, 1.42], [2.0, 1.4]], 0.72, 0.08), 0xffffff, 1)); // bonnet
  p.push(vp(box(0.62, 0.48, 0.03, 0, 1.06, 3.43), 0x1c1c1c, 0, 0, M_MATTE)); // grille
  for (let y = 0.88; y < 1.28; y += 0.06) p.push(vp(box(0.56, 0.015, 0.02, 0, y, 3.45), 0xc8ccd0, 0, 0, M_CHROME));
  for (const sx of [-1, 1]) p.push(vp(cyl(0.07, 0.07, 0.04, 12).rotateX(Math.PI / 2).translate(sx * 0.22, 1.33, 3.43), HEAD, 0, 1, M_GLASS));
  p.push(vp(side([[1.0, 0.5], [2.05, 0.52], [2.05, 0.95], [1.0, 0.95]], 0.55, 0.05), 0x3a3d40, 0, 0, M_CHROME)); // engine/gearbox
  p.push(vp(rod(0.05, [0, 0.55, 3.1], [0, 0.6, 2.0], 6), 0x2a2a2a)); // front axle beam
  // Curved mudguards over the rear wheels, footboards, seat, steering.
  for (const sx of [-1, 1]) {
    p.push(vp(new THREE.CylinderGeometry(0.8, 0.8, 0.46, 16, 1, true, Math.PI * 0.08, Math.PI * 0.97).rotateZ(Math.PI / 2).translate(sx * 0.72, 0.68, 1.55), 0xffffff, 1));
    p.push(vp(box(0.36, 0.04, 0.8, sx * 0.42, 0.72, 1.85), 0x2a2a2a, 0, 0, M_MATTE));
    p.push(vp(box(0.08, 0.05, 0.04, sx * 0.9, 1.35, 0.85), TAIL, 0, 0.75, M_GLASS));
  }
  p.push(vp(side([[1.25, 1.08], [1.65, 1.08], [1.65, 1.18], [1.25, 1.18]], 0.48, 0.04), 0x141414, 0, 0, M_MATTE));
  p.push(vp(side([[1.18, 1.15], [1.28, 1.15], [1.24, 1.45], [1.14, 1.45]], 0.44, 0.03), 0x141414, 0, 0, M_MATTE));
  p.push(vp(rod(0.025, [0, 1.3, 2.4], [0, 1.68, 2.08], 6), 0x2a2a2a));
  p.push(vp(new THREE.TorusGeometry(0.2, 0.018, 4, 14).rotateX(-0.9).translate(0, 1.7, 2.06), 0x111111));
  p.push(vp(rod(0.05, [0.25, 1.4, 2.9], [0.25, 2.3, 2.9], 8), 0x2a2a2a)); // exhaust stack
  p.push(vp(rod(0.06, [0.25, 2.3, 2.9], [0.25, 2.42, 2.95], 8), 0x8a8e92, 0, 0, M_CHROME));
  seated(p, 0, 1.18, 1.48, 3, { arms: 'wheel', reach: 0.55 });
  // Hitch and drawbar.
  p.push(vp(rod(0.05, [0, 0.7, 0.75], [0, 0.72, -0.1], 6), 0x2a2a2a));
  // Trolley: steel bed on its own axle, plank sides, a rounded heap of load.
  for (const sx of [-0.92, 0.92]) wheel(p, 0.44, 0.26, sx, 0.44, -1.7, { rim: 0x8e949a, rimR: 0.55, tread: true });
  p.push(vp(box(1.0, 0.18, 2.8, 0, 0.72, -1.6), 0x2a2a2a, 0, 0, M_MATTE));
  p.push(vp(box(2.1, 0.1, 3.1, 0, 0.88, -1.6), 0xffffff, 1));
  for (const sx of [-1, 1]) {
    p.push(vp(box(0.06, 0.72, 3.1, sx * 1.03, 1.3, -1.6), 0xffffff, 1));
    for (let y = 1.04; y < 1.66; y += 0.18) p.push(vp(box(0.07, 0.025, 3.1, sx * 1.03, y, -1.6), 0x222222, 0, 0, M_MATTE));
    for (const z of [-3.1, -1.6, -0.1]) p.push(vp(box(0.09, 0.78, 0.08, sx * 1.04, 1.3, z), 0x2a2a2a, 0, 0, M_MATTE));
    p.push(vp(box(0.14, 0.1, 0.04, sx * 0.82, 0.95, -3.17), TAIL, 0, 0.75, M_GLASS));
  }
  p.push(vp(box(2.1, 0.72, 0.06, 0, 1.3, -3.13), 0xffffff, 1));
  p.push(vp(box(2.1, 0.72, 0.06, 0, 1.3, -0.07), 0xffffff, 1));
  p.push(vp(new THREE.SphereGeometry(1.0, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.98, 0.55, 1.45).translate(0, 1.62, -1.6), 0xffffff, 2, 0, M_MATTE));
  plate(p, 0, 0.82, -3.18, -1, true, 0.34, 0.12);
  return merge(p);
}
