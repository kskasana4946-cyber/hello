import type { EventBus } from '../core/EventBus';

/** Heat needed for each star (index = stars). */
const STAR_HEAT = [0, 10, 40, 90, 160, 250];

/**
 * Police attention. Reckless acts add heat; heat maps to 0-5 stars. Stars decay one at a time
 * while no officer has line of sight for long enough ("searching" phase).
 */
export class Wanted {
  heat = 0;
  stars = 0;
  /** Seconds since police last saw the player. */
  unseen = 0;
  searching = false;
  /** Missions can pin a minimum level until an objective completes. */
  lockedMin = 0;
  private cooldown = new Map<string, number>();

  constructor(private events: EventBus) {}

  get loseTime() {
    return 9 + this.stars * 4;
  }

  /** Add heat. `key` rate-limits repeated sources (e.g. "speeding"). */
  add(amount: number, reason: string, key?: string, cooldownSec = 4) {
    if (key) {
      const c = this.cooldown.get(key) ?? 0;
      if (c > 0) return;
      this.cooldown.set(key, cooldownSec);
    }
    this.heat = Math.min(STAR_HEAT[5] + 50, this.heat + amount);
    this.unseen = 0;
    this.recompute(reason);
  }

  set(stars: number) {
    this.heat = STAR_HEAT[stars] + (stars > 0 ? 5 : 0);
    this.unseen = 0;
    this.recompute('');
  }

  clear() {
    this.lockedMin = 0;
    this.set(0);
  }

  private recompute(reason: string) {
    let s = 0;
    for (let i = 1; i < STAR_HEAT.length; i++) if (this.heat >= STAR_HEAT[i]) s = i;
    s = Math.max(s, this.lockedMin);
    if (s !== this.stars) {
      const prev = this.stars;
      this.stars = s;
      this.events.emit('wantedChanged', { stars: s, previous: prev });
      if (s > prev && reason) this.events.emit('toast', { text: `${reason} — police attention rising`, kind: 'warn' });
    }
  }

  update(dt: number, seenByPolice: boolean) {
    for (const [k, v] of this.cooldown) this.cooldown.set(k, v - dt);
    if (this.stars === 0) {
      this.heat = Math.max(0, this.heat - dt * 2);
      this.searching = false;
      return;
    }
    if (seenByPolice) {
      this.unseen = 0;
      this.searching = false;
    } else {
      this.unseen += dt;
      this.searching = this.unseen > 2;
      if (this.unseen > this.loseTime && this.stars > this.lockedMin) {
        this.unseen = 0;
        const next = this.stars - 1;
        this.heat = next > 0 ? STAR_HEAT[next] + 1 : 0;
        this.recompute('');
        if (next === 0) this.events.emit('toast', { text: 'You lost the police', kind: 'good' });
      }
    }
  }
}
