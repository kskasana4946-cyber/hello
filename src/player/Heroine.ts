import * as THREE from 'three';

/**
 * Mara's extras on top of the rigged body: fitted sneakers (skinned to the feet), eye blinks,
 * a ponytail that swings on spring bones, and a chiffon dupatta simulated as cloth (Verlet
 * particles with distance constraints, air drag and wind, colliding with her body, arms, legs and
 * the courier bag). Everything runs after the animation and the body's placement each frame.
 */

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------------------------------------
// Colliders: spheres or capsules riding on bones.

const _c = new THREE.Vector3(), _d = new THREE.Vector3(), _ab = new THREE.Vector3();

class Collider {
  readonly a = new THREE.Vector3();
  readonly b = new THREE.Vector3();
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
  }

  /** Push p out of the collider (p has radius pr). Returns true on contact. */
  push(p: THREE.Vector3, pr: number) {
    _ab.subVectors(this.b, this.a);
    const l2 = _ab.lengthSq();
    const t = l2 > 1e-10 ? clamp01(_d.subVectors(p, this.a).dot(_ab) / l2) : 0;
    _c.copy(this.a).addScaledVector(_ab, t);
    _d.subVectors(p, _c);
    const dist = _d.length(), R = this.r + pr;
    if (dist >= R) return false;
    if (dist < 1e-6) _d.set(0, 0, 1);
    else _d.multiplyScalar(1 / dist);
    p.copy(_c).addScaledVector(_d, R);
    return true;
  }
}

/** Build a collider from points given in world space at construction (rest pose). */
function collider(boneA: THREE.Object3D, wa: THREE.Vector3, r: number, boneB?: THREE.Object3D, wb?: THREE.Vector3) {
  const inv = new THREE.Matrix4();
  const la = wa.clone().applyMatrix4(inv.copy(boneA.matrixWorld).invert());
  const lb = boneB && wb ? wb.clone().applyMatrix4(inv.copy(boneB.matrixWorld).invert()) : null;
  return new Collider(boneA, la, boneB ?? null, lb, r);
}

// ---------------------------------------------------------------------------------------------
// Spring bones (ponytail).

interface SpringJoint {
  bone: THREE.Object3D;
  restQ: THREE.Quaternion;
  axis: THREE.Vector3;
  len: number;
  tail: THREE.Vector3;
  prev: THREE.Vector3;
  stiffness: number;
}

const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _s = new THREE.Vector3();
const _n = new THREE.Vector3(), _dir = new THREE.Vector3(), _head = new THREE.Vector3();

class SpringChain {
  private joints: SpringJoint[] = [];
  private acc = 0;
  private lastHead = new THREE.Vector3();
  constructor(
    bones: THREE.Object3D[],
    stiffness: number[],
    private colliders: Collider[],
    private drag = 0.28,
    private gravity = 0.85,
    private hitRadius = 0.018,
  ) {
    bones.forEach((bone, i) => {
      const child = bones[i + 1];
      let local: THREE.Vector3;
      if (child) local = child.position.clone();
      else local = bone.position.clone().applyQuaternion(bone.quaternion.clone().invert()); // virtual tail continues the chain
      bone.getWorldScale(_s);
      const len = local.length() * _s.x;
      const tail = new THREE.Vector3().copy(local).applyMatrix4(bone.matrixWorld);
      this.joints.push({ bone, restQ: bone.quaternion.clone(), axis: local.clone().normalize(), len, tail, prev: tail.clone(), stiffness: stiffness[i] ?? stiffness[stiffness.length - 1] });
    });
    bones[0].getWorldPosition(this.lastHead);
  }

  update(dt: number) {
    const first = this.joints[0].bone;
    first.getWorldPosition(_head);
    const teleported = _head.distanceTo(this.lastHead) > 0.6;
    this.lastHead.copy(_head);
    if (teleported) this.reset();
    this.acc = Math.min(this.acc + dt, 0.1);
    const h = 1 / 120;
    while (this.acc >= h) {
      this.acc -= h;
      this.step(h);
    }
    // Leave the bones on the latest solution.
    for (const j of this.joints) this.orient(j, j.tail);
  }

