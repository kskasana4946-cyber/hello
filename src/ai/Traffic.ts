import * as THREE from 'three';
import type { Physics } from '../physics/Physics';
import { Car, CAR_SPECS, makeContactPad, type CarKind } from '../vehicles/Car';
import { Plane, planeSpec } from '../vehicles/Plane';
import type { PlaneLivery } from '../vehicles/PlaneModel';
import type { Vehicle } from '../vehicles/Vehicle';
import { detailColors, isDetailKind } from '../vehicles/DetailCar';
import { DRIVE_SIDE, roadsNear, terrainHeight } from '../world/CityLayout';
import { Driver } from './Driver';
import type { RoadGraph } from './RoadGraph';

const COLORS = [0xecf0f1, 0xecf0f1, 0xc0c4c8, 0x7f8c8d, 0xc0392b, 0x2c3e50, 0x2980b9, 0x1e1e1e, 0xb8a27a, 0x6e2c00];

/** Ambient traffic mix for Bhiwadi's roads (weights). */
const TRAFFIC_MIX: [CarKind, number][] = [
  ['hatch', 30], ['sedan', 14], ['auto', 16], ['erick', 6], ['van', 6], ['truck', 9], ['bus', 5], ['tractor', 5], ['coupe', 6], ['courier', 3],
];
/** Everything the spawner can make (cheats, random spawns). */
export const ALL_KINDS: CarKind[] = ['hatch', 'sedan', 'auto', 'erick', 'van', 'truck', 'bus', 'tractor', 'coupe', 'courier', 'bike', 'scooter'];
/** Crashed street traffic kept around at once (the oldest goes first). */
const MAX_WRECKS = 10;

/** Weighted random kind that differs from the last few picks, so traffic never looks cloned. */
export class KindPicker {
  private recent: CarKind[] = [];
  constructor(private mix: [CarKind, number][]) {}
  next(): CarKind {
    const pool = this.mix.filter(([k]) => !this.recent.includes(k));
    const list = pool.length ? pool : this.mix;
    let t = Math.random() * list.reduce((s, [, w]) => s + w, 0);
    let kind = list[0][0];
    for (const [k, w] of list) { if ((t -= w) <= 0) { kind = k; break; } }
    this.recent.push(kind);
    if (this.recent.length > 2) this.recent.shift();
    return kind;
  }
}

export interface ManagedCar<V extends Vehicle = Vehicle> {
  car: V;
  driver: Driver | null;
  /** 'wreck': street traffic that was hit and became a physics vehicle (it stays where it ends up). */
  role: 'traffic' | 'police' | 'parked' | 'player' | 'wreck';
  /** Traffic: seconds lost (stuck or upside down). Wrecks: seconds since the crash. */
  despawnTimer: number;
}
/** A managed road vehicle (everything but the aircraft). */
export type ManagedRoadCar = ManagedCar<Car>;

/**
 * Owns every vehicle in the world and keeps a ring of ambient traffic around the player.
 */
export class VehicleManager {
  readonly cars: ManagedCar[] = [];
  trafficTarget = 9;
  private spawnTimer = 0;

  constructor(private physics: Physics, private scene: THREE.Scene, readonly graph: RoadGraph) {}

  private picker = new KindPicker(TRAFFIC_MIX);

  spawn(kind: CarKind, pos: THREE.Vector3, heading: number, role: ManagedCar['role'], color?: number, alt?: [number, number]): ManagedRoadCar {
    const spec = { ...CAR_SPECS[kind], color: color ?? (kind === 'police' ? 0x1b2a4a : kind === 'courier' ? 0x1f7a7a : COLORS[Math.floor(Math.random() * COLORS.length)]) };
    if (isDetailKind(kind)) {
      const [paint, a1, a2] = detailColors(kind);
      spec.color = color ?? paint;
      spec.alt = alt ?? [a1, a2];
    }
    if (role === 'wreck') this.makeRoomForWreck();
    // Start at (or just above) ride height: a lorry or bus dropped in at a car's height starts
    // half sunk into the road and pops out of it.
    const sh = spec.shape;
    const ride = terrainHeight(pos.x, pos.z) + sh.halfHeight * 0.55 + 0.26 + sh.wheelRadius + 0.05;
    if (pos.y < ride && pos.y > ride - 2) pos = pos.clone().setY(ride);
    const car = new Car(this.physics, this.scene, spec, pos, heading);
    const m: ManagedRoadCar = { car, driver: null, role, despawnTimer: 0 };
    this.cars.push(m);
    return m;
  }

