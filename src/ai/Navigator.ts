import type { RoadGraph } from './RoadGraph';

export type NavArrow = 'straight' | 'slight-left' | 'left' | 'sharp-left' | 'slight-right' | 'right' | 'sharp-right' | 'uturn' | 'arrive';

export interface NavStep {
  arrow: NavArrow;
  /** Metres to the manoeuvre. */
  dist: number;
  /** "Turn left onto Alwar Bypass Road". */
  text: string;
  /** Metres left along the route to the destination. */
  remaining: number;
}

type P = { x: number; z: number };

/**
 * Turn-by-turn directions along the road network, as a phone's navigation app gives them: the
 * shortest route by road (A* over the street graph), redrawn when the player leaves it, and the
 * next real manoeuvre (a junction where the route turns, not every bend in a curving street)
 * with its distance and the name of the road it turns onto.
 */
export class Navigator {
  /** The route as a polyline from the player to the destination (null with no destination). */
  route: P[] | null = null;
  step: NavStep | null = null;
  /** Road name of each route segment (segment i runs route[i] -> route[i + 1]). */
  private names: string[] = [];
  /** Node degree at each route point (junctions have 3 or more roads). */
  private degree: number[] = [];
  private dest: P | null = null;
  private progress = 0;
  private rerouteIn = 0;

  constructor(private graph: RoadGraph) {}

  clear() {
    this.route = null;
    this.step = null;
    this.dest = null;
  }

  update(dt: number, px: number, pz: number, dest: P | null) {
    if (!dest) { this.clear(); return; }
    this.rerouteIn -= dt;
    const moved = !this.dest || Math.hypot(dest.x - this.dest.x, dest.z - this.dest.z) > 12;
    if (moved || !this.route) {
      this.plan(px, pz, dest);
    } else {
      // Where along the route the player is, and how far off it.
      const off = this.locate(px, pz);
      if (off > 35 && this.rerouteIn <= 0) this.plan(px, pz, dest);
    }
    if (this.route) this.step = this.nextStep(px, pz);
  }

  private plan(px: number, pz: number, dest: P) {
    this.dest = { x: dest.x, z: dest.z };
    this.rerouteIn = 2;
    this.progress = 0;
    const g = this.graph;
    const from = g.nearest(px, pz), to = g.nearest(dest.x, dest.z);
    const ids = g.path(from.id, to.id);
    // Already on the first stretch of road (the nearest junction is behind): start from the next
    // one, or the first instruction would be a U-turn back to it. The same at the far end.
    const on = (q: P, a: number, b: number) => segDist(q.x, q.z, g.nodes[a], g.nodes[b]) < 18;
    if (ids.length > 1 && on({ x: px, z: pz }, ids[0], ids[1])) ids.shift();
    if (ids.length > 1 && on(dest, ids[ids.length - 2], ids[ids.length - 1])) ids.pop();
    const pts: P[] = [{ x: px, z: pz }];
    const names: string[] = [];
    const degree: number[] = [0];
    for (let i = 0; i < ids.length; i++) {
      const n = g.nodes[ids[i]];
      pts.push({ x: n.x, z: n.z });
      degree.push(n.edges.length);
      if (i === 0) names.push('');
      else names.push(g.nodes[ids[i - 1]].edges.find((e) => e.to === ids[i])?.road.name ?? '');
    }
    names.push('');
    pts.push({ x: dest.x, z: dest.z });
    degree.push(0);
    // The leg from the player to the first node is named after that node's first road.
    if (ids.length > 1) names[0] = names[1];
    this.route = pts;
    this.names = names;
    this.degree = degree;
  }

  /** Advances `progress` to the route segment nearest the player; returns the distance off it. */
  private locate(px: number, pz: number) {
    const r = this.route!;
    let best = Infinity, bi = this.progress;
    // Search a little behind and well ahead (the player only moves forward along it, mostly).
    for (let i = Math.max(0, this.progress - 2); i < Math.min(r.length - 1, this.progress + 40); i++) {
      const d = segDist(px, pz, r[i], r[i + 1]);
      if (d < best - 0.5) { best = d; bi = i; }
    }
    this.progress = bi;
    return best;
  }

  private nextStep(px: number, pz: number): NavStep {
    const r = this.route!;
    this.locate(px, pz);
    const i0 = this.progress;
    // Distance from the player to the end of the current segment, then along the rest.
    const end = r[i0 + 1];
    let dist = Math.hypot(end.x - px, end.z - pz);
    let remaining = dist;
    for (let j = i0 + 1; j < r.length - 1; j++) remaining += Math.hypot(r[j + 1].x - r[j].x, r[j + 1].z - r[j].z);
    for (let j = i0 + 1; j < r.length - 1; j++) {
      const a = r[j - 1], b = r[j], c = r[j + 1];
      const turn = turnAngle(a, b, c);
      const abs = Math.abs(turn);
      const nameChange = this.names[j] !== this.names[j - 1] && this.names[j] !== '';
      // A manoeuvre: a real turn at a junction, or any sharp bend.
      const junction = this.degree[j] >= 3;
      if ((junction && (abs > 0.5 || (nameChange && abs > 0.3))) || abs > 1.2) {
        return { arrow: arrowFor(turn), dist, text: phrase(turn, this.names[j]), remaining };
      }
      dist += Math.hypot(c.x - b.x, c.z - b.z);
    }
    return { arrow: 'arrive', dist: remaining, text: 'Arrive at your destination', remaining };
  }
}

function segDist(px: number, pz: number, a: P, b: P) {
  const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (pz - a.z) * dz) / L2));
  return Math.hypot(px - a.x - dx * t, pz - a.z - dz * t);
}

/**
 * Signed turn at b going a -> b -> c, radians: positive is a right turn. (Seen from above with
 * +x east and +z south, as on the map, a clockwise turn is to the driver's right.)
 */
function turnAngle(a: P, b: P, c: P) {
  const h1 = Math.atan2(b.x - a.x, b.z - a.z), h2 = Math.atan2(c.x - b.x, c.z - b.z);
  let d = h1 - h2;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function arrowFor(t: number): NavArrow {
  const a = Math.abs(t), right = t > 0;
  if (a < 0.3) return 'straight';
  if (a < 0.75) return right ? 'slight-right' : 'slight-left';
  if (a < 2.1) return right ? 'right' : 'left';
  if (a < 2.75) return right ? 'sharp-right' : 'sharp-left';
  return 'uturn';
}

function phrase(t: number, road: string) {
  const arrow = arrowFor(t);
  const verb = arrow === 'straight' ? 'Continue straight'
    : arrow === 'uturn' ? 'Make a U-turn'
    : arrow.startsWith('slight') ? `Keep ${arrow.endsWith('left') ? 'left' : 'right'}`
    : arrow.startsWith('sharp') ? `Turn sharp ${arrow.endsWith('left') ? 'left' : 'right'}`
    : `Turn ${arrow}`;
  return road ? `${verb} onto ${road}` : verb;
}

/** "350 m", "1.4 km". */
export function formatDistance(m: number) {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(1)} km`;
}
