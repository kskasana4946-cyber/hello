import { LOCATIONS, type Location } from '../world/CityLayout';

export interface CourierJob {
  from: Location;
  to: Location;
  stage: 'pickup' | 'deliver';
  pay: number;
  par: number; // seconds for the speed bonus
  elapsed: number;
  damage: number; // 0..1 parcel damage
}

/**
 * The repeatable courier loop: collect a parcel at one business, deliver it to another. Pay
 * scales with distance; a par time earns a bonus and hard crashes dent the parcel (and the pay).
 */
export class CourierJobs {
  job: CourierJob | null = null;
  completed = 0;
  private lastTo: string | null = null;

  start(near: { x: number; z: number }): CourierJob {
    const spots = Object.values(LOCATIONS).filter((l) => l.courier);
    // Pickup: one of the three closest spots (not the last drop-off), drop-off: anywhere else.
    const sorted = [...spots].sort((a, b) => Math.hypot(a.x - near.x, a.z - near.z) - Math.hypot(b.x - near.x, b.z - near.z));
    const pickPool = sorted.filter((s) => s.id !== this.lastTo).slice(0, 3);
    const from = pickPool[Math.floor(Math.random() * pickPool.length)];
    const dropPool = spots.filter((s) => s.id !== from.id && Math.hypot(s.x - from.x, s.z - from.z) > 250);
    const to = dropPool[Math.floor(Math.random() * dropPool.length)] ?? spots.find((s) => s.id !== from.id)!;
    const dist = Math.hypot(to.x - from.x, to.z - from.z);
    this.job = { from, to, stage: 'pickup', pay: Math.round(60 + dist * 0.18), par: Math.round(25 + dist / 11), elapsed: 0, damage: 0 };
    return this.job;
  }

  cancel() {
    this.job = null;
  }

  /** Record an impact while carrying the parcel. */
  impact(strength: number) {
    if (this.job?.stage === 'deliver' && strength > 7) this.job.damage = Math.min(1, this.job.damage + (strength - 7) * 0.025);
  }

  get target() {
    if (!this.job) return null;
    return this.job.stage === 'pickup' ? this.job.from : this.job.to;
  }

  /**
   * @returns a completion result when the parcel is delivered.
   */
  update(dt: number, p: { x: number; z: number }): { pay: number; bonus: number; penalty: number } | 'picked' | null {
    const j = this.job;
    if (!j) return null;
    if (j.stage === 'deliver') j.elapsed += dt;
    const t = this.target!;
    if (Math.hypot(p.x - t.x, p.z - t.z) > 9) return null;
    if (j.stage === 'pickup') {
      j.stage = 'deliver';
      j.elapsed = 0;
      return 'picked';
    }
    const bonus = j.elapsed <= j.par ? Math.round(j.pay * 0.5) : 0;
    const penalty = Math.round(j.pay * j.damage * 0.8);
    this.lastTo = j.to.id;
    this.job = null;
    this.completed++;
    return { pay: j.pay, bonus, penalty };
  }
}
