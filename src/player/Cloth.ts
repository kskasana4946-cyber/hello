import * as THREE from 'three';

/**
 * Cloth for people: Verlet strips (a dupatta, shawl or gamchha) pinned on the shoulders, with air
 * drag and gusty wind, colliding with spheres, capsules and boxes that ride on the skeleton.
 * Colliders are hand-placed for Mara and fitted from the skinned mesh for everyone else.
 */

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

const _c = new THREE.Vector3(), _d = new THREE.Vector3(), _ab = new THREE.Vector3();
const _p = new THREE.Vector3(), _w = new THREE.Vector3(), _s = new THREE.Vector3();
const _q = new THREE.Quaternion();

/** Something cloth and hair are kept out of. */
export interface Hit {
  update(): void;
  /** Push p out (p has radius pr). True on contact. */
  push(p: THREE.Vector3, pr: number): boolean;
  /** Distance from p to the surface (negative inside). */
  dist(p: THREE.Vector3): number;
}

/** A sphere (boneB absent) or capsule riding on bones. */
export class Collider implements Hit {
  readonly a = new THREE.Vector3();
  readonly b = new THREE.Vector3();
  /** Bounding sphere of the capsule (for a cheap early out: most tests are misses). */
  private mid = new THREE.Vector3();
  private reach = Infinity;
  constructor(
    private boneA: THREE.Object3D,
    private la: THREE.Vector3,
    private boneB: THREE.Object3D | null,
    private lb: THREE.Vector3 | null,
    readonly r: number,
  ) {}

  update() {
    this.a.copy(this.la).applyMatrix4(this.boneA.matrixWorld);
    if (this.boneB && this.lb) this.b.copy(this.lb).applyMatrix4(this.boneB.matrixWorld);
    else this.b.copy(this.a);
    this.mid.addVectors(this.a, this.b).multiplyScalar(0.5);
    this.reach = this.a.distanceTo(this.b) * 0.5 + this.r;
  }

  private closest(p: THREE.Vector3) {
    _ab.subVectors(this.b, this.a);
    const l2 = _ab.lengthSq();
    const t = l2 > 1e-10 ? clamp01(_d.subVectors(p, this.a).dot(_ab) / l2) : 0;
    return _c.copy(this.a).addScaledVector(_ab, t);
  }

  push(p: THREE.Vector3, pr: number) {
    // Outside the bounding sphere means outside the capsule too (exact, not an approximation).
    const mx = p.x - this.mid.x, my = p.y - this.mid.y, mz = p.z - this.mid.z, R0 = this.reach + pr;
    if (mx * mx + my * my + mz * mz >= R0 * R0) return false;
    this.closest(p);
    _d.subVectors(p, _c);
    const dist = _d.length(), R = this.r + pr;
    if (dist >= R) return false;
    if (dist < 1e-6) _d.set(0, 0, 1);
    else _d.multiplyScalar(1 / dist);
    p.copy(_c).addScaledVector(_d, R);
    return true;
  }

  dist(p: THREE.Vector3) {
    return this.closest(p).distanceTo(p) - this.r;
  }
}

/** An oriented box in an object's frame (the courier bag), sized in metres. */
export class BoxCollider implements Hit {
  private centre = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private qi = new THREE.Quaternion();
  constructor(
    private obj: THREE.Object3D,
    private localCentre: THREE.Vector3,
    readonly half: THREE.Vector3,
  ) {}

  update() {
    this.centre.copy(this.localCentre).applyMatrix4(this.obj.matrixWorld);
    this.obj.matrixWorld.decompose(_w, this.q, _s);
    this.qi.copy(this.q).invert();
  }

  push(p: THREE.Vector3, pr: number) {
    _d.subVectors(p, this.centre).applyQuaternion(this.qi);
    const h = this.half;
    const ox = h.x + pr - Math.abs(_d.x), oy = h.y + pr - Math.abs(_d.y), oz = h.z + pr - Math.abs(_d.z);
    if (ox <= 0 || oy <= 0 || oz <= 0) return false;
    if (ox < oy && ox < oz) _d.x = Math.sign(_d.x || 1) * (h.x + pr);
    else if (oy < oz) _d.y = Math.sign(_d.y || 1) * (h.y + pr);
    else _d.z = Math.sign(_d.z || 1) * (h.z + pr);
    p.copy(_d.applyQuaternion(this.q)).add(this.centre);
    return true;
  }

  dist(p: THREE.Vector3) {
    _d.subVectors(p, this.centre).applyQuaternion(this.qi);
    const qx = Math.abs(_d.x) - this.half.x, qy = Math.abs(_d.y) - this.half.y, qz = Math.abs(_d.z) - this.half.z;
    const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0));
    return out + Math.min(Math.max(qx, qy, qz), 0);
  }
}