  private reset() {
    for (const j of this.joints) {
      j.bone.quaternion.copy(j.restQ);
      j.bone.updateWorldMatrix(false, false);
      _p.copy(j.axis).multiplyScalar(j.len);
      j.bone.matrixWorld.decompose(_head, _q, _s);
      j.tail.copy(_head).add(_p.applyQuaternion(_q));
      j.prev.copy(j.tail);
    }
  }

  private orient(j: SpringJoint, tail: THREE.Vector3) {
    j.bone.quaternion.copy(j.restQ);
    j.bone.updateWorldMatrix(false, false);
    j.bone.matrixWorld.decompose(_head, _q, _s);
    _dir.subVectors(tail, _head).applyQuaternion(_q.invert()).normalize();
    _q2.setFromUnitVectors(j.axis, _dir);
    j.bone.quaternion.copy(j.restQ).multiply(_q2);
    j.bone.updateWorldMatrix(false, false);
  }

  private step(h: number) {
    for (const c of this.colliders) c.update();
    for (const j of this.joints) {
      j.bone.quaternion.copy(j.restQ);
      j.bone.updateWorldMatrix(false, false);
      j.bone.matrixWorld.decompose(_head, _q, _s);
      _n.copy(j.axis).applyQuaternion(_q); // rest direction in world
      _p.subVectors(j.tail, j.prev).multiplyScalar(1 - this.drag);
      _p.add(j.tail).addScaledVector(_n, j.stiffness * h);
      _p.y -= this.gravity * h;
      _p.sub(_head).normalize().multiplyScalar(j.len).add(_head);
      for (const c of this.colliders) if (c.push(_p, this.hitRadius)) _p.sub(_head).normalize().multiplyScalar(j.len).add(_head);
      j.prev.copy(j.tail);
      j.tail.copy(_p);
      this.orient(j, j.tail);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Dupatta (cloth).

function dupattaTexture() {
  const W = 128, H = 512;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#8a2b1c';
  g.fillRect(0, 0, W, H);
  // Fine weave.
  const img = g.getImageData(0, 0, W, H);
  for (let i = 0; i < W * H; i++) {
    const x = i % W, y = (i / W) | 0;
    const n = ((x * 7 + y * 13) % 5) * 1.5 + Math.random() * 7 - 3.5 + ((y & 1) ? 3 : -3);
    img.data[i * 4] += n;
    img.data[i * 4 + 1] += n * 0.6;
    img.data[i * 4 + 2] += n * 0.5;
  }
  g.putImageData(img, 0, 0);
  // Gold zari border down both long edges, with a fine inner line.
  for (const x0 of [0, W - 9]) {
    g.fillStyle = '#b8913f';
    g.fillRect(x0, 0, 9, H);
    g.fillStyle = '#6e2214';
    g.fillRect(x0 + (x0 ? 0 : 6), 0, 2, H);
  }
  // Fine block-printed buttis, low contrast like a washed print.
  g.fillStyle = 'rgba(222, 176, 120, 0.42)';
  for (let y = 6; y < H; y += 18) {
    for (let x = 22 + ((y / 18) % 2) * 9; x < W - 18; x += 18) {
      g.beginPath();
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2 + 0.6;
        g.ellipse(x + Math.cos(a) * 1.6, y + Math.sin(a) * 1.6, 1.3, 0.8, a, 0, Math.PI * 2);
      }
      g.fill();
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

interface Pin {
  i: number;
  bone: THREE.Object3D;
  local: THREE.Vector3;
  from: THREE.Vector3;
  to: THREE.Vector3;
}

class Dupatta {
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
  private restWorld: Float32Array;
  private anchor: THREE.Object3D;

  constructor(
    rows: number,
    cols: number,
    init: Float32Array,
    pinRows: { row: number; bone: THREE.Object3D }[],
    private colliders: Collider[],
    uvLength: Float32Array,
    anchor: THREE.Object3D,
  ) {
    this.anchor = anchor;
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
    // Rest shape relative to the anchor bone, for resets after teleports.
    inv.copy(anchor.matrixWorld).invert();
    this.restWorld = new Float32Array(this.n * 3);
    for (let i = 0; i < this.n; i++) {
      _p.set(init[i * 3], init[i * 3 + 1], init[i * 3 + 2]).applyMatrix4(inv);
      this.restWorld.set([_p.x, _p.y, _p.z], i * 3);
    }
    anchor.getWorldPosition(this.lastAnchor);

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
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      uv[(r * cols + c) * 2] = c / (cols - 1);
      uv[(r * cols + c) * 2 + 1] = uvLength[r] / 0.55;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const index: number[] = [];
    for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) {
      const a = id(r, c), b = id(r, c + 1), d = id(r + 1, c), e = id(r + 1, c + 1);
      index.push(a, d, b, b, d, e);
    }
    geo.setIndex(index);
    geo.computeVertexNormals();
    const mat = new THREE.MeshPhysicalMaterial({
      map: dupattaTexture(), side: THREE.DoubleSide, roughness: 0.62, metalness: 0,
      sheen: 1, sheenRoughness: 0.45, sheenColor: new THREE.Color(0xe0a080), envMapIntensity: 0.7,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.matrixWorldAutoUpdate = false;
  }

  private resetToRest() {
    const m = this.anchor.matrixWorld;
    for (let i = 0; i < this.n; i++) {
      _p.fromArray(this.restWorld, i * 3).applyMatrix4(m);
      _p.toArray(this.pos, i * 3);
      _p.toArray(this.prev, i * 3);
    }
  }

  update(dt: number) {
    this.anchor.getWorldPosition(_head);
    const jump = _head.distanceTo(this.lastAnchor) > 0.8;
    this.lastAnchor.copy(_head);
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
    const gust = 0.6 + 0.5 * Math.sin(this.time * 0.9) * Math.sin(this.time * 0.37 + 1.3);
    const wx = 0.9 * gust, wz = 0.5 * gust;
    for (let s = 0; s < sub; s++) {
      const f = (s + 1) / sub;
      this.integrate(h, normals, wx, wz);
      for (const pin of this.pins) {
        _p.lerpVectors(pin.from, pin.to, f).toArray(this.pos, pin.i * 3);
      }
      for (let it = 0; it < 5; it++) this.solve();
      this.collide();
    }
    for (const pin of this.pins) pin.to.toArray(this.pos, pin.i * 3);
    // Guard against blow-ups (e.g. a car hit): snap back to the drape.
    let bad = false;
    for (let i = 0; i < this.n * 3 && !bad; i++) if (!Number.isFinite(this.pos[i])) bad = true;
    if (bad) this.resetToRest();
    const geo = this.mesh.geometry;
    (geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    geo.computeVertexNormals();
  }

  private integrate(h: number, normals: Float32Array, wx: number, wz: number) {
    const p = this.pos, q = this.prev;
    const g = -9.81 * h * h;
    for (let i = 0; i < this.n; i++) {
      if (!this.free[i]) continue;
      const o = i * 3;
      const vx = (p[o] - q[o]) / h, vy = (p[o + 1] - q[o + 1]) / h, vz = (p[o + 2] - q[o + 2]) / h;
      // Air: drag against the wind on the cloth's face (makes it flutter) plus a little overall drag.
      const rx = vx - wx, ry = vy, rz = vz - wz;
      const nx = normals[o], ny = normals[o + 1], nz = normals[o + 2];
      const dn = rx * nx + ry * ny + rz * nz;
      const ax = -dn * nx * 3.2 - rx * 0.35, ay = -dn * ny * 3.2 - ry * 0.35, az = -dn * nz * 3.2 - rz * 0.35;
      const k = 0.992;
      const x = p[o], y = p[o + 1], z = p[o + 2];
      p[o] = x + (x - q[o]) * k + ax * h * h;
      p[o + 1] = y + (y - q[o + 1]) * k + g + ay * h * h;
      p[o + 2] = z + (z - q[o + 2]) * k + az * h * h;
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
      const s = (diff > 0 ? this.stiff[k] : this.stiff[k] * 0.3) * diff / d / (wa + wb);
      if (wa) { p[ao] += dx * s; p[ao + 1] += dy * s; p[ao + 2] += dz * s; }
      if (wb) { p[bo] -= dx * s; p[bo + 1] -= dy * s; p[bo + 2] -= dz * s; }
    }
  }

  private collide() {
    const p = this.pos, q = this.prev;
    for (let i = 0; i < this.n; i++) {
      if (!this.free[i]) continue;
      const o = i * 3;
      _p.set(p[o], p[o + 1], p[o + 2]);
      let hit = false;
      for (const c of this.colliders) if (c.push(_p, 0.012)) hit = true;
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
// Sneakers fitted to the body's feet.

function addShoes(body: THREE.SkinnedMesh) {
  const geo = body.geometry;
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const si = geo.getAttribute('skinIndex') as THREE.BufferAttribute;
  const sw = geo.getAttribute('skinWeight') as THREE.BufferAttribute;
  const bones = body.skeleton.bones;
  const bindPos = (bi: number) =>
    new THREE.Vector3().applyMatrix4(body.skeleton.boneInverses[bi].clone().invert()).applyMatrix4(body.bindMatrixInverse);
  const weightOf = (v: number, bi: number) => {
    let w = 0;
    for (let k = 0; k < 4; k++) if (si.getComponent(v, k) === bi) w += sw.getComponent(v, k);
    return w;
  };
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0 });
  const shoes: THREE.SkinnedMesh[] = [];
  const shrink = !geo.userData.shod;
  geo.userData.shod = true;
  for (const side of ['Left', 'Right']) {
    const fI = bones.findIndex((b) => b.name === `${side}Foot`);
    const tI = bones.findIndex((b) => b.name === `${side}ToeBase`);
    if (fI < 0 || tI < 0) continue;
    const foot = bindPos(fI), toe = bindPos(tI);
    const fwd = new THREE.Vector2(toe.x - foot.x, toe.z - foot.z).normalize();
    const lat = new THREE.Vector2(fwd.y, -fwd.x);
    const verts: number[] = [];
    for (let v = 0; v < pos.count; v++) {
      if (weightOf(v, fI) + weightOf(v, tI) > 0.5 && pos.getY(v) < foot.y + 0.03) verts.push(v);
    }
    if (verts.length < 20) continue;
    const A = (x: number, z: number) => (x - foot.x) * fwd.x + (z - foot.z) * fwd.y;
    const B = (x: number, z: number) => (x - foot.x) * lat.x + (z - foot.z) * lat.y;
    let aMin = Infinity, aMax = -Infinity, yMin = Infinity;
    for (const v of verts) {
      const a = A(pos.getX(v), pos.getZ(v));
      aMin = Math.min(aMin, a);
      aMax = Math.max(aMax, a);
      yMin = Math.min(yMin, pos.getY(v));
    }
    const NS = 18;
    const a0 = aMin - 0.014, a1 = aMax + 0.02;
    const prof = Array.from({ length: NS }, () => ({ b0: Infinity, b1: -Infinity, top: -Infinity }));
    for (const v of verts) {
      const a = A(pos.getX(v), pos.getZ(v)), b = B(pos.getX(v), pos.getZ(v)), y = pos.getY(v);
      const fi = ((a - a0) / (a1 - a0)) * (NS - 1);
      for (let s = Math.max(0, Math.floor(fi - 1)); s <= Math.min(NS - 1, Math.ceil(fi + 1)); s++) {
        prof[s].b0 = Math.min(prof[s].b0, b);
        prof[s].b1 = Math.max(prof[s].b1, b);
        prof[s].top = Math.max(prof[s].top, y);
      }
    }
    // Fill gaps and smooth.
    for (let s = 0; s < NS; s++) if (!Number.isFinite(prof[s].b0)) prof[s] = { ...prof[Math.max(0, s - 1)] };
    for (let s = NS - 1; s >= 0; s--) if (!Number.isFinite(prof[s].b0)) prof[s] = { ...prof[Math.min(NS - 1, s + 1)] };
    const sm = prof.map((_, s) => {
      let b0 = 0, b1 = 0, top = 0, n = 0;
      for (let k = -1; k <= 1; k++) {
        const p = prof[Math.min(NS - 1, Math.max(0, s + k))];
        b0 += p.b0; b1 += p.b1; top += p.top; n++;
      }
      return { b0: b0 / n, b1: b1 / n, top: top / n };
    });
    const aToe = A(toe.x, toe.z);
    const M = 20;
    const positions: number[] = [], colors: number[] = [], skinI: number[] = [], skinW: number[] = [];
    const len = a1 - a0;
    const ground = yMin - 0.004;
    for (let s = 0; s < NS; s++) {
      const t = s / (NS - 1);
      const a = a0 + t * len;
      // Rounded heel and toe.
      const endR = Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(t * 2 - 1), 5)));
      const p = sm[s];
      const hw = ((p.b1 - p.b0) / 2 + 0.011) * (0.25 + 0.75 * endR);
      const bc = (p.b0 + p.b1) / 2;
      const top = ground + Math.max(0.03, (Math.min(p.top, foot.y + 0.02) - ground + 0.012) * (0.35 + 0.65 * endR));
      for (let m = 0; m < M; m++) {
        const th = (m / M) * Math.PI * 2;
        const cx = Math.cos(th), cy = Math.sin(th);
        const ex = Math.sign(cx) * Math.pow(Math.abs(cx), 0.55);
        const ey = Math.sign(cy) * Math.pow(Math.abs(cy), cy < 0 ? 0.3 : 0.9);
        const b = bc + ex * hw;
        const y = ground + (top - ground) * (0.5 + 0.5 * ey);
        const x = foot.x + fwd.x * a + lat.x * b;
        const z = foot.z + fwd.y * a + lat.y * b;
        positions.push(x, y, z);
        // Two-tone trainer: off-white upper and sole, soft grey heel counter, toe cap and laces,
        // and a teal side band.
        const hgt = y - ground;
        let col: [number, number, number] = [0.9, 0.89, 0.86];
        if (hgt < 0.017) col = [0.95, 0.94, 0.9];
        else if (hgt < 0.021) col = [0.32, 0.33, 0.35];
        else if (t < 0.2 || t > 0.9) col = [0.56, 0.58, 0.6];
        else if (ey > 0.75 && t > 0.42 && t < 0.8) col = [0.4, 0.42, 0.45];
        else if (Math.abs(ex) > 0.8 && hgt > 0.026 && hgt < 0.045 && t > 0.3 && t < 0.72) col = [0.17, 0.42, 0.4];
        colors.push(...col);
        const wt = smooth(aToe - 0.02, aToe + 0.015, a);
        skinI.push(fI, tI, 0, 0);
        skinW.push(1 - wt, wt, 0, 0);
      }
    }
    const idx: number[] = [];
    for (let s = 0; s < NS - 1; s++) for (let m = 0; m < M; m++) {
      const a = s * M + m, b = s * M + ((m + 1) % M), c = (s + 1) * M + m, d = (s + 1) * M + ((m + 1) % M);
      idx.push(a, b, c, b, d, c);
    }
    // Caps.
    for (const [s, flip] of [[0, true], [NS - 1, false]] as [number, boolean][]) {
      const centre = positions.length / 3;
      let cx = 0, cy = 0, cz = 0;
      for (let m = 0; m < M; m++) { cx += positions[(s * M + m) * 3]; cy += positions[(s * M + m) * 3 + 1]; cz += positions[(s * M + m) * 3 + 2]; }
      positions.push(cx / M, cy / M, cz / M);
      colors.push(0.56, 0.58, 0.6);
      skinI.push(...skinI.slice((s * M) * 4, (s * M) * 4 + 4));
      skinW.push(...skinW.slice((s * M) * 4, (s * M) * 4 + 4));
      for (let m = 0; m < M; m++) {
        const a = s * M + m, b = s * M + ((m + 1) % M);
        if (flip) idx.push(centre, b, a);
        else idx.push(centre, a, b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinI, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinW, 4));
    g.setIndex(idx);
    g.computeVertexNormals();
    const shoe = new THREE.SkinnedMesh(g, mat);
    shoe.position.copy(body.position);
    shoe.quaternion.copy(body.quaternion);
    shoe.scale.copy(body.scale);
    shoe.castShadow = true;
    shoe.frustumCulled = false;
    body.parent!.add(shoe);
    shoe.bind(body.skeleton, body.bindMatrix);
    shoes.push(shoe);

    // Tuck the bare foot inside the shoe so no toes poke through.
    if (shrink) {
      for (const v of verts) {
        const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
        const a = A(x, z), b = B(x, z);
        const fi = clamp01((a - a0) / len) * (NS - 1);
        const p = sm[Math.round(fi)];
        const bc = (p.b0 + p.b1) / 2;
        const nb = bc + (b - bc) * 0.82;
        const na = Math.min(Math.max(a, aMin + 0.008), aMax - 0.012);
        pos.setXYZ(v, foot.x + fwd.x * na + lat.x * nb, ground + (y - ground) * 0.86 + 0.004, foot.z + fwd.y * na + lat.y * nb);
      }
      pos.needsUpdate = true;
    }
  }
  return shoes;
}

// ---------------------------------------------------------------------------------------------

export class HeroineRig {
  private hair: SpringChain | null = null;
  private cloth: Dupatta | null = null;
  private blinkers: { mesh: THREE.Mesh; l: number; r: number }[] = [];
  private blinkIn = 1.5 + Math.random() * 2;
  private blinkT = -1;

  constructor(model: THREE.Object3D, private root: THREE.Object3D, bag: THREE.Object3D | null) {
    root.updateMatrixWorld(true);
    const bone = (n: string) => model.getObjectByName(n) ?? null;
    const found: { body?: THREE.SkinnedMesh } = {};
    model.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh) return;
      if (/body/i.test((m.material as THREE.Material).name)) found.body = m;
      const dict = m.morphTargetDictionary;
      if (dict && dict.eyeBlinkLeft !== undefined) this.blinkers.push({ mesh: m, l: dict.eyeBlinkLeft, r: dict.eyeBlinkRight ?? dict.eyeBlinkLeft });
      const mat = m.material as THREE.MeshStandardMaterial;
      if (/body/i.test(mat.name)) { mat.roughness = 0.56; mat.envMapIntensity = 0.55; }
      if (/ponytail|hair/i.test(mat.name)) { mat.roughness = 0.5; mat.envMapIntensity = 0.45; }
    });
    if (found.body) addShoes(found.body);

    const head = bone('Head'), neck = bone('Neck'), sp2 = bone('Spine2'), sp1 = bone('Spine1'), hips = bone('Hips');
    if (!head || !neck || !sp2 || !sp1 || !hips) return;
    root.updateMatrixWorld(true);
    // Body-space helpers: x = her left, y = up, z = forward, from the root at rest.
    const R = root.matrixWorld;
    const RQ = root.getWorldQuaternion(new THREE.Quaternion());
    const at = (o: THREE.Object3D, dx = 0, dy = 0, dz = 0) => {
      const w = o.getWorldPosition(new THREE.Vector3());
      return w.add(new THREE.Vector3(dx, dy, dz).applyQuaternion(RQ));
    };
    const cols: Collider[] = [];
    cols.push(collider(head, at(head, 0, 0.08, -0.005), 0.098));
    cols.push(collider(neck, at(neck), 0.052, head, at(head)));
    cols.push(collider(sp2, at(sp2, 0.065, -0.01, 0.0), 0.118));
    cols.push(collider(sp2, at(sp2, -0.065, -0.01, 0.0), 0.118));
    cols.push(collider(sp1, at(sp1, 0, -0.04, 0.0), 0.118));
    cols.push(collider(hips, at(hips, 0.075, -0.07, 0), 0.112));
    cols.push(collider(hips, at(hips, -0.075, -0.07, 0), 0.112));
    for (const s of ['Left', 'Right']) {
      const br = bone(`${s}Breast`);
      if (br) cols.push(collider(br, at(br, 0, -0.01, 0.004), 0.06));
      const arm = bone(`${s}Arm`), fore = bone(`${s}ForeArm`), hand = bone(`${s}Hand`);
      if (arm && fore) cols.push(collider(arm, at(arm), 0.05, fore, at(fore)));
      if (fore && hand) cols.push(collider(fore, at(fore), 0.038, hand, at(hand)));
      const up = bone(`${s}UpLeg`), leg = bone(`${s}Leg`), foot = bone(`${s}Foot`);
      if (up && leg) cols.push(collider(up, at(up), 0.078, leg, at(leg)));
      if (leg && foot) cols.push(collider(leg, at(leg), 0.052, foot, at(foot)));
    }
    if (bag) {
      bag.updateWorldMatrix(true, false);
      const bp = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(bag.matrixWorld);
      cols.push(collider(bag, bp(-0.08, 0.08, 0), 0.115, bag, bp(0.08, 0.08, 0)));
      cols.push(collider(bag, bp(-0.08, -0.08, 0), 0.115, bag, bp(0.08, -0.08, 0)));
    }

    // Ponytail spring bones.
    const tail = ['PonytailRoot', 'Ponytail1', 'Ponytail2', 'Ponytail3'].map(bone).filter((b): b is THREE.Object3D => !!b);
    if (tail.length >= 2) {
      const hairCols = cols.filter((c, i) => i < 5 || c.r > 0.1);
      this.hair = new SpringChain(tail, [3.2, 1.3, 0.9, 0.7], hairCols);
    }

    // Dupatta: a folded stole over both shoulders, crossing behind the neck, both ends hanging in front.
    const ls = bone('LeftShoulder'), rs = bone('RightShoulder');
    if (!ls || !rs) return;
    const n0 = neck.getWorldPosition(new THREE.Vector3()).applyMatrix4(R.clone().invert());
    const ny = n0.y, nz = n0.z;
    // Path (body space) from the left end, up and over the left shoulder, behind the neck, and down the right.
    const half: [number, number, number, number][] = [
      // x, y offset from neck, z offset, outward-normal blend (0 front, 1 up, 2 back)
      [0.105, -0.78, 0.125, 0],
      [0.104, -0.58, 0.125, 0],
      [0.103, -0.42, 0.13, 0],
      [0.1, -0.26, 0.155, 0],
      [0.098, -0.13, 0.14, 0],
      [0.094, -0.05, 0.085, 0.5],
      [0.088, -0.022, 0.01, 1],
      [0.06, 0.0, -0.05, 1.6],
      [0.0, 0.01, -0.072, 2],
    ];
    const ctrl = [...half, ...half.slice(0, -1).reverse().map(([x, y, z, k]) => [-x, y, z, k] as [number, number, number, number])];
    // Resample by arc length.
    const P = ctrl.map(([x, y, z]) => new THREE.Vector3(x, ny + y, nz + z));
    const segLen: number[] = [];
    let total = 0;
    for (let i = 0; i < P.length - 1; i++) { const d = P[i].distanceTo(P[i + 1]); segLen.push(d); total += d; }
    const rows = Math.round(total / 0.04) + 1, colsN = 5;
    const init = new Float32Array(rows * colsN * 3);
    const uvLen = new Float32Array(rows);
    const tmp = new THREE.Vector3(), tan = new THREE.Vector3(), out = new THREE.Vector3(), wdir = new THREE.Vector3();
    const OUT = [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1)];
    const pinRowsBody: { row: number; left: boolean }[] = [];
    for (let r = 0; r < rows; r++) {
      const s = (r / (rows - 1)) * total;
      uvLen[r] = s;
      let i = 0, acc = 0;
      while (i < segLen.length - 1 && acc + segLen[i] < s) { acc += segLen[i]; i++; }
      const f = clamp01((s - acc) / segLen[i]);
      tmp.lerpVectors(P[i], P[i + 1], f);
      tan.subVectors(P[i + 1], P[i]).normalize();
      const k = THREE.MathUtils.lerp(ctrl[i][3], ctrl[i + 1][3], f);
      const k0 = Math.min(1, Math.floor(k));
      out.lerpVectors(OUT[k0], OUT[Math.min(2, k0 + 1)], k - k0).normalize();
      wdir.crossVectors(tan, out).normalize();
      // Gathered narrow behind the neck, open and wide where it hangs.
      const hang = Math.abs(tmp.x) > 0.09 ? smooth(0.0, 0.25, ny - 0.02 - tmp.y) : 0;
      const width = 0.09 + 0.13 * hang;
      for (let c = 0; c < colsN; c++) {
        const u = c / (colsN - 1) - 0.5;
        const p = tmp.clone().addScaledVector(wdir, u * width);
        // Hanging panels drape slightly forward at the outer edge so they sit on the body, not inside it.
        p.z += hang * 0.012 * Math.abs(u);
        p.applyMatrix4(R);
        init.set([p.x, p.y, p.z], (r * colsN + c) * 3);
      }
      // Pin the rows on top of each shoulder.
      if (Math.abs(Math.abs(tmp.x) - 0.088) < 0.03 && Math.abs(tmp.z - nz - 0.01) < 0.03 && tmp.y > ny - 0.04) pinRowsBody.push({ row: r, left: tmp.x > 0 });
    }
    const pins = pinRowsBody.map((p) => ({ row: p.row, bone: p.left ? ls : rs }));
    this.cloth = new Dupatta(rows, colsN, init, pins, cols, uvLen, sp2);
    root.add(this.cloth.mesh);
  }

  /** Call after the animation and the body's placement for this frame. */
  update(dt: number) {
    if (!this.root.visible || dt <= 0) return;
    this.root.updateMatrixWorld(true);
    this.hair?.update(dt);
    this.cloth?.update(dt);
    // Blink every few seconds (fast close, slower open).
    this.blinkIn -= dt;
    if (this.blinkIn <= 0 && this.blinkT < 0) {
      this.blinkT = 0;
      this.blinkIn = 2 + Math.random() * 3.5;
    }
    let w = 0;
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const t = this.blinkT;
      w = t < 0.06 ? t / 0.06 : t < 0.09 ? 1 : 1 - (t - 0.09) / 0.1;
      if (t > 0.19) { this.blinkT = -1; w = 0; }
    }
    for (const b of this.blinkers) {
      const inf = b.mesh.morphTargetInfluences;
      if (!inf) continue;
      inf[b.l] = w;
      inf[b.r] = w;
    }
  }
}
