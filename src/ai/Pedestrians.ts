import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng, wrapAngle } from '../core/math';
import { LAYER_DEBRIS, type Physics } from '../physics/Physics';
import { Humanoid } from '../player/Humanoid';
import { CROWD, crowdReady, crowdSettled, type BodyKind } from '../player/HumanAssets';
import { stolesOf } from '../player/Cloth';
import { randomPersona, type Persona } from '../player/Persona';
import { ROADS, onRoad, roadsNear, terrainHeight, type RoadSegment, type Vec2 } from '../world/CityLayout';
import type { StreetLifeHandles, StreetSpot } from '../world/StreetLife';
import type { Vehicle } from '../vehicles/Vehicle';
import { uploadRange } from '../render/instanceUpload';

/** How close a walker comes to the player before stepping around them (m). */
const PERSONAL_SPACE = 0.95;

/**
 * The crowd. Hundreds of simulated people walk the footpaths (now and then crossing the road,
 * stopping at shop fronts), mind shops and handcarts, and stand at counters. Busy market streets
 * and evenings get more of them; late nights get few.
 *
 * Two levels of detail share one simulation:
 *  - near: the closest ~30 people are full rigged, animated humans taken from a small pool and
 *    re-dressed in that person's clothes; only these can be knocked down (a Jolt body tumble);
 *  - far: everyone else is a low-poly figure in one instanced draw per body type, its walk cycle
 *    swung in the vertex shader, in the same clothes, so handing over between the two is seamless.
 */

type Body = 'man' | 'woman';

interface Ped {
  body: Body;
  /** The rigged look used up close (a crowd look once they have loaded, else the plain bodies). */
  kind: BodyKind;
  /** Stole style worn over it, if any. */
  stole: number | null;
  top: number;
  bottom: number;
  skin: number;
  hair: number;
  hat?: number;
  /** Face, skin tone, build, hair or headwear, facial hair. */
  persona: Persona;
  height: number;
  phase: number;
  mode: 'walk' | 'stand';
  // Walking along a footpath.
  seg: RoadSegment;
  fwd: boolean;
  s: number;
  side: number;
  speed: number;
  /** Crossing to the other side of the road: progress 0..1 (0 = not crossing). */
  cross: number;
  /** Standing still for a while (looking at a shop) before walking on. */
  pause: number;
  // Standing at a spot.
  spot?: number;
  yaw: number;
  flee: number;
  state: 'walk' | 'ragdoll';
  body3?: ReturnType<Physics['bi']['CreateBody']>;
  ragdollTime: number;
  position: THREE.Vector3;
  full: Humanoid | null;
  dist: number;
}

const endKey = (v: Vec2) => `${v.x},${v.z}`;
let adjacency: Map<string, RoadSegment[]> | null = null;
export function segmentsAt(v: Vec2) {
  if (!adjacency) {
    adjacency = new Map();
    for (const r of ROADS) {
      if (r.cls >= 7) continue;
      for (const e of [r.a, r.b]) {
        const k = endKey(e);
        let l = adjacency.get(k);
        if (!l) adjacency.set(k, (l = []));
        l.push(r);
      }
    }
  }
  return adjacency.get(endKey(v)) ?? [];
}

/** Walking line offset from the centreline: on the footpath for bigger roads, at the edge otherwise. */
const walkOffset = (r: RoadSegment) => r.width / 2 + (r.cls <= 4 ? 1.9 : 0.55);
const segLen = (r: RoadSegment) => Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);

/**
 * Which sides of a segment have a footpath line that is not on another road: on a divided road
 * the inner side is the median (or the other carriageway), where nobody walks along.
 * Bit 1 = side +1 usable, bit 2 = side -1 usable.
 */
const sideCache = new Map<RoadSegment, number>();
function usableSides(r: RoadSegment) {
  let v = sideCache.get(r);
  if (v !== undefined) return v;
  v = 0;
  const dx = r.b.x - r.a.x, dz = r.b.z - r.a.z, len = Math.hypot(dx, dz) || 1;
  const ux = dx / len, uz = dz / len, w = walkOffset(r);
  for (const [bit, side] of [[1, 1], [2, -1]] as const) {
    let bad = 0;
    for (const t of [0.25, 0.5, 0.75]) {
      const x = r.a.x + dx * t - uz * w * side, z = r.a.z + dz * t + ux * w * side;
      if (onRoad(x, z, 0.3)) bad++;
    }
    if (bad < 2) v |= bit;
  }
  if (!v) v = 3;
  sideCache.set(r, v);
  return v;
}

/** Keep a walker off the median: flip to the usable side of the segment. */
function fixSide(p: { seg: RoadSegment; fwd: boolean; side: number }) {
  const v = usableSides(p.seg);
  // walkPoint's offset sign flips with the travel direction.
  const geomSide = p.side * (p.fwd ? 1 : -1);
  if ((geomSide > 0 && !(v & 1)) || (geomSide < 0 && !(v & 2))) p.side = -p.side;
}

function walkPoint(p: Ped, s: number, out: THREE.Vector3) {
  const r = p.seg;
  const a = p.fwd ? r.a : r.b, b = p.fwd ? r.b : r.a;
  const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz) || 1;
  const ux = dx / len, uz = dz / len;
  const t = Math.min(len, Math.max(0, s));
  const w = walkOffset(r);
  // While crossing, slide from the far footpath to this one (smoothstep for a natural start/stop).
  const k = p.cross > 0 ? p.cross * p.cross * (3 - 2 * p.cross) : 1;
  const off = w * p.side * (2 * k - 1);
  out.set(a.x + ux * t - uz * off, 0, a.z + uz * t + ux * off);
  out.y = terrainHeight(out.x, out.z);
  return out;
}

