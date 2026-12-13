import * as THREE from 'three';
import { autoDetail, busDetail, detailParts, erickDetail, hatchDetail, motorcycleDetail, scooterDetail, tractorDetail, truckDetail, type DetailParts } from '../ai/flowModels';
import type { CarShape, CarVisual } from './CarModel';
import { glbDetailParts } from './glbDetail';
import { worldUniforms } from '../world/CityBuilder';

/**
 * Drivable versions of the detailed street models: hatchback, auto-rickshaw, e-rickshaw, goods
 * truck, state bus, tractor-trolley, commuter motorcycle and scooter. Each model's wheels come out as
 * separate parts (they steer and spin on the physics wheels), its driver and passengers are a
 * separate mesh (shown while someone is at the wheel), and the physics shape (collision box,
 * axles, wheel radii) is derived from the model itself.
 */

export type DetailKind = 'hatch' | 'auto' | 'erick' | 'truck' | 'bus' | 'tractor' | 'bike' | 'scooter';

const BUILDERS: Record<DetailKind, () => THREE.BufferGeometry> = {
  hatch: hatchDetail, auto: autoDetail, erick: erickDetail, truck: truckDetail, bus: busDetail, tractor: tractorDetail,
  bike: () => motorcycleDetail(false), scooter: scooterDetail,
};

interface Prepared {
  parts: DetailParts;
  shape: CarShape;
  /** Model offset so the physics wheelbase centre sits at the body origin. */
  shiftZ: number;
  /** Which wheel part goes on which physics wheel (front-left, front-right, rear-left, rear-right); -1 for none. */
  pivots: number[];
  /** Wheels that only spin (extra axles, dual tyres). */
  extras: number[];
  refR: number;
}

const cache = new Map<DetailKind, Prepared>();

const SHIRTS = [0xe8e6df, 0xdedad0, 0x8fa9c4, 0x4a5d73, 0x2b2f36, 0x7a6f62, 0xb9b2a5, 0x5f6b4e, 0x8a4b3c, 0xc7b08a];
const SARIS = [0xa8403a, 0xb0577a, 0xc9a23f, 0x3f8a7a, 0x6e4c7d, 0xc8724a, 0x3f6a8e];
/** Real-world colour schemes: white/silver hatchbacks, green-and-yellow CNG autos, roadways blue buses... */
const PALETTES: Record<DetailKind, { paint: number[]; alt1: number[]; alt2: number[] }> = {
  hatch: { paint: [0xf4f6f6, 0xf4f6f6, 0xc0c4c8, 0x8a9096, 0xb03a2e, 0x1b2631, 0x2471a3, 0x6e2c00, 0xd0d3d4], alt1: SHIRTS, alt2: SHIRTS },
  auto: { paint: [0x1e8449, 0x239b56, 0x186a3b, 0x1c1c1c], alt1: [0xf4d03f, 0xf1c40f, 0xf4d03f], alt2: SHIRTS },
  erick: { paint: [0x2874a6, 0xf4f6f6, 0x1e8449, 0xb03a2e, 0xd4ac0d], alt1: SARIS, alt2: SHIRTS },
  truck: { paint: [0xe67e22, 0xf1c40f, 0xc0392b, 0x1f618d, 0x27ae60], alt1: [0x7e5109, 0x1e8449, 0x154360, 0x6e2c00], alt2: [0xf1c40f, 0xe74c3c, 0x2ecc71] },
  bus: { paint: [0x1f4e9e, 0x2471a3, 0xf4f6f6, 0xc0392b], alt1: [0xf4f6f6, 0xf1c40f, 0x1c1c1c], alt2: SHIRTS },
  tractor: { paint: [0x1f4e9e, 0xc0392b, 0x1e8449], alt1: [0x7e5109, 0xd4ac0d, 0x6e2c00], alt2: SHIRTS },
  // Two-wheelers: paint, the rider's shirt, and the helmet (scooter) or a spare shirt (motorcycle).
  bike: { paint: [0x1c1c1c, 0xb03a2e, 0x1f618d, 0x7b7d7d, 0x17202a, 0x922b21], alt1: SHIRTS, alt2: SHIRTS },
  scooter: { paint: [0x1c1c1c, 0xb03a2e, 0x1f618d, 0xf2f3f4, 0x7b7d7d, 0x0e6655], alt1: SHIRTS, alt2: [0x111111, 0x1a1a1a, 0x7b241c, 0x1f3a93, 0xf4f6f6] },
};