/** Build a collider from points given in world space now (rest pose). */
export function collider(boneA: THREE.Object3D, wa: THREE.Vector3, r: number, boneB?: THREE.Object3D, wb?: THREE.Vector3) {
  const inv = new THREE.Matrix4();
  const la = wa.clone().applyMatrix4(inv.copy(boneA.matrixWorld).invert());
  const lb = boneB && wb ? wb.clone().applyMatrix4(inv.copy(boneB.matrixWorld).invert()) : null;
  return new Collider(boneA, la, boneB ?? null, lb, r);
}

// ---------------------------------------------------------------------------------------------
// Colliders fitted to a skinned body: one fit per body type (bone-local, so clones share it).

export interface ColliderSpec {
  a: string;
  la: THREE.Vector3;
  b?: string;
  lb?: THREE.Vector3;
  r: number;
}

const pct = (a: number[], q: number) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))];
};

/** Fit capsules to the torso, neck, head, shoulders and limbs from the vertices each bone drives. */
export function fitColliderSpecs(model: THREE.Object3D): ColliderSpec[] {
  model.updateMatrixWorld(true);
  const bones = new Map<string, THREE.Object3D>();
  model.traverse((o) => { if ((o as THREE.Bone).isBone) bones.set(o.name, o); });
  const groups = new Map<string, THREE.Vector3[]>();
  model.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    const g = m.geometry;
    const si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
    const n = g.getAttribute('position').count;
    for (let i = 0; i < n; i++) {
      let best = 0, bw = -1;
      for (let k = 0; k < 4; k++) {
        const w = sw.getComponent(i, k);
        if (w > bw) { bw = w; best = si.getComponent(i, k); }
      }
      const name = m.skeleton.bones[best]?.name;
      if (!name) continue;
      const v = m.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(m.matrixWorld);
      let l = groups.get(name);
      if (!l) groups.set(name, (l = []));
      l.push(v);
    }
  });
  const pos = (n: string) => bones.get(n)?.getWorldPosition(new THREE.Vector3()) ?? null;
  const specs: ColliderSpec[] = [];
  const inv = new THREE.Matrix4();
  const local = (bone: string, w: THREE.Vector3) => w.clone().applyMatrix4(inv.copy(bones.get(bone)!.matrixWorld).invert());
  const add = (a: string, wa: THREE.Vector3, r: number, b?: string, wb?: THREE.Vector3) =>
    specs.push({ a, la: local(a, wa), b, lb: b && wb ? local(b, wb) : undefined, r });
  const segDist = (pts: THREE.Vector3[], a: THREE.Vector3, b: THREE.Vector3) => {
    const ab = b.clone().sub(a), l2 = Math.max(1e-8, ab.lengthSq());
    return pts.map((p) => {
      const t = clamp01(p.clone().sub(a).dot(ab) / l2);
      return p.distanceTo(a.clone().addScaledVector(ab, t));
    });
  };

  // Torso: a horizontal capsule per spine bone, as deep as the body there.
  for (const name of ['Hips', 'Spine', 'Spine1', 'Spine2']) {
    const pts = groups.get(name);
    if (!pts || pts.length < 20 || !bones.has(name)) continue;
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y), zs = pts.map((p) => p.z);
    const x0 = pct(xs, 0.05), x1 = pct(xs, 0.95), z0 = pct(zs, 0.05), z1 = pct(zs, 0.95), y = pct(ys, 0.5);
    const r = THREE.MathUtils.clamp(((z1 - z0) / 2) * 0.95, 0.06, 0.17);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, half = Math.max(0, (x1 - x0) / 2 - r);
    if (half > 0.01) add(name, new THREE.Vector3(cx - half, y, cz), r, name, new THREE.Vector3(cx + half, y, cz));
    else add(name, new THREE.Vector3(cx, y, cz), r);
  }
  // Head (with its hair) and neck.
  const head = groups.get('Head'), hp = pos('Head'), np = pos('Neck');
  if (head && hp) {
    const xs = head.map((p) => p.x), ys = head.map((p) => p.y), zs = head.map((p) => p.z);
    const r = THREE.MathUtils.clamp((pct(zs, 0.95) - pct(zs, 0.05)) / 2, 0.075, 0.12);
    add('Head', new THREE.Vector3(pct(xs, 0.5), Math.max(hp.y + 0.05, pct(ys, 0.6)), (pct(zs, 0.95) + pct(zs, 0.05)) / 2), r);
  }
  if (np && hp) {
    const r = THREE.MathUtils.clamp(pct(segDist(groups.get('Neck') ?? [], np, hp), 0.5), 0.04, 0.075);
    add('Neck', np, r, 'Head', hp);
  }
  // Shoulders and limbs.
  for (const s of ['Left', 'Right']) {
    const pairs: [string, string, number, number][] = [
      [`${s}Shoulder`, `${s}Arm`, 0.04, 0.09], [`${s}Arm`, `${s}ForeArm`, 0.035, 0.1], [`${s}ForeArm`, `${s}Hand`, 0.03, 0.08],
      [`${s}UpLeg`, `${s}Leg`, 0.05, 0.13], [`${s}Leg`, `${s}Foot`, 0.035, 0.1],
    ];
    for (const [a, b, lo, hi] of pairs) {
      const pa = pos(a), pb = pos(b);
      if (!pa || !pb) continue;
      const r = THREE.MathUtils.clamp(pct(segDist(groups.get(a) ?? [], pa, pb), 0.6), lo, hi);
      add(a, pa, r, b, pb);
    }
  }
  return specs;
}