// Clothes people actually wear on a Bhiwadi street: shirts and trousers, kurta-pyjama, salwar
// kameez and saris in strong colours, the odd safa (turban) or cap.
const SKINS = [0x8d5524, 0xa0673c, 0xc68642, 0x7a4a26, 0xb57b4b, 0x5c3a1e, 0x9c6b3c];
const MEN_TOPS = [0xeeece6, 0x9fb6cc, 0x3d4b5c, 0x7d8285, 0x9a4b3e, 0x3e5f80, 0xcfc0a0, 0x5f7350, 0x5b4a66, 0xc9ad62, 0xe4dfd2, 0x66717d, 0x8c3f36, 0x3f6b64, 0xd9d4c8, 0xb4a48c];
const MEN_BOTTOMS = [0x2c3e50, 0x1b1b1b, 0x5d6d7e, 0x7b6a58, 0x3e2723, 0xf0ead6, 0x283747, 0x4d5656];
const WOMEN_TOPS = [0xa8443c, 0xc0743e, 0x7a4f86, 0x3b8273, 0xcfa83c, 0xb04a6f, 0x4f9585, 0x3f6f9a, 0xc96a4f, 0x8a6696, 0xb85a76, 0x2f7268, 0xd2a64a, 0xe0d6c6, 0x9b3a4a];
const WOMEN_BOTTOMS = [0xefece4, 0x34404e, 0xd9cfdc, 0x222222, 0xe6d9a8, 0xe9d3cf, 0x5a3f62];

// ---------------------------------------------------------------------------------------------
// Far LOD: instanced low-poly people with a vertex-shader walk cycle.
// ---------------------------------------------------------------------------------------------

/** part: 0 skin, 1 top, 2 bottom, 3 hair, 4 shoes. limb: 0 body, 1/2 legs, 3/4 arms. */
function tag(g: THREE.BufferGeometry, part: number, limb: number) {
  const out = g.index ? g.toNonIndexed() : g;
  out.deleteAttribute('uv');
  const n = out.getAttribute('position').count;
  out.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(n).fill(part), 1));
  out.setAttribute('aLimb', new THREE.BufferAttribute(new Float32Array(n).fill(limb), 1));
  return out;
}

/**
 * `lite`: the same figure with fewer sides (~300 triangles instead of ~1,000) for people far
 * enough away that a limb is a pixel or two wide, where the extra sides can't show.
 */
function figureGeometry(body: Body, lite = false) {
  const P: THREE.BufferGeometry[] = [];
  const cap = (r: number, len: number, seg = 6) => new THREE.CapsuleGeometry(r, len, lite ? 1 : 2, lite ? 4 : seg);
  for (const [sx, limb] of [[-1, 1], [1, 2]] as const) {
    P.push(tag(cap(0.075, 0.72).translate(sx * 0.1, 0.5, 0), 2, limb));
    P.push(tag(new THREE.BoxGeometry(0.11, 0.08, 0.25).translate(sx * 0.1, 0.04, 0.05), 4, limb));
  }
  if (body === 'man') {
    P.push(tag(cap(0.15, 0.36, 8).scale(1.25, 1, 0.8).translate(0, 1.2, 0), 1, 0));
    P.push(tag(cap(0.13, 0.12, 8).scale(1.3, 1, 0.85).translate(0, 0.94, 0), 2, 0)); // hips
  } else {
    // Kurta / sari falling to below the knee.
    P.push(tag(new THREE.CylinderGeometry(0.15, 0.25, 0.85, lite ? 6 : 10).translate(0, 0.86, 0), 1, 0));
    P.push(tag(cap(0.14, 0.2, 8).scale(1.15, 1, 0.8).translate(0, 1.3, 0), 1, 0));
  }
  for (const [sx, limb] of [[-1, 3], [1, 4]] as const) {
    P.push(tag(cap(0.055, 0.26).translate(sx * 0.25, 1.28, 0), 1, limb));
    P.push(tag(cap(0.045, 0.26).translate(sx * 0.26, 0.98, 0.02), 0, limb));
  }
  P.push(tag(new THREE.CylinderGeometry(0.05, 0.055, 0.1, lite ? 4 : 6).translate(0, 1.5, 0), 0, 0));
  P.push(tag(new THREE.SphereGeometry(0.105, lite ? 6 : 10, lite ? 5 : 8).scale(0.95, 1.12, 1).translate(0, 1.62, 0.01), 0, 0));
  P.push(tag(new THREE.SphereGeometry(0.112, lite ? 6 : 10, lite ? 3 : 6, 0, Math.PI * 2, 0, Math.PI * 0.55).translate(0, 1.64, -0.01), 3, 0));
  if (body === 'woman') P.push(tag(cap(0.07, 0.22, 6).scale(1.2, 1, 0.7).translate(0, 1.47, -0.09), 3, 0)); // plait / bun
  return mergeGeometries(P)!;
}

