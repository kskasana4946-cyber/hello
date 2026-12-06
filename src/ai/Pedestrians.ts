import * as THREE from 'three';
import { rng } from '../core/math';
import { LAYER_DEBRIS, type Physics } from '../physics/Physics';
import { Humanoid } from '../player/Humanoid';
import { WALK_LOOPS, terrainHeight, type WalkLoop } from '../world/CityLayout';
import type { Car } from '../vehicles/Car';

interface Ped {
  model: Humanoid;
  loop: WalkLoop;
  t: number;
  dir: number;
  speed: number;
  flee: number;
  state: 'walk' | 'ragdoll';
  body?: ReturnType<Physics['bi']['CreateBody']>;
  ragdollTime: number;
  position: THREE.Vector3;
}

const LOOKS = [
  { skin: 0xf1c27d, top: 0xb03a2e, bottom: 0x34495e, hair: 0x3b2314 },
  { skin: 0x8d5524, top: 0xf4d03f, bottom: 0x1c2833, hair: 0x111111 },
  { skin: 0xe0ac69, top: 0x5dade2, bottom: 0x7b7d7d, hair: 0x6e2c00, hat: 0x1b4f72 },
  { skin: 0xc68642, top: 0xecf0f1, bottom: 0x2e4053, hair: 0x1b1b1b },
  { skin: 0xffdbac, top: 0x7d3c98, bottom: 0x212f3d, hair: 0xd4ac0d },
  { skin: 0x6b4226, top: 0x229954, bottom: 0x4d5656, hair: 0x0b0b0b, hat: 0xc0392b },
];

function perimeterPoint(l: WalkLoop, t: number, out: THREE.Vector3) {
  const w = l.x1 - l.x0, d = l.z1 - l.z0, p = 2 * (w + d);
  let s = ((t % p) + p) % p;
  if (s < w) out.set(l.x0 + s, 0, l.z0);
  else if ((s -= w) < d) out.set(l.x1, 0, l.z0 + s);
  else if ((s -= d) < w) out.set(l.x1 - s, 0, l.z1);
  else { s -= w; out.set(l.x0, 0, l.z1 - s); }
  out.y = terrainHeight(out.x, out.z);
  return out;
}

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
    const near = WALK_LOOPS.filter((l) => {
      const cx = (l.x0 + l.x1) / 2, cz = (l.z0 + l.z1) / 2;
      const d = Math.hypot(cx - focus.x, cz - focus.z);
      return d < 200;
    });
    if (!near.length) return;
    const loop = near[Math.floor(this.r() * near.length)];
    const p = 2 * (loop.x1 - loop.x0 + loop.z1 - loop.z0);
    const t = this.r() * p;
    const pos = perimeterPoint(loop, t, new THREE.Vector3());
    const d = pos.distanceTo(focus);
    if (d < 45 || d > 170) return;
    const model = new Humanoid(LOOKS[Math.floor(this.r() * LOOKS.length)]);
    this.scene.add(model.root);
    this.peds.push({ model, loop, t, dir: this.r() < 0.5 ? 1 : -1, speed: 1.2 + this.r() * 0.6, flee: 0, state: 'walk', ragdollTime: 0, position: pos });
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
        p.t += p.dir * sp * dt;
        perimeterPoint(p.loop, p.t, this.tmp);
        perimeterPoint(p.loop, p.t + p.dir * 0.5, this.tmp2);
        p.position.copy(this.tmp);
        p.model.root.position.copy(this.tmp);
        p.model.root.rotation.y = Math.atan2(this.tmp2.x - this.tmp.x, this.tmp2.z - this.tmp.z);
        p.model.speed01 = run ? 0.55 : 0.15;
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
