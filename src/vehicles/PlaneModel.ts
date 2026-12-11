import * as THREE from 'three';
import { mergeByMaterial } from '../render/meshUtils';
import { vehicleMaterial } from './DetailCar';
import { bakeChannels, type Channel, type Part } from './vehicleBake';

/**
 * Procedural four-seat high-wing trainer (a generic club aircraft, not any real type): lofted
 * fuselage with a wrap-round windscreen and cabin windows, NACA-section wing on lift struts,
 * slotted flaps and ailerons, swept fin, spring-steel main gear in wheel spats, a steerable nose
 * leg, a two-blade propeller that blurs into a disc at speed, and nav, strobe and beacon lights.
 *
 * Model space: +Z forward (nose), +Y up, +X left, origin at the centre of mass (25% wing chord).
 * The tyres touch the ground at y = -1.25 with the gear unloaded.
 */

export interface PlaneLivery {
  paint: number;
  stripe: number;
  stripe2: number;
  reg: string;
}

export const PLANE_LIVERIES: PlaneLivery[] = [
  { paint: 0xf4f3ee, stripe: 0x8e1b22, stripe2: 0xd4a017, reg: 'VT-BFC' },
  { paint: 0xf2f2ef, stripe: 0x1d4f91, stripe2: 0x7fb2e5, reg: 'VT-PKH' },
  { paint: 0xf1e7c8, stripe: 0x1e5b3a, stripe2: 0xc0392b, reg: 'VT-ODY' },
];

export interface PlaneVisual {
  root: THREE.Group;
  /** Wheel pivots (nose, left main, right main): steer about Y; child 0 spins about X. */
  wheels: THREE.Object3D[];
  wheelRadius: number[];
  /** Hinge rotators (ailerons left/right, elevator, rudder, flaps): each turns about its local X (the hinge line). */
  ailerons: [THREE.Object3D, THREE.Object3D];
  elevator: THREE.Object3D;
  rudder: THREE.Object3D;
  flaps: [THREE.Object3D, THREE.Object3D];
  /** Blades (turn about Z) and the blurred disc shown at speed. */
  prop: THREE.Object3D;
  disc: THREE.Mesh;
  discMat: THREE.MeshBasicMaterial;
  lights: {
    navRed: THREE.MeshStandardMaterial;
    navGreen: THREE.MeshStandardMaterial;
    tail: THREE.MeshStandardMaterial;
    strobe: THREE.MeshStandardMaterial;
    beacon: THREE.MeshStandardMaterial;
    landing: THREE.MeshStandardMaterial;
  };
  /** Soft ground shadow, hidden once airborne. */
  pad: THREE.Object3D | null;
  /** Every moving and static part (shown up close or when the plane is in use). */
  near: THREE.Object3D;
  /** The whole airframe at rest in one draw (plus the registration): parked planes far away. */
  far: THREE.Object3D;
}

// ---------------------------------------------------------------------------------------------
// Shared materials and geometry
// ---------------------------------------------------------------------------------------------

let shared: ReturnType<typeof makeShared> | null = null;

function makeShared() {
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x14202a, roughness: 0.05, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.5, side: THREE.DoubleSide });
  const metal = new THREE.MeshStandardMaterial({ color: 0x9da3a8, roughness: 0.35, metalness: 0.8 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.8 });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 0.93 });
  const hub = new THREE.MeshStandardMaterial({ color: 0xc9cdd1, roughness: 0.3, metalness: 0.85 });
  const blade = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.55, metalness: 0.2 });
  const tip = new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.45 });
  const interior = new THREE.MeshStandardMaterial({ color: 0x3b3a38, roughness: 0.9 });
  const panel = new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.6, emissive: 0x6fa0c8, emissiveIntensity: 0.06 });
  const discTex = propDiscTexture();
  return { glass, metal, dark, tyre, hub, blade, tip, interior, panel, discTex };
}

/** Motion-blurred propeller: faint grey streaks with brighter painted tips at the rim. */
function propDiscTexture() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const img = g.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (x - S / 2 + 0.5) / (S / 2), dy = (y - S / 2 + 0.5) / (S / 2);
      const r = Math.hypot(dx, dy);
      const a = Math.atan2(dy, dx);
      const i = (y * S + x) * 4;
      if (r > 1 || r < 0.13) { img.data[i + 3] = 0; continue; }
      const streak = 0.75 + 0.25 * Math.sin(a * 2 + r * 3);
      const rim = r > 0.88 ? 1 : 0;
      const alpha = (0.1 + 0.16 * (1 - r)) * streak + rim * 0.22;
      img.data[i] = rim ? 240 : 40;
      img.data[i + 1] = rim ? 190 : 40;
      img.data[i + 2] = rim ? 50 : 42;
      img.data[i + 3] = Math.round(Math.min(1, alpha) * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function registrationTexture(reg: string, color: number) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 160;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, c.width, c.height);
  g.fillStyle = `#${new THREE.Color(color).getHexString()}`;
  g.font = 'bold 118px "Trebuchet MS", "Segoe UI", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(reg, c.width / 2, c.height / 2 + 6);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ---------------------------------------------------------------------------------------------