export function collidersFromSpecs(model: THREE.Object3D, specs: ColliderSpec[]) {
  const bones = new Map<string, THREE.Object3D>();
  model.traverse((o) => { if ((o as THREE.Bone).isBone) bones.set(o.name, o); });
  const out: Collider[] = [];
  for (const s of specs) {
    const a = bones.get(s.a), b = s.b ? bones.get(s.b) : undefined;
    if (!a) continue;
    out.push(new Collider(a, s.la, b ?? null, b ? s.lb ?? null : null, s.r));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Styles: dupattas (block print, bandhani, chikan), woollen shawls and checked cotton gamchhas.

export type StoleKind = 'dupatta' | 'shawl' | 'gamchha';
interface StoleStyle {
  kind: StoleKind;
  base: string;
  border: string;
  motif: 'butti' | 'bandhani' | 'chikan' | 'stripe' | 'check';
  ink: string;
  sheen: number;
  /** Someone's own (not handed out to the crowd). */
  own?: boolean;
}
export const STOLES: StoleStyle[] = [
  { kind: 'dupatta', base: '#a8164c', border: '#c4c6cc', motif: 'butti', ink: 'rgba(245,205,225,0.42)', sheen: 0xf0a0c0 },
  { kind: 'dupatta', base: '#d39417', border: '#9a1d18', motif: 'bandhani', ink: 'rgba(255,244,210,0.85)', sheen: 0xffd080 },
  { kind: 'dupatta', base: '#1d6748', border: '#c8a24a', motif: 'butti', ink: 'rgba(214,192,120,0.45)', sheen: 0xa0e0c0 },
  { kind: 'dupatta', base: '#1c4b98', border: '#e6e2d6', motif: 'bandhani', ink: 'rgba(238,240,255,0.8)', sheen: 0xa0c0ff },
  { kind: 'dupatta', base: '#c4431a', border: '#33286a', motif: 'bandhani', ink: 'rgba(255,230,160,0.85)', sheen: 0xffb080 },
  { kind: 'dupatta', base: '#ece8de', border: '#d2c4a2', motif: 'chikan', ink: 'rgba(255,255,255,0.95)', sheen: 0xffffff },
  { kind: 'dupatta', base: '#652769', border: '#d2ae48', motif: 'butti', ink: 'rgba(226,196,120,0.4)', sheen: 0xe0a0f0 },
  { kind: 'dupatta', base: '#e7849a', border: '#f2efe8', motif: 'chikan', ink: 'rgba(255,236,240,0.9)', sheen: 0xffc0d0 },
  { kind: 'shawl', base: '#6b6257', border: '#3a332c', motif: 'stripe', ink: '#a39a8c', sheen: 0x9a9080 },
  { kind: 'shawl', base: '#5a2724', border: '#c9a75a', motif: 'stripe', ink: '#8a4a3c', sheen: 0x9a6050 },
  { kind: 'shawl', base: '#8a8a84', border: '#45453f', motif: 'stripe', ink: '#b5b5ae', sheen: 0xb0b0b0 },
  { kind: 'gamchha', base: '#bf281e', border: '#f2efe6', motif: 'check', ink: '#f2efe6', sheen: 0xffa090 },
  { kind: 'gamchha', base: '#d96a18', border: '#2a6a3a', motif: 'check', ink: '#f5f0e0', sheen: 0xffc090 },
  { kind: 'gamchha', base: '#2f5f9a', border: '#f2efe6', motif: 'check', ink: '#f2efe6', sheen: 0xa0c0ff },
  // Mara's own: rust chiffon, gold zari border, washed block-print buttis.
  { kind: 'dupatta', base: '#8a2b1c', border: '#b8913f', motif: 'butti', ink: 'rgba(222,176,120,0.42)', sheen: 0xe0a080, own: true },
];
export const HEROINE_STOLE = STOLES.length - 1;
export const stolesOf = (kind: StoleKind) => STOLES.map((s, i) => (s.kind === kind && !s.own ? i : -1)).filter((i) => i >= 0);

function stoleTexture(st: StoleStyle) {
  const W = 128, H = 512;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  g.fillStyle = st.base;
  g.fillRect(0, 0, W, H);
  if (st.motif === 'check') {
    // Woven checks: light bands both ways, multiplied where they cross.
    g.fillStyle = st.ink;
    g.globalAlpha = 0.85;
    for (let x = 4; x < W; x += 22) g.fillRect(x, 0, 5, H);
    for (let y = 4; y < H; y += 22) g.fillRect(0, y, W, 5);
    g.globalAlpha = 1;
    g.fillStyle = st.border;
    for (let x = 12; x < W; x += 22) g.fillRect(x, 0, 1, H);
  }
  // Weave and slub noise.
  const img = g.getImageData(0, 0, W, H);
  const amp = st.kind === 'shawl' ? 12 : 7;
  for (let i = 0; i < W * H; i++) {
    const x = i % W, y = (i / W) | 0;
    const n = ((x * 7 + y * 13) % 5) * 1.2 + (Math.random() - 0.5) * amp + ((y & 1) ? 2.5 : -2.5) + ((x & 1) ? 1.5 : -1.5);
    img.data[i * 4] += n;
    img.data[i * 4 + 1] += n * 0.8;
    img.data[i * 4 + 2] += n * 0.7;
  }
  g.putImageData(img, 0, 0);
  if (st.motif === 'stripe') {
    // Woollen shawl: bands across near the ends and a woven border down both edges.
    g.fillStyle = st.ink;
    for (const y0 of [24, 40, H - 48, H - 32]) g.fillRect(0, y0, W, 6);
    g.fillStyle = st.border;
    g.fillRect(0, 0, W, 10);
    g.fillRect(0, H - 10, W, 10);
  }
  // Long edges: zari, contrast or woven border.
  const bw = st.kind === 'gamchha' ? 5 : st.kind === 'shawl' ? 10 : 9;
  for (const x0 of [0, W - bw]) {
    g.fillStyle = st.border;
    g.fillRect(x0, 0, bw, H);
    if (st.kind === 'dupatta') {
      g.fillStyle = st.base;
      g.globalAlpha = 0.6;
      g.fillRect(x0 + (x0 ? 1 : bw - 3), 0, 2, H);
      g.globalAlpha = 1;
    }
  }
  g.fillStyle = st.ink;
  if (st.motif === 'butti') {
    for (let y = 6; y < H; y += 18) for (let x = 22 + ((y / 18) % 2) * 9; x < W - 18; x += 18) {
      g.beginPath();
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2 + 0.6;
        g.ellipse(x + Math.cos(a) * 1.6, y + Math.sin(a) * 1.6, 1.3, 0.8, a, 0, Math.PI * 2);
      }
      g.fill();
    }
  } else if (st.motif === 'bandhani') {
    // Tie-dye dots: tiny rings in diamond clusters.
    for (let y = 8; y < H; y += 14) for (let x = 16 + ((y / 14) % 2) * 7; x < W - 14; x += 14) {
      for (const [dx, dy] of [[0, -3], [3, 0], [0, 3], [-3, 0]]) {
        g.beginPath();
        g.arc(x + dx, y + dy, 1.1, 0, Math.PI * 2);
        g.fill();
      }
    }
  } else if (st.motif === 'chikan') {
    // White-on-white Lucknowi embroidery: small vines of leaves.
    for (let y = 10; y < H; y += 26) for (let x = 20 + ((y / 26) % 2) * 12; x < W - 18; x += 24) {
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        g.beginPath();
        g.ellipse(x + Math.cos(a) * 3.2, y + Math.sin(a) * 3.2, 2.2, 1, a, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

const stoleMats = new Map<number, THREE.MeshPhysicalMaterial>();
export function stoleMaterial(style: number) {
  let m = stoleMats.get(style);
  if (m) return m;
  const st = STOLES[style];
  const wool = st.kind === 'shawl';
  m = new THREE.MeshPhysicalMaterial({
    map: stoleTexture(st), side: THREE.DoubleSide, metalness: 0,
    roughness: wool ? 0.95 : st.kind === 'gamchha' ? 0.85 : 0.62,
    sheen: wool ? 0.7 : st.kind === 'gamchha' ? 0.25 : 1, sheenRoughness: wool ? 0.7 : 0.45, sheenColor: new THREE.Color(st.sheen),
    envMapIntensity: 0.7,
  });
  stoleMats.set(style, m);
  return m;
}

// ---------------------------------------------------------------------------------------------
// The cloth strip.

export interface ClothOptions {
  /** Drag against the cloth's face (flutter); light chiffon is high, wool low. */
  faceDrag?: number;
  /** Wind strength multiplier. */
  wind?: number;
  /** Particle radius for collisions. */
  radius?: number;
  /** Texture repeat length along the strip, metres. */
  uvLength?: number;
}

interface Pin {
  i: number;
  bone: THREE.Object3D;
  local: THREE.Vector3;
  from: THREE.Vector3;
  to: THREE.Vector3;
}

export class ClothStrip {
  readonly mesh: THREE.Mesh;
  private n: number;
  private pos: Float32Array;
  private prev: Float32Array;
  private free: Uint8Array;
  private cons: Int32Array;
  private rest: Float32Array;
  private stiff: Float32Array;
  private pins: Pin[] = [];
  private time = Math.random() * 100;
  private lastAnchor = new THREE.Vector3();
  private lastTurn = new THREE.Quaternion();
  private restLocal: Float32Array;
  private faceDrag: number;
  private wind: number;
  private radius: number;

  constructor(
    rows: number,
    cols: number,
    init: Float32Array,
    pinRows: { row: number; bone: THREE.Object3D }[],
    private colliders: Hit[],
    uvAlong: Float32Array,
    private anchor: THREE.Object3D,
    material: THREE.Material,
    opts: ClothOptions = {},
  ) {
    this.faceDrag = opts.faceDrag ?? 3.2;
    this.wind = opts.wind ?? 1;
    this.radius = opts.radius ?? 0.012;
    this.n = rows * cols;
    this.pos = init.slice();
    this.prev = init.slice();
    this.free = new Uint8Array(this.n).fill(1);
    const inv = new THREE.Matrix4();
    for (const pr of pinRows) {
      inv.copy(pr.bone.matrixWorld).invert();
      for (let c = 0; c < cols; c++) {
        const i = pr.row * cols + c;
        this.free[i] = 0;
        const w = new THREE.Vector3(init[i * 3], init[i * 3 + 1], init[i * 3 + 2]);
        this.pins.push({ i, bone: pr.bone, local: w.clone().applyMatrix4(inv), from: w.clone(), to: w.clone() });
      }
    }
    this.restLocal = new Float32Array(this.n * 3);
    this.storeRest();
    anchor.getWorldPosition(this.lastAnchor);
    anchor.getWorldQuaternion(this.lastTurn);

    const pairs: number[] = [], k: number[] = [];
    const id = (r: number, c: number) => r * cols + c;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (c + 1 < cols) { pairs.push(id(r, c), id(r, c + 1)); k.push(1); }
        if (r + 1 < rows) { pairs.push(id(r, c), id(r + 1, c)); k.push(1); }
        if (r + 1 < rows && c + 1 < cols) {
          pairs.push(id(r, c), id(r + 1, c + 1), id(r, c + 1), id(r + 1, c));
          k.push(0.7, 0.7);
        }
        if (r + 2 < rows) { pairs.push(id(r, c), id(r + 2, c)); k.push(0.18); }
        if (c + 2 < cols) { pairs.push(id(r, c), id(r, c + 2)); k.push(0.25); }
      }
    }
    this.cons = new Int32Array(pairs);
    this.stiff = new Float32Array(k);
    this.rest = new Float32Array(k.length);
    for (let q = 0; q < k.length; q++) {
      const a = this.cons[q * 2] * 3, b = this.cons[q * 2 + 1] * 3;
      this.rest[q] = Math.hypot(init[a] - init[b], init[a + 1] - init[b + 1], init[a + 2] - init[b + 2]);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    const uv = new Float32Array(this.n * 2);
    const L = opts.uvLength ?? 0.55;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      uv[(r * cols + c) * 2] = c / (cols - 1);
      uv[(r * cols + c) * 2 + 1] = uvAlong[r] / L;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const index: number[] = [];
    for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) {
      const a = id(r, c), b = id(r, c + 1), d = id(r + 1, c), e = id(r + 1, c + 1);
      index.push(a, d, b, b, d, e);
    }
    geo.setIndex(index);
    geo.computeVertexNormals();
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.matrixWorldAutoUpdate = false;
  }

  /** Remember the current drape relative to the anchor bone (for resets and rigid following). */
  private storeRest() {
    const inv = new THREE.Matrix4().copy(this.anchor.matrixWorld).invert();
    for (let i = 0; i < this.n; i++) {
      _p.fromArray(this.pos, i * 3).applyMatrix4(inv).toArray(this.restLocal, i * 3);
    }
  }

  private resetToRest() {
    const m = this.anchor.matrixWorld;
    for (let i = 0; i < this.n; i++) {
      _p.fromArray(this.restLocal, i * 3).applyMatrix4(m);
      _p.toArray(this.pos, i * 3);
      _p.toArray(this.prev, i * 3);
    }
  }

  /** The settled particle positions (world space at the time of the call). */
  settledShape() {
    return this.pos.slice();
  }

  /** Take a drape settled earlier on an identical body instead of settling again. */
  restoreSettled(pos: Float32Array) {
    this.pos.set(pos);
    this.prev.set(pos);
    this.storeRest();
    this.commit();
  }

  /** Let the cloth fall onto the body at rest (no wind), then keep that drape as its rest shape. */
  settle(seconds = 1.2) {
    for (const c of this.colliders) c.update();
    for (const pin of this.pins) pin.to.copy(pin.local).applyMatrix4(pin.bone.matrixWorld);
    const normals = (this.mesh.geometry.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array;
    const h = 1 / 90;
    // Start from outside the body.
    this.collide();
    this.prev.set(this.pos);
    for (let s = 0; s < seconds * 90; s++) {
      this.integrate(h, normals, 0, 0, 0.9);
      for (const pin of this.pins) pin.to.toArray(this.pos, pin.i * 3);
      for (let it = 0; it < 5; it++) this.solve();
      this.collide();
    }
    this.prev.set(this.pos);
    this.storeRest();
    this.commit();
  }

  /** Rigid: carry the rest drape on the anchor bone (cheap, for people a little way off). */
  follow() {
    this.anchor.getWorldPosition(this.lastAnchor);
    this.anchor.getWorldQuaternion(this.lastTurn);
    for (const pin of this.pins) {
      pin.to.copy(pin.local).applyMatrix4(pin.bone.matrixWorld);
      pin.from.copy(pin.to);
    }
    this.resetToRest();
    this.commit();
  }

  update(dt: number) {
    this.anchor.getWorldPosition(_w);
    this.anchor.getWorldQuaternion(_q);
    // A teleport or an instant turn (respawn, cutscene placement): start again from the drape.
    const jump = _w.distanceTo(this.lastAnchor) > 0.8 || _q.angleTo(this.lastTurn) > 0.7;
    this.lastAnchor.copy(_w);
    this.lastTurn.copy(_q);
    for (const pin of this.pins) {
      pin.from.copy(pin.to);
      pin.to.copy(pin.local).applyMatrix4(pin.bone.matrixWorld);
      if (jump) pin.from.copy(pin.to);
    }
    if (jump) this.resetToRest();
    for (const c of this.colliders) c.update();
    this.time += dt;
    const sub = Math.min(4, Math.max(1, Math.ceil(dt * 150)));
    const h = Math.min(dt, 1 / 30) / sub;
    const normals = (this.mesh.geometry.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array;
    // Gusty breeze across the street.
    const gust = (0.6 + 0.5 * Math.sin(this.time * 0.9) * Math.sin(this.time * 0.37 + 1.3)) * this.wind;
    const wx = 0.9 * gust, wz = 0.5 * gust;
    for (let s = 0; s < sub; s++) {
      const f = (s + 1) / sub;
      this.integrate(h, normals, wx, wz, 0.992);
      for (const pin of this.pins) _p.lerpVectors(pin.from, pin.to, f).toArray(this.pos, pin.i * 3);
      for (let it = 0; it < 5; it++) this.solve();
      this.collide();
    }
    for (const pin of this.pins) pin.to.toArray(this.pos, pin.i * 3);
    // Guard against blow-ups (e.g. a car hit): snap back to the drape.
    for (let i = 0; i < this.n * 3; i++) if (!Number.isFinite(this.pos[i])) { this.resetToRest(); break; }
    this.commit();
  }

  private commit() {
    const geo = this.mesh.geometry;
    (geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    geo.computeVertexNormals();
  }

  private integrate(h: number, normals: Float32Array, wx: number, wz: number, keep: number) {
    const p = this.pos, q = this.prev;
    const g = -9.81 * h * h, fd = this.faceDrag;
    for (let i = 0; i < this.n; i++) {
      if (!this.free[i]) continue;
      const o = i * 3;
      const vx = (p[o] - q[o]) / h, vy = (p[o + 1] - q[o + 1]) / h, vz = (p[o + 2] - q[o + 2]) / h;
      // Air: drag against the wind on the cloth's face (makes it flutter) plus a little overall drag.
      const rx = vx - wx, ry = vy, rz = vz - wz;
      const nx = normals[o], ny = normals[o + 1], nz = normals[o + 2];
      const dn = rx * nx + ry * ny + rz * nz;
      const ax = -dn * nx * fd - rx * 0.35, ay = -dn * ny * fd - ry * 0.35, az = -dn * nz * fd - rz * 0.35;
      const x = p[o], y = p[o + 1], z = p[o + 2];
      p[o] = x + (x - q[o]) * keep + ax * h * h;
      p[o + 1] = y + (y - q[o + 1]) * keep + g + ay * h * h;
      p[o + 2] = z + (z - q[o + 2]) * keep + az * h * h;
      q[o] = x;
      q[o + 1] = y;
      q[o + 2] = z;
    }
  }

  private solve() {
    const p = this.pos, c = this.cons, free = this.free;
    for (let k = 0; k < this.rest.length; k++) {
      const a = c[k * 2], b = c[k * 2 + 1];
      const wa = free[a], wb = free[b];
      if (!wa && !wb) continue;
      const ao = a * 3, bo = b * 3;
      const dx = p[bo] - p[ao], dy = p[bo + 1] - p[ao + 1], dz = p[bo + 2] - p[ao + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < 1e-7) continue;
      // Cloth resists stretching far more than compressing (it just folds).
      const diff = d - this.rest[k];
      const s = ((diff > 0 ? this.stiff[k] : this.stiff[k] * 0.3) * diff) / d / (wa + wb);
      if (wa) { p[ao] += dx * s; p[ao + 1] += dy * s; p[ao + 2] += dz * s; }
      if (wb) { p[bo] -= dx * s; p[bo + 1] -= dy * s; p[bo + 2] -= dz * s; }
    }
  }

  private collide() {
    const p = this.pos, q = this.prev, pr = this.radius;
    for (let i = 0; i < this.n; i++) {
      if (!this.free[i]) continue;
      const o = i * 3;
      _p.set(p[o], p[o + 1], p[o + 2]);
      let hit = false;
      for (const c of this.colliders) if (c.push(_p, pr)) hit = true;
      if (hit) {
        p[o] = _p.x;
        p[o + 1] = _p.y;
        p[o + 2] = _p.z;
        // Friction against the body.
        q[o] += (p[o] - q[o]) * 0.35;
        q[o + 1] += (p[o + 1] - q[o + 1]) * 0.35;
        q[o + 2] += (p[o + 2] - q[o + 2]) * 0.35;
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Draping a stole on any body: find the shoulders and the body's front and back from its
// colliders, lay the strip along that path, and let it settle.

/**
 * Builds a stole on `model` at its rest pose. Body space is the root's frame (x = their left,
 * y up, z forward). Returns null if the rig lacks the bones it needs.
 */
const IDENTITY = new THREE.Matrix4();
interface DrapeLayout {
  rows: number;
  cols: number;
  init: Float32Array;
  along: Float32Array;
  opts: ClothOptions;
  pins: { row: number; left: boolean }[];
  settled: Float32Array;
}
const drapeCache = new Map<string, DrapeLayout>();

export function drapeStole(model: THREE.Object3D, root: THREE.Object3D, cols: Hit[], style: number, anchorName = 'Spine2', cacheKey?: string) {
  const st = STOLES[style];
  const bone = (n: string) => model.getObjectByName(n) ?? null;
  const ls = bone('LeftShoulder'), rs = bone('RightShoulder'), la = bone('LeftArm'), neck = bone('Neck'), anchor = bone(anchorName);
  if (!ls || !rs || !la || !neck || !anchor) return null;
  root.updateMatrixWorld(true);
  // Same body, same kind of stole, built at the origin in the same pose: the drape comes out the
  // same every time, so reuse the first one's layout and settled shape (settling is ~100 cloth
  // steps, the costliest part of putting a new person on the street).
  const key = cacheKey && root.matrixWorld.equals(IDENTITY) ? `${cacheKey}|${st.kind}|${anchorName}` : null;
  const hit = key ? drapeCache.get(key) : undefined;
  if (hit) {
    const pins = hit.pins.map((q) => ({ row: q.row, bone: q.left ? ls : rs }));
    const cloth = new ClothStrip(hit.rows, hit.cols, hit.init, pins, cols, hit.along, anchor, stoleMaterial(style), hit.opts);
    cloth.restoreSettled(hit.settled);
    return cloth;
  }
  const R = root.matrixWorld, Ri = R.clone().invert();
  const bodyPos = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3()).applyMatrix4(Ri);
  for (const c of cols) c.update();
  // Probe the body below the neck only (the head and neck would catch the shoulder probe).
  const neckY = neck.getWorldPosition(new THREE.Vector3()).y;
  const body = cols.filter((c) => !(c instanceof Collider) || Math.max(c.a.y, c.b.y) < neckY + 0.01);
  const tmp = new THREE.Vector3();
  const inside = (x: number, y: number, z: number, pad: number, all = false) => {
    tmp.set(x, y, z).applyMatrix4(R);
    for (const c of all ? cols : body) if (c.dist(tmp) < pad) return true;
    return false;
  };
  /** First value from `from` toward `to` where f holds, or null. */
  const scan = (from: number, to: number, f: (v: number) => boolean) => {
    const step = from < to ? 0.004 : -0.004;
    for (let v = from; step > 0 ? v <= to : v >= to; v += step) if (f(v)) return v;
    return null;
  };
  const arm = bodyPos(la), nk = bodyPos(neck);
  const k = Math.max(0.8, Math.min(1.25, arm.x / 0.165));
  const pinX = arm.x * 0.53;
  const frontZ = (x: number, y: number) => scan(0.45, -0.3, (z) => inside(x, y, z, 0.006)) ?? arm.z + 0.1 * k;
  const backZ = (x: number, y: number, all = false) => scan(-0.45, 0.3, (z) => inside(x, y, z, 0.006, all)) ?? arm.z - 0.1 * k;
  const zf0 = frontZ(pinX, arm.y), zb0 = backZ(pinX, arm.y);
  const pinZ = (zf0 + zb0) / 2;
  const pinY = (scan(arm.y + 0.14, arm.y - 0.1, (y) => inside(pinX, y, pinZ, 0.01)) ?? arm.y + 0.04) + 0.014;
  const L = (st.kind === 'dupatta' ? 0.74 : st.kind === 'shawl' ? 0.5 : 0.42) * k;
  const front = (x: number, y: number) => new THREE.Vector3(x, y, frontZ(x, y) + 0.016);
  const back = (x: number, y: number, all = false) => new THREE.Vector3(x, y, backZ(x, y, all) - 0.016);
  // Left half: hanging end in front, up over the shoulder, to the back.
  const frontRun = [1, 0.72, 0.48, 0.28, 0.13].map((t) => front(pinX * (1.0 + 0.12 * t), pinY - t * L));
  const top = [front(pinX, pinY - 0.035), new THREE.Vector3(pinX, pinY, pinZ)];
  let path: THREE.Vector3[];
  if (st.kind === 'gamchha') {
    // Over one shoulder: hangs down the chest and the back on the left.
    const backRun = [0.13, 0.3, 0.55, 0.85, 1.1].map((t) => back(pinX * (1.02 + 0.12 * t), pinY - t * L));
    path = [...frontRun, ...top, back(pinX * 0.95, pinY - 0.035), ...backRun];
  } else {
    const half = [...frontRun, ...top, back(pinX * 0.7, Math.min(pinY, nk.y + 0.02), true), back(0, Math.min(pinY, nk.y + 0.03), true)];
    const mirror = half.slice(0, -1).reverse().map((v) => new THREE.Vector3(-v.x, v.y, v.z));
    path = [...half, ...mirror];
  }
  const seg: number[] = [];
  let total = 0;
  for (let i = 0; i < path.length - 1; i++) { const d = path[i].distanceTo(path[i + 1]); seg.push(d); total += d; }
  const spacing = 0.04;
  const rows = Math.max(4, Math.round(total / spacing) + 1);
  const colsN = st.kind === 'shawl' ? 6 : 5;
  const wide = st.kind === 'shawl' ? 0.3 : st.kind === 'gamchha' ? 0.13 : 0.18;
  const narrow = st.kind === 'shawl' ? 0.16 : st.kind === 'gamchha' ? 0.09 : 0.08;
  const init = new Float32Array(rows * colsN * 3);
  const along = new Float32Array(rows);
  const tan = new THREE.Vector3(), out = new THREE.Vector3(), wdir = new THREE.Vector3(), c = new THREE.Vector3(), p = new THREE.Vector3();
  const pinPts = st.kind === 'gamchha' ? [top[1]] : [top[1], new THREE.Vector3(-top[1].x, top[1].y, top[1].z)];
  const pins: { row: number; bone: THREE.Object3D }[] = [];
  const rowCentre: THREE.Vector3[] = [];
  for (let r = 0; r < rows; r++) {
    const s = (r / (rows - 1)) * total;
    along[r] = s;
    let i = 0, acc = 0;
    while (i < seg.length - 1 && acc + seg[i] < s) { acc += seg[i]; i++; }
    const f = clamp01((s - acc) / seg[i]);
    c.lerpVectors(path[i], path[i + 1], f);
    tan.subVectors(path[i + 1], path[i]).normalize();
    // Outward from the spine axis (up on top of the shoulder).
    out.set(c.x * 0.6, Math.max(0, c.y - pinY + 0.08) * 4, c.z - pinZ).normalize();
    wdir.crossVectors(tan, out).normalize();
    const hang = smooth(0.02, 0.25, pinY - c.y);
    const width = narrow + (wide - narrow) * hang;
    for (let q = 0; q < colsN; q++) {
      const u = q / (colsN - 1) - 0.5;
      p.copy(c).addScaledVector(wdir, u * width).applyMatrix4(R);
      init.set([p.x, p.y, p.z], (r * colsN + q) * 3);
    }
    rowCentre.push(c.clone());
  }
  // Pin the row nearest each shoulder point (and a neighbour lying on it too).
  for (const pp of pinPts) {
    let best = 0;
    rowCentre.forEach((v, r) => { if (v.distanceTo(pp) < rowCentre[best].distanceTo(pp)) best = r; });
    for (const r of [best - 1, best, best + 1]) {
      if (r >= 0 && r < rows && (r === best || rowCentre[r].distanceTo(pp) < 0.03)) pins.push({ row: r, bone: pp.x > 0 ? ls : rs });
    }
  }
  const opts: ClothOptions = st.kind === 'shawl' ? { faceDrag: 1.6, wind: 0.5, radius: 0.016 } : st.kind === 'gamchha' ? { faceDrag: 2.2, wind: 0.7, radius: 0.013 } : {};
  const cloth = new ClothStrip(rows, colsN, init, pins, cols, along, anchor, stoleMaterial(style), opts);
  cloth.settle();
  if (key) drapeCache.set(key, { rows, cols: colsN, init, along, opts, pins: pins.map((q) => ({ row: q.row, left: q.bone === ls })), settled: cloth.settledShape() });
  return cloth;
}
