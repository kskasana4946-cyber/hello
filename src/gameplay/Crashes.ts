import * as THREE from 'three';
import { clamp } from '../core/math';
import type { Physics, VehicleContact } from '../physics/Physics';
import { Car } from '../vehicles/Car';
import type { VehicleManager } from '../ai/Traffic';
import type { StreetTraffic } from '../ai/StreetTraffic';
import type { Pedestrians } from '../ai/Pedestrians';

/**
 * Vehicle-on-vehicle crashes, on top of what the solver does by itself.
 *
 * Masses do most of the work: every physics vehicle has its real mass, so a 170 kg motorcycle
 * barely moves a 1,400 kg car it rides into, and the car shrugs off most of a hit on a bike.
 * What the solver can't do on its own is handled here, right after each physics step:
 *
 *  - Street traffic near the player has kinematic stand-in bodies (infinite mass to the solver).
 *    A real hit (the contact listener made it a sensor) swaps the stand-in for a physics vehicle
 *    of the same kind, moving as it was, and the momentum is exchanged with the real masses.
 *  - A much heavier vehicle ramming a much lighter one (m1·v1 ≫ m2·v2, above LAUNCH_SPEED) throws
 *    it: an upward and onward impulse scaled by the mass share m1 / (m1 + m2), and a tumbling spin.
 *    The pair ignore each other for a moment, so the light one clears the bumper instead of being
 *    pinned upright to it (which is what the solver alone does).
 *  - A light vehicle ramming a much heavier one stops dead at its nose and pitches over it.
 *  - Whoever was riding a two-wheeler that is swapped in comes off it, flying on with the speed
 *    they had (or were hit with). The player's own rider is thrown by the game (see Game).
 */

/** The heavier vehicle must outweigh the lighter one this many times to throw it. */
const LAUNCH_RATIO = 2.5;
/** ...and close on it at least this fast (m/s). */
const LAUNCH_SPEED = 8;
/** Bounce in the momentum exchange done here (for stand-ins, which the solver let through). */
const RESTITUTION = 0.2;
/** Physics steps a thrown vehicle and what threw it ignore each other. */
const IGNORE_STEPS = 12;
/** ...and a thrown rider and the vehicles involved. */
const RIDER_IGNORE_STEPS = 18;

const _imp = new THREE.Vector3();
const _w = new THREE.Vector3();
const _at = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _pre = new THREE.Vector3();

export class Crashes {
  /** Riders the player's vehicle knocked off in the last step (for the wanted level). */
  ridersThrownByPlayer = 0;
  /** Vehicles thrown into the air in the last step (QA). */
  readonly launched: Car[] = [];
  /** Stand-ins already swapped this step (a second contact with one goes to its replacement). */
  private swapped = new Map<unknown, Car>();
  /** Pairs already dealt with this step (Jolt can report a pair more than once). */
  private handled: Car[] = [];

  constructor(private physics: Physics, private vehicles: VehicleManager, private flow: StreetTraffic, private peds: Pedestrians) {}

  /** Call right after each physics step, before the vehicles read their new state back. */
  resolve(player: Car | null) {
    this.ridersThrownByPlayer = 0;
    this.launched.length = 0;
    const list = this.physics.vehicleContacts;
    if (!list.length) return;
    this.swapped.clear();
    this.handled.length = 0;
    for (const c of list) this.handle(c, player);
  }

  private handle(c: VehicleContact, player: Car | null) {
    const A = c.a.owner;
    if (!(A instanceof Car) || A.removed) return;
    let B: Car;
    let riders = 0;
    _pre.set(c.vbx, c.vby, c.vbz);
    if (c.b.owner instanceof Car) {
      B = c.b.owner;
      if (B.removed) return;
    } else {
      const prior = this.swapped.get(c.b.owner);
      if (prior) B = prior;
      else {
        // A stand-in the listener let through: swap in a physics vehicle, moving as it was.
        const k = this.flow.knockOut(c.b.owner);
        if (!k) return;
        B = this.vehicles.spawn(k.kind, k.position, k.yaw, 'wreck', k.paint, k.alt).car;
        B.setMotion(_pre);
        this.swapped.set(c.b.owner, B);
        // A two-wheeler's riders come off; people in a car, rickshaw or bus stay in their seats
        // (and the driver stands on the brakes).
        riders = k.riders;
        B.occupied = riders === 0;
        if (B.occupied) B.handbrake = 1;
      }
    }
    if (this.seen(A, B)) return;

    const mA = c.a.mass, mB = c.b.mass;
    if (c.sensor) {
      // The solver let this one pass: exchange the momentum here, with the real masses.
      const j = ((1 + RESTITUTION) * Math.max(0, c.closing) * mA * mB) / (mA + mB);
      A.addImpulse(_imp.set(-c.nx * j, -c.ny * j, -c.nz * j));
      B.addImpulse(_imp.set(c.nx * j, c.ny * j, c.nz * j));
      // (The replacement was made where the stand-in overlapped A: let them separate.)
      if (c.closing >= 6) this.physics.ignoreContacts(A.body, B.body, IGNORE_STEPS);
    }

    const heavyIsA = mA >= mB;
    const H = heavyIsA ? A : B, L = heavyIsA ? B : A;
    const mH = heavyIsA ? mA : mB, mL = heavyIsA ? mB : mA;
    if (mH >= LAUNCH_RATIO * mL && c.closing >= LAUNCH_SPEED) {
      // Each one's momentum towards the other before the hit (the normal points from A to B).
      const s = heavyIsA ? 1 : -1;
      const vHx = heavyIsA ? c.vax : c.vbx, vHy = heavyIsA ? c.vay : c.vby, vHz = heavyIsA ? c.vaz : c.vbz;
      const vLx = heavyIsA ? c.vbx : c.vax, vLy = heavyIsA ? c.vby : c.vay, vLz = heavyIsA ? c.vbz : c.vaz;
      const pH = mH * Math.max(0, (vHx * c.nx + vHy * c.ny + vHz * c.nz) * s);
      const pL = mL * Math.max(0, -(vLx * c.nx + vLy * c.ny + vLz * c.nz) * s);
      if (pH >= 2 * pL) this.launch(H, L, mH, mL, c.nx * s, c.nz * s, c.closing, vHx, vHz);
      else if (pL > pH) this.pitchOver(L, mL, vLx, vLz, c.closing);
    }

    if (riders) {
      this.throwRiders(B, riders, _pre, A);
      if (A === player) this.ridersThrownByPlayer += riders;
    }
  }