// Fuselage: superellipse sections lofted nose to tail
// ---------------------------------------------------------------------------------------------

/** z, top y, bottom y, half width, squareness (2 = ellipse, higher = boxier). */
const STATIONS: [number, number, number, number, number][] = [
  [3.1, 0.34, -0.3, 0.33, 2.3],
  [2.92, 0.45, -0.39, 0.45, 2.5],
  [2.55, 0.55, -0.47, 0.53, 2.8],
  [2.05, 0.62, -0.52, 0.58, 3.0],
  [1.6, 0.66, -0.54, 0.6, 3.1],
  [1.2, 0.74, -0.55, 0.61, 3.2],
  [0.8, 0.82, -0.55, 0.61, 3.3],
  [0.4, 0.87, -0.55, 0.61, 3.3],
  [0.0, 0.87, -0.54, 0.61, 3.3],
  [-0.45, 0.86, -0.51, 0.6, 3.2],
  [-0.95, 0.83, -0.46, 0.56, 3.0],
  [-1.55, 0.74, -0.36, 0.48, 2.8],
  [-2.25, 0.63, -0.22, 0.38, 2.6],
  [-3.0, 0.54, -0.08, 0.28, 2.4],
  [-3.7, 0.47, 0.02, 0.2, 2.3],
  [-4.4, 0.42, 0.1, 0.13, 2.2],
  [-4.92, 0.38, 0.17, 0.06, 2.1],
  [-5.02, 0.35, 0.21, 0.02, 2.0],
];
const Z_NOSE = STATIONS[0][0], Z_TAIL = STATIONS[STATIONS.length - 1][0];

/** Section at z (Catmull-Rom through the stations). */
function section(z: number) {
  const n = STATIONS.length;
  let i = 0;
  while (i < n - 2 && z < STATIONS[i + 1][0]) i++;
  const z0 = STATIONS[i][0], z1 = STATIONS[i + 1][0];
  const t = THREE.MathUtils.clamp((z - z0) / (z1 - z0), 0, 1);
  const p = (k: number, j: number) => STATIONS[THREE.MathUtils.clamp(k, 0, n - 1)][j];
  const cr = (j: number) => {
    const a = p(i - 1, j), b = p(i, j), c = p(i + 1, j), d = p(i + 2, j);
    return 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
  };
  const top = cr(1), bottom = cr(2);
  return { cy: (top + bottom) / 2, hh: Math.max(0.005, (top - bottom) / 2), hw: Math.max(0.005, cr(3)), n: cr(4) };
}

/** Point on the section at angle t (0 = left side, pi/2 = top), pushed out by `inflate`. */
function sectionPoint(z: number, t: number, inflate = 0, out = new THREE.Vector3()) {
  const s = section(z);
  const c = Math.cos(t), sn = Math.sin(t);
  const e = 2 / s.n;
  const x = (s.hw + inflate) * Math.sign(c) * Math.pow(Math.abs(c), e);
  const y = s.cy + (s.hh + inflate) * Math.sign(sn) * Math.pow(Math.abs(sn), e);
  return out.set(x, y, z);
}

const SEG = 40;
const DT = (Math.PI * 2) / SEG;