/** A believable paint job for a detailed kind: [paint, alt1, alt2]. */
export function detailColors(kind: DetailKind, r = Math.random): [number, number, number] {
  const p = PALETTES[kind];
  const pick = (a: number[]) => a[Math.floor(r() * a.length)];
  return [pick(p.paint), pick(p.alt1), pick(p.alt2)];
}

export const isDetailKind = (k: string): k is DetailKind => k in BUILDERS;

function prepare(kind: DetailKind): Prepared {
  const hit = cache.get(kind);
  if (hit) return hit;
  const glb = glbDetailParts(kind);
  // A Blender model without riders borrows the procedural model's riders.
  if (glb && !glb.people) glb.people = detailParts(BUILDERS[kind]).people;
  const parts = glb ?? detailParts(BUILDERS[kind]);
  const W = parts.wheels;
  if (W.length === 2) return prepareTwoWheeler(kind, parts);
  // Group wheels into axles by z.
  const axles: { z: number; r: number; idx: number[] }[] = [];
  W.forEach((w, i) => {
    const a = axles.find((ax) => Math.abs(ax.z - w.centre.z) < 0.12);
    if (a) { a.idx.push(i); a.r = Math.max(a.r, w.r); } else axles.push({ z: w.centre.z, r: w.r, idx: [i] });
  });
  axles.sort((a, b) => b.z - a.z);
  const front = axles[0];
  const rest = axles.slice(1);
  const maxR = Math.max(...rest.map((a) => a.r));
  const drive = rest.filter((a) => Math.abs(a.r - maxR) < 0.02);
  const rearZ = drive.reduce((s, a) => s + a.z, 0) / drive.length;
  const pivots = [-1, -1, -1, -1];
  const extras: number[] = [];
  // Front: the outermost wheel on each side (a single centred wheel goes on the left pivot).
  for (const i of front.idx) {
    const x = W[i].centre.x;
    const slot = x > 0.05 ? 0 : x < -0.05 ? 1 : 0;
    if (pivots[slot] < 0 || Math.abs(x) > Math.abs(W[pivots[slot]].centre.x)) {
      if (pivots[slot] >= 0) extras.push(pivots[slot]);
      pivots[slot] = i;
    } else extras.push(i);
  }
  if (drive.length === 1) {
    for (const i of drive[0].idx) {
      const x = W[i].centre.x;
      const slot = x >= 0 ? 2 : 3;
      if (pivots[slot] < 0 || Math.abs(x) > Math.abs(W[pivots[slot]].centre.x)) {
        if (pivots[slot] >= 0) extras.push(pivots[slot]);
        pivots[slot] = i;
      } else extras.push(i);
    }
  } else for (const a of drive) extras.push(...a.idx);
  for (const a of rest) if (!drive.includes(a)) extras.push(...a.idx);

  const shiftZ = (front.z + rearZ) / 2;
  const wheelZ = (front.z - rearZ) / 2;
  const frontX = Math.max(0.2, ...front.idx.map((i) => Math.abs(W[i].centre.x)));
  const rearX = Math.max(...drive.flatMap((a) => a.idx.map((i) => Math.abs(W[i].centre.x))));
  const rearW = 0.16 + maxR * 0.25;

  parts.body.computeBoundingBox();
  const bb = parts.body.boundingBox!;
  const refR = maxR;
  const top = bb.max.y;
  const hh = THREE.MathUtils.clamp((top * 0.88 - refR - 0.26) / 1.55, 0.3, (refR + 0.1) / 0.45);
  const shape: CarShape = {
    halfWidth: Math.max(0.45, (bb.max.x - bb.min.x) / 2 - 0.04),
    halfHeight: hh,
    halfLength: (bb.max.z - bb.min.z) / 2 - 0.05,
    boxZ: (bb.max.z + bb.min.z) / 2 - shiftZ,
    wheelRadius: refR,
    wheelWidth: rearW,
    cabin: 'hatch',
    detail: kind,
    wheelZ,
    wheelX: rearX,
    frontX,
    frontRadius: front.r,
  };
  const prep = { parts, shape, shiftZ, pivots, extras, refR };
  cache.set(kind, prep);
  return prep;
}

/**
 * A motorcycle or scooter: one wheel in front of the other on the centreline, and a slim body
 * box (the handlebars and mirrors stick out past it, as they do on the real thing).
 */