  /**
   * The heavy one throws the light one: up, and on along the hit and the heavy one's travel, with
   * a tumble (the wheels are knocked from under it, so its top turns back over the bumper).
   */
  private launch(H: Car, L: Car, mH: number, mL: number, nx: number, nz: number, vc: number, vHx: number, vHz: number) {
    const share = mH / (mH + mL);
    // A bike flies; a car knocked by a lorry mostly slides.
    const lift = clamp(1 - (mL - 160) / 1400, 0.2, 1);
    let dx = nx, dz = nz;
    let k = Math.hypot(dx, dz);
    if (k < 1e-3) { dx = vHx; dz = vHz; k = Math.hypot(dx, dz) || 1; }
    dx /= k; dz /= k;
    const sH = Math.hypot(vHx, vHz);
    if (sH > 0.5) {
      dx = 0.55 * dx + (0.45 * vHx) / sH;
      dz = 0.55 * dz + (0.45 * vHz) / sH;
      k = Math.hypot(dx, dz) || 1;
      dx /= k; dz /= k;
    }
    const vUp = Math.min(9, 0.4 * vc * share * lift + 1);
    const vOn = 0.3 * vc * share;
    L.addImpulse(_imp.set(dx * vOn * mL, vUp * mL, dz * vOn * mL));
    // The heavy one pays for the shove along the road (the lift goes into the road through its wheels).
    H.addImpulse(_imp.set(-dx * vOn * mL, 0, -dz * vOn * mL));
    const w = Math.min(11, 0.45 * vc * share) * lift;
    _w.set(-dz * w + (Math.random() - 0.5) * w * 0.5, (Math.random() - 0.5) * w * 0.6, dx * w + (Math.random() - 0.5) * w * 0.5);
    L.addSpin(_w);
    L.startTumble(2.5);
    this.physics.ignoreContacts(H.body, L.body, IGNORE_STEPS);
    this.launched.push(L);
  }

  /** A light vehicle rams something far heavier: its nose stops dead and the rest carries on over it. */
  private pitchOver(L: Car, mL: number, vx: number, vz: number, vc: number) {
    let dx = vx, dz = vz;
    const k = Math.hypot(dx, dz);
    if (k < 0.5) { dx = L.forward.x; dz = L.forward.z; } else { dx /= k; dz /= k; }
    const lift = clamp(1 - (mL - 160) / 1400, 0.2, 1);
    const w = Math.min(9, 0.35 * vc) * lift;
    L.addSpin(_w.set(dz * w, 0, -dx * w));
    L.addImpulse(_imp.set(0, Math.min(3.5, 0.12 * vc) * lift * mL, 0));
    L.startTumble(2);
  }

  /**
   * The people on a two-wheeler that was hit come off it, flying on with whichever is greater: the
   * speed they had, or the speed it was knocked to. A pillion goes a little behind and slower.
   */
  private throwRiders(car: Car, n: number, pre: THREE.Vector3, other: Car) {
    const post = car.body.GetLinearVelocity();
    const px = post.GetX(), py = post.GetY(), pz = post.GetZ();
    const v = px * px + py * py + pz * pz > pre.lengthSq() ? _vel.set(px, py, pz) : _vel.copy(pre);
    const hs = Math.hypot(v.x, v.z);
    if (hs > 22) { v.x *= 22 / hs; v.z *= 22 / hs; }
    const up = Math.max(0, v.y) + Math.min(7, 2.5 + 0.12 * Math.min(hs, 22));
    const fx = car.forward.x, fz = car.forward.z;
    for (let i = 0; i < n; i++) {
      const back = i * 0.5, k = 1 - i * 0.1;
      _at.set(car.position.x - fx * back, car.position.y - 0.35, car.position.z - fz * back);
      const vel = _imp.set(v.x * k + (Math.random() - 0.5) * 0.8, up * k, v.z * k + (Math.random() - 0.5) * 0.8);
      const body = this.peds.throwRider(_at, vel, car.heading);
      this.physics.ignoreContacts(body, car.body, RIDER_IGNORE_STEPS);
      this.physics.ignoreContacts(body, other.body, RIDER_IGNORE_STEPS);
    }
  }

  private seen(a: Car, b: Car) {
    const h = this.handled;
    for (let i = 0; i < h.length; i += 2) if ((h[i] === a && h[i + 1] === b) || (h[i] === b && h[i + 1] === a)) return true;
    h.push(a, b);
    return false;
  }
}
