import * as THREE from 'three';
import { buildDetailCar, vehicleMaterial } from './DetailCar';
import { asPart, bakeChannels, type Channel } from './vehicleBake';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { buildGltfCar } from './GltfCar';

export interface CarVisual {
  root: THREE.Group;
  wheels: THREE.Object3D[];
  brakeLights: THREE.MeshStandardMaterial;
  headLights: THREE.MeshStandardMaterial;
  bodyMat: THREE.MeshStandardMaterial;
  sirens?: [THREE.MeshStandardMaterial, THREE.MeshStandardMaterial];
  /** Wheels are separate model parts: place them from physics, spin and steer them ourselves. */
  spinWheels?: boolean;
  wheelRadius?: number;
  /** Extra axles and dual tyres that only spin (their spin groups, rotated about X). */
  extraWheels?: THREE.Object3D[];
  /** Driver and passengers, shown while someone else is driving. */
  people?: THREE.Object3D;
  /** The driver's eye in root space (first-person view), when the model knows it. */
  eye?: THREE.Vector3;
  /** Steering wheel: turned about `axis` (root space, pointing at the driver) with the steering. */
  steeringWheel?: { obj: THREE.Object3D; axis: THREE.Vector3 };
}

export interface CarShape {
  halfWidth: number;
  halfHeight: number;
  halfLength: number;
  wheelRadius: number;
  wheelWidth: number;
  cabin: 'hatch' | 'sedan' | 'van' | 'coupe';
  /** Optional axle positions (default from the body size). */
  wheelZ?: number;
  wheelX?: number;
  /** Detailed street model this vehicle uses (see DetailCar). */
  detail?: 'hatch' | 'auto' | 'erick' | 'truck' | 'bus' | 'tractor' | 'bike' | 'scooter';
  /** A motorcycle or scooter: two wheels in line, balanced by leaning (see Car). */
  twoWheeler?: boolean;
  /** Collision box centre along the body (long vehicles whose axles are off-centre). */
  boxZ?: number;
  /** Front axle half-track and wheel radius when they differ from the rear. */
  frontX?: number;
  frontRadius?: number;
}

// Shared materials. Glass and chrome lean on the scene's environment map for reflections.
const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x0f1a22, roughness: 0.04, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.6 });
const glassMat2 = glassMat.clone();
glassMat2.side = THREE.DoubleSide;
const trimMat = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.62 });
const wellMat = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 1, side: THREE.DoubleSide });
const plasticMat = new THREE.MeshStandardMaterial({ color: 0x222326, roughness: 0.48 });
const chromeMat = new THREE.MeshStandardMaterial({ color: 0xd8dde2, roughness: 0.12, metalness: 1, envMapIntensity: 1.4 });
const tyreMat = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.92 });
const rimMat = new THREE.MeshStandardMaterial({ color: 0xa9aeb4, roughness: 0.22, metalness: 0.95, envMapIntensity: 1.3 });
const discMat = new THREE.MeshStandardMaterial({ color: 0x55585c, roughness: 0.4, metalness: 0.8 });
const plateMat = new THREE.MeshStandardMaterial({ color: 0xf1f1e8, roughness: 0.45 });
const lensMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.02, transparent: true, opacity: 0.3, clearcoat: 1, depthWrite: false });

interface Profile { zw: number; rf: number; rr: number; rb: number; roofH: number; tail: number; nose: number }

function profileFor(shape: CarShape): Profile {
  const { halfLength: hl, halfHeight: hh } = shape;
  switch (shape.cabin) {
    case 'van': return { zw: hl * 0.62, rf: hl * 0.4, rr: -hl * 0.97, rb: -hl * 0.99, roofH: hh * 1.55, tail: 0, nose: 0.04 };
    case 'coupe': return { zw: hl * 0.26, rf: -hl * 0.14, rr: -hl * 0.52, rb: -hl * 0.84, roofH: hh * 0.8, tail: 0.04, nose: 0.12 };
    case 'sedan': return { zw: hl * 0.36, rf: hl * 0.02, rr: -hl * 0.47, rb: -hl * 0.72, roofH: hh * 0.94, tail: 0.03, nose: 0.08 };
    default: return { zw: hl * 0.42, rf: hl * 0.06, rr: -hl * 0.75, rb: -hl * 0.93, roofH: hh * 1.0, tail: 0, nose: 0.06 };
  }
}

