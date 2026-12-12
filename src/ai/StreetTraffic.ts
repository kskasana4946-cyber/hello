import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng, smoothstep, wrapAngle } from '../core/math';
import { LAYER_MOVING, type Physics } from '../physics/Physics';
import { DRIVE_SIDE, roadsNear, terrainHeight, type RoadSegment } from '../world/CityLayout';
import type { StreetLifeHandles } from '../world/StreetLife';
import type { Vehicle } from '../vehicles/Vehicle';
import { CAR_SPECS, type CarKind } from '../vehicles/Car';
import { segmentsAt } from './Pedestrians';
import { vp, scooterDetail, motorcycleDetail, autoDetail, erickDetail, hatchDetail, busDetail, truckDetail, tractorDetail } from './flowModels';
import { uploadRange } from '../render/instanceUpload';

/**
 * The traffic you actually see on a Bhiwadi road: swarms of scooters and motorcycles (often with
 * a pillion), CNG autos and battery e-rickshaws full of passengers, hatchbacks, roadways buses,
 * painted goods trucks and tractor-trolleys, all sharing the road loosely.
 *
 * These are "flow" vehicles: they follow the road network on rails with simple car-following
 * (two-wheelers and autos weave past slower traffic), drawn as one instanced mesh per kind, so a
 * hundred or more cost a handful of draw calls. The ones near the player get kinematic Jolt
 * bodies, so the player's car (and Mara) collide with them for real; they brake for the player,
 * for people crossing and for the physics cars, and lean on the horn when blocked.
 */

type Kind = 'scooter' | 'pillion' | 'auto' | 'erick' | 'hatch' | 'bus' | 'truck' | 'tractor';

interface KindSpec {
  hw: number; // half width
  hl: number; // half length
  hh: number; // half height
  speed: number; // cruise on a main road, m/s
  lane: number; // 0 = road centre .. 1 = kerb
  weave: boolean;
  paints: number[];
  alt1: number[];
  alt2: number[];
  cap: number;
}

// What people on a Bhiwadi road actually wear: lots of white, grey, sky blue and checks, few brights.
const SHIRTS = [0xe8e6df, 0xdedad0, 0x8fa9c4, 0x4a5d73, 0x2b2f36, 0x7a6f62, 0xb9b2a5, 0x5f6b4e, 0x8a4b3c, 0xc7b08a, 0x6f7f8f, 0xf0eee8];
const SARIS = [0xa8403a, 0xb0577a, 0xc9a23f, 0x3f8a7a, 0x6e4c7d, 0xc8724a, 0x3f6a8e, 0x9a5a3c, 0xb7787f, 0x7d8a5a];

const KINDS: Record<Kind, KindSpec> = {
  scooter: { hw: 0.4, hl: 0.95, hh: 0.8, speed: 11.5, lane: 0.85, weave: true, paints: [0x1c1c1c, 0xb03a2e, 0x1f618d, 0xf2f3f4, 0x7b7d7d, 0x922b21, 0x2e4053, 0x0e6655], alt1: SHIRTS, alt2: [0x111111, 0x1a1a1a, 0x7b241c, 0x1f3a93, 0xf4f6f6], cap: 160 },
  pillion: { hw: 0.42, hl: 0.95, hh: 0.85, speed: 10.5, lane: 0.8, weave: true, paints: [0x1c1c1c, 0xb03a2e, 0x1f618d, 0x7b7d7d, 0x17202a], alt1: SHIRTS, alt2: SARIS, cap: 110 },
  auto: { hw: 0.72, hl: 1.4, hh: 0.95, speed: 9, lane: 0.7, weave: true, paints: [0x1e8449, 0x239b56, 0x1c1c1c, 0x186a3b], alt1: [0xf4d03f, 0xf1c40f, 0xf4d03f, 0x1c1c1c], alt2: SHIRTS, cap: 70 },
  erick: { hw: 0.55, hl: 1.35, hh: 0.95, speed: 6.5, lane: 0.9, weave: false, paints: [0x2874a6, 0xf4f6f6, 0x1e8449, 0xb03a2e, 0xd4ac0d], alt1: SARIS, alt2: SHIRTS, cap: 60 },
  hatch: { hw: 0.83, hl: 1.85, hh: 0.75, speed: 13, lane: 0.45, weave: false, paints: [0xf4f6f6, 0xc0c4c8, 0x7f8c8d, 0xb03a2e, 0x1b2631, 0x2471a3, 0xd0d3d4, 0x6e2c00, 0xf4f6f6], alt1: SHIRTS, alt2: SHIRTS, cap: 60 },
  bus: { hw: 1.25, hl: 5.6, hh: 1.6, speed: 10, lane: 0.45, weave: false, paints: [0x1f4e9e, 0x2471a3, 0xf4f6f6, 0xc0392b], alt1: [0xf4f6f6, 0xf1c40f, 0x1c1c1c], alt2: SHIRTS, cap: 16 },
  truck: { hw: 1.2, hl: 4.0, hh: 1.6, speed: 9, lane: 0.45, weave: false, paints: [0xe67e22, 0xf1c40f, 0xc0392b, 0x1f618d, 0x27ae60], alt1: [0x7e5109, 0x1e8449, 0x154360, 0x6e2c00], alt2: [0xf1c40f, 0xe74c3c, 0x2ecc71], cap: 26 },
  tractor: { hw: 1.0, hl: 3.5, hh: 1.3, speed: 6, lane: 0.8, weave: false, paints: [0x1f4e9e, 0xc0392b, 0x1e8449], alt1: [0x7e5109, 0xd4ac0d, 0x6e2c00], alt2: SHIRTS, cap: 16 },
};

/**
 * The drivable vehicle that takes a flow vehicle's place when it is hit (see knockOut): same
 * model, same paint, real mass. A pillion bike's two riders come off; so does a scooter's one.
 */
const FLOW_CAR: Record<Kind, { kind: CarKind; riders: number }> = {
  scooter: { kind: 'scooter', riders: 1 },
  pillion: { kind: 'bike', riders: 2 },
  auto: { kind: 'auto', riders: 0 },
  erick: { kind: 'erick', riders: 0 },
  hatch: { kind: 'hatch', riders: 0 },
  bus: { kind: 'bus', riders: 0 },
  truck: { kind: 'truck', riders: 0 },
  tractor: { kind: 'tractor', riders: 0 },
};

/** A flow vehicle taken off the road to be replaced by a physics one (see StreetTraffic.knockOut). */
export interface KnockedFlow {
  kind: CarKind;
  /** On the road, under the middle of the vehicle. */
  position: THREE.Vector3;
  yaw: number;
  /** Its velocity along the road. */
  velocity: THREE.Vector3;
  paint: number;
  alt: [number, number];
  /** People riding it who are thrown off (two-wheelers); a car's or rickshaw's stay inside. */
  riders: number;
}

/** Mix of vehicle kinds by road class (highway, main road, street). */
const MIX: Record<'hwy' | 'main' | 'street', [Kind, number][]> = {
  hwy: [['scooter', 26], ['pillion', 12], ['auto', 9], ['erick', 2], ['hatch', 20], ['bus', 8], ['truck', 18], ['tractor', 5]],
  main: [['scooter', 30], ['pillion', 16], ['auto', 16], ['erick', 10], ['hatch', 17], ['bus', 4], ['truck', 4], ['tractor', 3]],
  street: [['scooter', 36], ['pillion', 20], ['auto', 14], ['erick', 14], ['hatch', 11], ['tractor', 3], ['truck', 2]],
};

