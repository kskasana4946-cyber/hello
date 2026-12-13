// Bakes raw OpenStreetMap + satellite-derived footprint data for Bhiwadi into compact game data.
// Usage: node tools/bhiwadi/bake.mjs   (after tools/bhiwadi/fetch.sh)
// Output: public/data/bhiwadi.json (fetched by the game at startup, not bundled)
// Then: node tools/bhiwadi/bake-places.mjs adds every named place and the land use (see that file).
//
// Coordinates: metres, +X east, -Z north, origin at the Bhiwadi city node.
// Data: (c) OpenStreetMap contributors (ODbL); Microsoft Global ML Building Footprints (ODbL);
//       building heights from Google Open Buildings 2.5D Temporal (2023, CC BY 4.0), see heights.py.
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import readline from 'node:readline';

const here = path.dirname(new URL(import.meta.url).pathname);
const RAW = path.join(here, 'raw');
const OUT = path.join(here, '../../public/data/bhiwadi.json');

const LAT0 = 28.2039, LON0 = 76.8374;
const MX = 111320 * Math.cos((LAT0 * Math.PI) / 180), MZ = 110574;
const HALF = 1950; // play area half-size (m)
const proj = (lat, lon) => [(lon - LON0) * MX, -(lat - LAT0) * MZ];
const r1 = (v) => Math.round(v * 10) / 10;

// Deterministic hash → [0,1)
function hash(x, z) {
  let h = Math.imul(Math.round(x * 10) | 0, 374761393) ^ Math.imul(Math.round(z * 10) | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ------------------------------------------------------------------ OSM
const osm = JSON.parse(fs.readFileSync(path.join(RAW, 'osm.json'), 'utf8'));
const nodes = new Map();
for (const e of osm.elements) if (e.type === 'node') nodes.set(e.id, e);
const ways = osm.elements.filter((e) => e.type === 'way' && e.tags);

const ROAD_KIND = {
  trunk: [0, 16], trunk_link: [0, 9], primary: [1, 14], primary_link: [1, 9], secondary: [2, 12], secondary_link: [2, 8],
  tertiary: [3, 11], tertiary_link: [3, 8], unclassified: [4, 8], residential: [5, 7], living_street: [5, 6], service: [6, 5], track: [7, 4],
};
const roads = [];
for (const w of ways) {
  const k = ROAD_KIND[w.tags.highway];
  if (!k) continue;
  if (w.tags.area === 'yes') continue;
  const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean).map((n) => proj(n.lat, n.lon));
  if (pts.length < 2) continue;
  // Clip: keep runs of points inside the play area.
  let run = [];
  const flush = () => {
    if (run.length >= 2) {
      let width = k[1];
      if (w.tags.lanes) width = Math.max(width, Math.min(22, parseInt(w.tags.lanes, 10) * 3.4 || width));
      if (w.tags.service === 'parking_aisle' || w.tags.service === 'driveway') width = 4.5;
      roads.push({ kind: k[0], width, oneway: w.tags.oneway === 'yes', name: w.tags.name || '', pts: run, ids: [] });
    }
    run = [];
  };
  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i];
    if (Math.abs(x) < HALF && Math.abs(z) < HALF) run.push([r1(x), r1(z)]);
    else flush();
  }
  flush();
}

const AREA_KIND = { industrial: 0, residential: 1, retail: 2, commercial: 2, park: 3, pitch: 4, basin: 5, swimming_pool: 5, water: 5, scree: 6, grass: 3, farmland: 7, meadow: 7, wood: 8, forest: 8, garden: 3, playground: 4, construction: 9, brownfield: 9 };
const areas = [];
for (const w of ways) {
  const t = w.tags;
  const key = t.landuse || t.leisure || t.natural || (t.water ? 'water' : undefined) || (t.amenity === 'parking' ? 'construction' : undefined);
  const k = AREA_KIND[key];
  if (k === undefined || w.nodes[0] !== w.nodes[w.nodes.length - 1]) continue;
  const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean).map((n) => proj(n.lat, n.lon).map(r1));
  if (pts.length < 4) continue;
  areas.push({ kind: k, pts: pts.slice(0, -1) });
}

