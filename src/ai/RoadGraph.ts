import { ROADS, type RoadSegment, type Vec2 } from '../world/CityLayout';

export interface RoadNode {
  id: number;
  x: number;
  z: number;
  edges: { to: number; road: RoadSegment }[];
}

/** Graph over road intersections, used for traffic wandering and police pathfinding (A*). */
export class RoadGraph {
  readonly nodes: RoadNode[] = [];
  private index = new Map<string, number>();

  constructor() {
    const get = (p: Vec2) => {
      const k = `${p.x},${p.z}`;
      let i = this.index.get(k);
      if (i === undefined) {
        i = this.nodes.length;
        this.nodes.push({ id: i, x: p.x, z: p.z, edges: [] });
        this.index.set(k, i);
      }
      return i;
    };
    for (const r of ROADS) {
      const a = get(r.a), b = get(r.b);
      this.nodes[a].edges.push({ to: b, road: r });
      this.nodes[b].edges.push({ to: a, road: r });
    }
  }

  nearest(x: number, z: number, filter?: (n: RoadNode) => boolean): RoadNode {
    let best = this.nodes[0], bd = Infinity;
    for (const n of this.nodes) {
      if (filter && !filter(n)) continue;
      const d = (n.x - x) ** 2 + (n.z - z) ** 2;
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  /** A* shortest path between nodes. Returns node ids including start and goal. */
  path(start: number, goal: number): number[] {
    if (start === goal) return [start];
    const h = (i: number) => Math.hypot(this.nodes[i].x - this.nodes[goal].x, this.nodes[i].z - this.nodes[goal].z);
    const open = new Set<number>([start]);
    const came = new Map<number, number>();
    const g = new Map<number, number>([[start, 0]]);
    const f = new Map<number, number>([[start, h(start)]]);
    while (open.size) {
      let cur = -1, best = Infinity;
      for (const i of open) {
        const v = f.get(i) ?? Infinity;
        if (v < best) { best = v; cur = i; }
      }
      if (cur === goal) {
        const out = [cur];
        while (came.has(cur)) { cur = came.get(cur)!; out.unshift(cur); }
        return out;
      }
      open.delete(cur);
      for (const e of this.nodes[cur].edges) {
        const n = this.nodes[e.to];
        const cost = (g.get(cur) ?? Infinity) + Math.hypot(n.x - this.nodes[cur].x, n.z - this.nodes[cur].z);
        if (cost < (g.get(e.to) ?? Infinity)) {
          came.set(e.to, cur);
          g.set(e.to, cost);
          f.set(e.to, cost + h(e.to));
          open.add(e.to);
        }
      }
    }
    return [start];
  }
}
