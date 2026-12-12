import * as THREE from 'three';
import { clamp, wrapAngle } from '../core/math';
import type { Car } from '../vehicles/Car';
import type { RoadGraph } from './RoadGraph';
import { DRIVE_SIDE } from '../world/CityLayout';

export type DriverMode = 'wander' | 'chase' | 'route';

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
  /** Reverse-outs in a row on the way to the same waypoint. */
  private recoveries = 0;
  private recoveryWp = -1;
  private prevNode = -1;
  private lastRoad: import('../world/CityLayout').RoadSegment | null = null;
  private curNode = -1;
  private repathTimer = 0;
  chaseTarget: THREE.Vector3 | null = null;
  chaseVelocity = new THREE.Vector3();

  constructor(readonly car: Car, private graph: RoadGraph, public mode: DriverMode) {}

  /** Start wandering from the nearest node. */
  startWander() {
    const p = this.car.position, f = this.car.forward;
    // Head for the nearest junction in front of the car, so fresh traffic does not U-turn.
    const ahead = this.graph.nearest(p.x, p.z, (n) => (n.x - p.x) * f.x + (n.z - p.z) * f.z > 2);
    const behind = this.graph.nearest(p.x, p.z, (n) => (n.x - p.x) * f.x + (n.z - p.z) * f.z <= 2);
    this.curNode = ahead.id;
    this.prevNode = behind.id;
    this.waypoints = [];
    this.wpIndex = 0;
    const lane = DRIVE_SIDE * Math.max(1.4, 2);
    this.waypoints.push(new THREE.Vector3(ahead.x + -f.z * lane, 0, ahead.z + f.x * lane));
    this.extendWander();
  }

  /**
   * The two waypoints for driving one road segment: in the lane, a few metres in from each end
   * (never a fixed fraction: 15% of a 150 m segment starts the turn 20 m early, and the car cuts
   * diagonally across the corner plot into its wall).
   */
  private pushEdge(ax: number, az: number, bx: number, bz: number) {
    const len = Math.hypot(bx - ax, bz - az) || 1;
    const t = Math.min(0.15, 6 / len);
    this.waypoints.push(this.laneOffsetPoint(ax, az, bx, bz, t));
    this.waypoints.push(this.laneOffsetPoint(ax, az, bx, bz, 1 - t));
  }

  private laneOffsetPoint(ax: number, az: number, bx: number, bz: number, t: number) {
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz) || 1;
    const rx = -dz / len, rz = dx / len; // right-hand side of travel
    return new THREE.Vector3(ax + dx * t + rx * this.laneOffset, 0, az + dz * t + rz * this.laneOffset);
  }

  private extendWander() {
    const node = this.graph.nodes[this.curNode];
    let options = node.edges.filter((e) => e.to !== this.prevNode && e.road.cls < 6);
    if (!options.length) options = node.edges.filter((e) => e.to !== this.prevNode);
    if (!options.length) options = node.edges;
    // Prefer carrying on along the same class of road.
    const cur = this.lastRoad;
    if (cur && options.length > 1 && Math.random() < 0.6) {
      const same = options.filter((e) => e.road.way === cur.way);
      if (same.length) options = same;
    }
    const e = options[Math.floor(Math.random() * options.length)];
    const next = this.graph.nodes[e.to];
    this.lastRoad = e.road;
    // Keep left (India), half a carriageway from the centre line.
    this.laneOffset = DRIVE_SIDE * Math.max(1.4, e.road.width / 4 + 0.15);
    // Two points per edge, offset into the lane.
    this.pushEdge(node.x, node.z, next.x, next.z);
    this.prevNode = this.curNode;
    this.curNode = e.to;
    this.cruise = e.road.kind === 'highway' ? 17 : e.road.kind === 'main' ? 14 : e.road.kind === 'street' ? 10 : 7;
  }

  /**
   * Drive calmly along the road network to a destination, keeping to the lane, then stop there.
   * Story cars use this (a truck the player has to tail, a contact arriving at a meet).
   */
  startRoute(x: number, z: number, cruise = 11) {
    this.mode = 'route';
    this.cruise = cruise;
    const p = this.car.position, f = this.car.forward;
    // Leave from the nearest junction ahead (as traffic does), so the car never aims across
    // open ground at a node behind it; if the best route is the other way, it loops round by road.
    const from = this.graph.nearest(p.x, p.z, (n) => (n.x - p.x) * f.x + (n.z - p.z) * f.z > 3);
    const to = this.graph.nearest(x, z);
    const ids = [from.id, ...this.graph.path(from.id, to.id).filter((id) => id !== from.id)];
    this.waypoints = [];
    this.laneOffset = DRIVE_SIDE * 1.8;
    // Pull out into the lane towards the first junction.
    this.waypoints.push(this.laneOffsetPoint(p.x, p.z, from.x, from.z, 0.85));
    for (let i = 0; i < ids.length - 1; i++) {
      const a = this.graph.nodes[ids[i]], b = this.graph.nodes[ids[i + 1]];
      this.pushEdge(a.x, a.z, b.x, b.z);
    }
    this.waypoints.push(new THREE.Vector3(x, 0, z));
    this.wpIndex = 0;
  }

  /** QA only: jump to the last few waypoints of a route. */
  skipRoute(keep = 3) {
    const i = Math.max(this.wpIndex, this.waypoints.length - keep);
    const w = this.waypoints[i], n = this.waypoints[i + 1] ?? w;
    this.wpIndex = i;
    return { x: w.x, z: w.z, heading: Math.atan2(n.x - w.x, n.z - w.z) };
  }

  /** True once a route driver has reached the end of its route. */
  get arrived() {
    return this.mode === 'route' && this.wpIndex >= this.waypoints.length;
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
  update(dt: number, obstacles: { position: THREE.Vector3; dir?: THREE.Vector3 }[]) {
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
        // Park. (Brake input below walking pace means reverse, so hold the car on the handbrake.)
        car.throttle = 0; car.brake = Math.abs(car.speed) > 1.5 ? 1 : 0; car.steer = 0; car.handbrake = 1;
        return false;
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
    if (this.mode !== 'chase') {
      const look = 6 + Math.max(0, car.speed) * 0.9;
      for (const o of obstacles) {
        if (o === car) continue;
        const rx = o.position.x - pos.x, ry = o.position.y - pos.y, rz = o.position.z - pos.z;
        const ahead = rx * car.forward.x + ry * car.forward.y + rz * car.forward.z;
        if (ahead < 1 || ahead > look) continue;
        // Oncoming street traffic keeps to its own side of the road.
        if (o.dir && o.dir.x * car.forward.x + o.dir.z * car.forward.z < -0.3) continue;
        const side = Math.abs(rx * car.forward.z - rz * car.forward.x);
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
        // Backing out and trying the same line three times has not worked: something solid is in
        // the way of this waypoint, so aim for the next one instead of ramming it for ever.
        if (this.recoveryWp === this.wpIndex) this.recoveries++;
        else { this.recoveryWp = this.wpIndex; this.recoveries = 1; }
        if (this.recoveries >= 3 && this.wpIndex < this.waypoints.length - 1) {
          this.wpIndex++;
          this.recoveries = 0;
        }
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
    } else if (desiredSpeed < 0.5 && Math.abs(sp) < 1.5) {
      // Asked to stand still (queue, obstacle, pulling up): hold, do not creep or reverse.
      car.throttle = 0;
      car.brake = 0;
      car.steer = steer;
      car.handbrake = 1;
      return blocked;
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
