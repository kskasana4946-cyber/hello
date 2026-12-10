import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Hit } from './Cloth';

/**
 * Mara's insulated courier backpack: a padded, top-stitched fabric box in Quinn & Co. amber, with
 * piping, a zipped lid, a webbing handle, a reflective band and the company patch, sitting flush
 * on a padded back panel. Shoulder straps run over her shoulders and down her front to the bag's
 * lower corners. The box itself hangs on the straps: it lags, lifts off her back and bounces with
 * her movement (a damped spring driven by the real acceleration of her upper back), and it can
 * never swing into her.
 */

// Bag size (metres): width, height, depth.
const W = 0.36, H = 0.38, D = 0.23;
const AMBER = '#e9a935', NAVY = '#123047';

let fabricMat: THREE.MeshStandardMaterial | null = null;
let shared: ReturnType<typeof makeShared> | null = null;

/** Woven nylon: weave, top-stitching round every panel, and a little road dust near the bottom. */
function fabricTextures() {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  g.fillStyle = AMBER;
  g.fillRect(0, 0, S, S);
  const img = g.getImageData(0, 0, S, S);
  const height = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x;
    // Basket weave with slub noise.
    const wv = (((x >> 1) + (y >> 1)) & 1 ? 1 : -1) * 0.5 + (Math.random() - 0.5) * 0.6;
    // Seams: a groove 9 px in from each panel edge, with stitch dashes beside it.
    const e = Math.min(x, y, S - 1 - x, S - 1 - y);
    const groove = Math.exp(-((e - 9) ** 2) / 3);
    height[i] = wv * 0.25 - groove * 2.2 + (e < 6 ? 1.2 : 0);
    const v = y / S;
    const dust = Math.max(0, v - 0.72) * 0.55;
    const k = 1 + wv * 0.05 - groove * 0.28 - dust;
    img.data[i * 4] *= k;
    img.data[i * 4 + 1] *= k * 0.985;
    img.data[i * 4 + 2] *= k * 0.96;
  }
  g.putImageData(img, 0, 0);
  // Top-stitching: short light dashes along the seams.
  g.strokeStyle = 'rgba(255, 236, 190, 0.85)';
  g.lineWidth = 1.4;
  g.setLineDash([5, 4]);
  g.strokeRect(14, 14, S - 28, S - 28);
  const map = new THREE.CanvasTexture(cv);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  // Normal map from the height field.
  const nd = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const h = (xx: number, yy: number) => height[((yy + S) % S) * S + ((xx + S) % S)];
    const dx = (h(x + 1, y) - h(x - 1, y)) * 0.5, dy = (h(x, y + 1) - h(x, y - 1)) * 0.5;
    const n = new THREE.Vector3(-dx * 0.6, dy * 0.6, 1).normalize();
    const i = (y * S + x) * 4;
    nd[i] = (n.x * 0.5 + 0.5) * 255;
    nd[i + 1] = (n.y * 0.5 + 0.5) * 255;
    nd[i + 2] = (n.z * 0.5 + 0.5) * 255;
    nd[i + 3] = 255;
  }
  const normalMap = new THREE.DataTexture(nd, S, S, THREE.RGBAFormat);
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.flipY = true;
  normalMap.needsUpdate = true;
  return { map, normalMap };
}

function patchTexture() {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 320;
  const g = cv.getContext('2d')!;
  g.fillStyle = NAVY;
  g.beginPath();
  g.roundRect(0, 0, 512, 320, 36);
  g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.35)';
  g.setLineDash([10, 8]);
  g.lineWidth = 4;
  g.beginPath();
  g.roundRect(14, 14, 484, 292, 26);
  g.stroke();
  g.setLineDash([]);
  // Parcel mark.
  g.strokeStyle = AMBER;
  g.lineWidth = 12;
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(256, 44); g.lineTo(318, 76); g.lineTo(318, 140); g.lineTo(256, 172); g.lineTo(194, 140); g.lineTo(194, 76); g.closePath();
  g.moveTo(194, 76); g.lineTo(256, 108); g.lineTo(318, 76); g.moveTo(256, 108); g.lineTo(256, 172);
  g.stroke();
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.font = '800 64px system-ui, sans-serif';
  g.fillText('QUINN & CO.', 256, 238);
  g.fillStyle = AMBER;
  g.font = '700 30px system-ui, sans-serif';
  g.fillText('COURIERS · BHIWADI', 256, 284);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A rounded rectangle loop in the xz plane (for piping and the zip line). */
