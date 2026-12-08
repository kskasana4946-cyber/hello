import * as THREE from 'three';
import type { Physics } from '../physics/Physics';
import { Driver } from './Driver';
import type { ManagedCar, VehicleManager } from './Traffic';

/**
 * Spawns and directs police cruisers according to the wanted level, decides whether the player
 * is currently seen, and handles getting busted.
 */
export class PoliceForce {
  private spawnTimer = 0;
  bustProgress = 0;

  constructor(private vehicles: VehicleManager, private physics: Physics) {}

  get units(): ManagedCar[] {
    return this.vehicles.cars.filter((c) => c.role === 'police');
  }

  /**
   * @returns seen: any officer currently has eyes on the target; busted: arrest completed.
   */
  update(dt: number, stars: number, target: THREE.Vector3, targetVel: THREE.Vector3, playerSpeed: number, camFwd: THREE.Vector3) {
    const units = this.units;
    const want = stars === 0 ? 0 : [0, 1, 2, 3, 4, 5][stars];
    this.spawnTimer -= dt;
    if (units.length < want && this.spawnTimer <= 0) {
      this.spawnTimer = 3;
      const s = this.vehicles.findRoadSpawn(target, 110, 220, camFwd);
      if (s) {
        const m = this.vehicles.spawn('police', s.pos, s.heading, 'police');
        m.car.occupied = true;
        m.driver = new Driver(m.car, this.vehicles.graph, 'chase');
        m.driver.chaseTarget = target.clone();
      }
    }

    let seen = false;
    let closest = Infinity;
    for (const m of units) {
      const car = m.car;
      const d = car.position.distanceTo(target);
      if (stars > 0) {
        if (!m.driver) continue;
        m.driver.mode = 'chase';
        m.driver.chaseTarget = target.clone();
        m.driver.chaseVelocity.copy(targetVel);
        car.sirenOn = true;
        if (d < 80) {
          const from = car.position.clone().add(new THREE.Vector3(0, 1.4, 0));
          const to = target.clone().add(new THREE.Vector3(0, 1, 0));
          const dir = to.clone().sub(from);
          const len = dir.length();
          const hit = this.physics.raycast(from, dir.normalize(), len, true);
          if (!hit) seen = true;
        }
        closest = Math.min(closest, d);
      } else {
        // Stand down: wander off and despawn out of sight.
        car.sirenOn = false;
        if (m.driver && m.driver.mode === 'chase') {
          m.driver.mode = 'wander';
          m.driver.startWander();
        }
        m.despawnTimer += dt;
        if (d > 160 || m.despawnTimer > 40) this.vehicles.remove(m);
      }
      if (car.upsideDown || car.position.y < -15) {
        m.despawnTimer += dt;
        if (m.despawnTimer > 5) this.vehicles.remove(m);
      }
    }

    // Busted: a cruiser right next to a (nearly) stopped player for a few seconds.
    let busted = false;
    if (stars > 0 && closest < 7 && Math.abs(playerSpeed) < 2.2) {
      this.bustProgress += dt / 2.6;
      if (this.bustProgress >= 1) { busted = true; this.bustProgress = 0; }
    } else this.bustProgress = Math.max(0, this.bustProgress - dt);
    return { seen, busted };
  }

  despawnAll() {
    for (const m of this.units) this.vehicles.remove(m);
    this.bustProgress = 0;
  }
}