// ---------------------------------------------------------------------------------------------
// Models. Built facing +Z with the origin on the ground. Each vertex carries a colour slot:
// 0 fixed, 1 paint (instance colour), 2 alt1, 3 alt2 (instance attributes), and a glow amount
// for head and tail lamps at night.
// ---------------------------------------------------------------------------------------------

const SKIN = 0x8d5524;
const HAIR = 0x161210;

const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const cyl = (r0: number, r1: number, h: number, seg = 8) => new THREE.CylinderGeometry(r0, r1, h, seg);
const wheel = (r: number, w: number, x: number, y: number, z: number) => new THREE.CylinderGeometry(r, r, w, 12).rotateZ(Math.PI / 2).translate(x, y, z);

/** A seated person (rider, driver, passenger): shirt in `shirtSlot`, facing +Z. */
function seated(parts: THREE.BufferGeometry[], x: number, y: number, z: number, shirtSlot: number, opts: { helmet?: boolean; sari?: boolean; side?: boolean; arms?: 'bar' | 'lap' } = {}) {
  const yaw = opts.side ? Math.PI / 2 : 0;
  const tr = (g: THREE.BufferGeometry) => g.rotateY(yaw).translate(x, y, z);
  parts.push(vp(tr(new THREE.CapsuleGeometry(0.17, 0.36, 3, 8).scale(1, 1, 0.75).translate(0, 0.38, 0)), 0xffffff, shirtSlot)); // torso
  parts.push(vp(tr(new THREE.SphereGeometry(0.115, 8, 6).translate(0, 0.78, 0.02)), SKIN));
  if (opts.helmet) parts.push(vp(tr(new THREE.SphereGeometry(0.15, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.62).translate(0, 0.8, 0)), 0xffffff, 3));
  else parts.push(vp(tr(new THREE.SphereGeometry(0.12, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.5).translate(0, 0.8, -0.01)), opts.sari ? 0xffffff : HAIR, opts.sari ? shirtSlot : 0));
  // Thighs forward, shins down.
  const legC = opts.sari ? 0xffffff : 0x2c2c34, legS = opts.sari ? shirtSlot : 0;
  for (const sx of [-0.1, 0.1]) {
    parts.push(vp(tr(new THREE.CapsuleGeometry(0.075, 0.34, 3, 6).rotateX(Math.PI / 2).translate(sx, 0.12, 0.2)), legC, legS));
    parts.push(vp(tr(new THREE.CapsuleGeometry(0.065, 0.34, 3, 6).translate(sx, -0.12, 0.4)), legC, legS));
  }
  // Arms reaching forward to the bars, or resting.
  for (const sx of [-0.21, 0.21]) {
    if (opts.arms === 'bar') parts.push(vp(tr(new THREE.CapsuleGeometry(0.055, 0.42, 3, 6).rotateX(Math.PI / 2 - 0.5).translate(sx, 0.5, 0.22)), 0xffffff, shirtSlot));
    else parts.push(vp(tr(new THREE.CapsuleGeometry(0.055, 0.34, 3, 6).rotateX(0.5).translate(sx, 0.4, 0.08)), 0xffffff, shirtSlot));
  }
}

function lamps(parts: THREE.BufferGeometry[], hw: number, y: number, zf: number, zr: number, single = false) {
  if (single) parts.push(vp(box(0.16, 0.12, 0.05, 0, y, zf), 0xfff6d5, 0, 1));
  else for (const sx of [-1, 1]) parts.push(vp(box(0.2, 0.12, 0.05, sx * (hw - 0.18), y, zf), 0xfff6d5, 0, 1));
  for (const sx of single ? [0] : [-1, 1]) parts.push(vp(box(single ? 0.12 : 0.18, 0.1, 0.05, sx * (hw - 0.16), y, zr), 0xd01a1a, 0, 0.75));
}

function twoWheelerGeometry(pillion: boolean) {
  const p: THREE.BufferGeometry[] = [];
  for (const z of [-0.62, 0.62]) {
    p.push(vp(new THREE.TorusGeometry(0.27, 0.075, 6, 14).rotateY(Math.PI / 2).translate(0, 0.33, z), 0x141414));
    p.push(vp(cyl(0.12, 0.12, 0.07).rotateZ(Math.PI / 2).translate(0, 0.33, z), 0x9a9a9a));
  }
  p.push(vp(box(0.3, 0.34, 1.0, 0, 0.56, -0.1), 0xffffff, 1)); // body panels
  p.push(vp(box(0.3, 0.1, 0.75, 0, 0.78, -0.22), 0x1b1b1b)); // seat
  p.push(vp(box(0.2, 0.5, 0.14, 0, 0.66, 0.55).rotateX(-0.3), 0xffffff, 1)); // front apron
  p.push(vp(cyl(0.02, 0.02, 0.66).rotateZ(Math.PI / 2).translate(0, 1.0, 0.48), 0x222222)); // bars
  p.push(vp(cyl(0.04, 0.05, 0.5, 6).rotateX(Math.PI / 2).translate(0.17, 0.32, -0.55), 0x888888)); // exhaust
  p.push(vp(box(0.15, 0.12, 0.06, 0, 0.92, 0.64), 0xfff6d5, 0, 1));
  p.push(vp(box(0.14, 0.08, 0.05, 0, 0.72, -0.62), 0xd01a1a, 0, 0.75));
  seated(p, 0, 0.66, -0.12, 2, { helmet: true, arms: 'bar' });
  if (pillion) seated(p, 0, 0.7, -0.52, 3, { sari: true, side: true });
  return mergeGeometries(p)!;
}

function autoGeometry() {
  const p: THREE.BufferGeometry[] = [];
  p.push(vp(wheel(0.22, 0.12, 0, 0.22, 1.05), 0x141414));
  for (const sx of [-0.6, 0.6]) p.push(vp(wheel(0.22, 0.14, sx, 0.22, -0.75), 0x141414));
  p.push(vp(box(1.3, 0.42, 1.9, 0, 0.55, -0.25), 0xffffff, 1)); // lower tub
  p.push(vp(box(0.62, 0.5, 0.7, 0, 0.6, 0.95).rotateX(-0.08), 0xffffff, 1)); // nose
  p.push(vp(box(0.95, 0.04, 0.04, 0, 1.2, 1.0), 0x222222)); // windscreen frame
  p.push(vp(box(0.9, 0.5, 0.03, 0, 1.38, 0.98).rotateX(-0.15), 0x2c3e50)); // windscreen
  p.push(vp(new THREE.CylinderGeometry(0.68, 0.68, 2.05, 12, 1, false, -Math.PI / 2, Math.PI).rotateX(Math.PI / 2).rotateZ(0).scale(1, 0.55, 1).translate(0, 1.47, -0.1), 0xffffff, 2)); // canopy
  p.push(vp(box(1.34, 0.55, 0.05, 0, 1.15, -1.18), 0xffffff, 2)); // back
  for (const sx of [-0.62, 0.62]) p.push(vp(cyl(0.025, 0.025, 0.75).translate(sx, 1.05, 0.92), 0x333333));
  p.push(vp(box(1.0, 0.12, 0.6, 0, 0.82, -0.55), 0x3b2a20)); // rear bench
  seated(p, 0, 0.82, 0.45, 3, { arms: 'bar' });
  seated(p, -0.3, 0.9, -0.6, 2, { sari: true, arms: 'lap' });
  seated(p, 0.3, 0.9, -0.6, 3, { arms: 'lap' });
  p.push(vp(box(0.2, 0.12, 0.05, 0, 0.85, 1.3), 0xfff6d5, 0, 1));
  for (const sx of [-0.5, 0.5]) p.push(vp(box(0.14, 0.1, 0.05, sx, 0.65, -1.22), 0xd01a1a, 0, 0.75));
  return mergeGeometries(p)!;
}