/** The fuselage skin with paint, glass and livery stripes as material groups. */
function fuselageGeometry() {
  const zs: number[] = [];
  for (let z = Z_NOSE; z > Z_TAIL; z -= 0.14) zs.push(z);
  zs.push(Z_TAIL);
  const pos: number[] = [];
  const v = new THREE.Vector3();
  for (const z of zs) {
    for (let j = 0; j < SEG; j++) {
      sectionPoint(z, j * DT, 0, v);
      pos.push(v.x, v.y, v.z);
    }
  }
  // Nose and tail centres for the caps.
  const noseC = pos.length / 3;
  const sn = section(Z_NOSE);
  pos.push(0, sn.cy, Z_NOSE + 0.02);
  const tailC = pos.length / 3;
  const st = section(Z_TAIL);
  pos.push(0, st.cy, Z_TAIL - 0.02);

  // 0 paint, 1 glass, 2 stripe, 3 pinstripe.
  const groups: number[][] = [[], [], [], []];
  const kind = (zc: number, j: number) => {
    const tc = (j + 0.5) * DT;
    const left = tc < Math.PI / 2 || tc > (3 * Math.PI) / 2;
    // Mirror the right side onto the left for the tests below (angle from the left mid-line).
    const tl = left ? (tc > Math.PI ? tc - Math.PI * 2 : tc) : Math.PI - tc;
    if (zc > 0.6 && zc < 1.52 && tl > 0.5) return 1; // windscreen, wrapping round to the A-pillars
    if (zc > -0.98 && zc < 0.46 && tl > 0.12 && tl < 0.95 && !(zc > -0.33 && zc < -0.19)) return 1; // cabin windows
    if (zc < 2.8 && zc > -4.9 && tl > -0.5 && tl < -0.14) return 2;
    if (zc < 2.5 && zc > -4.6 && tl > -0.66 && tl < -0.5) return 3;
    return 0;
  };
  for (let i = 0; i < zs.length - 1; i++) {
    const zc = (zs[i] + zs[i + 1]) / 2;
    for (let j = 0; j < SEG; j++) {
      const a = i * SEG + j, b = i * SEG + ((j + 1) % SEG), c = (i + 1) * SEG + j, d = (i + 1) * SEG + ((j + 1) % SEG);
      groups[kind(zc, j)].push(a, c, b, b, c, d);
    }
  }
  const last = (zs.length - 1) * SEG;
  for (let j = 0; j < SEG; j++) {
    groups[0].push(noseC, j, (j + 1) % SEG);
    groups[0].push(tailC, last + ((j + 1) % SEG), last + j);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const idx: number[] = [];
  groups.forEach((list, m) => {
    g.addGroup(idx.length, list.length, m);
    for (const k of list) idx.push(k);
  });
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * A patch of the fuselage skin (z0..z1, angles t0..t1), lifted off it by `inflate`, with UVs
 * across it: registration letters painted on a curved, tapering surface without distortion.
 */
function skinPatch(z0: number, z1: number, t0: number, t1: number, inflate: number, flipU: boolean) {
  const nz = 24, nt = 10;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const v = new THREE.Vector3();
  for (let i = 0; i <= nz; i++) {
    const z = z0 + ((z1 - z0) * i) / nz;
    for (let j = 0; j <= nt; j++) {
      const t = t0 + ((t1 - t0) * j) / nt;
      sectionPoint(z, t, inflate, v);
      pos.push(v.x, v.y, v.z);
      uv.push(flipU ? 1 - i / nz : i / nz, j / nt);
    }
  }
  for (let i = 0; i < nz; i++) {
    for (let j = 0; j < nt; j++) {
      const a = i * (nt + 1) + j, b = a + 1, c = a + nt + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Face outwards whichever way the patch was walked.
  const n = new THREE.Vector3().fromBufferAttribute(g.attributes.normal as THREE.BufferAttribute, 0);
  const p = new THREE.Vector3().fromBufferAttribute(g.attributes.position as THREE.BufferAttribute, 0);
  if (n.x * p.x < 0) {
    for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
    g.setIndex(idx);
    g.computeVertexNormals();
  }
  return g;
}

// ---------------------------------------------------------------------------------------------
// Lifting surfaces: NACA sections lofted along the span
// ---------------------------------------------------------------------------------------------

/** NACA 4-digit section point at chord fraction x (0 = leading edge), upper or lower surface. */
function naca(x: number, upper: boolean, thick: number, camber: number, camberPos = 0.4) {
  const yt = 5 * thick * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  const p = camberPos;
  const yc = camber === 0 ? 0 : x < p ? (camber / (p * p)) * (2 * p * x - x * x) : (camber / ((1 - p) ** 2)) * (1 - 2 * p + 2 * p * x - x * x);
  return yc + (upper ? yt : -yt);
}

interface Sec {
  /** Spanwise position (x for wings and tailplane, y for the fin). */
  s: number;
  /** Leading edge z, chord, and the section's base height (wings) or side offset (fin). */
  le: number;
  chord: number;
  base: number;
}

/**
 * Loft the chord range [c0, c1] of a section through `secs`. Wings lie in x-z with thickness
 * along y; the fin (`vertical`) stands in y-z with thickness along x. Open cuts (a hinge line)
 * and the two ends get flat closing faces with their own vertices (crisp edges).
 */
function loft(secs: Sec[], c0: number, c1: number, thick: number, camber: number, vertical = false) {
  const K = 12;
  // Chord stations for the range, cosine-spaced towards the leading edge.
  const xs: number[] = [];
  for (let k = 0; k <= K; k++) {
    const b = (k / K) * Math.PI;
    const f = (1 - Math.cos(b)) / 2;
    xs.push(c0 + (c1 - c0) * (c0 === 0 ? f : k / K));
  }
  // Ring: lower surface from c1 back to c0, then upper from c0 to c1 (shared c0 point when c0 = 0).
  const ring: [number, boolean][] = [];
  for (let k = K; k >= 0; k--) ring.push([xs[k], false]);
  for (let k = c0 === 0 ? 1 : 0; k <= K; k++) ring.push([xs[k], true]);
  const R = ring.length;
  const pos: number[] = [], idx: number[] = [];
  const put = (sec: Sec, x: number, up: boolean) => {
    const z = sec.le - x * sec.chord;
    const t = naca(Math.min(1, Math.max(0, x)), up, thick, camber) * sec.chord;
    if (vertical) pos.push(sec.base + t, sec.s, z);
    else pos.push(sec.s, sec.base + t, z);
  };
  for (const sec of secs) for (const [x, up] of ring) put(sec, x, up);
  for (let i = 0; i < secs.length - 1; i++) {
    for (let j = 0; j < R - 1; j++) {
      const a = i * R + j, b = a + 1, c = a + R, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const surf = new THREE.BufferGeometry();
  surf.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  surf.setIndex(idx);
  surf.computeVertexNormals();
  const parts: THREE.BufferGeometry[] = [surf];
  // End caps.
  for (const end of [0, secs.length - 1]) {
    const cp: number[] = [], ci: number[] = [];
    const sec = secs[end];
    for (const [x, up] of ring) {
      const z = sec.le - x * sec.chord;
      const t = naca(Math.min(1, Math.max(0, x)), up, thick, camber) * sec.chord;
      if (vertical) cp.push(sec.base + t, sec.s, z);
      else cp.push(sec.s, sec.base + t, z);
    }
    for (let j = 1; j < R - 1; j++) ci.push(0, j, j + 1);
    const cap = new THREE.BufferGeometry();
    cap.setAttribute('position', new THREE.Float32BufferAttribute(cp, 3));
    cap.setIndex(ci);
    cap.computeVertexNormals();
    // Point the cap away from the loft.
    const n = new THREE.Vector3().fromBufferAttribute(cap.attributes.normal as THREE.BufferAttribute, 0);
    const outward = end === 0 ? -1 : 1;
    const comp = vertical ? n.y : n.x;
    if (Math.sign(comp) !== outward * Math.sign(secs[secs.length - 1].s - secs[0].s || 1)) {
      for (let k = 0; k < ci.length; k += 3) [ci[k + 1], ci[k + 2]] = [ci[k + 2], ci[k + 1]];
      cap.setIndex(ci);
      cap.computeVertexNormals();
    }
    parts.push(cap);
  }
  // Flat faces across open cuts (spar face at a hinge, or the trailing-edge closure).
  for (const [x, isCut] of [[c0, c0 > 0], [c1, c1 < 1]] as const) {
    if (!isCut) continue;
    const fp: number[] = [], fi: number[] = [];
    for (const sec of secs) {
      put(sec, x, false);
      fp.push(...pos.splice(pos.length - 3, 3));
      put(sec, x, true);
      fp.push(...pos.splice(pos.length - 3, 3));
    }
    for (let i = 0; i < secs.length - 1; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      fi.push(a, b, c, b, d, c);
    }
    const f = new THREE.BufferGeometry();
    f.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
    f.setIndex(fi);
    f.computeVertexNormals();
    // Face towards the open side: backwards (-z) at the front part's cut, forwards at the rear part's.
    const n = new THREE.Vector3().fromBufferAttribute(f.attributes.normal as THREE.BufferAttribute, 0);
    const wantZ = x === c1 ? -1 : 1;
    if (Math.sign(n.z) !== wantZ) {
      for (let k = 0; k < fi.length; k += 3) [fi[k + 1], fi[k + 2]] = [fi[k + 2], fi[k + 1]];
      f.setIndex(fi);
      f.computeVertexNormals();
    }
    parts.push(f);
  }
  // Surface winding: make the normals point out of the section (up on the upper surface). Test a
  // face in the middle of the upper surface of the first span segment.
  const jm = R - 1 - Math.floor(K / 2);
  const P3 = (k: number) => new THREE.Vector3(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
  const fa = P3(jm), fb = P3(jm + 1), fc = P3(jm + R);
  const fn = new THREE.Vector3().crossVectors(fb.clone().sub(fa), fc.clone().sub(fa));
  const upComp = vertical ? fn.x : fn.y;
  if (upComp < 0) {
    for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
    surf.setIndex(idx);
    surf.computeVertexNormals();
  }
  return mergeParts(parts);
}

function mergeParts(parts: THREE.BufferGeometry[]) {
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  for (const p of parts) {
    const base = pos.length / 3;
    const pa = p.attributes.position as THREE.BufferAttribute, na = p.attributes.normal as THREE.BufferAttribute;
    for (let i = 0; i < pa.count; i++) {
      pos.push(pa.getX(i), pa.getY(i), pa.getZ(i));
      nor.push(na.getX(i), na.getY(i), na.getZ(i));
    }
    const ix = p.index!;
    for (let i = 0; i < ix.count; i++) idx.push(base + ix.getX(i));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/** Wing section at span s (metres from the centre line, either side). */
function wingSec(s: number): Sec {
  const a = Math.abs(s);
  const taper = THREE.MathUtils.smoothstep(a, 3.0, 5.45);
  const chord = 1.5 - 0.38 * taper;
  return { s, le: 0.375 - 0.06 * taper, chord, base: 0.92 + a * 0.03 };
}

const HINGE = 0.74;

/**
 * A control surface built in model space, re-expressed around its hinge so the returned rotator
 * turns it about the hinge line. `axis` is the hinge direction; the rotator turns about local X.
 */
function hinged(geo: THREE.BufferGeometry, mat: THREE.Material, origin: THREE.Vector3, axis: THREE.Vector3) {
  const pivot = new THREE.Group();
  pivot.position.copy(origin);
  pivot.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), axis.clone().normalize());
  pivot.updateMatrix();
  geo.applyMatrix4(pivot.matrix.clone().invert());
  const rot = new THREE.Group();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  rot.add(mesh);
  pivot.add(rot);
  return { pivot, rot };
}

/** A straight member between two points with an elliptic section (chord along world z). */
function strut(a: THREE.Vector3, b: THREE.Vector3, chord: number, thick: number, mat: THREE.Material) {
  const dir = b.clone().sub(a);
  const len = dir.length();
  dir.normalize();
  const geo = new THREE.CylinderGeometry(1, 1, 1, 10);
  geo.scale(thick / 2, len, chord / 2);
  // Basis: Y along the strut, Z towards the airflow (world z with the strut direction removed).
  const zAxis = new THREE.Vector3(0, 0, 1).addScaledVector(dir, -dir.z).normalize();
  const xAxis = new THREE.Vector3().crossVectors(dir, zAxis).normalize();
  const m = new THREE.Matrix4().makeBasis(xAxis, dir, zAxis).setPosition(a.clone().add(b).multiplyScalar(0.5));
  geo.applyMatrix4(m);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  return mesh;
}

/** Teardrop wheel fairing along z. */
function spatGeometry(length: number, radius: number, width: number, height: number) {
  const pts: THREE.Vector2[] = [];
  const N = 14;
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    // Blunt front, long taper behind.
    const r = radius * (u < 0.35 ? Math.sin((u / 0.35) * (Math.PI / 2)) ** 0.7 : Math.cos(((u - 0.35) / 0.65) * (Math.PI / 2)) ** 0.9);
    pts.push(new THREE.Vector2(Math.max(0.001, r), length * (0.35 - u)));
  }
  const g = new THREE.LatheGeometry(pts, 16);
  g.rotateX(Math.PI / 2);
  g.scale(width / (2 * radius), height / (2 * radius), 1);
  return g;
}

function bladeGeometry() {
  // Twisted, tapering blade from the hub out to 0.95 m, chord along x in the prop plane.
  const pos: number[] = [], idx: number[] = [];
  const N = 9, M = 8;
  for (let i = 0; i <= N; i++) {
    const r = 0.12 + (0.83 * i) / N;
    const chord = 0.14 - 0.07 * (i / N) + (i === N ? -0.03 : 0);
    const twist = 0.62 - 0.42 * (i / N);
    for (let j = 0; j < M; j++) {
      const a = (j / M) * Math.PI * 2;
      const cx = Math.cos(a) * chord * 0.5, cz = Math.sin(a) * chord * 0.09;
      // Twist about the blade axis (y): the blade meets the air at an angle.
      pos.push(cx * Math.cos(twist) - cz * Math.sin(twist), r, cx * Math.sin(twist) + cz * Math.cos(twist));
    }
  }
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < M; j++) {
      const a = i * M + j, b = i * M + ((j + 1) % M), c = a + M, d = b + M;
      idx.push(a, c, b, b, c, d);
    }
  }
  const tipC = pos.length / 3;
  pos.push(0, 0.96, 0);
  for (let j = 0; j < M; j++) idx.push(N * M + j, tipC, N * M + ((j + 1) % M));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function lightMat(color: number, emissive: number) {
  return new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: 0, roughness: 0.25 });
}

// ---------------------------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------------------------

/** Main and nose gear geometry, shared with the physics (wheel positions in model space). */
export const GEAR = {
  main: { x: 1.15, y: -0.75, z: -0.35, radius: 0.25, travel: 0.25 },
  nose: { x: 0, y: -0.8, z: 2.35, radius: 0.2, travel: 0.25 },
};

export function buildPlaneModel(livery: PlaneLivery, pad?: THREE.Mesh): PlaneVisual {
  const S = (shared ??= makeShared());
  const root = new THREE.Group();
  root.name = 'plane';
  const paint = new THREE.MeshPhysicalMaterial({ color: livery.paint, roughness: 0.32, metalness: 0.0, clearcoat: 0.85, clearcoatRoughness: 0.1 });
  const stripe = new THREE.MeshPhysicalMaterial({ color: livery.stripe, roughness: 0.34, clearcoat: 0.85, clearcoatRoughness: 0.12 });
  const stripe2 = new THREE.MeshPhysicalMaterial({ color: livery.stripe2, roughness: 0.34, clearcoat: 0.85, clearcoatRoughness: 0.12 });

  const add = (o: THREE.Object3D, cast = true) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) { m.castShadow = cast; m.receiveShadow = true; }
    root.add(o);
    return o;
  };

  // Fuselage and its registration.
  const fus = new THREE.Mesh(fuselageGeometry(), [paint, S.glass, stripe, stripe2]);
  fus.castShadow = true;
  fus.receiveShadow = true;
  root.add(fus);
  const regTex = registrationTexture(livery.reg, livery.stripe);
  const regMat = new THREE.MeshStandardMaterial({ map: regTex, alphaTest: 0.4, roughness: 0.35, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  add(new THREE.Mesh(skinPatch(-1.45, -3.55, -0.08, 0.5, 0.004, false), regMat), false);
  add(new THREE.Mesh(skinPatch(-1.45, -3.55, Math.PI + 0.08, Math.PI - 0.5, 0.004, true), regMat), false);

  // Cabin: seats and the instrument panel behind the glass.
  for (const x of [-0.27, 0.27]) {
    add(new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.12, 0.48).translate(x, -0.22, 0.1), S.interior), false);
    add(new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.62, 0.1).translate(x, 0.12, -0.18).rotateX(-0.12), S.interior), false);
  }
  add(new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.32, 0.18).translate(0, 0.38, 1.3), S.panel), false);
  // Cowling details: air inlets and the exhaust stub.
  for (const x of [-0.17, 0.17]) add(new THREE.Mesh(new THREE.CircleGeometry(0.085, 14).translate(x, 0.0, 0).rotateY(0).translate(0, -0.05, 3.11), S.dark), false);
  add(strut(new THREE.Vector3(0.18, -0.38, 2.15), new THREE.Vector3(0.22, -0.46, 2.45), 0.05, 0.05, S.metal), false);

  // Wing (front 74% as one piece over the cabin), flaps, ailerons and the tips.
  const span = [-5.45, -5.0, -4.0, -3.0, -1.5, 0, 1.5, 3.0, 4.0, 5.0, 5.45];
  add(new THREE.Mesh(loft(span.map(wingSec), 0, HINGE, 0.12, 0.02), paint));
  add(new THREE.Mesh(loft([-0.62, 0, 0.62].map(wingSec), HINGE, 1, 0.12, 0.02), paint));
  const flaps: THREE.Object3D[] = [];
  const ailerons: THREE.Object3D[] = [];
  for (const side of [1, -1]) {
    const flapSpan = [0.64, 1.8, 2.94].map((s) => wingSec(s * side));
    const fs = wingSec(1.8 * side);
    const fh = hinged(loft(flapSpan, HINGE, 1, 0.12, 0.02), paint, new THREE.Vector3(0, fs.base, fs.le - HINGE * fs.chord), new THREE.Vector3(1, 0, 0));
    root.add(fh.pivot);
    flaps.push(fh.rot);
    const ailSpan = [3.02, 4.0, 5.0, 5.33].map((s) => wingSec(s * side));
    const as = wingSec(4.0 * side);
    const ah = hinged(loft(ailSpan, HINGE, 1, 0.12, 0.02), paint, new THREE.Vector3(0, as.base, as.le - HINGE * as.chord), new THREE.Vector3(1, 0, 0));
    root.add(ah.pivot);
    ailerons.push(ah.rot);
    add(new THREE.Mesh(loft([5.34, 5.45].map((s) => wingSec(s * side)), HINGE, 1, 0.12, 0.02), paint));
    // Lift strut from the lower fuselage to the wing, and a jury strut.
    const w = wingSec(2.7 * side);
    add(strut(new THREE.Vector3(0.52 * side, -0.32, -0.05), new THREE.Vector3(2.7 * side, w.base - 0.01, w.le - 0.35 * w.chord), 0.1, 0.035, S.metal));
  }

  // Tailplane and elevator (one piece through the tail cone).
  const tailSec = (s: number): Sec => ({ s, le: -3.92 - 0.14 * (Math.abs(s) / 1.7), chord: 1.05 - 0.27 * (Math.abs(s) / 1.7), base: 0.27 });
  add(new THREE.Mesh(loft([-1.7, -0.85, 0, 0.85, 1.7].map(tailSec), 0, 0.6, 0.09, 0), paint));
  const ts = tailSec(0);
  const eh = hinged(loft([-1.7, -0.85, 0, 0.85, 1.7].map(tailSec), 0.6, 1, 0.09, 0), paint, new THREE.Vector3(0, ts.base, ts.le - 0.6 * ts.chord), new THREE.Vector3(1, 0, 0));
  root.add(eh.pivot);

  // Fin and rudder in the livery colour, with a dorsal fillet.
  const finSec = (y: number): Sec => {
    const u = (y - 0.36) / (1.74 - 0.36);
    return { s: y, le: -3.42 - 0.9 * u, chord: 1.45 - 0.72 * u, base: 0 };
  };
  const finYs = [0.36, 0.8, 1.3, 1.74];
  add(new THREE.Mesh(loft(finYs.map(finSec), 0, 0.62, 0.1, 0, true), stripe));
  const r0 = finSec(0.36), r1 = finSec(1.74);
  const hingeA = new THREE.Vector3(0, 0.36, r0.le - 0.62 * r0.chord), hingeB = new THREE.Vector3(0, 1.74, r1.le - 0.62 * r1.chord);
  const rh = hinged(loft(finYs.map(finSec), 0.62, 1, 0.1, 0, true), stripe, hingeA, hingeB.clone().sub(hingeA));
  root.add(rh.pivot);
  const fillet = new THREE.Shape([new THREE.Vector2(-2.5, 0.0), new THREE.Vector2(-3.75, 0.36), new THREE.Vector2(-3.95, 0.36), new THREE.Vector2(-3.95, 0.0)]);
  const fg = new THREE.ExtrudeGeometry(fillet, { depth: 0.05, bevelEnabled: false });
  fg.rotateY(Math.PI / 2);
  // After the turn the shape's x runs along -z: map it to the fuselage top line.
  fg.scale(1, 1, -1);
  fg.translate(-0.025, 0.5, 0);
  add(new THREE.Mesh(fg, stripe));

  // Spinner and propeller.
  const spinner = new THREE.LatheGeometry([0, 0.2, 0.45, 0.7, 0.88, 1].map((u) => new THREE.Vector2(Math.max(0.002, 0.19 * Math.sqrt(1 - u * u)), u * 0.36)), 18);
  spinner.rotateX(Math.PI / 2).translate(0, 0.04, 3.08);
  add(new THREE.Mesh(spinner, stripe));
  const prop = new THREE.Group();
  prop.position.set(0, 0.04, 3.2);
  const bg = bladeGeometry();
  for (const k of [0, 1]) {
    const b = new THREE.Mesh(bg, S.blade);
    b.rotation.z = k * Math.PI;
    b.castShadow = true;
    prop.add(b);
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.09, 0.02).translate(0, 0.9, 0), S.tip);
    t.rotation.z = k * Math.PI;
    prop.add(t);
  }
  root.add(prop);
  const discMat = new THREE.MeshBasicMaterial({ map: S.discTex, transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: 0 });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.97, 40), discMat);
  disc.position.set(0, 0.04, 3.2);
  disc.visible = false;
  disc.renderOrder = 4;
  disc.userData.keep = true;
  root.add(disc);

  // Landing gear: spring-steel main legs into wheel spats, oleo nose leg with a fork.
  const wheels: THREE.Object3D[] = [];
  const makeWheel = (radius: number, width: number, spat: THREE.BufferGeometry) => {
    const pivot = new THREE.Group();
    const spin = new THREE.Group();
    const tyre = new THREE.Mesh(new THREE.TorusGeometry(radius - width * 0.45, width * 0.45, 10, 24).rotateY(Math.PI / 2), S.tyre);
    tyre.castShadow = true;
    const hubM = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.52, radius * 0.52, width * 0.8, 16).rotateZ(Math.PI / 2), S.hub);
    spin.add(tyre, hubM);
    pivot.add(spin);
    const sp = new THREE.Mesh(spat, paint);
    sp.position.y = 0.06;
    sp.castShadow = true;
    pivot.add(sp);
    return pivot;
  };
  const nose = makeWheel(GEAR.nose.radius, 0.12, spatGeometry(0.72, 0.2, 0.2, 0.36));
  const fork = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.3, 0.06).translate(0, 0.15, 0), S.metal);
  for (const x of [-0.08, 0.08]) {
    const f = fork.clone();
    f.position.x = x;
    nose.add(f);
  }
  wheels.push(nose);
  for (let i = 0; i < 2; i++) wheels.push(makeWheel(GEAR.main.radius, 0.14, spatGeometry(0.95, 0.24, 0.3, 0.46)));
  // Rest positions (physics moves them each step).
  wheels[0].position.set(0, GEAR.nose.y - GEAR.nose.travel, GEAR.nose.z);
  wheels[1].position.set(GEAR.main.x, GEAR.main.y - GEAR.main.travel, GEAR.main.z);
  wheels[2].position.set(-GEAR.main.x, GEAR.main.y - GEAR.main.travel, GEAR.main.z);
  for (const w of wheels) root.add(w);
  for (const side of [1, -1]) {
    add(strut(new THREE.Vector3(0.4 * side, -0.5, GEAR.main.z), new THREE.Vector3((GEAR.main.x - 0.13) * side, -0.93, GEAR.main.z), 0.11, 0.035, S.metal));
  }
  add(strut(new THREE.Vector3(0, -0.4, 2.3), new THREE.Vector3(0, -0.82, GEAR.nose.z), 0.07, 0.07, S.metal));

  // Lights: red to port (left, +X), green to starboard, white tail and strobes, red beacon.
  const lights = {
    navRed: lightMat(0x330404, 0xff2a1a),
    navGreen: lightMat(0x033310, 0x22ff55),
    tail: lightMat(0x333333, 0xffffff),
    strobe: lightMat(0x444444, 0xffffff),
    beacon: lightMat(0x330000, 0xff1a0a),
    landing: lightMat(0x555555, 0xfff1d6),
  };
  const bulb = (r: number) => new THREE.SphereGeometry(r, 10, 8);
  const tipL = wingSec(5.45), tipR = wingSec(-5.45);
  add(new THREE.Mesh(bulb(0.05).translate(5.47, tipL.base + 0.02, tipL.le - 0.08), lights.navRed), false);
  add(new THREE.Mesh(bulb(0.05).translate(-5.47, tipR.base + 0.02, tipR.le - 0.08), lights.navGreen), false);
  add(new THREE.Mesh(bulb(0.035).translate(5.47, tipL.base + 0.02, tipL.le - 0.3), lights.strobe), false);
  add(new THREE.Mesh(bulb(0.035).translate(-5.47, tipR.base + 0.02, tipR.le - 0.3), lights.strobe), false);
  add(new THREE.Mesh(bulb(0.04).translate(0, 0.33, -5.04), lights.tail), false);
  add(new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.1, 10).translate(0, 1.78, finSec(1.74).le - 0.25), lights.beacon), false);
  const ll = wingSec(2.1);
  add(new THREE.Mesh(new THREE.CircleGeometry(0.07, 12).translate(0, 0, 0).translate(2.1, ll.base + 0.03, ll.le + 0.005), lights.landing), false);

  if (pad) {
    pad.scale.set(4.2, 1, 7.6);
    pad.position.set(0, -1.21, -0.3);
    pad.renderOrder = 3;
    pad.userData.keep = true;
    root.add(pad);
  }

  // One draw per material for everything that never moves relative to the airframe.
  mergeByMaterial(root);
  // Full detail under one group, so the far version can stand in for all of it at once.
  const near = new THREE.Group();
  near.name = 'plane-near';
  for (const c of [...root.children]) if (c !== pad) near.add(c);
  root.add(near);
  const far = buildFar(near, livery, { paint, regMat, discMat }, S.glass);
  far.visible = false;
  root.add(far);
  return {
    near,
    far,
    root,
    wheels,
    wheelRadius: [GEAR.nose.radius, GEAR.main.radius, GEAR.main.radius],
    ailerons: [ailerons[0], ailerons[1]],
    elevator: eh.rot,
    rudder: rh.rot,
    flaps: [flaps[0], flaps[1]],
    prop,
    disc,
    discMat,
    lights,
    pad: pad ?? null,
  };
}