function prepareTwoWheeler(kind: DetailKind, parts: DetailParts): Prepared {
  const W = parts.wheels;
  const [fi, ri] = W[0].centre.z > W[1].centre.z ? [0, 1] : [1, 0];
  const front = W[fi], rear = W[ri];
  const shiftZ = (front.centre.z + rear.centre.z) / 2;
  parts.body.computeBoundingBox();
  const bb = parts.body.boundingBox!;
  const refR = rear.r;
  const shape: CarShape = {
    halfWidth: 0.24,
    // Box from just above the wheel hubs to the top of the tank and seat.
    halfHeight: refR > 0.29 ? 0.36 : 0.34,
    halfLength: (bb.max.z - bb.min.z) / 2 - 0.05,
    boxZ: (bb.max.z + bb.min.z) / 2 - shiftZ,
    wheelRadius: refR,
    wheelWidth: 0.1,
    cabin: 'hatch',
    detail: kind,
    twoWheeler: true,
    wheelZ: (front.centre.z - rear.centre.z) / 2,
    wheelX: 0,
    frontX: 0,
    frontRadius: front.r,
  };
  const prep = { parts, shape, shiftZ, pivots: [fi, ri], extras: [], refR };
  cache.set(kind, prep);
  return prep;
}

/** Physics shape for a detailed vehicle kind (built on first use). */
export function detailShape(kind: DetailKind): CarShape {
  return prepare(kind).shape;
}

/**
 * The one material every drivable vehicle is drawn with, from vertex channels: colour slot (fixed /
 * paint / alt1 / alt2), surface (paint, glass, chrome, matte, satin plastic) and lamp glow (head
 * lamps at the front, tail lamps at the back). A whole vehicle body is one draw call, and each
 * wheel another, whatever it is made of. Paint has a clear coat that dust and wear dull.
 * `ground`: the model-space height of the road under the wheels (dust collects low down).
 */