function erickGeometry() {
  const p: THREE.BufferGeometry[] = [];
  p.push(vp(wheel(0.25, 0.1, 0, 0.25, 1.0), 0x141414));
  for (const sx of [-0.5, 0.5]) p.push(vp(wheel(0.25, 0.12, sx, 0.25, -0.75), 0x141414));
  p.push(vp(box(1.05, 0.14, 2.2, 0, 0.55, -0.2), 0x2b2b2b)); // chassis
  p.push(vp(box(1.05, 0.3, 2.2, 0, 0.78, -0.2), 0xffffff, 1)); // side panels
  p.push(vp(box(1.1, 0.06, 2.4, 0, 2.0, -0.15), 0xffffff, 1)); // roof
  for (const [sx, z] of [[-0.5, 0.95], [0.5, 0.95], [-0.5, -1.25], [0.5, -1.25]]) p.push(vp(cyl(0.025, 0.025, 1.1).translate(sx, 1.45, z), 0xbdc3c7));
  p.push(vp(box(0.9, 0.55, 0.03, 0, 1.55, 1.0).rotateX(-0.1), 0x34495e)); // screen
  // Back-to-back benches with passengers both ways.
  seated(p, 0, 0.95, 0.55, 3, { arms: 'bar' });
  seated(p, -0.28, 1.0, -0.15, 2, { sari: true, arms: 'lap' });
  seated(p, 0.28, 1.0, -0.15, 3, { arms: 'lap' });
  p.push(...[-0.28, 0.28].map((sx) => {
    const g: THREE.BufferGeometry[] = [];
    seated(g, sx, 1.0, -0.85, sx < 0 ? 3 : 2, { arms: 'lap', sari: sx > 0 });
    return mergeGeometries(g)!.rotateY(Math.PI).translate(sx * 2, 0, -1.7);
  }));
  p.push(vp(box(0.16, 0.12, 0.05, 0, 1.0, 1.15), 0xfff6d5, 0, 1));
  for (const sx of [-0.45, 0.45]) p.push(vp(box(0.12, 0.1, 0.05, sx, 0.75, -1.32), 0xd01a1a, 0, 0.75));
  return mergeGeometries(p)!;
}

function hatchGeometry() {
  const p: THREE.BufferGeometry[] = [];
  for (const sx of [-0.75, 0.75]) for (const z of [-1.2, 1.2]) p.push(vp(wheel(0.3, 0.2, sx, 0.3, z), 0x161616));
  p.push(vp(box(1.62, 0.62, 3.6, 0, 0.62, 0), 0xffffff, 1));
  p.push(vp(box(1.48, 0.5, 2.0, 0, 1.18, -0.25), 0xffffff, 1));
  p.push(vp(box(1.5, 0.4, 1.5, 0, 1.2, -0.2), 0x1d2731)); // glass band
  p.push(vp(box(1.3, 0.42, 0.06, 0, 1.16, 0.77).rotateX(-0.55), 0x1d2731));
  p.push(vp(box(1.66, 0.14, 0.1, 0, 0.42, 1.82), 0x2b2b2b));
  p.push(vp(box(1.66, 0.14, 0.1, 0, 0.42, -1.82), 0x2b2b2b));
  lamps(p, 0.81, 0.78, 1.81, -1.81);
  return mergeGeometries(p)!;
}

function busGeometry() {
  const p: THREE.BufferGeometry[] = [];
  for (const sx of [-1.05, 1.05]) for (const z of [-3.4, 3.6]) p.push(vp(wheel(0.5, 0.32, sx, 0.5, z), 0x161616));
  p.push(vp(box(2.5, 1.1, 11.2, 0, 1.15, 0), 0xffffff, 1)); // lower body
  p.push(vp(box(2.5, 1.0, 11.2, 0, 2.2, 0), 0xffffff, 1)); // window level
  p.push(vp(box(2.52, 0.82, 10.2, 0, 2.22, -0.3), 0x1f2a33)); // windows
  for (let z = -5; z <= 4.4; z += 1.2) p.push(vp(box(2.54, 0.82, 0.12, 0, 2.22, z), 0xffffff, 1)); // pillars
  p.push(vp(box(2.54, 0.22, 11.24, 0, 1.55, 0), 0xffffff, 2)); // stripe
  p.push(vp(box(2.4, 0.18, 11.0, 0, 2.8, 0), 0xffffff, 1)); // roof
  p.push(vp(box(2.2, 0.85, 0.06, 0, 2.15, 5.61), 0x1f2a33)); // windscreen
  p.push(vp(box(2.2, 0.32, 0.06, 0, 2.8, 5.6), 0x111111)); // destination board
  p.push(vp(box(1.4, 0.18, 0.07, 0, 2.8, 5.62), 0xffb03b, 0, 1)); // board text glow
  p.push(vp(box(2.0, 0.6, 0.06, 0, 2.16, -5.61), 0x1f2a33));
  // Passengers' heads in the windows.
  for (let z = -4.4; z <= 3.8; z += 1.25) for (const sx of [-0.85, 0.85]) if ((z * 7 + sx * 3) % 2 > -0.6) p.push(vp(new THREE.SphereGeometry(0.13, 6, 5).translate(sx, 2.3, z), HAIR));
  lamps(p, 1.25, 0.95, 5.61, -5.61);
  return mergeGeometries(p)!;
}

function truckGeometry() {
  const p: THREE.BufferGeometry[] = [];
  for (const sx of [-1.0, 1.0]) for (const z of [-2.6, -1.5, 2.6]) p.push(vp(wheel(0.5, 0.34, sx, 0.5, z), 0x161616));
  p.push(vp(box(2.1, 0.3, 8.0, 0, 0.85, 0), 0x2b2b2b)); // chassis
  // Cab: painted, with a decorated crown above the windscreen.
  p.push(vp(box(2.3, 1.55, 1.8, 0, 1.8, 3.05), 0xffffff, 1));
  p.push(vp(box(2.1, 0.75, 0.06, 0, 2.15, 3.96), 0x1f2a33));
  p.push(vp(box(2.35, 0.42, 0.25, 0, 2.85, 3.9), 0xffffff, 3)); // crown
  p.push(vp(box(2.3, 0.2, 0.1, 0, 1.2, 4.0), 0x9a9a9a)); // bumper
  // Wooden cargo body with a tarp-covered load.
  p.push(vp(box(2.4, 1.5, 5.6, 0, 1.75, -1.0), 0xffffff, 2));
  for (let z = -3.4; z <= 1.4; z += 0.8) p.push(vp(box(2.44, 1.5, 0.08, 0, 1.75, z), 0x5a3d22));
  p.push(vp(new THREE.CylinderGeometry(1.15, 1.15, 5.4, 10, 1, false, -Math.PI / 2, Math.PI).rotateX(Math.PI / 2).scale(1, 0.55, 1).translate(0, 2.5, -1.0), 0xffffff, 3));
  p.push(vp(box(2.3, 0.6, 0.06, 0, 1.4, -3.82), 0xffffff, 3)); // tailboard paint
  lamps(p, 1.15, 1.35, 3.97, -3.85);
  return mergeGeometries(p)!;
}