function loopPath(w: number, d: number, r: number, y: number) {
  const p = new THREE.CurvePath<THREE.Vector3>();
  const pts: THREE.Vector3[] = [];
  const N = 6;
  const corners: [number, number, number][] = [[w / 2 - r, d / 2 - r, 0], [-(w / 2 - r), d / 2 - r, Math.PI / 2], [-(w / 2 - r), -(d / 2 - r), Math.PI], [w / 2 - r, -(d / 2 - r), Math.PI * 1.5]];
  for (const [cx, cz, a0] of corners) for (let i = 0; i <= N; i++) {
    const a = a0 + (i / N) * (Math.PI / 2);
    pts.push(new THREE.Vector3(cx + Math.cos(a) * r, y, cz + Math.sin(a) * r));
  }
  for (let i = 0; i < pts.length; i++) p.add(new THREE.LineCurve3(pts[i], pts[(i + 1) % pts.length]));
  return p;
}

function makeShared() {
  const { map, normalMap } = fabricTextures();
  fabricMat = new THREE.MeshStandardMaterial({ map, normalMap, normalScale: new THREE.Vector2(0.9, 0.9), roughness: 0.78, metalness: 0 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1d2228, roughness: 0.85 });
  const zip = new THREE.MeshStandardMaterial({ color: 0x2a2e33, roughness: 0.45, metalness: 0.4 });
  const pull = new THREE.MeshStandardMaterial({ color: 0xb9bcc0, roughness: 0.3, metalness: 0.9 });
  // Retro-reflective tape: pale, smooth, catches headlights (a touch of self-light keeps it bright at night).
  const reflect = new THREE.MeshStandardMaterial({ color: 0xb8bec4, roughness: 0.32, metalness: 0.25, emissive: 0x9aa4ad, emissiveIntensity: 0.04 });
  const patch = new THREE.MeshStandardMaterial({ map: patchTexture(), roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 });
  const r = 0.035;
  const geo = {
    body: new RoundedBoxGeometry(W, H, D, 4, r),
    pipeTop: new THREE.TubeGeometry(loopPath(W - 0.004, D - 0.004, r, H / 2 - r * 0.55), 64, 0.0055, 6, true),
    pipeBottom: new THREE.TubeGeometry(loopPath(W - 0.004, D - 0.004, r, -H / 2 + r * 0.55), 64, 0.0055, 6, true),
    zip: new THREE.TubeGeometry(loopPath(W + 0.004, D + 0.004, r, H / 2 - 0.07), 64, 0.0045, 5, true),
    handle: new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.07, H / 2 - 0.004, 0), new THREE.Vector3(-0.055, H / 2 + 0.03, 0), new THREE.Vector3(0, H / 2 + 0.042, 0),
      new THREE.Vector3(0.055, H / 2 + 0.03, 0), new THREE.Vector3(0.07, H / 2 - 0.004, 0),
    ]), 16, 0.009, 6, false),
    pull: new THREE.BoxGeometry(0.012, 0.03, 0.006),
    band: new THREE.BoxGeometry(W + 0.006, 0.032, D + 0.006),
    patch: new THREE.PlaneGeometry(0.25, 0.156),
    back: new RoundedBoxGeometry(W - 0.03, H - 0.02, 0.035, 3, 0.015),
  };
  return { geo, dark, zip, pull, reflect, patch };
}

const _a = new THREE.Vector3(), _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _qi = new THREE.Quaternion();

