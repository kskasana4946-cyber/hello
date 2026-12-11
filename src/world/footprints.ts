/**
 * Where things already stand on open ground: every static collider near street level (stalls,
 * posts, trunks, carts, covered cars) and the street clutter that has none (parked two-wheelers,
 * cows, tanks, heaps). Builders that run later, like the boundary walls round empty plots, keep
 * clear of them instead of cutting through a tree or a parked scooter.
 *
 * Footprints are oriented boxes in a coarse grid. Only the city build uses them: `clearFootprints`
 * drops the lot once it is done.
 */
const CELL = 8;
interface Foot {
  x: number;
  z: number;
  c: number;
  s: number;
  hx: number;
  hz: number;
}
const grid = new Map<number, Foot[]>();
const key = (i: number, j: number) => (i + 4096) * 8192 + (j + 4096);

/**
 * Records a footprint: centre, half extents along its own x and z, turned `rot` about +y (the
 * convention of the physics boxes and of three.js). Huge things (buildings, the world's edge)
 * have their own tests and are skipped.
 */
export function addFootprint(x: number, z: number, hx: number, hz: number, rot = 0) {
  if (Math.max(hx, hz) > 40) return;
  const c = Math.cos(rot), s = Math.sin(rot);
  const ex = Math.abs(c) * hx + Math.abs(s) * hz, ez = Math.abs(s) * hx + Math.abs(c) * hz;
  const f: Foot = { x, z, c, s, hx, hz };
  for (let i = Math.floor((x - ex) / CELL); i <= Math.floor((x + ex) / CELL); i++) {
    for (let j = Math.floor((z - ez) / CELL); j <= Math.floor((z + ez) / CELL); j++) {
      const k = key(i, j);
      const list = grid.get(k);
      if (list) list.push(f);
      else grid.set(k, [f]);
    }
  }
}

/** True if a disc of radius `r` at (x, z) touches a recorded footprint. */
export function footprintAt(x: number, z: number, r: number) {
  for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) {
    for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) {
      const list = grid.get(key(i, j));
      if (!list) continue;
      for (const f of list) {
        // Offset into the box's frame: its x axis is (c, -s) and its z axis (s, c) in world x/z.
        const dx = x - f.x, dz = z - f.z;
        const u = dx * f.c - dz * f.s, v = dx * f.s + dz * f.c;
        if (Math.abs(u) < f.hx + r && Math.abs(v) < f.hz + r) return true;
      }
    }
  }
  return false;
}

export function clearFootprints() {
  grid.clear();
}