function tractorGeometry() {
  const p: THREE.BufferGeometry[] = [];
  // Tractor in front, trolley behind.
  for (const sx of [-0.7, 0.7]) p.push(vp(wheel(0.65, 0.4, sx, 0.65, 1.6), 0x161616));
  for (const sx of [-0.55, 0.55]) p.push(vp(wheel(0.33, 0.2, sx, 0.33, 3.05), 0x161616));
  p.push(vp(box(0.75, 0.6, 1.6, 0, 0.95, 2.6), 0xffffff, 1)); // bonnet
  p.push(vp(box(1.2, 0.18, 0.95, 0, 1.0, 1.6), 0xffffff, 1)); // mudguards
  p.push(vp(cyl(0.05, 0.05, 0.9).translate(0.25, 1.6, 2.9), 0x333333)); // exhaust
  seated(p, 0, 1.2, 1.55, 3, { arms: 'bar' });
  p.push(vp(box(0.16, 0.12, 0.05, 0, 1.0, 3.42), 0xfff6d5, 0, 1));
  for (const sx of [-0.9, 0.9]) p.push(vp(wheel(0.42, 0.26, sx, 0.42, -1.6), 0x161616));
  p.push(vp(box(2.0, 0.85, 3.0, 0, 1.15, -1.6), 0xffffff, 1)); // trolley
  p.push(vp(new THREE.SphereGeometry(1.0, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.95, 0.6, 1.45).translate(0, 1.55, -1.6), 0xffffff, 2)); // load (fodder, bricks, sand)
  p.push(vp(cyl(0.05, 0.05, 1.3).rotateX(Math.PI / 2).translate(0, 0.7, 0.3), 0x333333)); // drawbar
  for (const sx of [-0.85, 0.85]) p.push(vp(box(0.14, 0.1, 0.05, sx, 0.9, -3.12), 0xd01a1a, 0, 0.75));
  return mergeGeometries(p)!;
}

/** Detailed models for vehicles near the camera. */
const DETAIL: Record<Kind, () => THREE.BufferGeometry> = {
  scooter: scooterDetail,
  pillion: () => motorcycleDetail(true),
  auto: autoDetail,
  erick: erickDetail,
  hatch: hatchDetail,
  bus: busDetail,
  truck: truckDetail,
  tractor: tractorDetail,
};
/** Within this distance vehicles use the detailed model. */
const DETAIL_RADIUS = 75;

/** Simple block models for the distance. */
const GEOMETRY: Record<Kind, () => THREE.BufferGeometry> = {
  scooter: () => twoWheelerGeometry(false),
  pillion: () => twoWheelerGeometry(true),
  auto: autoGeometry,
  erick: erickGeometry,
  hatch: hatchGeometry,
  bus: busGeometry,
  truck: truckGeometry,
  tractor: tractorGeometry,
};

// ---------------------------------------------------------------------------------------------

interface Flow {
  kind: Kind;
  spec: KindSpec;
  seg: RoadSegment;
  fwd: boolean;
  s: number;
  /** Lateral offset from the centreline (on the driving side), current and wanted. */
  lat: number;
  latWant: number;
  baseLat: number;
  speed: number;
  cruise: number;
  pos: THREE.Vector3;
  yaw: number;
  dir: THREE.Vector3;
  paint: THREE.Color;
  alt1: THREE.Color;
  alt2: THREE.Color;
  body?: ReturnType<Physics['bi']['CreateBody']>;
  blocked: number;
  honk: number;
  dist: number;
  bob: number;
  /** QA: held exactly where it was put (off the road network), standing still. */
  pinned?: boolean;
}

const segLen = (r: RoadSegment) => Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
const BODY_RADIUS = 70;
const FAR = 300;

/** One instanced mesh per level of detail for a vehicle kind. */
class Lod {
  mesh: THREE.InstancedMesh;
  alt1: THREE.InstancedBufferAttribute;
  alt2: THREE.InstancedBufferAttribute;
  count = 0;

  constructor(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, cap: number, shadow: boolean) {
    this.alt1 = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.alt2 = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.alt1.setUsage(THREE.DynamicDrawUsage);
    this.alt2.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iAlt1', this.alt1);
    geo.setAttribute('iAlt2', this.alt2);
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    this.mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = shadow;
    this.mesh.receiveShadow = true;
    this.mesh.count = 0;
    parent.add(this.mesh);
  }

  push(m: THREE.Matrix4, f: Pick<Flow, 'paint' | 'alt1' | 'alt2'>) {
    if (this.count >= this.mesh.instanceMatrix.count) return false;
    const i = this.count++;
    this.mesh.setMatrixAt(i, m);
    this.mesh.setColorAt(i, f.paint);
    this.alt1.setXYZ(i, f.alt1.r, f.alt1.g, f.alt1.b);
    this.alt2.setXYZ(i, f.alt2.r, f.alt2.g, f.alt2.b);
    return true;
  }

  end() {
    this.mesh.count = this.count;
    this.mesh.visible = this.count > 0;
    uploadRange(0, this.count, this.mesh.instanceMatrix, this.mesh.instanceColor, this.alt1, this.alt2);
    this.count = 0;
  }
}

class KindMesh {
  near: Lod;
  far: Lod;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3(1, 1, 1);
  private e = new THREE.Euler();

  constructor(parent: THREE.Object3D, kind: Kind, mat: THREE.Material) {
    const cap = KINDS[kind].cap;
    this.near = new Lod(parent, DETAIL[kind](), mat, Math.min(cap, 60), true);
    // Far vehicles are small on screen: their shadows are not worth a pass.
    this.far = new Lod(parent, GEOMETRY[kind](), mat, cap, kind === 'bus' || kind === 'truck');
  }

  push(f: Flow, lean: number) {
    this.e.set(0, f.yaw, lean, 'YXZ');
    this.q.setFromEuler(this.e);
    this.m.compose(f.pos, this.q, this.s);
    if (f.dist < DETAIL_RADIUS && this.near.push(this.m, f)) return;
    this.far.push(this.m, f);
  }

  end() {
    this.near.end();
    this.far.end();
  }
}

/** A soft dark patch under a vehicle: the ambient occlusion where it meets the road. */
function contactTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.55, 'rgba(255,255,255,0.75)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

export interface FlowObstacle {
  position: THREE.Vector3;
}

