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

  /** A* shortest path between nodes (binary heap). Returns node ids including start and goal. */
  path(start: number, goal: number): number[] {
    if (start === goal) return [start];
    const nodes = this.nodes;
    const gx = nodes[goal].x, gz = nodes[goal].z;
    const g = new Float64Array(nodes.length).fill(Infinity);
    const came = new Int32Array(nodes.length).fill(-1);
    const closed = new Uint8Array(nodes.length);
    const heap: [number, number][] = [];
    const push = (f: number, i: number) => {
      heap.push([f, i]);
      let c = heap.length - 1;
      while (c > 0) {
        const p = (c - 1) >> 1;
        if (heap[p][0] <= heap[c][0]) break;
        [heap[p], heap[c]] = [heap[c], heap[p]];
        c = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        let c = 0;
        for (;;) {
          const l = c * 2 + 1, r = l + 1;
          let m = c;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === c) break;
          [heap[m], heap[c]] = [heap[c], heap[m]];
          c = m;
        }
      }
      return top;
    };
    g[start] = 0;
    push(Math.hypot(nodes[start].x - gx, nodes[start].z - gz), start);
    while (heap.length) {
      const [, cur] = pop();
      if (closed[cur]) continue;
      closed[cur] = 1;
      if (cur === goal) {
        const out = [cur];
        let c = cur;
        while (came[c] >= 0) { c = came[c]; out.unshift(c); }
        return out;
      }
      const n0 = nodes[cur];
      for (const e of n0.edges) {
        if (closed[e.to]) continue;
        const n = nodes[e.to];
        // Prefer bigger roads slightly when chasing across town.
        const w = e.road.kind === 'lane' ? 1.4 : e.road.kind === 'street' ? 1.1 : 1;
        const cost = g[cur] + Math.hypot(n.x - n0.x, n.z - n0.z) * w;
        if (cost < g[e.to]) {
          g[e.to] = cost;
          came[e.to] = cur;
          push(cost + Math.hypot(n.x - gx, n.z - gz), e.to);
        }
      }
    }
    return [start];
  }
}