class FarCrowd {
  readonly mesh: THREE.InstancedMesh;
  private top: THREE.InstancedBufferAttribute;
  private bottom: THREE.InstancedBufferAttribute;
  private skin: THREE.InstancedBufferAttribute;
  private anim: THREE.InstancedBufferAttribute;
  private head: THREE.InstancedBufferAttribute;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private sv = new THREE.Vector3();
  private c = new THREE.Color();
  count = 0;

  constructor(body: Body, readonly capacity: number, uTime: { value: number }, lite = false) {
    const geo = figureGeometry(body, lite);
    this.top = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.bottom = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.skin = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.anim = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.head = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    for (const a of [this.top, this.bottom, this.skin, this.anim, this.head]) a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iHead', this.head);
    geo.setAttribute('iTop', this.top);
    geo.setAttribute('iBottom', this.bottom);
    geo.setAttribute('iSkin', this.skin);
    geo.setAttribute('iAnim', this.anim);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.85 });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          attribute float aPart; attribute float aLimb;
          attribute vec3 iTop; attribute vec3 iBottom; attribute vec3 iSkin; attribute vec4 iAnim; attribute vec3 iHead;
          uniform float uTime;
          varying vec3 vCrowd;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          {
            // iAnim: x phase, y stride (0 standing .. 1 walking, >1 running), z cadence, w hair shade.
            float t = uTime * 6.0 * iAnim.z + iAnim.x * 6.2831;
            float stride = iAnim.y;
            if (aLimb > 0.5) {
              bool leg = aLimb < 2.5;
              float piv = leg ? 0.9 : 1.44;
              float sgn = (aLimb == 1.0 || aLimb == 4.0) ? 1.0 : -1.0;
              float ang = sin(t) * sgn * stride * (leg ? 0.42 : 0.38);
              // Standing people shift their weight and move their hands a little.
              if (!leg) ang += (1.0 - min(stride, 1.0)) * sin(uTime * 1.3 + iAnim.x * 17.0 + aLimb) * 0.12;
              vec3 p = transformed - vec3(0.0, piv, 0.0);
              float c = cos(ang), s = sin(ang);
              p = vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c);
              transformed = p + vec3(0.0, piv, 0.0);
            }
            transformed.y += abs(cos(t)) * 0.035 * min(stride, 1.5);
            vec3 hair = iHead;
            vCrowd = aPart < 0.5 ? iSkin : aPart < 1.5 ? iTop : aPart < 2.5 ? iBottom : aPart < 3.5 ? hair : vec3(0.06);
          }`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vCrowd;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vCrowd;');
    };
    mat.customProgramCacheKey = () => 'crowd-far';
    this.mesh = new THREE.InstancedMesh(geo, mat, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }

  begin() { this.count = 0; }

  push(p: Ped, stride: number, cadence: number) {
    if (this.count >= this.capacity) return;
    const i = this.count++;
    this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, p.yaw);
    this.sv.setScalar(p.height);
    this.m.compose(p.position, this.q, this.sv);
    this.mesh.setMatrixAt(i, this.m);
    this.c.setHex(p.top).convertSRGBToLinear();
    this.top.setXYZ(i, this.c.r, this.c.g, this.c.b);
    this.c.setHex(p.bottom).convertSRGBToLinear();
    this.bottom.setXYZ(i, this.c.r, this.c.g, this.c.b);
    this.c.setHex(p.skin).convertSRGBToLinear();
    this.skin.setXYZ(i, this.c.r, this.c.g, this.c.b);
    this.anim.setXYZW(i, p.phase, stride, cadence, p.hair);
    // Hair, or the safa / dupatta / cap on top.
    const ps = p.persona;
    this.c.setHex(ps.wear !== 'none' ? ps.wearColor : ps.hairColor).convertSRGBToLinear();
    this.head.setXYZ(i, this.c.r, this.c.g, this.c.b);
  }

  end() {
    this.mesh.count = this.count;
    // Nobody in this band: skip the draw (and its shadow) altogether.
    this.mesh.visible = this.count > 0;
    uploadRange(0, this.count, this.mesh.instanceMatrix, this.top, this.bottom, this.skin, this.anim, this.head);
  }
}

// ---------------------------------------------------------------------------------------------
// The crowd manager (keeps the old Pedestrians interface used by the game and AI drivers).
// ---------------------------------------------------------------------------------------------

const FAR_RADIUS = 210;
/** Past this a person is ~20 px tall on a 1080p screen: the lighter figure looks the same. */
const FAR_LITE = 70;
const SPOT_RADIUS = 150;
const SPOT_CELL = 50;

export class Pedestrians {
  readonly peds: Ped[] = [];
  /** Crowd scale from settings (26 = High). */
  target = 26;
  /** In-game hour, for day/night density. */
  hour = 10;
  private r = rng(99);
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private tmpQ = new THREE.Quaternion();
  private far: Record<Body, FarCrowd>;
  /** The same figures, lighter, for people past FAR_LITE. */
  private farLite: Record<Body, FarCrowd>;
  private farAll: FarCrowd[];
  private uTime = { value: 0 };
  private pool = new Map<BodyKind, Humanoid[]>();
  private created = 0;
  /** Crowd looks are in use (all streamed in). */
  private crowdOn = false;
  private street: StreetLifeHandles | null = null;
  private spotGrid = new Map<string, number[]>();
  private activeSpots = new Set<number>();
  private spotTimer = 0;
  private promoteTimer = 0;
  private filled = false;
  private segCache: { x: number; z: number; segs: RoadSegment[] } | null = null;
  private lastFocus = new THREE.Vector3(1e9, 0, 1e9);

  /** Everyone in the crowd (near and far), so the reflection probe can skip them in one go. */
  readonly root = new THREE.Group();

  constructor(private physics: Physics, scene: THREE.Scene) {
    this.far = { man: new FarCrowd('man', 900, this.uTime), woman: new FarCrowd('woman', 700, this.uTime) };
    this.farLite = { man: new FarCrowd('man', 900, this.uTime, true), woman: new FarCrowd('woman', 700, this.uTime, true) };
    this.farAll = [this.far.man, this.far.woman, this.farLite.man, this.farLite.woman];
    for (const f of this.farAll) this.root.add(f.mesh);
    scene.add(this.root);
  }

  /** Shop fronts, carts and how busy each street is (from the street-life builder). */
  setStreet(street: StreetLifeHandles) {
    this.street = street;
    street.spots.forEach((s, i) => {
      const k = `${Math.floor(s.x / SPOT_CELL)},${Math.floor(s.z / SPOT_CELL)}`;
      let l = this.spotGrid.get(k);
      if (!l) this.spotGrid.set(k, (l = []));
      l.push(i);
    });
  }

  /** People out at this hour, 0..1.2: evenings are the busiest, the small hours nearly empty. */
  private dayFactor() {
    const h = this.hour;
    if (h < 5) return 0.12;
    if (h < 7) return 0.12 + (h - 5) * 0.25;
    if (h < 17) return 0.9;
    if (h < 21.5) return 1.15;
    if (h < 23.5) return 1.15 - (h - 21.5) * 0.5;
    return 0.15;
  }

  private walkerTarget() {
    return Math.round(this.target * 13 * this.dayFactor());
  }

  private fullBudget() {
    return Math.max(6, Math.min(34, Math.round(this.target * 1.15)));
  }

  private dress(p: Pick<Ped, 'body' | 'kind' | 'stole' | 'top' | 'bottom' | 'skin' | 'hair' | 'hat' | 'height' | 'phase' | 'persona'>, rand: () => number) {
    p.body = rand() < 0.42 ? 'woman' : 'man';
    const pick = (a: number[]) => a[Math.floor(rand() * a.length)];
    p.top = pick(p.body === 'man' ? MEN_TOPS : WOMEN_TOPS);
    p.bottom = pick(p.body === 'man' ? MEN_BOTTOMS : WOMEN_BOTTOMS);
    // Kurta-pyjama: same light colour top and bottom.
    if (p.body === 'man' && rand() < 0.15) p.top = p.bottom = pick([0xf4f4f0, 0xe8e2d0, 0xd6eaf8]);
    p.skin = pick(SKINS);
    p.hair = rand() * 0.6;
    p.hat = undefined;
    // A face and look of their own; the far figure's skin follows the same tone.
    p.persona = randomPersona(p.body, rand);
    p.skin = new THREE.Color(0x5a3822).lerp(new THREE.Color(0xc99a74), p.persona.tone).getHex();
    p.height = (p.body === 'man' ? 1.0 : 0.94) * (0.93 + rand() * 0.12);
    p.phase = rand();
    p.kind = p.body;
    p.stole = null;
    if (this.crowdOn) {
      // One of the crowd looks, in its own clothes; the far figure wears the same colours.
      const looks = crowdReady().filter((c) => c.sex === p.body && !c.story);
      if (!looks.length) return;
      let x = rand() * looks.reduce((t, c) => t + c.weight, 0);
      let c = looks[0];
      for (const l of looks) { x -= l.weight; if (x <= 0) { c = l; break; } }
      p.kind = c.id;
      p.top = c.top;
      p.bottom = c.bottom;
      p.skin = c.skin;
      if (c.stole && rand() < (c.stoleChance ?? 0)) {
        const styles = stolesOf(c.stole);
        p.stole = styles[Math.floor(rand() * styles.length)];
      }
    }
  }

  private poolFor(kind: BodyKind) {
    let l = this.pool.get(kind);
    if (!l) this.pool.set(kind, (l = []));
    return l;
  }

  /** Free an idle pooled model of whichever look has the most spare. */
  private evictIdle() {
    let best: Humanoid[] | null = null;
    for (const l of this.pool.values()) if (l.length && (!best || l.length > best.length)) best = l;
    const h = best?.pop();
    if (!h) return false;
    h.dispose();
    this.created--;
    return true;
  }

  private newPed(seg: RoadSegment): Ped {
    const p = {
      seg, fwd: this.r() < 0.5, s: this.r() * segLen(seg), side: this.r() < 0.5 ? 1 : -1, speed: 1.05 + this.r() * 0.5,
      mode: 'walk', cross: 0, pause: 0, yaw: 0, flee: 0, state: 'walk', ragdollTime: 0, position: new THREE.Vector3(), full: null, dist: 0,
    } as unknown as Ped;
    this.dress(p, this.r);
    return p;
  }

  private spawnWalker(focus: THREE.Vector3, camFwd: THREE.Vector3 | null) {
    if (!this.segCache || Math.hypot(this.segCache.x - focus.x, this.segCache.z - focus.z) > 20) {
      this.segCache = { x: focus.x, z: focus.z, segs: roadsNear(focus.x, focus.z, FAR_RADIUS - 20).filter((r) => r.cls < 7 && segLen(r) > 6) };
    }
    const segs = this.segCache.segs;
    if (!segs.length) return;
    for (let attempt = 0; attempt < 6; attempt++) {
      const seg = segs[Math.floor(this.r() * segs.length)];
      const p = this.newPed(seg);
      fixSide(p);
      walkPoint(p, p.s, p.position);
      const d = p.position.distanceTo(focus);
      if (d > FAR_RADIUS - 10) continue;
      // Busy streets get more people (and lanes fewer).
      const busy = this.street ? this.street.busyness(p.position.x, p.position.z) : 0.3;
      if (this.r() > 0.12 + busy * 0.88 + (seg.cls <= 3 ? 0.1 : 0)) continue;
      // Don't pop people into view nearby once the game is running.
      if (this.filled && d < 60 && camFwd) {
        const rx = p.position.x - focus.x, rz = p.position.z - focus.z;
        if ((rx * camFwd.x + rz * camFwd.z) / Math.max(1, d) > -0.2) continue;
      }
      p.yaw = 0;
      this.peds.push(p);
      return;
    }
  }

  private spotPresence(s: StreetSpot) {
    const day = this.dayFactor();
    if (s.kind === 'shop') return this.hour > 22.5 || this.hour < 7 ? 0.1 : 0.85;
    if (s.kind === 'vendor') return this.hour > 21.5 || this.hour < 7 ? 0 : 0.9;
    return Math.min(0.9, 0.35 * day * (this.target / 26));
  }

  /** Bring standing people in and out around the focus (deterministic per spot). */
  private updateSpots(focus: THREE.Vector3) {
    if (!this.street) return;
    const want = new Set<number>();
    const cr = Math.ceil(SPOT_RADIUS / SPOT_CELL);
    const cx = Math.floor(focus.x / SPOT_CELL), cz = Math.floor(focus.z / SPOT_CELL);
    const hourSlot = Math.floor(this.hour / 3);
    for (let gx = cx - cr; gx <= cx + cr; gx++) {
      for (let gz = cz - cr; gz <= cz + cr; gz++) {
        for (const i of this.spotGrid.get(`${gx},${gz}`) ?? []) {
          const s = this.street.spots[i];
          if (Math.hypot(s.x - focus.x, s.z - focus.z) > SPOT_RADIUS) continue;
          const h = rng(i * 7919 + hourSlot * 104729)();
          if (h < this.spotPresence(s)) want.add(i);
        }
      }
    }
    for (const p of [...this.peds]) {
      if (p.spot !== undefined && p.mode === 'stand' && p.state === 'walk' && !want.has(p.spot)) this.removePed(p);
    }
    for (const i of want) {
      if (this.activeSpots.has(i)) continue;
      const s = this.street.spots[i];
      const p = this.newPed(ROADS[0]);
      this.dress(p, rng(i * 31 + 7));
      p.mode = 'stand';
      p.spot = i;
      p.yaw = s.heading + (this.r() - 0.5) * 0.5;
      p.position.set(s.x, terrainHeight(s.x, s.z) + (s.kind === 'shop' ? 0.2 : 0), s.z);
      this.peds.push(p);
      this.activeSpots.add(i);
      // Shoppers often come in twos: a friend standing alongside, chatting.
      if (s.kind === 'shopper' && rng(i * 13 + 5)() < 0.35) {
        const q = this.newPed(ROADS[0]);
        this.dress(q, rng(i * 53 + 11));
        q.mode = 'stand';
        q.spot = i;
        q.yaw = p.yaw + Math.PI * 0.55;
        q.position.set(s.x + Math.sin(p.yaw + Math.PI / 2) * 0.75, p.position.y, s.z + Math.cos(p.yaw + Math.PI / 2) * 0.75);
        this.peds.push(q);
      }
    }
  }

  /** At the end of a segment, continue onto a connected one (preferring the same street). */
  private advance(p: Ped) {
    const end = p.fwd ? p.seg.b : p.seg.a;
    const options = segmentsAt(end).filter((r) => r !== p.seg);
    if (!options.length) {
      p.fwd = !p.fwd;
      p.side = -p.side;
      p.s = 0;
      return;
    }
    const same = options.filter((r) => r.way === p.seg.way);
    const next = same.length && this.r() < 0.7 ? same[0] : options[Math.floor(this.r() * options.length)];
    p.fwd = next.a.x === end.x && next.a.z === end.z;
    p.seg = next;
    p.s = 0;
    const before = p.side;
    fixSide(p);
    // Changing sides at a junction means walking across.
    if (p.side !== before) p.cross = 0.001;
    // Cross the road now and then (there are no zebra crossings to wait for), unless the far side is a median.
    else if (this.r() < 0.12 && next.cls >= 2) {
      p.side = -p.side;
      const v = usableSides(next), g = p.side * (p.fwd ? 1 : -1);
      if ((g > 0 && v & 1) || (g < 0 && v & 2)) p.cross = 0.001;
      else p.side = -p.side;
    }
  }

  private release(p: Ped) {
    if (!p.full) return;
    p.full.root.visible = false;
    this.poolFor(p.full.body).push(p.full);
    p.full = null;
  }

  private removePed(p: Ped) {
    if (p.body3) {
      this.physics.bi.RemoveBody(p.body3.GetID());
      this.physics.bi.DestroyBody(p.body3.GetID());
      p.body3 = undefined;
      if (p.full) { p.full.root.quaternion.identity(); p.full.root.rotation.set(0, 0, 0); }
    }
    this.release(p);
    if (p.spot !== undefined && !this.peds.some((q) => q !== p && q.spot === p.spot)) this.activeSpots.delete(p.spot);
    const i = this.peds.indexOf(p);
    if (i >= 0) this.peds.splice(i, 1);
  }

  /** Scare peds near a point (horn, crash, sirens). */
  scare(at: THREE.Vector3, radius: number) {
    for (const p of this.peds) {
      if (p.state !== 'walk' || p.position.distanceTo(at) > radius) continue;
      p.flee = 6;
      p.pause = 0;
      if (p.mode === 'stand') {
        // Standing people bolt along the nearest footpath.
        const near = roadsNear(p.position.x, p.position.z, 20).filter((r) => r.cls < 7);
        if (near.length) {
          p.mode = 'walk';
          p.seg = near[0];
          p.s = segLen(near[0]) * 0.5;
          p.cross = 0;
        }
      }
    }
  }

  /**
   * Knocked flying: the person becomes a tumbling body. Hit by a car (`exact` false), they leave a
   * little faster than it and lifted; thrown off a two-wheeler (`exact`), at exactly `vel`.
   */
  private ragdoll(p: Ped, vel: THREE.Vector3, exact = false) {
    const ph = this.physics;
    const P = ph.J;
    // (Scratch vectors and rotations: Jolt copies them into the settings.)
    const shape = new P.BoxShape(ph.vec(0.22, 0.85, 0.14), 0.05);
    const pos = p.position;
    const bcs = new P.BodyCreationSettings(shape, ph.rvec(pos.x, pos.y + 0.9, pos.z), ph.quatY(p.yaw), P.EMotionType_Dynamic, LAYER_DEBRIS);
    bcs.mOverrideMassProperties = P.EOverrideMassProperties_CalculateInertia;
    bcs.mMassPropertiesOverride.mMass = 70;
    bcs.mFriction = 0.7;
    if (exact) bcs.mLinearVelocity = ph.vec(vel.x, vel.y, vel.z);
    else bcs.mLinearVelocity = ph.vec(vel.x * 1.1, Math.max(3, vel.length() * 0.35), vel.z * 1.1);
    bcs.mAngularVelocity = ph.vec((this.r() - 0.5) * 10, (this.r() - 0.5) * 6, (this.r() - 0.5) * 10);
    p.body3 = ph.bi.CreateBody(bcs);
    ph.bi.AddBody(p.body3.GetID(), P.EActivation_Activate);
    P.destroy(bcs);
    p.state = 'ragdoll';
    p.ragdollTime = 0;
  }

  /**
   * A rider thrown off a two-wheeler in a crash: a person (a full model straight away, from the
   * pool or borrowed from the farthest walker) whose feet are at `at`, flying off at `vel`. They
   * tumble and are cleared after a few seconds like anyone knocked down. Returns their body, so
   * the crash can keep it from colliding with the vehicles it came off for a moment.
   */
  throwRider(at: THREE.Vector3, vel: THREE.Vector3, yaw: number) {
    const p = this.newPed(ROADS[0]);
    p.mode = 'stand';
    p.position.copy(at);
    p.yaw = yaw;
    p.dist = at.distanceTo(this.viewFocus);
    this.peds.push(p);
    let h = this.poolFor(p.kind).pop();
    if (!h) for (const l of this.pool.values()) if ((h = l.pop())) break;
    if (!h) {
      let far: Ped | null = null;
      for (const q of this.peds) if (q.full && q.state === 'walk' && (!far || q.dist > far.dist)) far = q;
      if (far) {
        const kind = far.full!.body;
        this.release(far);
        h = this.poolFor(kind).pop();
      }
    }
    if (h) {
      // Dressed to suit whichever model was free.
      if (h.body !== p.kind) {
        p.kind = h.body;
        p.body = h.body === 'man' || h.body === 'woman' ? h.body : CROWD.find((c) => c.id === h!.body)?.sex ?? p.body;
        p.persona = randomPersona(p.body, this.r);
        p.stole = null;
      }
      this.assignModel(p, h);
    }
    this.ragdoll(p, vel, true);
    return p.body3!;
  }

  /** Put a full model on someone. */
  private assignModel(p: Ped, h: Humanoid) {
    if (p.kind === 'man' || p.kind === 'woman') {
      h.plainClothes();
      h.setOutfit(p.top, p.bottom);
      h.setPersona(p.persona);
    }
    h.setStole(p.stole);
    h.root.visible = true;
    h.root.position.copy(p.position);
    h.root.rotation.set(0, p.yaw, 0);
    h.root.scale.setScalar(p.body === 'man' ? p.height / 1.0 : p.height / 0.94);
    p.full = h;
  }

  /** Hand the nearest people full rigged models from the pool; send the rest back to the far LOD. */
  private promote() {
    const budget = this.fullBudget();
    const near = this.peds.filter((p) => p.dist < 40 || p.state === 'ragdoll').sort((a, b) => a.dist - b.dist);
    const keep = new Set(near.slice(0, budget));
    for (const p of this.peds) if (p.full && !keep.has(p) && p.state !== 'ragdoll' && p.dist > 36) this.release(p);
    let builds = 0;
    // People still shown in full but no longer among the nearest: farthest first, they give up
    // their model when someone closer needs one (otherwise a passer-by beside the camera can be
    // left as a far-LOD mannequin while the models sit on people 30 m away).
    const spare = this.peds.filter((p) => p.full && !keep.has(p) && p.state !== 'ragdoll').sort((a, b) => b.dist - a.dist);
    for (const p of keep) {
      if (p.full) continue;
      let h = this.poolFor(p.kind).pop();
      if (!h) {
        // New models are built a couple at a time (each drapes its stole as it is made).
        if (builds >= 2) continue;
        while (this.created >= budget + 6 && !this.evictIdle()) {
          const q = spare.shift();
          if (!q) break;
          this.release(q);
          h = this.poolFor(p.kind).pop();
          if (h) break;
        }
      }
      if (!h) {
        if (this.created >= budget + 6) continue;
        h = new Humanoid({ body: p.kind, skin: p.skin, top: p.top, bottom: p.bottom, hair: 0 });
        builds++;
        this.created++;
        this.root.add(h.root);
      }
      this.assignModel(p, h);
    }
    // Cloth: the nearest few in view simulate; the rest (and anyone behind the camera) carry
    // their stole rigidly.
    let sims = 0;
    for (const p of near) {
      if (!p.full) continue;
      p.full.clothLevel = p.dist < 16 && sims < 6 && !this.behind(p) ? 2 : 1;
      if (p.full.clothLevel === 2) sims++;
    }
  }

  private viewFwd: THREE.Vector3 | null = null;
  private viewFocus = new THREE.Vector3();
  /** Well behind the camera, so out of view (the camera sits at most a few metres behind the focus). */
  private behind(p: Ped) {
    const f = this.viewFwd;
    if (!f) return false;
    return (p.position.x - this.viewFocus.x) * f.x + (p.position.z - this.viewFocus.z) * f.z < -7;
  }

  update(dt: number, focus: THREE.Vector3, cars: Vehicle[], onHit: (car: Vehicle, speed: number) => void, camFwd: THREE.Vector3 | null = null) {
    this.uTime.value += dt;
    this.viewFwd = camFwd;
    this.viewFocus.copy(focus);
    // Once every crowd look has streamed in, re-dress everyone not shown up close.
    if (!this.crowdOn && crowdSettled() && crowdReady().length) {
      this.crowdOn = true;
      for (const p of this.peds) if (!p.full) this.dress(p, this.r);
    }
    // Population: walkers topped up toward the target, standing people at nearby spots.
    const wantWalkers = this.walkerTarget();
    let walkers = 0;
    for (const p of this.peds) if (p.mode === 'walk' && p.spot === undefined) walkers++;
    // A jump (teleport, respawn, loading a save) is a cut: refill everything at once.
    if (this.lastFocus.distanceToSquared(focus) > 45 * 45) { this.filled = false; this.spotTimer = 0; this.promoteTimer = 0; }
    this.lastFocus.copy(focus);
    const spawns = !this.filled ? wantWalkers : walkers < wantWalkers * 0.6 ? 24 : 4;
    for (let i = 0; i < spawns && walkers < wantWalkers; i++, walkers++) this.spawnWalker(focus, camFwd);
    this.filled = true;
    this.spotTimer -= dt;
    if (this.spotTimer <= 0) {
      this.spotTimer = 0.5;
      this.updateSpots(focus);
    }
    for (const p of [...this.peds]) {
      const d = p.position.distanceTo(focus);
      if ((p.spot === undefined && d > FAR_RADIUS + 15) || (p.spot !== undefined && p.mode === 'walk' && d > FAR_RADIUS) || (p.state === 'ragdoll' && p.ragdollTime > 9)) this.removePed(p);
      else if (walkers > wantWalkers * 1.15 && p.spot === undefined && !p.full && d > 120 && this.r() < 0.02) { this.removePed(p); walkers--; }
    }

    for (const p of this.peds) {
      if (p.state === 'walk') {
        const run = p.flee > 0;
        p.flee -= dt;
        if (p.mode === 'walk') {
          if (p.pause > 0 && !run) {
            p.pause -= dt;
          } else {
            const sp = run ? 4.2 : p.speed;
            if (p.cross > 0) {
              const w = walkOffset(p.seg) * 2;
              p.cross = Math.min(1, p.cross + (sp * dt) / w);
              if (p.cross >= 1) p.cross = 0;
            } else {
              p.s += sp * dt;
              if (p.s >= segLen(p.seg)) this.advance(p);
              // Stop to look at a shop on a busy street now and then.
              else if (!run && this.street && this.r() < dt * 0.04 && this.street.busyness(p.position.x, p.position.z) > 0.3) p.pause = 2 + this.r() * 6;
            }
          }
          walkPoint(p, p.s, this.tmp);
          walkPoint(p, p.s + 0.6, this.tmp2);
          const moving = !(p.pause > 0 && !run);
          let yaw = p.yaw;
          if (p.cross > 0) {
            // Face across the road while crossing.
            const r = p.seg, dx = r.b.x - r.a.x, dz = r.b.z - r.a.z, len = Math.hypot(dx, dz) || 1;
            const dir = (p.fwd ? 1 : -1) * p.side;
            yaw = Math.atan2(-dz / len * dir, dx / len * dir);
          } else if (moving) yaw = Math.atan2(this.tmp2.x - this.tmp.x, this.tmp2.z - this.tmp.z);
          else yaw = Math.atan2(this.tmp2.x - this.tmp.x, this.tmp2.z - this.tmp.z) - p.side * Math.PI / 2;
          p.yaw += wrapAngle(yaw - p.yaw) * Math.min(1, dt * 6);
          // Step around the player instead of walking through them (keep about a metre away).
          const ax = this.tmp.x - focus.x, az = this.tmp.z - focus.z, ad = Math.hypot(ax, az);
          if (ad < PERSONAL_SPACE && Math.abs(this.tmp.y - focus.y) < 1.5) {
            const nx = ad > 1e-3 ? ax / ad : Math.cos(p.yaw), nz = ad > 1e-3 ? az / ad : -Math.sin(p.yaw);
            this.tmp.x = focus.x + nx * PERSONAL_SPACE;
            this.tmp.z = focus.z + nz * PERSONAL_SPACE;
          }
          p.position.lerp(this.tmp, p.full ? Math.min(1, dt * 6) : 1);
          p.position.y = this.tmp.y;
        }
      } else if (p.body3) {
        p.ragdollTime += dt;
        const pos = p.body3.GetPosition();
        p.position.set(pos.GetX(), pos.GetY() - 0.9, pos.GetZ());
      }
      p.dist = p.position.distanceTo(focus);
    }

    this.promoteTimer -= dt;
    if (this.promoteTimer <= 0) {
      this.promoteTimer = 0.25;
      this.promote();
    }

    // Draw: full models near, instanced figures far.
    for (const f of this.farAll) f.begin();
    for (const p of this.peds) {
      const moving = p.mode === 'walk' && !(p.pause > 0 && p.flee <= 0);
      const run = p.flee > 0 && p.mode === 'walk';
      if (p.full) {
        const h = p.full;
        if (p.state === 'walk') {
          h.root.position.copy(p.position);
          h.root.rotation.y = p.yaw;
          h.speed01 = run ? 0.55 : moving ? 0.15 * (p.speed / 1.3) : 0;
          // Animation LOD: full rate up close, less far away, and out of view just enough to
          // keep their shadows walking (a trick as old as crowds in games).
          h.lodSkip = this.behind(p) ? 1 / 8 : p.dist > 28 ? 1 / 15 : p.dist > 15 ? 1 / 30 : 0;
        } else if (p.body3) {
          const pos = p.body3.GetPosition();
          const px = pos.GetX(), py = pos.GetY(), pz = pos.GetZ();
          const rot = p.body3.GetRotation();
          const q = this.tmpQ.set(rot.GetX(), rot.GetY(), rot.GetZ(), rot.GetW());
          const off = this.tmp.set(0, -0.9, 0).applyQuaternion(q);
          h.root.position.set(px + off.x, py + off.y, pz + off.z);
          h.root.quaternion.copy(q);
          h.speed01 = 0;
          if (p.ragdollTime > 7) h.root.visible = Math.floor(p.ragdollTime * 8) % 2 === 0;
        }
        h.setDetailDistance(p.dist);
        h.update(dt);
        h.lateUpdate(dt);
      } else if (p.state === 'walk' && p.dist < FAR_RADIUS) {
        (p.dist < FAR_LITE ? this.far : this.farLite)[p.body].push(p, run ? 1.5 : moving ? 1 : 0, run ? 1.6 : moving ? p.speed / 1.25 : 0.2);
      }
    }
    for (const f of this.farAll) f.end();

    // Car hits (only people close enough to have a full model can be reached by a car).
    for (const p of this.peds) {
      if (p.state !== 'walk' || !p.full) continue;
      for (const car of cars) {
        const v = Math.abs(car.speed);
        if (v < 3.5) continue;
        const rel = this.tmp.copy(p.position).sub(car.position);
        if (Math.abs(rel.y) > 2.5) continue;
        const fz = rel.dot(car.forward);
        const right = this.tmp2.set(car.forward.z, 0, -car.forward.x);
        const fx = rel.dot(right);
        const s = car.spec.shape;
        if (Math.abs(fz) < s.halfLength + 0.35 && Math.abs(fx) < s.halfWidth + 0.35) {
          this.ragdoll(p, car.velocity);
          onHit(car, v);
          // The hit costs the vehicle speed by mass: a car barely notices, a two-wheeler a lot.
          const k = -car.spec.mass * Math.min(0.35, 60 / (car.spec.mass + 70));
          car.addImpulse(this.tmp2.copy(car.velocity).multiplyScalar(k));
          break;
        }
        // Jump out of the way of fast cars heading at us.
        if (v > 8 && fz > 0 && fz < 14 && Math.abs(fx) < 3) { p.flee = 4; p.pause = 0; }
      }
    }
  }

  /** Walking people near the road, as obstacles for AI drivers. */
  get obstacles() {
    return this.peds.filter((p) => p.state === 'walk' && p.dist < 90 && (p.cross > 0 || p.mode === 'walk'));
  }

  /** People out in the road right now (crossing), for drivers to stop for. */
  get crossing() {
    return this.peds.filter((p) => p.state === 'walk' && p.cross > 0 && p.dist < 150);
  }

  /** How many people are within a radius (for the crowd murmur). */
  countNear(radius: number) {
    let n = 0;
    for (const p of this.peds) if (p.dist < radius) n++;
    return n;
  }

  /** People currently drawn as full models (for tests and debugging). */
  get nearCount() {
    return this.peds.filter((p) => p.full).length;
  }
}