export class StreetTraffic {
  /** Every flow vehicle, so the reflection probe can skip them in one go. */
  readonly root = new THREE.Group();
  readonly flows: Flow[] = [];
  /** Vehicles wanted around the player (before time of day); set from the traffic setting. */
  target = 70;
  hour = 12;
  /** Seconds since a nearby horn; read by the audio mix. */
  hornEvents: THREE.Vector3[] = [];
  private r = rng(4242);
  private meshes = {} as Record<Kind, KindMesh>;
  private contact: THREE.InstancedMesh;
  private cm = new THREE.Matrix4();
  private cq = new THREE.Quaternion();
  private bq = new THREE.Quaternion();
  private cs = new THREE.Vector3();
  private cp = new THREE.Vector3();
  private filled = false;
  private lastFocus = new THREE.Vector3(1e9, 0, 1e9);
  private tmp = new THREE.Vector3();
  private street: StreetLifeHandles | null = null;
  private grid = new Map<number, Flow[]>();

  constructor(private physics: Physics, scene: THREE.Scene, uNight: { value: number }) {
    // Physical material for a clear coat over the paint (as on the drivable cars): enamel on
    // autos, buses and trucks shines through the dust until wear dulls it.
    const mat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.09 });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uNight = uNight;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aSlot;\nattribute float aGlow;\nattribute float aSurf;\nattribute vec3 iAlt1;\nattribute vec3 iAlt2;\nvarying float vGlow;\nvarying float vSurf;\nvarying vec3 vLocal;\nvarying float vWear;')
        .replace('#include <color_vertex>', `
          vLocal = position;
          vWear = 0.5;
          #ifdef USE_INSTANCING_COLOR
            // A stable per-vehicle number from its livery: how dusty and faded this one is.
            vWear = fract(dot(instanceColor.rgb + iAlt1 * 0.37 + iAlt2 * 0.11, vec3(12.9898, 78.233, 37.719)) * 4.3758);
          #endif
          vColor = vec4(1.0);
          vColor.rgb = color.rgb;
          #ifdef USE_INSTANCING_COLOR
            if (aSlot > 0.5 && aSlot < 1.5) vColor.rgb = instanceColor.rgb;
          #endif
          if (aSlot > 1.5 && aSlot < 2.5) vColor.rgb = iAlt1;
          if (aSlot > 2.5) vColor.rgb = iAlt2;
          vGlow = aGlow;
          vSurf = aSurf;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform float uNight;
          varying float vGlow;
          varying float vSurf;
          varying vec3 vLocal;
          varying float vWear;
          float vh(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
          float vnoise(vec3 p) {
            vec3 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(mix(vh(i), vh(i + vec3(1, 0, 0)), f.x), mix(vh(i + vec3(0, 1, 0)), vh(i + vec3(1, 1, 0)), f.x), f.y),
                       mix(mix(vh(i + vec3(0, 0, 1)), vh(i + vec3(1, 0, 1)), f.x), mix(vh(i + vec3(0, 1, 1)), vh(i + vec3(1, 1, 1)), f.x), f.y), f.z);
          }
          float fDust = 0.0;`)
        // Wear: sun-faded paint, grime, and road dust thrown up over the lower body and wheels.
        .replace('#include <color_fragment>', `#include <color_fragment>
          if (vGlow < 0.01 && !(vSurf > 0.5 && vSurf < 1.5)) {
            float n1 = vnoise(vLocal * 5.0 + vWear * 31.0);
            float n2 = vnoise(vLocal * 19.0 + 7.0);
            float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
            if (vSurf < 0.5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(lum) * 1.05 + 0.03, 0.12 + vWear * 0.22);
            diffuseColor.rgb *= 0.9 + 0.12 * n2;
            float low = 1.0 - smoothstep(0.12, 0.95 + vWear * 0.5, vLocal.y);
            fDust = clamp((0.25 + vWear * 0.75) * (low * 0.85 + 0.12) * (0.55 + 0.7 * n1), 0.0, 0.85);
            if (vSurf > 1.5 && vSurf < 2.5) fDust *= 0.6;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.6, 0.54, 0.45) * (0.85 + 0.25 * n2), fDust * 0.7);
          }`)
        // Surfaces: paint (glossy), glass, chrome, and matte rubber / cloth / skin.
        .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
          if (vSurf < 0.5) { roughnessFactor = 0.34 + vWear * 0.25; metalnessFactor = 0.12; }
          else if (vSurf < 1.5) { roughnessFactor = 0.04 + vWear * 0.08; metalnessFactor = 0.1; }
          else if (vSurf < 2.5) { roughnessFactor = 0.18; metalnessFactor = 1.0; }
          else { roughnessFactor = 0.9; metalnessFactor = 0.0; }
          roughnessFactor = mix(roughnessFactor, 0.95, fDust);
          metalnessFactor *= 1.0 - fDust;`)
        .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
          material.clearcoat = vSurf < 0.5 && vGlow < 0.01 ? (1.0 - fDust) * (1.0 - vWear * 0.6) : (vSurf > 0.5 && vSurf < 1.5 ? 0.6 : 0.0);`)
        // Glass: a Fresnel sheen of the bright, hazy sky, so windows read as glass and not as holes.
        .replace('#include <opaque_fragment>', `
          if (vSurf > 0.5 && vSurf < 1.5 && vGlow < 0.01) {
            vec3 V = normalize(vViewPosition);
            float fr = pow(1.0 - clamp(abs(dot(normal, V)), 0.0, 1.0), 3.0);
            vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
            float skyward = clamp(dot(reflect(-V, normal), upV) * 0.5 + 0.6, 0.0, 1.0);
            outgoingLight += vec3(0.62, 0.66, 0.68) * (1.0 - uNight * 0.9) * (0.05 + 0.5 * fr) * skyward;
          }
          #include <opaque_fragment>`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vGlow * (0.05 + uNight * 2.2);');
    };
    mat.customProgramCacheKey = () => 'street-traffic-4';
    scene.add(this.root);
    for (const k of Object.keys(KINDS) as Kind[]) this.meshes[k] = new KindMesh(this.root, k, mat);
    const cmat = new THREE.MeshBasicMaterial({
      color: 0x000000, alphaMap: contactTexture(), transparent: true, opacity: 0.62, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
    });
    this.contact = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), cmat, 240);
    this.contact.frustumCulled = false;
    this.contact.renderOrder = 1;
    this.contact.count = 0;
    this.root.add(this.contact);
  }

  setStreet(s: StreetLifeHandles) { this.street = s; }

  /** QA: detailed models in a row at `at`, three-quarter view to the camera looking along `facing`. */
  showcase(at: THREE.Vector3, facing: THREE.Vector3, kinds: string[] = Object.keys(KINDS), seed = 1) {
    const r = rng(seed);
    const mat = this.meshes.auto.near.mesh.material as THREE.Material;
    const group = new THREE.Group();
    const across = new THREE.Vector3(facing.z, 0, -facing.x).normalize();
    const list = kinds.filter((k): k is Kind => k in KINDS);
    const total = list.reduce((a, k) => a + KINDS[k].hl * 2 + 0.8, 0);
    let off = -total / 2;
    const yaw = Math.atan2(across.x, across.z) + 0.45;
    for (const k of list) {
      const spec = KINDS[k];
      const lod = new Lod(group, DETAIL[k](), mat, 1, true);
      const pick = (a: number[]) => new THREE.Color(a[Math.floor(r() * a.length)]);
      off += spec.hl + 0.4;
      const pos = at.clone().addScaledVector(across, off);
      pos.y = terrainHeight(pos.x, pos.z);
      off += spec.hl + 0.4;
      lod.push(new THREE.Matrix4().compose(pos, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(1, 1, 1)), { paint: pick(spec.paints), alt1: pick(spec.alt1), alt2: pick(spec.alt2) });
      lod.end();
      const shade = new THREE.Mesh(this.contact.geometry, this.contact.material);
      shade.position.set(pos.x, pos.y + 0.03, pos.z);
      shade.rotation.y = yaw;
      shade.scale.set(spec.hw * 2.5, 1, spec.hl * 2.35);
      shade.renderOrder = 1;
      group.add(shade);
    }
    this.root.parent!.add(group);
    return group;
  }

  private dayFactor() {
    const h = this.hour;
    if (h < 5) return 0.12;
    if (h < 7.5) return 0.12 + (h - 5) * 0.3;
    if (h < 10.5) return 1.15; // morning rush
    if (h < 17) return 0.85;
    if (h < 21) return 1.2; // evening rush
    if (h < 23.5) return 1.2 - (h - 21) * 0.42;
    return 0.15;
  }

  private pickKind(seg: RoadSegment): Kind {
    const mix = MIX[seg.cls <= 1 ? 'hwy' : seg.cls <= 3 ? 'main' : 'street'];
    const night = this.hour < 6 || this.hour > 22;
    let total = 0;
    for (const [k, w] of mix) total += k === 'truck' && night ? w * 3 : w;
    let x = this.r() * total;
    for (const [k, w] of mix) {
      x -= k === 'truck' && night ? w * 3 : w;
      if (x <= 0) return k;
    }
    return 'scooter';
  }

  private laneFor(seg: RoadSegment, spec: KindSpec) {
    const hw = seg.width / 2;
    const max = Math.max(0.35, hw - spec.hw - 0.25);
    const min = Math.min(max, seg.width >= 6 ? Math.max(1.2, spec.hw + 0.3) : 0.4);
    return min + (max - min) * spec.lane;
  }

  /**
   * The lit ends of the vehicles nearest the eye, for their streaks on the wet road (see
   * uCarRefl): headlamps of those coming toward it, tail lamps of those going away.
   * Each slot is xyz and w = strength, negative for a red tail lamp.
   */
  vehicleLights(eye: THREE.Vector3, out: Float32Array, night: number) {
    const n = out.length / 4;
    const best: Flow[] = [];
    const bd: number[] = [];
    if (night > 0.02) {
      for (const f of this.flows) {
        const d = f.pos.distanceToSquared(eye);
        if (d > 75 * 75) continue;
        let k = best.length;
        if (k === n && d >= bd[k - 1]) continue;
        while (k > 0 && bd[k - 1] > d) k--;
        best.splice(k, 0, f);
        bd.splice(k, 0, d);
        if (best.length > n) { best.pop(); bd.pop(); }
      }
    }
    for (let k = 0; k < n; k++) {
      const f = best[k];
      if (!f) { out[k * 4 + 3] = 0; continue; }
      const ex = eye.x - f.pos.x, ez = eye.z - f.pos.z;
      const el = Math.hypot(ex, ez) || 1;
      const facing = (f.dir.x * ex + f.dir.z * ez) / el;
      const front = facing >= 0 ? 1 : -1;
      const reach = f.spec.hl * 0.92 * front;
      out[k * 4] = f.pos.x + f.dir.x * reach;
      out[k * 4 + 1] = f.pos.y + Math.min(0.85, f.spec.hh * 0.55);
      out[k * 4 + 2] = f.pos.z + f.dir.z * reach;
      // Lamps aim along the road: brightest seen head-on, nothing from the side.
      const aim = smoothstep(0.15, 0.85, Math.abs(facing));
      out[k * 4 + 3] = night * aim * (front > 0 ? 1.4 : -0.5) * smoothstep(75, 55, el);
    }
  }

  private segCache: { x: number; z: number; segs: RoadSegment[] } | null = null;

  private spawn(focus: THREE.Vector3, camFwd: THREE.Vector3 | null) {
    // Candidate roads, refreshed when the player has moved a fair way.
    if (!this.segCache || Math.hypot(this.segCache.x - focus.x, this.segCache.z - focus.z) > 25) {
      this.segCache = { x: focus.x, z: focus.z, segs: roadsNear(focus.x, focus.z, FAR - 30).filter((r) => r.cls <= 6 && segLen(r) > 8) };
    }
    const segs = this.segCache.segs;
    if (!segs.length) return;
    for (let attempt = 0; attempt < 8; attempt++) {
      const seg = segs[Math.floor(this.r() * segs.length)];
      // Bigger roads carry far more traffic.
      const w = seg.cls <= 1 ? 1 : seg.cls <= 3 ? 0.85 : seg.cls <= 5 ? 0.38 : 0.12;
      const busy = this.street ? this.street.busyness((seg.a.x + seg.b.x) / 2, (seg.a.z + seg.b.z) / 2) : 0.3;
      if (this.r() > w * (0.6 + busy * 0.6)) continue;
      const kind = this.pickKind(seg);
      const spec = KINDS[kind];
      const fwd = this.r() < 0.5;
      const s = this.r() * segLen(seg);
      const baseLat = this.laneFor(seg, spec) + (spec.weave ? (this.r() - 0.5) * 0.8 : 0);
      const f: Flow = {
        kind, spec, seg, fwd, s, lat: baseLat, latWant: baseLat, baseLat, speed: 0, cruise: 0,
        pos: new THREE.Vector3(), yaw: 0, dir: new THREE.Vector3(0, 0, 1),
        paint: new THREE.Color(spec.paints[Math.floor(this.r() * spec.paints.length)]),
        alt1: new THREE.Color(spec.alt1[Math.floor(this.r() * spec.alt1.length)]),
        alt2: new THREE.Color(spec.alt2[Math.floor(this.r() * spec.alt2.length)]),
        blocked: 0, honk: 2 + this.r() * 6, dist: 0, bob: this.r() * 10,
      };
      f.cruise = this.cruiseFor(f);
      f.speed = f.cruise * 0.8;
      this.place(f, f.pos);
      f.yaw = Math.atan2(f.dir.x, f.dir.z);
      const d = f.pos.distanceTo(focus);
      if (d > FAR - 20) continue;
      if (this.filled && camFwd && d < 140) {
        const dx = f.pos.x - focus.x, dz = f.pos.z - focus.z;
        if ((dx * camFwd.x + dz * camFwd.z) / Math.max(1, d) > -0.25) continue;
      }
      if (this.tooClose(f)) continue;
      this.flows.push(f);
      return;
    }
  }

  private cruiseFor(f: Flow) {
    const c = f.seg.cls;
    const roadK = c <= 1 ? 1.25 : c <= 3 ? 1 : c <= 5 ? 0.72 : 0.5;
    return f.spec.speed * roadK * (0.85 + this.r() * 0.3);
  }

  private tooClose(f: Flow) {
    for (const o of this.flows) {
      if (o.seg === f.seg && o.fwd === f.fwd && Math.abs(o.s - f.s) < f.spec.hl + o.spec.hl + 2) return true;
    }
    return false;
  }

  /** Point on the lane at the current arc length, and the travel direction. */
  private place(f: Flow, out: THREE.Vector3) {
    const r = f.seg;
    const a = f.fwd ? r.a : r.b, b = f.fwd ? r.b : r.a;
    const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz) || 1;
    const ux = dx / len, uz = dz / len;
    const t = Math.min(len, Math.max(0, f.s));
    // Left-hand traffic: DRIVE_SIDE flips the offset to the left of the travel direction.
    const off = DRIVE_SIDE * f.lat;
    out.set(a.x + ux * t - uz * off, 0, a.z + uz * t + ux * off);
    out.y = terrainHeight(out.x, out.z);
    f.dir.set(ux, 0, uz);
    return out;
  }

  private advance(f: Flow) {
    const end = f.fwd ? f.seg.b : f.seg.a;
    const options = segmentsAt(end).filter((r) => r !== f.seg && r.cls <= 6);
    if (!options.length) {
      // Dead end: turn round.
      f.fwd = !f.fwd;
      f.s = 0;
      return;
    }
    // Prefer carrying on along the same road, and bigger roads over lanes.
    const same = options.filter((r) => r.way === f.seg.way);
    let next: RoadSegment;
    if (same.length && this.r() < 0.75) next = same[0];
    else {
      const weighted = options.map((r) => ({ r, w: r.cls <= 3 ? 3 : r.cls <= 5 ? 1.2 : 0.4 }));
      let x = this.r() * weighted.reduce((a, o) => a + o.w, 0);
      next = weighted[0].r;
      for (const o of weighted) { x -= o.w; if (x <= 0) { next = o.r; break; } }
    }
    f.fwd = next.a.x === end.x && next.a.z === end.z;
    if (next.cls !== f.seg.cls || next.width !== f.seg.width) {
      f.seg = next;
      f.baseLat = this.laneFor(next, f.spec) + (f.spec.weave ? (this.r() - 0.5) * 0.8 : 0);
      f.cruise = this.cruiseFor(f);
    } else f.seg = next;
    f.s = 0;
  }

  private cellKey(x: number, z: number) {
    return (Math.floor(x / 20) + 512) * 4096 + (Math.floor(z / 20) + 512);
  }

  private addBody(f: Flow) {
    const ph = this.physics;
    const J = ph.J;
    const s = f.spec;
    // (Scratch vectors: Jolt copies them. The body keeps the shape; the settings go.)
    const shape = new J.BoxShape(ph.vec(s.hw, s.hh, s.hl), 0.05);
    const bcs = new J.BodyCreationSettings(shape, ph.rvec(f.pos.x, f.pos.y + s.hh, f.pos.z), ph.quatY(f.yaw), J.EMotionType_Kinematic, LAYER_MOVING);
    bcs.mFriction = 0.6;
    f.body = ph.bi.CreateBody(bcs);
    ph.bi.AddBody(f.body.GetID(), J.EActivation_Activate);
    J.destroy(bcs);
    // A kinematic body has no mass to the solver; the crash code uses the real one. It is swapped
    // for a physics vehicle when something hits it (or a heavier vehicle pushes into it).
    ph.tagVehicle(f.body, { mass: CAR_SPECS[FLOW_CAR[f.kind].kind].mass, convertible: true, owner: f });
  }

  /** Nothing solid (a road vehicle or the player) overlaps where this flow's box would go. */
  private clearOf(f: Flow, cars: Vehicle[], player: { position: THREE.Vector3 } | null) {
    const r = f.spec.hl + 1.5;
    if (player && Math.hypot(player.position.x - f.pos.x, player.position.z - f.pos.z) < r + 1) return false;
    for (const c of cars) {
      const reach = r + c.spec.shape.halfLength + 0.5;
      const dx = c.position.x - f.pos.x, dz = c.position.z - f.pos.z;
      if (dx * dx + dz * dz < reach * reach) return false;
    }
    return true;
  }

  private removeBody(f: Flow) {
    if (!f.body) return;
    this.physics.untagVehicle(f.body);
    this.physics.bi.RemoveBody(f.body.GetID());
    this.physics.bi.DestroyBody(f.body.GetID());
    f.body = undefined;
  }

  private remove(f: Flow) {
    this.removeBody(f);
    const i = this.flows.indexOf(f);
    if (i >= 0) this.flows.splice(i, 1);
  }

  /**
   * Take a flow vehicle off the road because something hit it (`owner` is what its body was tagged
   * with): the crash code puts a physics vehicle in its place. Null if it is already gone.
   */
  knockOut(owner: unknown): KnockedFlow | null {
    const f = owner as Flow;
    const i = this.flows.indexOf(f);
    if (i < 0) return null;
    const map = FLOW_CAR[f.kind];
    const out: KnockedFlow = {
      kind: map.kind,
      position: f.pos.clone(),
      yaw: f.yaw,
      velocity: f.dir.clone().setY(0).normalize().multiplyScalar(f.speed),
      paint: f.paint.getHex(),
      alt: [f.alt1.getHex(), f.alt2.getHex()],
      riders: map.riders,
    };
    this.remove(f);
    return out;
  }

  /** Everything the flow vehicles should not drive into. */
  update(dt: number, focus: THREE.Vector3, camFwd: THREE.Vector3 | null, cars: Vehicle[], others: FlowObstacle[], player: { position: THREE.Vector3 } | null) {
    dt = Math.min(dt, 0.1);
    this.hornEvents.length = 0;
    const want = Math.round(this.target * this.dayFactor());
    if (this.lastFocus.distanceToSquared(focus) > 60 * 60) {
      this.filled = false;
      for (const f of [...this.flows]) if (f.pos.distanceTo(focus) > FAR) this.remove(f);
    }
    this.lastFocus.copy(focus);
    const spawns = !this.filled ? want * 2 : this.flows.length < want * 0.6 ? 6 : 2;
    for (let i = 0; i < spawns && this.flows.length < want; i++) this.spawn(focus, camFwd);
    this.filled = true;

    // Spatial grid of flows for car-following.
    this.grid.clear();
    for (const f of this.flows) {
      const k = this.cellKey(f.pos.x, f.pos.z);
      let l = this.grid.get(k);
      if (!l) this.grid.set(k, (l = []));
      l.push(f);
    }

    const playerPos = player?.position;
    for (const f of [...this.flows]) {
      f.dist = f.pos.distanceTo(focus);
      if (f.pinned) {
        if (!f.body) this.addBody(f);
        continue;
      }
      if (f.dist > FAR + 20 || (this.flows.length > want * 1.2 && f.dist > 160 && this.r() < 0.01)) { this.remove(f); continue; }

      // Car-following: the nearest thing in our path decides our speed.
      const look = 5 + f.speed * 1.7 + f.spec.hl;
      let gap = Infinity;
      let gapLeftLane = Infinity;
      const fx = f.dir.x, fz = f.dir.z;
      const consider = (px: number, pz: number, hw: number, hl: number, ofx: number, ofz: number, oncomingStops: boolean) => {
        const rx = px - f.pos.x, rz = pz - f.pos.z;
        const ahead = rx * fx + rz * fz;
        if (ahead < 0.3 || ahead > look + hl) return;
        const lat = rx * -fz * DRIVE_SIDE + rz * fx * DRIVE_SIDE; // + towards the kerb side
        const head = ofx * fx + ofz * fz;
        if (head < -0.3 && !oncomingStops) return;
        const g = ahead - f.spec.hl - hl;
        if (Math.abs(lat) < f.spec.hw + hw + 0.3) gap = Math.min(gap, g);
        // Is the line one weave-width further out (toward the centre) clear?
        const latOut = lat + 1.5;
        if (Math.abs(latOut) < f.spec.hw + hw + 0.3) gapLeftLane = Math.min(gapLeftLane, g);
      };
      const cx = Math.floor(f.pos.x / 20), cz = Math.floor(f.pos.z / 20);
      for (let gx = cx - 1; gx <= cx + 1; gx++) {
        for (let gz = cz - 1; gz <= cz + 1; gz++) {
          for (const o of this.grid.get((gx + 512) * 4096 + (gz + 512)) ?? []) {
            if (o === f) continue;
            consider(o.pos.x, o.pos.z, o.spec.hw, o.spec.hl, o.dir.x, o.dir.z, false);
          }
        }
      }
      if (f.dist < 120) {
        for (const c of cars) {
          if (c.position.distanceToSquared(f.pos) > 40 * 40) continue;
          consider(c.position.x, c.position.z, c.spec.shape.halfWidth, c.spec.shape.halfLength, c.forward.x, c.forward.z, true);
        }
        for (const o of others) {
          if (o.position.distanceToSquared(f.pos) > 30 * 30) continue;
          consider(o.position.x, o.position.z, 0.35, 0.35, 0, 0, true);
        }
        if (playerPos && playerPos.distanceToSquared(f.pos) < 30 * 30) consider(playerPos.x, playerPos.z, 0.4, 0.4, 0, 0, true);
      }

      let target = f.cruise;
      if (gap < Infinity) target = Math.min(target, Math.max(0, (gap - 1.0) * 1.4));
      // Weave: two-wheelers and autos slip past slower traffic on the outside.
      if (f.spec.weave) {
        if (gap < look * 0.7 && gapLeftLane > gap + 4 && f.speed < f.cruise * 0.9) f.latWant = Math.max(0.3, f.baseLat - 1.5);
        else if (gap > look * 0.9) f.latWant = f.baseLat;
      } else f.latWant = f.baseLat;
      f.lat += (f.latWant - f.lat) * Math.min(1, dt * 1.2);

      const accel = target > f.speed ? 2.2 : 7;
      f.speed += Math.sign(target - f.speed) * Math.min(Math.abs(target - f.speed), accel * dt);
      if (f.speed < 0.5 && target < 0.5) f.blocked += dt; else f.blocked = 0;
      // Blocked for a while: honk (and nudge on, the Indian way, once the way clears).
      f.honk -= dt;
      if (f.blocked > 1.2 && f.honk < 0 && f.dist < 90) {
        f.honk = 1.5 + this.r() * 4;
        this.hornEvents.push(f.pos);
      } else if (f.honk < -6 && f.dist < 70 && this.r() < dt * 0.05) {
        f.honk = 3 + this.r() * 8;
        this.hornEvents.push(f.pos);
      }
      // Stuck behind something that never moves (a parked car, a wreck): give up and turn back.
      // (Its collision box goes for now: a kinematic box swinging round 180 degrees in one step
      // would bat anything beside it into the air. It comes back once clear, below.)
      if (f.blocked > 25) { f.fwd = !f.fwd; f.s = segLen(f.seg) - f.s; f.blocked = 0; this.removeBody(f); }

      f.s += f.speed * dt;
      if (f.s >= segLen(f.seg)) { f.s -= segLen(f.seg); this.advance(f); }
      this.place(f, this.tmp);
      // Smooth the corner (the lane point jumps when switching segment).
      const k = Math.min(1, dt * 7);
      f.pos.x += (this.tmp.x - f.pos.x) * k;
      f.pos.z += (this.tmp.z - f.pos.z) * k;
      f.pos.y = terrainHeight(f.pos.x, f.pos.z);
      const wantYaw = Math.atan2(this.tmp.x - f.pos.x + f.dir.x * 2, this.tmp.z - f.pos.z + f.dir.z * 2);
      f.yaw += wrapAngle(wantYaw - f.yaw) * Math.min(1, dt * 5);

      // Physics presence near the player.
      // A kinematic body can't be pushed: one created inside a car or the player would shove them
      // out with unlimited force (the "thrown into the air" bug), so only add it where it's clear.
      if (f.dist < BODY_RADIUS && !f.body && this.clearOf(f, cars, player)) this.addBody(f);
      else if (f.dist > BODY_RADIUS + 10 && f.body) this.removeBody(f);
      if (f.body) {
        const J = this.physics.J;
        const q = this.bq.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, f.yaw);
        this.physics.bi.MoveKinematic(f.body.GetID(), this.physics.rvec(f.pos.x, f.pos.y + f.spec.hh + 0.05, f.pos.z), this.physics.quat(q), Math.max(dt, 1 / 60));
        void J;
      }
    }

    // Draw.
    let nc = 0;
    for (const f of this.flows) {
      if (f.dist > FAR) continue;
      const two = f.kind === 'scooter' || f.kind === 'pillion';
      const lean = two ? (f.lat - f.latWant) * 0.12 : 0;
      this.meshes[f.kind].push(f, lean);
      if (f.dist < 160 && nc < this.contact.instanceMatrix.count) {
        this.cq.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, f.yaw);
        this.cs.set(f.spec.hw * (two ? 2.6 : 2.5), 1, f.spec.hl * 2.35);
        this.cp.set(f.pos.x, f.pos.y + 0.03, f.pos.z);
        this.contact.setMatrixAt(nc++, this.cm.compose(this.cp, this.cq, this.cs));
      }
    }
    for (const m of Object.values(this.meshes)) m.end();
    this.contact.count = nc;
    this.contact.visible = nc > 0;
    uploadRange(0, nc, this.contact.instanceMatrix);
  }

  /** Every flow vehicle off the road at once (QA, empty-streets tests). */
  clear() {
    for (const f of [...this.flows]) this.remove(f);
  }

  /**
   * QA: a street-traffic vehicle standing exactly at (x, z) facing `yaw`, kinematic like any other
   * near the player, held there (it never drives off). Returns how many flows there now are.
   */
  debugPin(kind: Kind, x: number, z: number, yaw: number) {
    const spec = KINDS[kind];
    const seg = roadsNear(x, z, 400)[0];
    if (!seg) return this.flows.length;
    const f: Flow = {
      kind, spec, seg, fwd: true, s: 0, lat: 0, latWant: 0, baseLat: 0, speed: 0, cruise: 0,
      pos: new THREE.Vector3(x, terrainHeight(x, z), z), yaw, dir: new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)),
      paint: new THREE.Color(spec.paints[0]), alt1: new THREE.Color(spec.alt1[0]), alt2: new THREE.Color(spec.alt2[0]),
      blocked: 0, honk: 1e9, dist: 0, bob: 0, pinned: true,
    };
    this.flows.push(f);
    this.addBody(f);
    return this.flows.length;
  }

  /** Flow vehicles near a point, as obstacles for the AI drivers and the crowd. */
  obstaclesNear(at: THREE.Vector3, radius: number) {
    return this.flows.filter((f) => f.dist < radius + 20 && f.pos.distanceToSquared(at) < radius * radius).map((f) => ({ position: f.pos, dir: f.dir }));
  }

  get count() { return this.flows.length; }
}