/** Extrude a side profile (points in (z, y)) across `width`, centred on x = 0. */
function extrudeProfile(pts: [number, number][], width: number, bevel: number, bevelSegments = 3) {
  const shape = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, width - bevel * 2), bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.85, bevelSegments, curveSegments: 8,
  });
  g.rotateY(-Math.PI / 2);
  g.computeBoundingBox();
  const bb = g.boundingBox!;
  g.translate(-(bb.min.x + bb.max.x) / 2, 0, 0);
  return g;
}

/** Smooth-shade a geometry (merge seams, recompute normals) so paint highlights flow. */
function smooth(g: THREE.BufferGeometry) {
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  const m = mergeVertices(g, 1e-4);
  m.computeVertexNormals();
  return m;
}

/** Counter-clockwise (in (z, y)) copy of a polygon. */
function ccw(pts: [number, number][]) {
  let area = 0;
  for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; area += a[0] * b[1] - b[0] * a[1]; }
  return area < 0 ? pts.slice().reverse() : pts;
}

const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Procedural car. Origin is the physics body centre; +Z is forward. The body is an extruded side
 * profile (with wheel arches) that is then shaped in plan view: rounded nose and tail corners,
 * gently bulging flanks and a glasshouse that leans inward (tumblehome). Clear-coated paint and
 * reflective glass pick up the sky's environment map.
 */
