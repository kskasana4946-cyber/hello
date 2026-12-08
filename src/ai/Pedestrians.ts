import * as THREE from 'three';
import { rng, wrapAngle } from '../core/math';
import { LAYER_DEBRIS, type Physics } from '../physics/Physics';
import { Humanoid, type HumanoidLook } from '../player/Humanoid';
import { ROADS, roadsNear, terrainHeight, type RoadSegment, type Vec2 } from '../world/CityLayout';
import type { Car } from '../vehicles/Car';

interface Ped {
  model: Humanoid;
  seg: RoadSegment;
  /** Walking from a to b (true) or b to a. */
  fwd: boolean;
  /** Metres along the segment from its start in walking direction. */
  s: number;
  /** -1 left / +1 right of the walking direction. */
  side: number;
  speed: number;
  flee: number;
  state: 'walk' | 'ragdoll';
  body?: ReturnType<Physics['bi']['CreateBody']>;
  ragdollTime: number;
  position: THREE.Vector3;
}

const endKey = (v: Vec2) => `${v.x},${v.z}`;
let adjacency: Map<string, RoadSegment[]> | null = null;
function segmentsAt(v: Vec2) {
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
const walkOffset = (r: RoadSegment) => r.width / 2 + (r.cls <= 4 ? 1.9 : 0.75);

function pedPoint(p: Ped, s: number, out: THREE.Vector3) {
  const r = p.seg;
  const a = p.fwd ? r.a : r.b, b = p.fwd ? r.b : r.a;
  const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz) || 1;
  const ux = dx / len, uz = dz / len;
  const t = Math.min(len, Math.max(0, s));
  const off = walkOffset(r) * p.side;
  // Right of travel is (-uz, ux).
  out.set(a.x + ux * t - uz * off, 0, a.z + uz * t + ux * off);
  out.y = terrainHeight(out.x, out.z);
  return out;
}

const segLen = (r: RoadSegment) => Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);

const LOOKS: HumanoidLook[] = [
  { body: 'man', skin: 0, top: 0xb03a2e, bottom: 0x34495e, hair: 0, shoes: 0x222222 },
  { body: 'man', skin: 0, top: 0xf4d03f, bottom: 0x1c2833, hair: 0, shoes: 0x5d4037 },
  { body: 'man', skin: 0, top: 0x5dade2, bottom: 0x7b7d7d, hair: 0, hat: 0x1b4f72 },
  { body: 'man', skin: 0, top: 0xecf0f1, bottom: 0x2e4053, hair: 0 },
  { body: 'man', skin: 0, top: 0x229954, bottom: 0x4d5656, hair: 0, hat: 0xc0392b },
  { body: 'woman', skin: 0, top: 0xffffff, bottom: 0, hair: 0 },
  { body: 'woman', skin: 0, top: 0xf5b7b1, bottom: 0, hair: 0 },
  { body: 'woman', skin: 0, top: 0xaed6f1, bottom: 0, hair: 0 },
];

/**
 * Sidewalk pedestrians around the player. When hit by a car they become Jolt rigid bodies
 * (a ragdoll-style tumble) for a few seconds before being cleared away.
 */
export class Pedestrians {
  readonly peds: Ped[] = [];
  target = 26;
  private r = rng(99);
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();

  constructor(private physics: Physics, private scene: THREE.Scene) {}

  private spawn(focus: THREE.Vector3) {
    const segs = roadsNear(focus.x, focus.z, 170).filter((r) => r.cls < 7 && segLen(r) > 6);
    if (!segs.length) return;
    const seg = segs[Math.floor(this.r() * segs.length)];
    const p: Ped = {
      model: null as unknown as Humanoid, seg, fwd: this.r() < 0.5, s: this.r() * segLen(seg), side: this.r() < 0.5 ? 1 : -1,
      speed: 1.1 + this.r() * 0.5, flee: 0, state: 'walk', ragdollTime: 0, position: new THREE.Vector3(),
    };
    pedPoint(p, p.s, p.position);
    const d = p.position.distanceTo(focus);
    if (d < 45 || d > 170) return;
    p.model = new Humanoid(LOOKS[Math.floor(this.r() * LOOKS.length)]);
    p.model.root.position.copy(p.position);
    this.scene.add(p.model.root);
    this.peds.push(p);
  }