/**
 * The plane parked, as one mesh: every part at its rest position baked into the shared vehicle
 * shader's vertex channels (paint, stripes, glass, metal, rubber), so a plane on its stand far away
 * costs two draws (with the registration letters) instead of ~38. Lamps are left dark (a parked
 * plane's are off).
 */
function buildFar(near: THREE.Object3D, livery: PlaneLivery, own: { paint: THREE.Material; regMat: THREE.Material; discMat: THREE.Material }, glass: THREE.Material) {
  near.updateMatrixWorld(true);
  const parts: Part[] = [];
  const keep: THREE.Mesh[] = [];
  near.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.visible) return;
    if (m.material === own.discMat) return;
    if (m.material === own.regMat) { keep.push(m); return; }
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    const g = m.geometry;
    if (Array.isArray(m.material) && g.groups.length) {
      // One part per material group.
      for (const grp of g.groups) {
        const sub = g.clone();
        sub.clearGroups();
        if (g.index) sub.setIndex(Array.from(g.index.array.slice(grp.start, grp.start + grp.count)));
        else {
          for (const k of Object.keys(sub.attributes)) {
            const a = sub.getAttribute(k) as THREE.BufferAttribute;
            sub.setAttribute(k, new THREE.BufferAttribute((a.array as Float32Array).slice(grp.start * a.itemSize, (grp.start + grp.count) * a.itemSize), a.itemSize, a.normalized));
          }
        }
        parts.push({ geometry: sub, material: mats[grp.materialIndex ?? 0], matrix: m.matrixWorld });
      }
    } else parts.push({ geometry: g, material: mats[0], matrix: m.matrixWorld });
  });
  const channel = (mt: THREE.Material): Channel | null => {
    if (mt === own.paint) return { slot: 1, surf: 0, glow: 0, colour: 0xffffff };
    const sm = mt as THREE.MeshPhysicalMaterial;
    if (!sm.isMeshStandardMaterial) return null;
    const surf = mt === glass ? 1 : sm.metalness > 0.5 ? 2 : (sm.clearcoat ?? 0) > 0 ? 0 : sm.roughness > 0.6 ? 3 : 4;
    return { slot: 0, surf, glow: 0, colour: sm.color.clone() };
  };
  const far = new THREE.Group();
  far.name = 'plane-far';
  const geo = bakeChannels(parts, channel);
  if (geo) {
    const head = new THREE.MeshStandardMaterial(), tail = new THREE.MeshStandardMaterial();
    head.emissiveIntensity = tail.emissiveIntensity = 0;
    const mat = vehicleMaterial(livery.paint, 0x808080, 0x808080, head, tail, -1.25, 0.04);
    // Wing roots and the fin fillet are open shells: draw both sides like the full model's paint.
    mat.side = THREE.DoubleSide;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    far.add(mesh);
  }
  for (const m of keep) {
    const c = new THREE.Mesh(m.geometry, m.material);
    c.matrixAutoUpdate = false;
    c.matrix.copy(m.matrixWorld);
    far.add(c);
  }
  return far;
}