const pois = [];
for (const e of osm.elements) {
  if (e.type !== 'node' || !e.tags?.name) continue;
  const [x, z] = proj(e.lat, e.lon);
  if (Math.abs(x) > HALF || Math.abs(z) > HALF) continue;
  pois.push({ name: e.tags.name, kind: e.tags.amenity || e.tags.shop || e.tags.place || e.tags.tourism || 'place', x: r1(x), z: r1(z) });
}

// ------------------------------------------------------------------ geometry helpers
function areaOf(p) {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, z1] = p[i], [x2, z2] = p[(i + 1) % p.length];
    a += x1 * z2 - x2 * z1;
  }
  return a / 2;
}
function centroid(p) {
  let x = 0, z = 0;
  for (const q of p) { x += q[0]; z += q[1]; }
  return [x / p.length, z / p.length];
}
function simplify(pts, tol) {
  if (pts.length <= 4) return pts;
  const keep = new Array(pts.length).fill(false);
  keep[0] = keep[pts.length - 1] = true;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let best = -1, bd = tol;
    const [ax, az] = pts[a], [bx, bz] = pts[b];
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz) || 1e-9;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i][0] - ax) * dz - (pts[i][1] - az) * dx) / len;
      if (d > bd) { bd = d; best = i; }
    }
    if (best >= 0) { keep[best] = true; stack.push([a, best], [best, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
function hull(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop(); hi.push(q); }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}
/** Minimum-area oriented rectangle: [cx, cz, w, d, angle]. */
function obb(points) {
  const h = hull(points);
  let best = null;
  for (let i = 0; i < h.length; i++) {
    const [x1, z1] = h[i], [x2, z2] = h[(i + 1) % h.length];
    const ang = Math.atan2(z2 - z1, x2 - x1);
    const c = Math.cos(-ang), s = Math.sin(-ang);
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [x, z] of h) {
      const u = x * c - z * s, v = x * s + z * c;
      a0 = Math.min(a0, u); a1 = Math.max(a1, u); b0 = Math.min(b0, v); b1 = Math.max(b1, v);
    }
    const area = (a1 - a0) * (b1 - b0);
    if (!best || area < best.area) {
      const cu = (a0 + a1) / 2, cv = (b0 + b1) / 2;
      const ci = Math.cos(ang), si = Math.sin(ang);
      best = { area, cx: cu * ci - cv * si, cz: cu * si + cv * ci, w: a1 - a0, d: b1 - b0, ang };
    }
  }
  return [r1(best.cx), r1(best.cz), r1(best.w), r1(best.d), Math.round(best.ang * 1000) / 1000];
}
function inPoly(x, z, p) {
  let ins = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, zi] = p[i], [xj, zj] = p[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) ins = !ins;
  }
  return ins;
}

// Spatial grid over road segments for overlap tests.
const CELL = 40;
const grid = new Map();
for (const r of roads) {
  for (let i = 0; i < r.pts.length - 1; i++) {
    const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1];
    const x0 = Math.floor((Math.min(ax, bx) - 12) / CELL), x1 = Math.floor((Math.max(ax, bx) + 12) / CELL);
    const z0 = Math.floor((Math.min(az, bz) - 12) / CELL), z1 = Math.floor((Math.max(az, bz) + 12) / CELL);
    for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
      const k = gx * 100000 + gz;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push([ax, az, bx, bz, r.width / 2, r.kind]);
    }
  }
}
function roadClearance(x, z, mainOnly = false) {
  const segs = grid.get(Math.floor(x / CELL) * 100000 + Math.floor(z / CELL)) || [];
  let best = Infinity;
  for (const [ax, az, bx, bz, hw, kind] of segs) {
    if (mainOnly && kind > 4) continue;
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t) - hw);
  }
  return best;
}