  /** At the end of a segment, continue onto a connected one (preferring the same street). */
  private advance(p: Ped) {
    const end = p.fwd ? p.seg.b : p.seg.a;
    const options = segmentsAt(end).filter((r) => r !== p.seg);
    if (!options.length) {
      // Dead end: turn around and cross to the other side.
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
  }

  private removePed(p: Ped) {
    this.scene.remove(p.model.root);
    if (p.body) {
      this.physics.bi.RemoveBody(p.body.GetID());
      this.physics.bi.DestroyBody(p.body.GetID());
    }
    this.peds.splice(this.peds.indexOf(p), 1);
  }

  /** Scare peds near a point (horn, crash, sirens). */
  scare(at: THREE.Vector3, radius: number) {
    for (const p of this.peds) if (p.state === 'walk' && p.position.distanceTo(at) < radius) p.flee = 6;
  }

  private ragdoll(p: Ped, hitVel: THREE.Vector3) {
    const P = this.physics.J;
    const shape = new P.BoxShape(new P.Vec3(0.22, 0.85, 0.14), 0.05);
    const pos = p.position;
    const q = p.model.root.quaternion;
    const bcs = new P.BodyCreationSettings(shape, new P.RVec3(pos.x, pos.y + 0.9, pos.z), new P.Quat(q.x, q.y, q.z, q.w), P.EMotionType_Dynamic, LAYER_DEBRIS);
    bcs.mOverrideMassProperties = P.EOverrideMassProperties_CalculateInertia;
    bcs.mMassPropertiesOverride.mMass = 70;
    bcs.mFriction = 0.7;
    bcs.mLinearVelocity = new P.Vec3(hitVel.x * 1.1, Math.max(3, hitVel.length() * 0.35), hitVel.z * 1.1);
    bcs.mAngularVelocity = new P.Vec3((this.r() - 0.5) * 10, (this.r() - 0.5) * 6, (this.r() - 0.5) * 10);
    p.body = this.physics.bi.CreateBody(bcs);
    this.physics.bi.AddBody(p.body.GetID(), P.EActivation_Activate);
    P.destroy(bcs);
    p.state = 'ragdoll';
    p.ragdollTime = 0;
  }

  /** @returns number of pedestrians hit this frame by the given car (player's car). */
  update(dt: number, focus: THREE.Vector3, cars: Car[], onHit: (car: Car, speed: number) => void) {
    // Population management.
    if (this.peds.length < this.target) this.spawn(focus);
    for (const p of [...this.peds]) {
      if (p.position.distanceTo(focus) > 220 || (p.state === 'ragdoll' && p.ragdollTime > 9)) this.removePed(p);
    }

    for (const p of this.peds) {
      if (p.state === 'walk') {
        const run = p.flee > 0;
        p.flee -= dt;
        const sp = run ? 4.2 : p.speed;
        p.s += sp * dt;
        if (p.s >= segLen(p.seg)) this.advance(p);
        pedPoint(p, p.s, this.tmp);
        pedPoint(p, p.s + 0.6, this.tmp2);
        p.position.copy(this.tmp);
        // Smooth the small sideways hop where footpaths meet at junctions.
        p.model.root.position.lerp(this.tmp, Math.min(1, dt * 6));
        p.model.root.position.y = this.tmp.y;
        const yaw = Math.atan2(this.tmp2.x - this.tmp.x, this.tmp2.z - this.tmp.z);
        const cur = p.model.root.rotation.y;
        p.model.root.rotation.y = cur + wrapAngle(yaw - cur) * Math.min(1, dt * 8);
        p.model.speed01 = run ? 0.55 : 0.15;
        const dFocus = this.tmp.distanceTo(focus);
        p.model.lodSkip = dFocus > 70 ? 1 / 10 : dFocus > 35 ? 1 / 20 : 0;
        p.model.update(dt);

        // Car hits.
        for (const car of cars) {
          const v = Math.abs(car.speed);
          if (v < 3.5) continue;
          const rel = this.tmp.clone().sub(car.position);
          if (Math.abs(rel.y) > 2.5) continue;
          const fz = rel.dot(car.forward);
          const right = this.tmp2.set(car.forward.z, 0, -car.forward.x);
          const fx = rel.dot(right);
          const s = car.spec.shape;
          if (Math.abs(fz) < s.halfLength + 0.35 && Math.abs(fx) < s.halfWidth + 0.35) {
            this.ragdoll(p, car.velocity);
            onHit(car, v);
            // The car loses a little speed.
            car.addImpulse(car.velocity.clone().multiplyScalar(-car.spec.mass * 0.05));
            break;
          }
          // Dive out of the way of fast cars heading at us.
          if (v > 8 && fz > 0 && fz < 14 && Math.abs(fx) < 3) p.flee = 4;
        }
      } else if (p.body) {
        p.ragdollTime += dt;
        const pos = p.body.GetPosition(), rot = p.body.GetRotation();
        const q = new THREE.Quaternion(rot.GetX(), rot.GetY(), rot.GetZ(), rot.GetW());
        const off = new THREE.Vector3(0, -0.9, 0).applyQuaternion(q);
        p.model.root.position.set(pos.GetX() + off.x, pos.GetY() + off.y, pos.GetZ() + off.z);
        p.model.root.quaternion.copy(q);
        p.position.set(pos.GetX(), pos.GetY(), pos.GetZ());
        p.model.speed01 = 0;
        p.model.update(dt);
        if (p.ragdollTime > 7) p.model.root.visible = Math.floor(p.ragdollTime * 8) % 2 === 0;
      }
    }
  }

  /** Walking pedestrians as obstacles for AI drivers. */
  get obstacles() {
    return this.peds.filter((p) => p.state === 'walk');
  }
}