export function vehicleMaterial(paint: number, alt1: number, alt2: number, head: THREE.MeshStandardMaterial, tail: THREE.MeshStandardMaterial, ground = 0, wear = Math.random()) {
  const m = new THREE.MeshPhysicalMaterial({ color: paint, vertexColors: true, roughness: 0.4, metalness: 0.2, envMapIntensity: 1.0, clearcoat: 1, clearcoatRoughness: 0.07 });
  const uGround = { value: ground };
  const uAlt1 = { value: new THREE.Color(alt1) };
  const uAlt2 = { value: new THREE.Color(alt2) };
  const uHead = { get value() { return head.emissiveIntensity; } };
  const uTail = { get value() { return tail.emissiveIntensity; } };
  // How dusty, faded and worn this particular vehicle is.
  const uWear = { value: wear };
  m.customProgramCacheKey = () => 'vehicle-3';
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uAlt1, uAlt2, uHead, uTail, uWear, uGround, uNight: worldUniforms.uNight });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aSlot;\nattribute float aGlow;\nattribute float aSurf;\nuniform float uGround;\nvarying float vSlot;\nvarying float vGlow;\nvarying float vSurf;\nvarying vec3 vLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSlot = aSlot; vGlow = aGlow; vSurf = aSurf; vLocal = position - vec3(0.0, uGround, 0.0);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uAlt1;
        uniform vec3 uAlt2;
        uniform float uHead;
        uniform float uTail;
        uniform float uWear;
        uniform float uNight;
        varying float vSlot;
        varying float vGlow;
        varying float vSurf;
        varying vec3 vLocal;
        float dh(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
        float dnoise(vec3 p) {
          vec3 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(dh(i), dh(i + vec3(1, 0, 0)), f.x), mix(dh(i + vec3(0, 1, 0)), dh(i + vec3(1, 1, 0)), f.x), f.y),
                     mix(mix(dh(i + vec3(0, 0, 1)), dh(i + vec3(1, 0, 1)), f.x), mix(dh(i + vec3(0, 1, 1)), dh(i + vec3(1, 1, 1)), f.x), f.y), f.z);
        }
        float fDust = 0.0;`)
      // Colour slots, then sun-faded paint, grime and road dust over the lower body and wheels.
      .replace('#include <color_fragment>', `
        diffuseColor.rgb = vSlot < 0.5 ? vColor.rgb : vSlot < 1.5 ? diffuse : vSlot < 2.5 ? uAlt1 : uAlt2;
        if (vGlow < 0.01 && !(vSurf > 0.5 && vSurf < 1.5)) {
          float n1 = dnoise(vLocal * 5.0 + uWear * 31.0);
          float n2 = dnoise(vLocal * 19.0 + 7.0);
          float n3 = dnoise(vLocal * 60.0);
          float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          if (vSurf < 0.5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(lum) * 1.05 + 0.03, 0.1 + uWear * 0.2);
          diffuseColor.rgb *= 0.9 + 0.1 * n2 + 0.04 * n3;
          float low = 1.0 - smoothstep(0.12, 0.95 + uWear * 0.5, vLocal.y);
          fDust = clamp((0.2 + uWear * 0.7) * (low * 0.85 + 0.1) * (0.55 + 0.7 * n1), 0.0, 0.85);
          if (vSurf > 1.5 && vSurf < 2.5) fDust *= 0.6;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.6, 0.54, 0.45) * (0.85 + 0.25 * n2), fDust * 0.7);
        }`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        if (vSurf < 0.5) { roughnessFactor = 0.26 + uWear * 0.25; metalnessFactor = 0.3; }
        else if (vSurf < 1.5) { roughnessFactor = 0.04 + uWear * 0.06; metalnessFactor = 0.15; }
        else if (vSurf < 2.5) { roughnessFactor = 0.16; metalnessFactor = 1.0; }
        else if (vSurf < 3.5) { roughnessFactor = 0.88; metalnessFactor = 0.0; }
        else { roughnessFactor = 0.5; metalnessFactor = 0.0; }
        roughnessFactor = mix(roughnessFactor, 0.95, fDust);
        metalnessFactor *= 1.0 - fDust;`)
      // Clear coat on paint only, dulled by dust and age.
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoat = vSurf < 0.5 && vGlow < 0.01 ? (1.0 - fDust) * (1.0 - uWear * 0.55) : 0.0;
        #endif`)
      // Glass: a Fresnel sheen of the hazy sky so windows read as glass, not holes.
      .replace('#include <opaque_fragment>', `
        if (vSurf > 0.5 && vSurf < 1.5 && vGlow < 0.01) {
          vec3 V = normalize(vViewPosition);
          float fr = pow(1.0 - clamp(abs(dot(normal, V)), 0.0, 1.0), 3.0);
          vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          float skyward = clamp(dot(reflect(-V, normal), upV) * 0.5 + 0.6, 0.0, 1.0);
          outgoingLight += vec3(0.62, 0.66, 0.68) * (1.0 - uNight * 0.9) * (0.05 + 0.5 * fr) * skyward;
        }
        #include <opaque_fragment>`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += vColor.rgb * vGlow * (vLocal.z > 0.0 ? uHead : uTail) * 1.6;`);
  };
  return m;
}

/** Build a drivable vehicle's visual. `shape` must come from detailShape(). */
export function buildDetailCar(shape: CarShape, paint: number, alt1: number, alt2: number): CarVisual {
  const prep = prepare(shape.detail as DetailKind);
  const { parts } = prep;
  const headLights = new THREE.MeshStandardMaterial({ emissive: 0xfff1c8 });
  const brakeLights = new THREE.MeshStandardMaterial({ emissive: 0xff2a1a });
  const bodyMat = vehicleMaterial(paint, alt1, alt2, headLights, brakeLights);
  const root = new THREE.Group();
  const model = new THREE.Group();
  const restY = -shape.halfHeight * 0.55 - 0.26;
  model.position.set(0, restY - prep.refR, -prep.shiftZ);
  root.add(model);
  const body = new THREE.Mesh(parts.body, bodyMat);
  body.castShadow = true;
  body.receiveShadow = true;
  model.add(body);
  let people: THREE.Mesh | undefined;
  if (parts.people) {
    people = new THREE.Mesh(parts.people, bodyMat);
    people.castShadow = true;
    people.visible = false;
    model.add(people);
  }
  const wheelMesh = (i: number) => {
    const w = parts.wheels[i];
    const spin = new THREE.Group();
    spin.userData.k = prep.refR / w.r;
    const m = new THREE.Mesh(w.geo, bodyMat);
    m.castShadow = true;
    spin.add(m);
    return spin;
  };
  const wheels = prep.pivots.map((i, slot) => {
    const pivot = new THREE.Group();
    const spin = i >= 0 ? wheelMesh(i) : new THREE.Group();
    // A single centred front wheel rides on the left physics wheel: shift it back to the middle.
    // (A two-wheeler's wheels are on the centreline already: one pivot per physics wheel.)
    if (!shape.twoWheeler && i >= 0 && slot < 2 && Math.abs(parts.wheels[i].centre.x) < 0.05) spin.position.x = -(shape.frontX ?? 0);
    pivot.add(spin);
    root.add(pivot);
    return pivot as THREE.Object3D;
  });
  const extraWheels = prep.extras.map((i) => {
    const spin = wheelMesh(i);
    spin.position.copy(parts.wheels[i].centre);
    model.add(spin);
    return spin as THREE.Object3D;
  });
  return { root, wheels, brakeLights, headLights, bodyMat, spinWheels: true, wheelRadius: prep.refR, extraWheels, people };
}
