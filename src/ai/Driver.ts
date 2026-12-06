import * as THREE from 'three';
import { clamp, wrapAngle } from '../core/math';
import type { Car } from '../vehicles/Car';
import type { RoadGraph } from './RoadGraph';

export type DriverMode = 'wander' | 'chase';

/**
 * AI driver shared by traffic and police. Follows a list of waypoints with pure-pursuit
 * steering, slows for corners and obstacles, and recovers when stuck by reversing.
 */
export class Driver {
  waypoints: THREE.Vector3[] = [];
  private wpIndex = 0;
  cruise = 13;
  laneOffset = 3;
  private stuckTime = 0;
  private reverseTime = 0;
  private prevNode = -1;
  private curNode = -1;
  private repathTimer = 0;
  chaseTarget: THREE.Vector3 | null = null;
  chaseVelocity = new THREE.Vector3();

  constructor(readonly car: Car, private graph: RoadGraph, public mode: DriverMode) {}

  /** Start wandering from the nearest node. */
  startWander() {
    const n = this.graph.nearest(this.car.position.x, this.car.position.z);
    this.curNode = n.id;
    this.prevNode = -1;
    this.waypoints = [];
    this.wpIndex = 0;
    this.extendWander();
  }

  private laneOffsetPoint(ax: number, az: number, bx: number, bz: number, t: number) {
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz) || 1;
    const rx = -dz / len, rz = dx / len; // right-hand side of travel
    return new THREE.Vector3(ax + dx * t + rx * this.laneOffset, 0, az + dz * t + rz * this.laneOffset);
  }

  private extendWander() {
    const node = this.graph.nodes[this.curNode];
    let options = node.edges.filter((e) => e.to !== this.prevNode && e.road.kind !== 'pier');
    if (!options.length) options = node.edges;
    const e = options[Math.floor(Math.random() * options.length)];
    const next = this.graph.nodes[e.to];
    // Two points per edge, offset into the right-hand lane.
    this.waypoints.push(this.laneOffsetPoint(node.x, node.z, next.x, next.z, 0.15));
    this.waypoints.push(this.laneOffsetPoint(node.x, node.z, next.x, next.z, 0.85));
    this.prevNode = this.curNode;
    this.curNode = e.to;
    if (e.road.kind === 'highway') this.cruise = 20;
    else this.cruise = 13;
  }

  private repathChase() {
    if (!this.chaseTarget) return;
    const from = this.graph.nearest(this.car.position.x, this.car.position.z);
    const to = this.graph.nearest(this.chaseTarget.x, this.chaseTarget.z);
    const ids = this.graph.path(from.id, to.id);
    this.waypoints = ids.map((i) => new THREE.Vector3(this.graph.nodes[i].x, 0, this.graph.nodes[i].z));
    this.wpIndex = 0;
    // Skip the first node if it is behind us.
    if (this.waypoints.length > 1) {
      const toFirst = this.waypoints[0].clone().sub(this.car.position).setY(0);
      if (toFirst.dot(this.car.forward) < 0) this.wpIndex = 1;
    }
  }

  /** Returns true if the driver considers itself blocked by an obstacle in front. */
  update(dt: number, obstacles: { position: THREE.Vector3 }[]) {
    const car = this.car;
    const pos = car.position;
    let target: THREE.Vector3 | null = null;
    let desiredSpeed = this.cruise;

    if (this.mode === 'chase' && this.chaseTarget) {
      const d = pos.distanceTo(this.chaseTarget);
      this.repathTimer -= dt;
      if (d < 45) {
        // Direct pursuit with lead.
        target = this.chaseTarget.clone().addScaledVector(this.chaseVelocity, clamp(d / 30, 0, 1));
        desiredSpeed = clamp(d * 0.9, 6, 40);
        // A suspect on foot (or stopped): pull up alongside for the arrest instead of running them over.
        if (this.chaseVelocity.length() < 4 && d < 16) desiredSpeed = clamp((d - 5) * 0.7, 0, 6);
      } else {
        if (this.repathTimer <= 0 || this.wpIndex >= this.waypoints.length) {
          this.repathTimer = 2;
          this.repathChase();
        }
        desiredSpeed = 34;
      }
    }
    if (!target) {
      while (this.wpIndex < this.waypoints.length) {
        const wp = this.waypoints[this.wpIndex];
        const dx = wp.x - pos.x, dz = wp.z - pos.z;
        if (dx * dx + dz * dz < 64) this.wpIndex++;
        else break;
      }
      if (this.mode === 'wander' && this.waypoints.length - this.wpIndex < 3) this.extendWander();
      if (this.wpIndex >= this.waypoints.length) {
        car.throttle = 0; car.brake = 1; car.steer = 0;
        return;
      }
      target = this.waypoints[this.wpIndex];
      // Corner speed: look at the angle to the waypoint after this one.
      const after = this.waypoints[this.wpIndex + 1];
      if (after) {
        const a1 = Math.atan2(target.x - pos.x, target.z - pos.z);
        const a2 = Math.atan2(after.x - target.x, after.z - target.z);
        const turn = Math.abs(wrapAngle(a2 - a1));
        const distToCorner = Math.hypot(target.x - pos.x, target.z - pos.z);
        if (turn > 0.6 && distToCorner < 30) desiredSpeed = Math.min(desiredSpeed, this.mode === 'chase' ? 15 : 8);
      }
    }

    const angTo = Math.atan2(target.x - pos.x, target.z - pos.z);
    const err = wrapAngle(angTo - car.heading);
    // Steering: positive "right" input turns clockwise seen from above (toward -X when facing +Z).
    let steer = clamp(-err * 1.8, -1, 1);

    // Obstacles ahead (other cars, pedestrians, the player).
    let blocked = false;
    if (this.mode === 'wander') {
      const look = 6 + Math.max(0, car.speed) * 0.9;
      for (const o of obstacles) {
        const rel = o.position.clone().sub(pos);
        const ahead = rel.dot(car.forward);
        if (ahead < 1 || ahead > look) continue;
        const side = Math.abs(rel.x * car.forward.z - rel.z * car.forward.x);
        if (side < 2.4) {
          blocked = true;
          desiredSpeed = Math.min(desiredSpeed, Math.max(0, (ahead - 5) * 0.8));
        }
      }
    }

    // Reverse-out when stuck.
    if (this.reverseTime > 0) {
      this.reverseTime -= dt;
      car.throttle = 0;
      car.brake = 1;
      car.steer = -steer;
      car.handbrake = 0;
      return blocked;
    }
    const sp = car.speed;
    if (!blocked && desiredSpeed > 3 && Math.abs(sp) < 1) {
      this.stuckTime += dt;
      if (this.stuckTime > 2.2) {
        this.stuckTime = 0;
        this.reverseTime = 1.6;
      }
    } else this.stuckTime = 0;

    // Sharp angle: slow down to turn.
    if (Math.abs(err) > 1.2) desiredSpeed = Math.min(desiredSpeed, 7);
    if (sp < desiredSpeed - 1) {
      car.throttle = clamp((desiredSpeed - sp) / 6, 0.3, 1);
      car.brake = 0;
    } else if (sp > desiredSpeed + 2) {
      car.throttle = 0;
      car.brake = clamp((sp - desiredSpeed) / 6, 0.2, 1);
    } else {
      car.throttle = 0.15;
      car.brake = 0;
    }
    if (sp < -0.5 && car.brake > 0) car.brake = 0; // never "brake" into reverse while recovering
    car.steer = steer;
    car.handbrake = 0;
    return blocked;
  }
}