const industrial = areas.filter((a) => a.kind === 0).map((a) => a.pts);
const water = areas.filter((a) => a.kind === 5).map((a) => a.pts);

// ------------------------------------------------------------------ heights
// raw/heights.u16: 2 m grid over [-HALF, HALF]^2 in game coordinates (row = z, col = x), decimetres, 0 = no building.
const HSTEP = 2, HN = Math.round((2 * HALF) / HSTEP) + 1;
const heightGrid = fs.existsSync(path.join(RAW, 'heights.u16')) ? new Uint16Array(fs.readFileSync(path.join(RAW, 'heights.u16')).buffer.slice(0)) : null;
if (!heightGrid) console.warn('raw/heights.u16 missing: run tools/bhiwadi/heights.py for measured heights; estimating instead.');
/** Satellite-measured height of a footprint (75th percentile of grid cells inside it), or 0 if unknown. */
function measuredHeight(p) {
  if (!heightGrid) return 0;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of p) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
  const vals = [];
  let inside = 0;
  for (let gz = Math.ceil((minZ + HALF) / HSTEP); gz * HSTEP - HALF <= maxZ; gz++) {
    for (let gx = Math.ceil((minX + HALF) / HSTEP); gx * HSTEP - HALF <= maxX; gx++) {
      if (gx < 0 || gz < 0 || gx >= HN || gz >= HN) continue;
      if (!inPoly(gx * HSTEP - HALF, gz * HSTEP - HALF, p)) continue;
      inside++;
      const v = heightGrid[gz * HN + gx];
      if (v > 15) vals.push(v / 10);
    }
  }
  if (vals.length < Math.max(2, inside * 0.3)) return 0;
  vals.sort((a, b) => a - b);
  return vals[Math.floor(vals.length * 0.75)];
}
let measured = 0;

// ------------------------------------------------------------------ buildings
const buildings = [];
let dropped = 0;
function addBuilding(poly, src, levelsTag) {
  let p = simplify(poly, 0.4);
  if (p.length < 3) return;
  if (areaOf(p) < 0) p = p.reverse(); // CCW in (x, z)
  const a = Math.abs(areaOf(p));
  if (a < 12) return;
  const [cx, cz] = centroid(p);
  if (Math.abs(cx) > HALF - 20 || Math.abs(cz) > HALF - 20) return;
  if (water.some((w) => inPoly(cx, cz, w))) { dropped++; return; }
  // Drop footprints that overlap a carriageway (common in traced data next to roads).
  const clear = Math.min(roadClearance(cx, cz), ...p.map(([x, z]) => roadClearance(x, z) + 0.8));
  if (clear < 0.6) { dropped++; return; }
  const ind = industrial.some((w) => inPoly(cx, cz, w));
  const r = hash(cx, cz);
  const box = obb(p);
  const compact = a / Math.max(1, box[2] * box[3]);
  const aspect = Math.max(box[2], box[3]) / Math.max(0.5, Math.min(box[2], box[3]));
  const onMain = roadClearance(cx, cz, true) < 22;
  // kinds: 0 house, 1 low-rise block, 2 tower, 3 industrial shed, 4 shops (main-road frontage)
  let levels, kind;
  if (levelsTag) { levels = levelsTag; kind = levels >= 6 ? 2 : 1; }
  else if (a > 900 && (ind || (compact > 0.85 && a > 1500))) { levels = 0; kind = 3; }
  else if (a >= 350 && a <= 1400 && compact > 0.78 && aspect < 2.4 && r < (ind ? 0.05 : 0.32)) { levels = 9 + Math.floor(hash(cz, cx) * 10); kind = 2; }
  else if (onMain && a >= 60 && a < 1800) { levels = 2 + Math.floor(r * 3); kind = 4; }
  else if (a < 90) { levels = 1 + (r < 0.6 ? 1 : r < 0.9 ? 2 : 0); kind = 0; }
  else if (a < 300) { levels = 2 + Math.floor(r * 2.4); kind = 0; }
  else { levels = 2 + Math.floor(r * (compact > 0.7 ? 4 : 2)); kind = 1; }
  let height = kind === 3 ? r1(8 + r * 6 + Math.min(6, a / 2000)) : r1(levels * 3.1 + 0.6 + (kind === 0 ? 0.9 : 0.4));
  const mh = measuredHeight(p);
  if (mh > 0) {
    measured++;
    height = r1(Math.max(2.8, Math.min(70, mh)));
    if (kind === 3) height = Math.max(5, Math.min(22, height));
    else {
      levels = Math.max(1, Math.round((height - 0.8) / 3.1));
      // Re-class by measured height: real towers become towers, short "towers" become low-rise blocks.
      if (levels >= 6 && a >= 200 && !ind) kind = 2;
      else if (kind === 2) kind = a < 300 ? 0 : 1;
    }
  }
  buildings.push({ kind, h: height, levels, src, pts: p.map(([x, z]) => [r1(x), r1(z)]), obb: box });
}