export class CourierBag {
  /** On the upper spine; holds the straps and the sway pivot. */
  readonly mount = new THREE.Group();
  /** The swinging box (child of the pivot), for colliders. */
  readonly box = new THREE.Group();
  /** A jetpack that takes the bag's place on the same straps (hidden until fitted). */
  readonly jet = new THREE.Group();
  private jetFlames: THREE.Mesh[] = [];
  private jetFlameMat = new THREE.MeshBasicMaterial({ color: 0xffa640, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  readonly half = new THREE.Vector3(W / 2, H / 2 + 0.01, D / 2);
  private pivot = new THREE.Group();
  /** Swings about the strap line at the top of the bag. */
  private swing = new THREE.Group();
  private hang = 0;
  // Sway state: pitch (bottom away from her back), roll, and bounce.
  private pitch = 0;
  private pitchV = 0;
  private roll = 0;
  private rollV = 0;
  private bob = 0;
  private bobV = 0;
  private lastPos = new THREE.Vector3();
  private lastVel = new THREE.Vector3();
  private acc = new THREE.Vector3();
  private started = false;
  private clock = 0;

  /**
   * `inner`: the body's container (body space at rest); `spine`: the bone to ride on;
   * `body`: colliders for her torso (to sit the bag on her back and lay the straps on her).
   */
  constructor(inner: THREE.Object3D, spine: THREE.Object3D, k: number, body: Hit[]) {
    shared ??= makeShared();
    const s = shared;
    inner.updateMatrixWorld(true);
    for (const c of body) c.update();
    const R = inner.matrixWorld, Ri = R.clone().invert();
    const tmp = new THREE.Vector3();
    const dist = (x: number, y: number, z: number) => {
      tmp.set(x, y, z).applyMatrix4(R);
      let d = Infinity;
      for (const c of body) d = Math.min(d, c.dist(tmp));
      return d;
    };
    const backZ = (x: number, y: number) => {
      for (let z = -0.45; z < 0.2; z += 0.003) if (dist(x, y, z) < 0.004) return z;
      return -0.12 * k;
    };
    const frontZ = (x: number, y: number) => {
      for (let z = 0.45; z > -0.3; z -= 0.003) if (dist(x, y, z) < 0.004) return z;
      return 0.1 * k;
    };
    const topY = (x: number, z: number, from: number) => {
      for (let y = from + 0.3; y > from - 0.2; y -= 0.003) if (dist(x, y, z) < 0.004) return y;
      return from;
    };

    // Seat the bag on her back: the back panel touches her at the bag's top and bottom.
    const cy = 1.13 * k;
    const yTop = cy + H * 0.42, yBot = cy - H * 0.42;
    const zTop = Math.min(backZ(-0.08, yTop), backZ(0.08, yTop));
    const zBot = Math.min(backZ(-0.08, yBot), backZ(0.08, yBot));
    const lean = Math.atan2(zTop - zBot, yTop - yBot); // positive: top further forward
    const panel = 0.03;
    // Pivot at the top inner edge, where the straps hold it.
    const pivotBody = new THREE.Vector3(0, yTop + 0.02, zTop - panel);
    this.pivot.position.copy(pivotBody);
    // Follow the slope of her back (rotation +x would tip the top toward her).
    this.pivot.rotation.x = THREE.MathUtils.clamp(lean, -0.35, 0.35);
    this.mount.add(this.pivot);
    this.pivot.add(this.swing);
    // The box hangs below and behind the pivot.
    this.hang = -(0.42 * H + 0.02);
    this.box.position.set(0, this.hang, -D / 2);
    this.swing.add(this.box);
    this.buildJet();

    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, cast = true) => {
      const o = new THREE.Mesh(g, m);
      o.castShadow = cast;
      o.receiveShadow = true;
      return o;
    };
    this.box.add(mesh(s.geo.body, fabricMat!));
    this.box.add(mesh(s.geo.pipeTop, s.dark, false), mesh(s.geo.pipeBottom, s.dark, false), mesh(s.geo.zip, s.zip, false), mesh(s.geo.handle, s.dark));
    for (const x of [-0.05, 0.05]) {
      const p = mesh(s.geo.pull, s.pull, false);
      p.position.set(x, H / 2 - 0.085, -D / 2 - 0.006);
      p.rotation.x = 0.25;
      this.box.add(p);
    }
    const band = mesh(s.geo.band, s.reflect, false);
    band.position.y = -H * 0.22;
    this.box.add(band);
    const patch = mesh(s.geo.patch, s.patch, false);
    patch.position.set(0, 0.035, -D / 2 - 0.0035);
    patch.rotation.y = Math.PI;
    this.box.add(patch);
    const back = mesh(s.geo.back, s.dark);
    back.position.set(0, 0, D / 2 + 0.012);
    this.box.add(back);

    // Shoulder straps, laid over her body at rest and carried by the spine.
    const strapMat = s.dark;
    for (const side of [1, -1]) {
      const x0 = 0.085 * side;
      const sx = 0.1 * k * side;
      const shoulderY = topY(sx, (zTop + frontZ(sx, yTop)) / 2, yTop);
      const fz = (x: number, y: number) => frontZ(x, y) + 0.008;
      const pts = [
        new THREE.Vector3(x0, yTop + 0.01, zTop - panel * 0.5),
        new THREE.Vector3(sx * 0.98, shoulderY - 0.02, backZ(sx, shoulderY - 0.03) - 0.006),
        new THREE.Vector3(sx, shoulderY + 0.009, (backZ(sx, shoulderY - 0.02) + fz(sx, shoulderY - 0.02)) / 2),
        new THREE.Vector3(sx * 1.05, shoulderY - 0.04, fz(sx * 1.05, shoulderY - 0.04)),
        new THREE.Vector3(sx * 1.18, shoulderY - 0.13 * k, fz(sx * 1.18, shoulderY - 0.13 * k)),
        new THREE.Vector3(sx * 1.38, shoulderY - 0.22 * k, fz(sx * 1.38, shoulderY - 0.22 * k) - 0.01),
        new THREE.Vector3(sx * 1.55, shoulderY - 0.3 * k, (fz(sx * 1.4, shoulderY - 0.3 * k) + backZ(sx * 1.4, shoulderY - 0.3 * k)) / 2),
        new THREE.Vector3(side * (W / 2 - 0.03), yBot + 0.05, zBot - panel * 0.5),
      ];
      // Lift any point that ended inside her out to her surface.
      for (const p of pts) {
        for (let it = 0; it < 30 && dist(p.x, p.y, p.z) < 0.007; it++) {
          const out = new THREE.Vector3(p.x * 0.5, 0, p.z - (zTop + frontZ(0, p.y)) / 2).normalize();
          p.addScaledVector(out, 0.003);
        }
      }
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
      const strap = mesh(strapGeometry(curve, 0.042, 0.007, (p) => {
        // Outward: away from the body's axis, up on top of the shoulder.
        return new THREE.Vector3(p.x * 0.4, Math.max(0, p.y - shoulderY + 0.05) * 6, p.z - (zTop + frontZ(0, p.y)) / 2).normalize();
      }), strapMat);
      this.mount.add(strap);
      // Slider buckle where the strap meets the lower webbing.
      const bp = curve.getPoint(0.66);
      const buckle = mesh(new THREE.BoxGeometry(0.05, 0.022, 0.012), s.zip, false);
      buckle.position.copy(bp);
      buckle.lookAt(bp.clone().add(new THREE.Vector3(bp.x * 0.6, 0, 1)));
      this.mount.add(buckle);
    }

    // Mount in body space, then re-parent to the spine so it follows the torso.
    inner.add(this.mount);
    this.mount.updateMatrixWorld(true);
    spine.attach(this.mount);
    void Ri;
  }

  /** The box as a collider for hair and cloth. */
  get collider() {
    return { obj: this.box, centre: new THREE.Vector3(0, 0, 0), half: this.half };
  }

  /** Fit the jetpack in place of the bag, or take it off again. */
  setJetpack(on: boolean) {
    this.box.visible = !on;
    this.jet.visible = on;
  }

  /** Thruster flame, 0 (off) to 1 (full boost). */
  setFlame(level: number) {
    this.jetFlameMat.opacity = Math.min(1, level) * 0.9;
    const s = 0.55 + 0.6 * level + Math.random() * 0.12 * level;
    for (const f of this.jetFlames) f.scale.set(1 + 0.25 * level, s, 1 + 0.25 * level);
    this.jetFlameMat.visible = level > 0.01;
  }

  private buildJet() {
    // Two steel tanks on a black frame, with a nozzle and a flame cone under each.
    const tank = new THREE.MeshStandardMaterial({ color: 0xc9ced3, roughness: 0.35, metalness: 0.7 });
    const frame = new THREE.MeshStandardMaterial({ color: 0x1d2024, roughness: 0.6, metalness: 0.3 });
    const body = new THREE.Group();
    for (const x of [-0.085, 0.085]) {
      const t = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.34, 14), tank);
      t.position.set(x, 0, 0.02);
      t.castShadow = true;
      body.add(t);
      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.07, 10), frame);
      nozzle.position.set(x, -0.205, 0.02);
      body.add(nozzle);
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.3, 12, 1, true).translate(0, -0.15, 0), this.jetFlameMat);
      flame.position.set(x, -0.24, 0.02);
      this.jetFlames.push(flame);
      body.add(flame);
    }
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.4, 0.05), frame);
    plate.position.set(0, 0, -0.01);
    plate.castShadow = true;
    body.add(plate);
    const valve = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, 0.06), frame);
    valve.position.set(0, 0.2, 0.03);
    body.add(valve);
    this.jet.add(body);
    this.jet.position.copy(this.box.position);
    this.jet.visible = false;
    this.swing.add(this.jet);
  }

  /** Sway on the straps, from the acceleration of the bag's mount. Call after the body is posed. */
  update(dt: number) {
    if (dt <= 0) return;
    this.pivot.updateWorldMatrix(true, false);
    const pos = _v.setFromMatrixPosition(this.pivot.matrixWorld);
    if (!this.started || pos.distanceTo(this.lastPos) > 0.8) {
      this.started = true;
      this.lastPos.copy(pos);
      this.lastVel.set(0, 0, 0);
      this.acc.set(0, 0, 0);
      this.pitch = this.pitchV = this.roll = this.rollV = this.bob = this.bobV = 0;
      return;
    }
    const vel = _a.subVectors(pos, this.lastPos).divideScalar(dt);
    const accNow = vel.clone().sub(this.lastVel).divideScalar(dt);
    if (accNow.length() > 60) accNow.setLength(60);
    this.acc.lerp(accNow, 1 - Math.exp(-dt * 14));
    this.lastPos.copy(pos);
    this.lastVel.copy(vel);
    // Acceleration in the mount's frame (x her left, y up, z her forward).
    this.mount.getWorldQuaternion(_q);
    _qi.copy(_q).invert();
    const a = this.acc.clone().applyQuaternion(_qi);

    this.clock = Math.min(this.clock + dt, 0.1);
    const h = 1 / 120;
    const w = 2 * Math.PI * 2.4, z = 0.28;
    while (this.clock >= h) {
      this.clock -= h;
      // Forward acceleration swings the bottom away from her back; braking presses it into her.
      this.pitchV += (-w * w * this.pitch - 2 * z * w * this.pitchV + a.z * 3.2) * h;
      this.pitch += this.pitchV * h;
      if (this.pitch < 0) { this.pitch = 0; if (this.pitchV < 0) this.pitchV *= -0.15; }
      if (this.pitch > 0.32) { this.pitch = 0.32; this.pitchV = Math.min(this.pitchV, 0); }
      this.rollV += (-w * w * this.roll - 2 * z * w * this.rollV - a.x * 2.4) * h;
      this.roll = THREE.MathUtils.clamp(this.roll + this.rollV * h, -0.16, 0.16);
      // Bounce: the straps stretch a little as her feet strike.
      const wb = 2 * Math.PI * 4.5;
      this.bobV += (-wb * wb * this.bob - 2 * 0.3 * wb * this.bobV - a.y) * h;
      this.bob = THREE.MathUtils.clamp(this.bob + this.bobV * h, -0.025, 0.02);
    }
    // Positive pitch about the strap line lifts the bottom away from her back.
    this.swing.rotation.set(this.pitch, 0, this.roll);
    this.swing.position.y = this.bob;
  }
}

/** A flat strap (width × thickness) along a curve, its face turned outward from the body. */
function strapGeometry(curve: THREE.Curve<THREE.Vector3>, width: number, thick: number, outward: (p: THREE.Vector3) => THREE.Vector3) {
  const N = 48;
  const pos: number[] = [], idx: number[] = [];
  const t = new THREE.Vector3(), n = new THREE.Vector3(), b = new THREE.Vector3();
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const p = curve.getPoint(u);
    curve.getTangent(u, t);
    n.copy(outward(p));
    b.crossVectors(t, n).normalize();
    n.crossVectors(b, t).normalize();
    // Four corners of the cross-section: outer face, inner face.
    for (const [sw, sn] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) {
      pos.push(p.x + b.x * sw * width / 2 + n.x * sn * thick / 2, p.y + b.y * sw * width / 2 + n.y * sn * thick / 2, p.z + b.z * sw * width / 2 + n.z * sn * thick / 2);
    }
  }
  for (let i = 0; i < N; i++) for (let k = 0; k < 4; k++) {
    const a = i * 4 + k, c = i * 4 + ((k + 1) % 4), a2 = a + 4, c2 = c + 4;
    idx.push(a, a2, c, c, a2, c2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