export function buildCarModel(shape: CarShape, color: number, police = false, livery?: string, alt?: [number, number]): CarVisual {
  if (shape.detail) return buildDetailCar(shape, color, alt?.[0] ?? 0xf1c40f, alt?.[1] ?? 0xdedad0);
  // Real models take the company livery and police kit too (on the anchors the model provides).
  const real = buildGltfCar(shape, color, police, livery);
  if (real) return real;
  const root = new THREE.Group();
  const { halfWidth: hw, halfHeight: hh, halfLength: hl } = shape;
  const bodyMat = new THREE.MeshPhysicalMaterial({ color, roughness: 0.34, metalness: 0.4, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 1.1 });
  const P = profileFor(shape);

  const y0 = -hh + 0.1; // sill
  const yb = -hh + hh * 1.12 + 0.05; // beltline
  const roofY = yb + P.roofH;
  const r = shape.wheelRadius;
  const wz = shape.wheelZ ?? hl - r - 0.22;
  const archR = r * 1.16, archY = y0 - 0.03;

  /** Shapes geometry in car space: plan-view rounding, flank bulge and tumblehome. */
  const deform = (g: THREE.BufferGeometry) => {
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i);
      const y = p.getY(i), z = p.getZ(i);
      const t = Math.abs(z) / hl;
      // Corners round off over the last ~30% of the length (more at the nose).
      const c = sstep(0.68, 1.04, t);
      x *= 1 - c * c * (z > 0 ? 0.16 + P.nose : 0.14);
      // Slight barrel to the flanks, peaking just under the beltline.
      if (y < yb) x *= 1 + 0.035 * Math.sin(Math.PI * Math.min(1, Math.max(0, (y - y0) / (yb - y0))));
      // Glasshouse leans in towards the roof.
      if (y > yb) x *= 1 - 0.2 * Math.min(1, (y - yb) / Math.max(0.1, roofY - yb));
      p.setX(i, x);
    }
    p.needsUpdate = true;
    return g;
  };

  // ---- Body shell with wheel arches -----------------------------------------------------------
  const lower: [number, number][] = [];
  const arch = (cz: number) => {
    for (let i = 0; i <= 12; i++) {
      const a = Math.PI - (i / 12) * Math.PI;
      lower.push([cz + Math.cos(a) * archR, archY + Math.sin(a) * archR]);
    }
  };
  lower.push([-hl, y0 + 0.1]);
  lower.push([-hl + 0.14, y0]);
  arch(-wz);
  arch(wz);
  lower.push([hl - 0.14, y0]);
  lower.push([hl + 0.02, y0 + 0.12]);
  lower.push([hl + 0.04, yb - 0.22]);
  lower.push([hl - 0.04, yb - 0.12]);
  lower.push([hl - 0.24, yb - 0.05]); // nose
  lower.push([P.zw + 0.05, yb + 0.02]); // hood rises to the windscreen
  lower.push([P.rb, yb + 0.02]);
  lower.push([-hl + 0.16, yb + P.tail]); // boot / tail
  lower.push([-hl + 0.02, yb - 0.08]);
  lower.push([-hl - 0.02, yb - 0.22]);
  root.add(new THREE.Mesh(smooth(deform(extrudeProfile(lower, hw * 2, 0.09, 4))), bodyMat));

  // Dark wheel-well liners so the arches read as openings (half cylinders across the car).
  for (const cz of [-wz, wz]) {
    const liner = new THREE.Mesh(new THREE.CylinderGeometry(archR * 0.97, archR * 0.97, hw * 1.8, 16, 1, true, -Math.PI / 2, Math.PI), wellMat);
    liner.rotation.z = Math.PI / 2;
    liner.position.set(0, archY, cz);
    root.add(liner);
  }

  // ---- Glasshouse: painted shell, glass panes ----------------------------------------------------
  const gw = hw * 1.8;
  const house: [number, number][] = [[P.zw, yb], [P.rf, roofY], [P.rr, roofY], [P.rb, yb]];
  root.add(new THREE.Mesh(smooth(deform(extrudeProfile(ccw(house), gw, 0.06, 3))), bodyMat));
  const lerp2 = (a: [number, number], b: [number, number], t: number): [number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const inset = 0.065;
  const midZ = (P.rf + P.rr) / 2 + (P.rf - P.rr) * 0.08;
  const lowY = yb + inset * 0.9, highY = roofY - inset;
  const tLow = (lowY - yb) / (roofY - yb), tHigh = (highY - yb) / (roofY - yb);
  const fa = lerp2([P.zw, yb], [P.rf, roofY], tLow), fb = lerp2([P.zw, yb], [P.rf, roofY], tHigh);
  const ra = lerp2([P.rb, yb], [P.rr, roofY], tLow), rb2 = lerp2([P.rb, yb], [P.rr, roofY], tHigh);
  const panes: [number, number][][] = [
    [[fa[0] - inset, lowY], [midZ + 0.07, lowY], [midZ + 0.07, highY], [fb[0] - inset * 0.6, highY]],
    [[midZ - 0.07, lowY], [ra[0] + inset, lowY], [rb2[0] + inset * 0.6, highY], [midZ - 0.07, highY]],
  ];
  for (const pane of panes) root.add(new THREE.Mesh(deform(extrudeProfile(ccw(pane), gw + 0.028, 0)), glassMat));
  // Windscreen and rear window: quads laid just proud of the shell's slopes, then deformed.
  const slope = (a: [number, number], b: [number, number], width: number) => {
    const g = new THREE.PlaneGeometry(width, 1, 6, 1);
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const dz = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dz, dy);
    let nz = -dy / len, ny = dz / len;
    if (nz * (a[0] + b[0]) < 0) { nz = -nz; ny = -ny; } // point away from the cabin centre
    if (ny < 0) { nz = -nz; ny = -ny; }
    for (let i = 0; i < p.count; i++) {
      const t = p.getY(i) + 0.5;
      p.setXYZ(i, p.getX(i), a[1] + dy * t + ny * 0.012, a[0] + dz * t + nz * 0.012);
    }
    g.computeVertexNormals();
    return deform(g);
  };
  root.add(new THREE.Mesh(slope(lerp2([P.zw, yb], [P.rf, roofY], 0.05), lerp2([P.zw, yb], [P.rf, roofY], 0.95), gw * 0.9), glassMat2));
  root.add(new THREE.Mesh(slope(lerp2([P.rb, yb], [P.rr, roofY], 0.1), lerp2([P.rb, yb], [P.rr, roofY], 0.9), gw * 0.86), glassMat2));

  // ---- Details: mirrors, door seams, handles, sills, bumpers, grille, lamps, plates ------------
  for (const sx of [-1, 1]) {
    const m = new THREE.Mesh(new RoundedBoxGeometry(0.1, 0.12, 0.17, 2, 0.03), bodyMat);
    m.position.set(sx * (gw / 2 + 0.06), yb + 0.13, P.zw - 0.12);
    root.add(m);
    const sill = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.1, (wz - archR) * 2 - 0.12), plasticMat);
    sill.position.set(sx * hw * 0.99, y0 + 0.05, 0);
    root.add(sill);
    const seams = shape.cabin === 'van' ? [P.zw - 0.05] : shape.cabin === 'coupe' ? [P.zw - 0.05, midZ - 0.25] : [P.zw - 0.05, midZ, P.rb + 0.12];
    for (const z of seams) {
      const s = new THREE.Mesh(new THREE.BoxGeometry(0.012, yb - y0 - 0.14, 0.012), trimMat);
      s.position.set(sx * hw * 1.025, (yb + y0) / 2 + 0.03, z);
      root.add(s);
    }
    for (const z of shape.cabin === 'van' ? [P.zw - 0.4] : [P.zw - 0.4, midZ - 0.35]) {
      const h = new THREE.Mesh(new RoundedBoxGeometry(0.03, 0.04, 0.17, 1, 0.012), chromeMat);
      h.position.set(sx * hw * 1.03, yb - 0.1, z);
      root.add(h);
    }
  }
  for (const [z, s] of [[hl + 0.03, 1], [-hl - 0.03, -1]] as const) {
    const b = new THREE.Mesh(new RoundedBoxGeometry(hw * 1.8, 0.17, 0.16, 2, 0.05), plasticMat);
    b.position.set(0, y0 + 0.1, z - s * 0.02);
    root.add(b);
  }
  const grille = new THREE.Mesh(new RoundedBoxGeometry(hw * 0.86, 0.15, 0.05, 2, 0.02), trimMat);
  grille.position.set(0, yb - 0.27, hl + 0.02);
  root.add(grille);

  const headLights = new THREE.MeshStandardMaterial({ color: 0xfff6e0, emissive: 0xfff1c8, emissiveIntensity: 0.2, roughness: 0.15, metalness: 0.3 });
  const brakeLights = new THREE.MeshStandardMaterial({ color: 0x6a0b0b, emissive: 0xff2a1a, emissiveIntensity: 0.3, roughness: 0.25 });
  const indicator = new THREE.MeshStandardMaterial({ color: 0xffa23a, emissive: 0xff8a00, emissiveIntensity: 0.15, roughness: 0.3 });
  for (const sx of [-1, 1]) {
    const hx = sx * (hw - 0.32);
    const h = new THREE.Mesh(new RoundedBoxGeometry(0.4, 0.13, 0.08, 2, 0.03), headLights);
    h.position.set(hx, yb - 0.17, hl - 0.03);
    h.rotation.y = -sx * 0.18;
    root.add(h);
    const lens = new THREE.Mesh(new RoundedBoxGeometry(0.42, 0.15, 0.05, 2, 0.03), lensMat);
    lens.position.set(hx, yb - 0.17, hl + 0.0);
    lens.rotation.y = -sx * 0.18;
    root.add(lens);
    const ind = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.03), indicator);
    ind.position.set(sx * (hw - 0.2), yb - 0.3, hl + 0.0);
    root.add(ind);
    const t = new THREE.Mesh(new RoundedBoxGeometry(0.34, 0.15, 0.07, 2, 0.025), brakeLights);
    t.position.set(sx * (hw - 0.26), yb - 0.11, -hl - 0.0);
    t.rotation.y = sx * 0.2;
    root.add(t);
    if (sx === -1) {
      const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.12, 10).rotateX(Math.PI / 2), chromeMat);
      ex.position.set(sx * (hw - 0.35), y0 + 0.02, -hl - 0.04);
      root.add(ex);
    }
  }
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.12, 0.015), plateMat);
  plate.position.set(0, y0 + 0.3, -hl - 0.03);
  root.add(plate);
  const plateF = plate.clone();
  plateF.position.set(0, y0 + 0.19, hl + 0.12);
  root.add(plateF);

  const cabZ = (P.rf + P.rr) / 2;
  const lowerY = (y0 + yb) / 2;

  let sirens: CarVisual['sirens'];
  if (police) {
    const red = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff1a1a, emissiveIntensity: 0 });
    const blue = new THREE.MeshStandardMaterial({ color: 0x000a55, emissive: 0x1a4dff, emissiveIntensity: 0 });
    const barY = roofY + 0.1;
    const base = new THREE.Mesh(new RoundedBoxGeometry(1.15, 0.06, 0.26, 2, 0.02), plasticMat);
    base.position.set(0, barY - 0.07, cabZ);
    const rm = new THREE.Mesh(new RoundedBoxGeometry(0.52, 0.12, 0.24, 2, 0.04), red);
    rm.position.set(0.29, barY, cabZ);
    const b = new THREE.Mesh(new RoundedBoxGeometry(0.52, 0.12, 0.24, 2, 0.04), blue);
    b.position.set(-0.29, barY, cabZ);
    root.add(base, rm, b);
    sirens = [red, blue];
    const white = new THREE.MeshStandardMaterial({ color: 0xf4f4f4, roughness: 0.35, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const sx of [-1, 1]) {
      const stripe = new THREE.Mesh(new THREE.PlaneGeometry(hl * 0.95, (yb - y0) * 0.42), white);
      stripe.position.set(sx * (hw * 1.035 + 0.006), lowerY + 0.04, -0.05);
      stripe.rotation.y = sx * Math.PI / 2;
      root.add(stripe);
    }
  }

  if (livery) {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 96;
    const g = c.getContext('2d')!;
    g.fillStyle = '#f2b544';
    g.font = 'bold 60px "Trebuchet MS", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(livery, 256, 52);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const m = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.35, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const sx of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(hl * 0.9, hl * 0.17), m);
      p.position.set(sx * (hw * 1.035 + 0.008), lowerY + 0.02, -0.08);
      p.rotation.y = sx * Math.PI / 2;
      root.add(p);
    }
  }

  // ---- Wheels: tyre with rounded sidewalls, alloy rim with spokes, brake disc ------------------
  // Axis along local Y; physics gives us a transform for that orientation.
  const wheels: THREE.Object3D[] = [];
  const ww = shape.wheelWidth;
  const tyreProfile = [
    [r * 0.66, ww / 2], [r * 0.9, ww / 2 + 0.004], [r * 0.97, ww / 2 - 0.02], [r, ww * 0.32],
    [r, -ww * 0.32], [r * 0.97, -ww / 2 + 0.02], [r * 0.9, -ww / 2 - 0.004], [r * 0.66, -ww / 2],
  ].map(([a, b]) => new THREE.Vector2(a, b));
  const tyreGeo = new THREE.LatheGeometry(tyreProfile, 28);
  const rimGeo = new THREE.CylinderGeometry(r * 0.66, r * 0.66, ww * 0.82, 24, 1, true);
  const faceGeo = new THREE.CylinderGeometry(r * 0.64, r * 0.64, ww * 0.6, 24);
  const discGeo = new THREE.CylinderGeometry(r * 0.5, r * 0.5, ww * 0.66, 20);
  const spokeGeo = new THREE.BoxGeometry(r * 0.13, ww * 0.84, r * 0.54).translate(0, 0, r * 0.3);
  const hubGeo = new THREE.CylinderGeometry(r * 0.14, r * 0.14, ww * 0.9, 12);
  for (let i = 0; i < 4; i++) {
    const w = new THREE.Group();
    w.add(new THREE.Mesh(tyreGeo, tyreMat));
    w.add(new THREE.Mesh(rimGeo, rimMat));
    w.add(new THREE.Mesh(faceGeo, trimMat));
    w.add(new THREE.Mesh(discGeo, discMat));
    for (let k = 0; k < 5; k++) {
      const s = new THREE.Mesh(spokeGeo, rimMat);
      s.rotation.y = (k / 5) * Math.PI * 2;
      w.add(s);
    }
    w.add(new THREE.Mesh(hubGeo, chromeMat));
    root.add(w);
    wheels.push(w);
  }

  // ---- One draw for the body, one per wheel ---------------------------------------------------
  // Every part's material becomes vertex channels (colour, surface, glow) of the shared vehicle
  // shader, so ~65 parts in a dozen materials draw as one mesh. Sirens, stripes and livery keep
  // their own materials (they flash or carry a texture); the clear lamp covers are left out (the
  // lamps themselves glow).
  const channels = new Map<THREE.Material, Channel>([
    [bodyMat, { slot: 1, surf: 0, glow: 0, colour: 0xffffff }],
    [glassMat, { slot: 0, surf: 1, glow: 0, colour: 0x0f1a22 }],
    [glassMat2, { slot: 0, surf: 1, glow: 0, colour: 0x0f1a22, both: true }],
    [trimMat, { slot: 0, surf: 3, glow: 0, colour: 0x17181a }],
    [wellMat, { slot: 0, surf: 3, glow: 0, colour: 0x0b0b0c, both: true }],
    [plasticMat, { slot: 0, surf: 4, glow: 0, colour: 0x222326 }],
    [chromeMat, { slot: 0, surf: 2, glow: 0, colour: 0xd8dde2 }],
    [plateMat, { slot: 0, surf: 4, glow: 0, colour: 0xf1f1e8 }],
    [headLights, { slot: 0, surf: 2, glow: 0.65, colour: 0xfff6e0 }],
    [brakeLights, { slot: 0, surf: 4, glow: 1, colour: 0xc81e14 }],
    [indicator, { slot: 0, surf: 4, glow: 0, colour: 0xffa23a }],
    [tyreMat, { slot: 0, surf: 3, glow: 0, colour: 0x141414 }],
    [rimMat, { slot: 0, surf: 2, glow: 0, colour: 0xa9aeb4 }],
    [discMat, { slot: 0, surf: 2, glow: 0, colour: 0x55585c }],
  ]);
  const ground = -hh * 0.55 - 0.26 - r;
  const paint = vehicleMaterial(color, 0x222326, 0x222326, headLights, brakeLights, ground);
  const parts = root.children.filter((o) => (o as THREE.Mesh).isMesh && (channels.has((o as THREE.Mesh).material as THREE.Material) || (o as THREE.Mesh).material === lensMat)) as THREE.Mesh[];
  const bodyGeo = bakeChannels(parts.map(asPart), channels)!;
  for (const m of parts) root.remove(m);
  const body = new THREE.Mesh(bodyGeo, paint);
  body.castShadow = true;
  body.receiveShadow = true;
  root.add(body);
  for (const o of root.children) if ((o as THREE.Mesh).isMesh) o.castShadow = o !== body ? (o as THREE.Mesh).material !== lensMat : true;
  // The four wheels are the same: bake one, share it.
  const wheelGeo = bakeChannels((wheels[0].children as THREE.Mesh[]).map(asPart), channels)!;
  for (const w of wheels) {
    w.clear();
    const m = new THREE.Mesh(wheelGeo, paint);
    m.castShadow = true;
    m.receiveShadow = true;
    w.add(m);
  }
  return { root, wheels, brakeLights, headLights, bodyMat: paint, sirens };
}