for (const w of ways) {
  if (!w.tags.building || w.nodes[0] !== w.nodes[w.nodes.length - 1]) continue;
  const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean).map((n) => proj(n.lat, n.lon));
  const lv = parseInt(w.tags['building:levels'], 10);
  addBuilding(pts.slice(0, -1), 1, Number.isFinite(lv) ? lv : w.tags.building === 'apartments' ? 10 : 0);
}
const osmCount = buildings.length;

const occupied = new Map(); // coarse centroid grid to skip satellite duplicates of OSM buildings
for (const b of buildings) {
  const [cx, cz] = centroid(b.pts);
  occupied.set(`${Math.round(cx / 6)},${Math.round(cz / 6)}`, b.pts);
}
const lines = readline.createInterface({ input: fs.createReadStream(path.join(RAW, 'footprints.csv.gz')).pipe(zlib.createGunzip()) });
for await (const line of lines) {
  if (!line.includes('76.8')) continue;
  const f = JSON.parse(line);
  const ring = f.geometry.coordinates[0];
  const [lon, lat] = ring[0];
  if (lat < 28.18 || lat > 28.23 || lon < 76.81 || lon > 76.87) continue;
  const pts = ring.slice(0, -1).map(([lo, la]) => proj(la, lo));
  const [cx, cz] = centroid(pts);
  const dup = occupied.get(`${Math.round(cx / 6)},${Math.round(cz / 6)}`);
  if (dup && inPoly(cx, cz, dup)) continue;
  addBuilding(pts, 0, 0);
}

// ------------------------------------------------------------------ write
const out = {
  attribution: '© OpenStreetMap contributors (ODbL). Building footprints: Microsoft Global ML Building Footprints (ODbL). Building heights: Google Open Buildings 2.5D Temporal (CC BY 4.0).',
  origin: { lat: LAT0, lon: LON0 },
  half: HALF,
  roads: roads.map((r) => [r.kind, r.width, r.oneway ? 1 : 0, r.name, r.pts.flat()]),
  buildings: buildings.map((b) => [b.kind, b.h, b.levels, b.src, b.obb, b.pts.flat()]),
  areas: areas.map((a) => [a.kind, a.pts.flat()]),
  pois: pois.map((p) => [p.name, p.kind, p.x, p.z]),
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out));
const kinds = [0, 1, 2, 3, 4].map((k) => buildings.filter((b) => b.kind === k).length);
console.log(`measured heights for ${measured} of ${buildings.length} buildings`);
console.log(`roads ${roads.length}, buildings ${buildings.length} (osm ${osmCount}, dropped ${dropped}) kinds house/low/tower/shed/commercial ${kinds.join('/')}, areas ${areas.length}, pois ${pois.length}`);
console.log(`wrote ${OUT} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
