import * as THREE from 'three';

type P = { x: number; z: number };

/**
 * Splits a simple polygon (a building footprint, any winding) into convex pieces, for colliders
 * that follow the real outline instead of its bounding box.
 *
 * Triangulated (ear clipping), then neighbouring pieces are merged across their shared edge
 * whenever the result stays convex (a greedy Hertel-Mehlhorn), which turns ~30 triangles of an
 * L- or U-shaped block into a handful of convex slabs. Slivers under `minArea` m² are dropped.
 */
export function convexPieces(poly: P[], minArea = 0.05): P[][] {
  let pts = poly;
  // OSM rings repeat the first point at the end.
  if (pts.length > 3 && pts[0].x === pts[pts.length - 1].x && pts[0].z === pts[pts.length - 1].z) pts = pts.slice(0, -1);
  if (pts.length < 3) return [];
  const contour = pts.map((p) => new THREE.Vector2(p.x, p.z));
  // Counter-clockwise in (x, z), so convexity tests have one sign.
  if (THREE.ShapeUtils.isClockWise(contour)) { contour.reverse(); pts = [...pts].reverse(); }
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  // Pieces as index lists into pts, counter-clockwise.
  const pieces: number[][] = tris.map((t) => (cross(pts[t[0]], pts[t[1]], pts[t[2]]) >= 0 ? [t[0], t[1], t[2]] : [t[0], t[2], t[1]]));
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < pieces.length; i++) {
      for (let j = i + 1; j < pieces.length; j++) {
        const u = union(pieces[i], pieces[j]);
        if (u && isConvex(u.map((k) => pts[k]))) {
          pieces[i] = u;
          pieces.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  return pieces.map((pc) => pc.map((k) => pts[k])).filter((pc) => area(pc) >= minArea);
}

function cross(a: P, b: P, c: P) {
  return (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
}

function area(pc: P[]) {
  let s = 0;
  for (let i = 0, j = pc.length - 1; i < pc.length; j = i++) s += (pc[j].x + pc[i].x) * (pc[j].z - pc[i].z);
  return Math.abs(s / 2);
}

/** Convex (counter-clockwise, collinear points allowed). */
function isConvex(pc: P[]) {
  const n = pc.length;
  for (let i = 0; i < n; i++) if (cross(pc[i], pc[(i + 1) % n], pc[(i + 2) % n]) < -1e-6) return false;
  return true;
}

/**
 * Two counter-clockwise pieces joined across a shared edge (a -> b in one, b -> a in the other),
 * or null if they share no edge.
 */
function union(p: number[], q: number[]): number[] | null {
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    for (let j = 0; j < q.length; j++) {
      if (q[j] !== b || q[(j + 1) % q.length] !== a) continue;
      // p from b round to a, then q from a round to b (skipping the shared edge both ways).
      const out: number[] = [];
      for (let k = 0; k < p.length; k++) out.push(p[(i + 1 + k) % p.length]);
      for (let k = 2; k < q.length; k++) out.push(q[(j + k) % q.length]);
      return out;
    }
  }
  return null;
}