  /** A light aircraft, parked (it never joins traffic). */
  spawnPlane(livery: PlaneLivery, pos: THREE.Vector3, heading: number): ManagedCar<Plane> {
    const plane = new Plane(this.physics, this.scene, planeSpec(livery), pos, heading, makeContactPad());
    const m: ManagedCar<Plane> = { car: plane, driver: null, role: 'parked', despawnTimer: 0 };
    this.cars.push(m);
    return m;
  }

  /** The aircraft among the managed vehicles. */
  planes(): ManagedCar<Plane>[] {
    return this.cars.filter((m): m is ManagedCar<Plane> => m.car instanceof Plane);
  }

  remove(m: ManagedCar) {
    m.car.dispose();
    const i = this.cars.indexOf(m);
    if (i >= 0) this.cars.splice(i, 1);
  }

  /** Find a spawn point in a lane, in a distance band from `from`, preferably off-camera. */
  findRoadSpawn(from: THREE.Vector3, minD: number, maxD: number, camFwd?: THREE.Vector3, allowLanes = false) {
    const segs = roadsNear(from.x, from.z, maxD).filter((r) => (allowLanes || r.cls < 6) && Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) > 8);
    if (!segs.length) return null;
    for (let attempt = 0; attempt < 40; attempt++) {
      const r = segs[Math.floor(Math.random() * segs.length)];
      const dir = Math.random() < 0.5 ? 1 : -1;
      const ax = dir > 0 ? r.a.x : r.b.x, az = dir > 0 ? r.a.z : r.b.z;
      const dx = (r.b.x - r.a.x) * dir, dz = (r.b.z - r.a.z) * dir, len = Math.hypot(dx, dz);
      const t = 0.2 + Math.random() * 0.6;
      const lane = DRIVE_SIDE * Math.max(1.4, r.width / 4 + 0.15);
      const x = ax + dx * t + (-dz / len) * lane, z = az + dz * t + (dx / len) * lane;
      const d = Math.hypot(x - from.x, z - from.z);
      if (d < minD || d > maxD) continue;
      if (camFwd && attempt < 30) {
        const rel = new THREE.Vector3(x - from.x, 0, z - from.z).normalize();
        if (rel.dot(camFwd) > 0.35 && d < 180) continue;
      }
      if (this.cars.some((c) => c.car.position.distanceToSquared(new THREE.Vector3(x, c.car.position.y, z)) < 15 * 15)) continue;
      return { pos: new THREE.Vector3(x, terrainHeight(x, z) + 1.1, z), heading: Math.atan2(dx, dz) };
    }
    return null;
  }

  /** Over the limit of wrecks: the one crashed longest ago goes. */
  private makeRoomForWreck() {
    const wrecks = this.cars.filter((m) => m.role === 'wreck');
    if (wrecks.length < MAX_WRECKS) return;
    wrecks.sort((a, b) => b.despawnTimer - a.despawnTimer);
    this.remove(wrecks[0]);
  }

  updateTraffic(dt: number, focus: THREE.Vector3, camFwd: THREE.Vector3) {
    // Despawn distant traffic, keep the count topped up.
    for (const m of [...this.cars]) {
      if (m.role === 'wreck') {
        // A crash stays where it happened for a while; it is cleared once well out of the way.
        m.despawnTimer += dt;
        const d = m.car.position.distanceTo(focus);
        if (d > 220 || (m.despawnTimer > 90 && d > 60) || m.car.position.y < -20) this.remove(m);
        continue;
      }
      if (m.role !== 'traffic') continue;
      const d = m.car.position.distanceTo(focus);
      const lost = m.car.position.y < -20 || m.car.upsideDown;
      if (lost) m.despawnTimer += dt; else m.despawnTimer = 0;
      if (d > 330 || (lost && m.despawnTimer > 4 && d > 40)) this.remove(m);
    }
    this.spawnTimer -= dt;
    const traffic = this.cars.filter((c) => c.role === 'traffic').length;
    if (traffic < this.trafficTarget && this.spawnTimer <= 0) {
      this.spawnTimer = 0.4;
      const s = this.findRoadSpawn(focus, 70, 260, camFwd);
      if (s) {
        const kind = this.picker.next();
        const m = this.spawn(kind, s.pos, s.heading, 'traffic');
        m.driver = new Driver(m.car, this.graph, 'wander');
        m.driver.startWander();
        m.car.occupied = true;
      }
    }
  }
}
