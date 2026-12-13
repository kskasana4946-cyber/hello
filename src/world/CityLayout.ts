import { clamp, fbm, smoothstep } from '../core/math';

/**
 * Bhiwadi, Rajasthan, built from real map data (see tools/bhiwadi): the street network and land use
 * come from OpenStreetMap, building footprints from satellite-derived open data. Heights are
 * estimated from footprint size and context because the sources do not record them.
 *
 * Coordinates are metres with +X east and -Z north; the origin is the city centre node.
 */

/**
 * The map itself (roads, buildings, land use, places) is not bundled with the code: it is
 * public/data/bhiwadi.json, fetched by loadCityData() while the game starts. Everything below
 * that is read from it is filled in place by then, so the arrays and objects exported here
 * keep their identity, but none of them may be read while modules are still loading.
 */
export let MAP_ATTRIBUTION = '';
/** Half the side of the mapped square (from the data; 1950 m). */
export let PLAY_HALF = 1950;
export const WORLD_SIZE = 4400;
export const WORLD_HALF = WORLD_SIZE / 2;
export let WORLD_LIMIT = PLAY_HALF - 10;
export const SEA_LEVEL = -1.2;
export const TERRAIN_SAMPLES = 512;
/** India drives on the left: lane offsets are applied to the left of travel. */
export const DRIVE_SIDE = -1;

export type District = 'central' | 'industrial' | 'residential' | 'outskirts';

export interface Vec2 { x: number; z: number }

export type RoadKind = 'highway' | 'main' | 'street' | 'lane';

export interface RoadSegment {
  a: Vec2;
  b: Vec2;
  width: number;
  kind: RoadKind;
  /** OSM highway class: 0 trunk, 1 primary, 2 secondary, 3 tertiary, 4 unclassified, 5 residential, 6 service, 7 track. */
  cls: number;
  name: string;
  /** Index of the source polyline. */
  way: number;
}

export interface RoadWay {
  cls: number;
  kind: RoadKind;
  width: number;
  name: string;
  pts: Vec2[];
}

export type BuildingKind = 'house' | 'block' | 'tower' | 'shed' | 'shops';
const BUILDING_KINDS: BuildingKind[] = ['house', 'block', 'tower', 'shed', 'shops'];

export interface Building {
  kind: BuildingKind;
  height: number;
  levels: number;
  /** True when mapped in OpenStreetMap, false when traced from satellite imagery. */
  osm: boolean;
  /** Oriented bounding box: centre, width (along angle), depth, angle (radians, from +X toward +Z). */
  obb: { x: number; z: number; w: number; d: number; angle: number };
  /** Footprint, counter-clockwise in (x, z). */
  pts: Vec2[];
  /** Hidden to make room for a story location. */
  cleared?: boolean;
  /** Generated at load time (shop rows); drawn by StreetLife, not the building builder. */
  generated?: boolean;
}

export type AreaKind =
  | 'industrial' | 'residential' | 'retail' | 'park' | 'pitch' | 'water' | 'scree' | 'farmland' | 'wood' | 'lot'
  | 'commercial' | 'grass' | 'scrub' | 'playground' | 'cemetery' | 'landfill' | 'construction' | 'brownfield';
/** Index = kind number in bhiwadi.json areas (append-only, mirrors tools/bhiwadi/bake-places.mjs). */
const AREA_KINDS: AreaKind[] = [
  'industrial', 'residential', 'retail', 'park', 'pitch', 'water', 'scree', 'farmland', 'wood', 'lot',
  'commercial', 'grass', 'scrub', 'playground', 'cemetery', 'landfill', 'construction', 'brownfield',
];

export interface Area { kind: AreaKind; pts: Vec2[]; minX: number; maxX: number; minZ: number; maxZ: number }

/**
 * A real place (tools/bhiwadi/bake-places.mjs). `name` is '' for unnamed features. `kind` is one of: shop, restaurant,
 * cafe, fastfood, temple, mosque, gurudwara, church, school, college, hospital, clinic, pharmacy, bank, atm, fuel,
 * bus_stop, bus_station, police, fire_station, post_office, hotel, mall, market, factory, office, park, cinema, gym,
 * water_tower, landfill, waste, toilets, place (locality names), city. (The first 19 entries are the original
 * places and keep their original kinds; 'CHC Bhiwadi', a community health centre, has kind 'place'.)
 */
export interface Poi { name: string; kind: string; x: number; z: number }

export interface Location {
  id: string;
  /** Full name shown in jobs and the taxi list, with the real Bhiwadi locality. */
  name: string;
  /** Short name for signs. */
  short: string;
  /** Real Bhiwadi locality the spot is in (RIICO phases, UIT sectors, colonies, roads). */
  area?: string;
  /** Pavement spot just off the road (where the player walks to / NPCs stand near). */
  x: number;
  z: number;
  /** Road direction at this spot (rotation about +Y, 0 = facing +Z). */
  heading: number;
  /** Unit normal pointing away from the road into the lot. */
  nx: number;
  nz: number;
  /** A point in the near (left-hand) lane, for parking a car. */
  carX: number;
  carZ: number;
  district: District;
  /** Radius of the lot behind the spot cleared of buildings. */
  clear?: number;
  courier?: boolean;
  /** Landmark to build in the cleared lot. */
  landmark?: 'depot' | 'warehouse' | 'yard' | 'factory' | 'tower' | 'police' | 'hospital' | 'shop' | 'dhaba' | 'temple' | 'busstand';
}

// ---------------------------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------------------------

const ROAD_KIND_BY_CLASS: RoadKind[] = ['highway', 'highway', 'main', 'main', 'street', 'street', 'lane', 'lane'];

const pairs = (flat: number[]): Vec2[] => {
  const out: Vec2[] = [];
  for (let i = 0; i < flat.length; i += 2) out.push({ x: flat[i], z: flat[i + 1] });
  return out;
};

/** The baked map file, as tools/bhiwadi/bake.mjs writes it. */
export interface CityData {
  attribution: string;
  half: number;
  /** [class, width, flags, name, flat x/z pairs] */
  roads: [number, number, number, string, number[]][];
  /** [kind, height, levels, source (1 = OSM), [x, z, w, d, angle], flat x/z pairs] */
  buildings: [number, number, number, number, number[], number[]][];
  /** [kind, flat x/z pairs] */
  areas: [number, number[]][];
  /** [name, kind, x, z] */
  pois: [string, string, number, number][];
}

export const ROAD_WAYS: RoadWay[] = [];
export const ROADS: RoadSegment[] = [];
export const BUILDINGS: Building[] = [];
export const AREAS: Area[] = [];
export const POIS: Poi[] = [];

function decode(data: CityData) {
  for (const [cls, width, , name, flat] of data.roads) {
    ROAD_WAYS.push({ cls, kind: ROAD_KIND_BY_CLASS[cls] ?? 'lane', width, name, pts: pairs(flat) });
  }
  ROAD_WAYS.forEach((w, wi) => {
    for (let i = 0; i < w.pts.length - 1; i++) {
      const a = w.pts[i], b = w.pts[i + 1];
      if (a.x === b.x && a.z === b.z) continue;
      ROADS.push({ a, b, width: w.width, kind: w.kind, cls: w.cls, name: w.name, way: wi });
    }
  });
  for (const [k, h, levels, src, ob, flat] of data.buildings) {
    BUILDINGS.push({
      kind: BUILDING_KINDS[k] ?? 'house',
      height: h,
      levels,
      osm: src === 1,
      obb: { x: ob[0], z: ob[1], w: ob[2], d: ob[3], angle: ob[4] },
      pts: pairs(flat),
    });
  }
  for (const [k, flat] of data.areas) {
    const pts = pairs(flat);
    AREAS.push({
      // A kind newer than this build reads as plain open ground (residential is not drawn) rather than a yard.
      kind: AREA_KINDS[k] ?? 'residential',
      pts,
      minX: Math.min(...pts.map((p) => p.x)),
      maxX: Math.max(...pts.map((p) => p.x)),
      minZ: Math.min(...pts.map((p) => p.z)),
      maxZ: Math.max(...pts.map((p) => p.z)),
    });
  }
  for (const [name, kind, x, z] of data.pois) POIS.push({ name, kind, x, z });
  for (const a of AREAS) if (a.kind === 'water') WATER.push(a);
}

export function pointInPoly(x: number, z: number, p: Vec2[]) {
  let ins = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[i], b = p[j];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) ins = !ins;
  }
  return ins;
}

function areaAt(x: number, z: number, kind?: AreaKind) {
  for (const a of AREAS) {
    if (kind && a.kind !== kind) continue;
    if (x < a.minX || x > a.maxX || z < a.minZ || z > a.maxZ) continue;
    if (pointInPoly(x, z, a.pts)) return a;
  }
  return null;
}

const WATER: Area[] = [];

// ---------------------------------------------------------------------------------------------
// Spatial grids
// ---------------------------------------------------------------------------------------------

const CELL = 50;
const cellKey = (gx: number, gz: number) => gx * 65536 + gz;

function fillGrid<T>(g: Map<number, T[]>, items: T[], bounds: (t: T) => [number, number, number, number]) {
  for (const it of items) {
    const [x0, z0, x1, z1] = bounds(it);
    for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++) {
      for (let gz = Math.floor(z0 / CELL); gz <= Math.floor(z1 / CELL); gz++) {
        const k = cellKey(gx, gz);
        let arr = g.get(k);
        if (!arr) g.set(k, (arr = []));
        arr.push(it);
      }
    }
  }
}

const roadGrid = new Map<number, RoadSegment[]>();
const buildingGrid = new Map<number, Building[]>();

function buildGrids() {
  fillGrid(roadGrid, ROADS, (r) => [Math.min(r.a.x, r.b.x) - r.width, Math.min(r.a.z, r.b.z) - r.width, Math.max(r.a.x, r.b.x) + r.width, Math.max(r.a.z, r.b.z) + r.width]);
  fillGrid(buildingGrid, BUILDINGS, (b) => {
    const r = Math.hypot(b.obb.w, b.obb.d) / 2;
    return [b.obb.x - r, b.obb.z - r, b.obb.x + r, b.obb.z + r];
  });
}

/**
 * Add a building generated at load time (roadside shop rows) so later placement (trees, lamps,
 * props), collision queries and the minimap all treat it like a mapped building.
 */
export function addGeneratedBuilding(b: Building) {
  BUILDINGS.push(b);
  const r = Math.hypot(b.obb.w, b.obb.d) / 2;
  for (let gx = Math.floor((b.obb.x - r) / CELL); gx <= Math.floor((b.obb.x + r) / CELL); gx++) {
    for (let gz = Math.floor((b.obb.z - r) / CELL); gz <= Math.floor((b.obb.z + r) / CELL); gz++) {
      const k = cellKey(gx, gz);
      let arr = buildingGrid.get(k);
      if (!arr) buildingGrid.set(k, (arr = []));
      arr.push(b);
    }
  }
}

/** Buildings whose bounds touch the square around (x, z). */
export function buildingsNear(x: number, z: number, radius: number): Building[] {
  const out = new Set<Building>();
  for (let gx = Math.floor((x - radius) / CELL); gx <= Math.floor((x + radius) / CELL); gx++) {
    for (let gz = Math.floor((z - radius) / CELL); gz <= Math.floor((z + radius) / CELL); gz++) {
      for (const b of buildingGrid.get(cellKey(gx, gz)) ?? []) out.add(b);
    }
  }
  return [...out];
}

/** Road segments whose bounds touch the square around (x, z). */
export function roadsNear(x: number, z: number, radius: number): RoadSegment[] {
  const out = new Set<RoadSegment>();
  for (let gx = Math.floor((x - radius) / CELL); gx <= Math.floor((x + radius) / CELL); gx++) {
    for (let gz = Math.floor((z - radius) / CELL); gz <= Math.floor((z + radius) / CELL); gz++) {
      for (const r of roadGrid.get(cellKey(gx, gz)) ?? []) out.add(r);
    }
  }
  return [...out];
}

function segDist(x: number, z: number, r: RoadSegment) {
  const dx = r.b.x - r.a.x, dz = r.b.z - r.a.z;
  const len2 = dx * dx + dz * dz || 1e-9;
  const t = clamp(((x - r.a.x) * dx + (z - r.a.z) * dz) / len2, 0, 1);
  return { d: Math.hypot(x - r.a.x - dx * t, z - r.a.z - dz * t), t };
}

/** Distance from a point to the nearest road centreline, and that road. Searches outward. */
export function nearestRoad(x: number, z: number, filter?: (r: RoadSegment) => boolean): { dist: number; road: RoadSegment; t: number } {
  for (const radius of [30, 120, 500, 2500]) {
    let best: { dist: number; road: RoadSegment; t: number } | null = null;
    for (const r of roadsNear(x, z, radius)) {
      if (filter && !filter(r)) continue;
      const { d, t } = segDist(x, z, r);
      if (!best || d < best.dist) best = { dist: d, road: r, t };
    }
    if (best && best.dist <= radius) return best;
  }
  return { dist: Infinity, road: ROADS[0], t: 0 };
}

export function onRoad(x: number, z: number, margin = 0) {
  for (const r of roadsNear(x, z, 12)) {
    if (segDist(x, z, r).d < r.width / 2 + margin) return true;
  }
  return false;
}

/**
 * True if (x, z) is on (or within `margin` of) a road other than polyline `way` that crosses or
 * meets it. Roads running alongside in the same direction (the other half of a dual carriageway,
 * or the next piece of the same street) don't count when a direction (ux, uz) is given.
 */
export function onOtherRoad(x: number, z: number, way: number, margin = 0, ux = 0, uz = 0) {
  for (const r of roadsNear(x, z, 30)) {
    if (r.way === way || segDist(x, z, r).d >= r.width / 2 + margin) continue;
    if (ux || uz) {
      const dx = r.b.x - r.a.x, dz = r.b.z - r.a.z, l = Math.hypot(dx, dz) || 1;
      if (Math.abs((dx * ux + dz * uz) / l) > 0.9) continue;
    }
    return true;
  }
  return false;
}

/**
 * The centreline of the nearest other road running alongside (x, z) in direction (ux, uz) within
 * `maxDist` (the twin carriageway of a divided road), as a signed offset along the normal (-uz, ux).
 */
export function parallelTwin(x: number, z: number, way: number, ux: number, uz: number, maxDist: number): number | null {
  let best: number | null = null;
  for (const r of roadsNear(x, z, maxDist + 10)) {
    if (r.way === way) continue;
    const dx = r.b.x - r.a.x, dz = r.b.z - r.a.z, l = Math.hypot(dx, dz) || 1;
    if (Math.abs((dx * ux + dz * uz) / l) < 0.95) continue;
    const { d, t } = segDist(x, z, r);
    if (d > maxDist || t <= 0 || t >= 1) continue;
    const px = r.a.x + dx * t, pz = r.a.z + dz * t;
    const off = (px - x) * -uz + (pz - z) * ux;
    if (best === null || Math.abs(off) < Math.abs(best)) best = off;
  }
  return best;
}

/** True if (x, z) is inside a building footprint (with an optional margin via the OBB). */
export function insideBuilding(x: number, z: number, margin = 0) {
  for (const b of buildingsNear(x, z, 2)) {
    if (b.cleared) continue;
    const c = Math.cos(-b.obb.angle), s = Math.sin(-b.obb.angle);
    const dx = x - b.obb.x, dz = z - b.obb.z;
    const u = dx * c - dz * s, v = dx * s + dz * c;
    if (Math.abs(u) < b.obb.w / 2 + margin && Math.abs(v) < b.obb.d / 2 + margin) {
      if (margin > 0 || pointInPoly(x, z, b.pts)) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Terrain
// ---------------------------------------------------------------------------------------------

/** Ground height at (x, z). Bhiwadi is flat; ponds dip below the water line and the Aravalli foothills rise beyond the edge. */
export function terrainHeight(x: number, z: number): number {
  const edge = Math.max(Math.abs(x), Math.abs(z));
  let h = 0;
  if (edge > PLAY_HALF - 40) {
    const t = smoothstep(PLAY_HALF - 40, WORLD_HALF - 60, edge);
    h = t * t * (60 + fbm(x / 260, z / 260, 4) * 55) + t * fbm(x / 70, z / 70, 3) * 8;
  }
  for (const w of WATER) {
    if (x < w.minX - 8 || x > w.maxX + 8 || z < w.minZ - 8 || z > w.maxZ + 8) continue;
    if (pointInPoly(x, z, w.pts)) return -2.6;
    // Soft bank around the pond.
    let d = Infinity;
    for (let i = 0, j = w.pts.length - 1; i < w.pts.length; j = i++) {
      const a = w.pts[i], b = w.pts[j];
      const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1e-9;
      const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / l2, 0, 1);
      d = Math.min(d, Math.hypot(x - a.x - dx * t, z - a.z - dz * t));
    }
    h = Math.min(h, -2.6 * (1 - smoothstep(0, 8, d)));
  }
  return h;
}

export function isWater(x: number, z: number) {
  return WATER.some((w) => x >= w.minX && x <= w.maxX && z >= w.minZ && z <= w.maxZ && pointInPoly(x, z, w.pts));
}

export function districtAt(x: number, z: number): District {
  if (Math.max(Math.abs(x), Math.abs(z)) > PLAY_HALF - 150) return 'outskirts';
  if (areaAt(x, z, 'industrial')) return 'industrial';
  if (Math.hypot(x + 150, z + 250) < 700) return 'central';
  return 'residential';
}

export function isIndustrial(x: number, z: number) {
  return !!areaAt(x, z, 'industrial');
}

export function areaKindAt(x: number, z: number): AreaKind | null {
  return areaAt(x, z)?.kind ?? null;
}

// ---------------------------------------------------------------------------------------------
// Locations, snapped to real streets
// ---------------------------------------------------------------------------------------------

interface LocSpec {
  name: string;
  area?: string;
  near: [number, number];
  /** Road classes allowed for the frontage (default: any but tracks). */
  classes?: number[];
  clear?: number;
  courier?: boolean;
  landmark?: Location['landmark'];
  /** Distance from the road edge to the spot. */
  setback?: number;
}

function makeLocation(id: string, s: LocSpec): Location {
  const allowed = s.classes ?? [0, 1, 2, 3, 4, 5, 6];
  const usable = (q: RoadSegment) => allowed.includes(q.cls) && Math.hypot(q.b.x - q.a.x, q.b.z - q.a.z) > 12;
  const nr = nearestRoad(s.near[0], s.near[1], usable);
  const setback = s.setback ?? 2.2;
  /** The lot beside segment `q` at `t`, on side `side` (+1: the normal (-uz, ux)). */
  const frontage = (q: RoadSegment, t: number, side: number) => {
    const dx = q.b.x - q.a.x, dz = q.b.z - q.a.z, len = Math.hypot(dx, dz) || 1;
    const ux = dx / len, uz = dz / len;
    return { r: q, ux, uz, px: q.a.x + dx * t, pz: q.a.z + dz * t, nx: -uz * side, nz: ux * side, off: q.width / 2 + setback };
  };
  // A lot (up to 22 m wide, 10 m deep) must not reach into another road: on one carriageway of a
  // divided road the requested side can be the other carriageway (the bus stand's canopy posts
  // stood in its lane).
  const blocked = (f: ReturnType<typeof frontage>) => {
    for (const k of [0, 3, 6, 10]) for (const a of [-11, 0, 11]) {
      const x = f.px + f.nx * (f.off + k) + f.ux * a, z = f.pz + f.nz * (f.off + k) + f.uz * a;
      for (const o of roadsNear(x, z, 12)) if (o !== f.r && segDist(x, z, o).d < o.width / 2 + 0.3) return true;
    }
    return false;
  };
  let f = frontage(nr.road, clamp(nr.t, 0.25, 0.75), 1);
  // Pick the side of the road the requested point is on.
  if ((s.near[0] - f.px) * f.nx + (s.near[1] - f.pz) * f.nz < 0) f = frontage(f.r, clamp(nr.t, 0.25, 0.75), -1);
  if (blocked(f)) {
    const other = frontage(f.r, clamp(nr.t, 0.25, 0.75), f.nx === -f.uz ? -1 : 1);
    if (!blocked(other)) f = other;
    else {
      // Both sides run into roads: the nearest clear frontage on a nearby road of the right class.
      let best: ReturnType<typeof frontage> | null = null, bestD = Infinity;
      for (const q of roadsNear(s.near[0], s.near[1], 160)) {
        if (!usable(q)) continue;
        for (const t of [0.3, 0.5, 0.7]) for (const side of [1, -1]) {
          const c = frontage(q, t, side);
          const d = Math.hypot(c.px + c.nx * c.off - s.near[0], c.pz + c.nz * c.off - s.near[1]);
          if (d < bestD && !blocked(c)) { best = c; bestD = d; }
        }
      }
      if (best) f = best;
    }
    console.info(`Location ${id}: lot moved clear of other roads`);
  }
  const { r, ux, uz, px, pz, off } = f;
  const nx = f.nx, nz = f.nz;
  // Left-hand traffic: the near lane for a car travelling along +u is on its left.
  const laneSide = r.width / 4 + 0.4;
  const leftX = uz * -DRIVE_SIDE, leftZ = -ux * -DRIVE_SIDE; // left of travel along +u
  const carDir = leftX * nx + leftZ * nz > 0 ? 1 : -1; // drive the direction whose left lane is on our side
  return {
    id,
    name: s.area ? `${s.name}, ${s.area}` : s.name,
    short: s.name,
    area: s.area,
    x: px + nx * off,
    z: pz + nz * off,
    heading: Math.atan2(ux * carDir, uz * carDir),
    nx,
    nz,
    carX: px + nx * laneSide,
    carZ: pz + nz * laneSide,
    district: districtAt(px, pz),
    clear: s.clear,
    courier: s.courier,
    landmark: s.landmark,
  };
}

const poi = (name: string): [number, number] => {
  const p = POIS.find((q) => q.name === name);
  return p ? [p.x, p.z] : [0, 0];
};

const specs = (): Record<string, LocSpec> => ({
  depot: { name: 'Quinn & Co. Courier Depot', area: 'Alwar Bypass Road', near: [-600, 300], classes: [1, 2, 3, 4], clear: 26, courier: true, landmark: 'depot' },
  warehouse: { name: 'Saltmarket Logistics Warehouse', area: 'RIICO Phase I', near: [1160, -140], classes: [3, 4, 5, 6], clear: 30, landmark: 'warehouse' },
  pier7: { name: 'Bay 7 Freight Yard', area: 'RIICO Phase II', near: [1330, -1330], classes: [1, 3, 4, 5, 6], clear: 30, landmark: 'yard' },
  cannery: { name: 'Old Dye Works', area: 'RIICO Phase III', near: [1730, 1000], classes: [1, 3, 4, 5, 6], clear: 30, landmark: 'factory' },
  apartment: { name: "Mara's flat, Greenview Towers", area: 'UIT Sector 9', near: [0, 540], classes: [3, 4, 5], clear: 18, landmark: 'tower' },
  hospital: { name: 'ESIC Hospital', area: 'Bhiwadi', near: poi('ESIC Hospital'), clear: 0, landmark: 'hospital' },
  policeHQ: { name: 'Bhiwadi Police Station', area: 'UIT', near: [-430, -735], classes: [1, 2, 3, 4], clear: 22, landmark: 'police' },
  airfield: { name: 'Bhiwadi Bus Stand', area: 'Bhagat Singh Colony', near: [-930, 300], classes: [0, 1, 2, 3], clear: 20, courier: true, landmark: 'busstand' },
  diner: { name: 'Highway Dhaba', area: 'NH-919', near: [-1000, -670], classes: [0, 1, 2, 3, 4], clear: 14, courier: true, landmark: 'dhaba' },
  market: { name: 'Bhagat Singh Colony Market', area: 'UIT', near: [-130, -330], clear: 12, courier: true, landmark: 'shop' },
  studio: { name: 'Studio Nine Photo Lab', area: 'Phool Bagh', near: [-1170, -170], clear: 12, courier: true, landmark: 'shop' },
  bistro: { name: 'Chai Corner', area: 'Kamal Chowk', near: [330, 170], clear: 10, courier: true, landmark: 'shop' },
  lookout: { name: 'Hanuman Mandir', area: 'UIT Sector 3', near: [730, 1330], clear: 14, courier: true, landmark: 'temple' },
  tower: { name: 'Trade Centre', area: 'Alwar Bypass Road', near: [70, -900], classes: [1, 2, 3, 4], clear: 14, courier: true, landmark: 'shop' },
  boatyard: { name: 'Sector 2 Medical Store', area: 'UIT Sector 2', near: [-380, 470], clear: 10, courier: true, landmark: 'shop' },
});

export const LOCATIONS: Record<string, Location> = {};

/** A point relative to a location: `along` the road (in its heading direction), `out` away from the road. */
export function locPoint(l: Location, along: number, out: number): Vec2 {
  return { x: l.x + Math.sin(l.heading) * along + l.nx * out, z: l.z + Math.cos(l.heading) * along + l.nz * out };
}

function placeLocations() {
  for (const [id, s] of Object.entries(specs())) LOCATIONS[id] = makeLocation(id, s);

  // The courier car parks in front of the depot.
  const d = LOCATIONS.depot;
  LOCATIONS.depotCar = { ...d, id: 'depotCar', name: 'Depot parking', short: 'Depot parking', x: d.carX, z: d.carZ, clear: 0, landmark: undefined, courier: false };

  // Clear building footprints from each landmark lot (a disc set back from the road).
  for (const l of Object.values(LOCATIONS)) {
    if (!l.clear) continue;
    const c = locPoint(l, 0, l.clear * 0.7);
    for (const b of buildingsNear(c.x, c.z, l.clear + 30)) {
      const r = Math.hypot(b.obb.w, b.obb.d) / 2;
      if (Math.hypot(b.obb.x - c.x, b.obb.z - c.z) < l.clear + r * 0.6) b.cleared = true;
    }
    // Also anything right at the frontage.
    for (const b of buildingsNear(l.x, l.z, 8)) {
      if (Math.hypot(b.obb.x - l.x, b.obb.z - l.z) < Math.hypot(b.obb.w, b.obb.d) / 2 + 3) b.cleared = true;
    }
  }

  // Face the courier car parked at the kerb, with the depot on one side.
  const p = locPoint(d, -7, 0.6);
  Object.assign(PLAYER_START, { x: p.x, z: p.z, heading: Math.atan2(d.carX - p.x, d.carZ - p.z) });
}

/** Where a new game starts: on the pavement outside the depot. Filled in when the map loads. */
export const PLAYER_START = { x: 0, z: 0, heading: 0 };

// ---------------------------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------------------------

let ready = false;
let loading: Promise<void> | null = null;

/** Decode an already-fetched map. Does nothing if a map is already in place. */
export function initCityData(data: CityData) {
  if (ready) return;
  if (!Array.isArray(data?.roads) || !Array.isArray(data.buildings) || !Array.isArray(data.areas) || !Array.isArray(data.pois)) {
    throw new Error('the city map file is damaged');
  }
  MAP_ATTRIBUTION = data.attribution ?? '';
  if (data.half > 0) PLAY_HALF = data.half;
  WORLD_LIMIT = PLAY_HALF - 10;
  decode(data);
  buildGrids();
  placeLocations();
  ready = true;
}

/** True once the map is loaded and everything above can be read. */
export const cityDataReady = () => ready;

/**
 * Fetch public/data/bhiwadi.json and decode it. Called once, early in Game.create, before
 * anything builds or queries the city; later calls return the same promise.
 */
export function loadCityData(onProgress?: (f: number) => void): Promise<void> {
  loading ??= (async () => {
    const url = `${import.meta.env.BASE_URL ?? '/'}data/bhiwadi.json`;
    let res: Response;
    try {
      res = await fetch(url);
    } catch {
      throw new Error(`could not download the city map (${url})`);
    }
    if (!res.ok) throw new Error(`could not download the city map (${url}: HTTP ${res.status})`);
    // Report download progress when the size is known (it is not when the server compresses).
    const total = Number(res.headers.get('content-length')) || 0;
    let text: string;
    if (onProgress && total && res.body) {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.length;
        onProgress(Math.min(1, got / total));
      }
      const all = new Uint8Array(got);
      let o = 0;
      for (const c of chunks) { all.set(c, o); o += c.length; }
      text = new TextDecoder().decode(all);
    } else {
      text = await res.text();
    }
    let data: CityData;
    try {
      data = JSON.parse(text) as CityData;
    } catch {
      throw new Error('the city map file is damaged');
    }
    initCityData(data);
    onProgress?.(1);
  })();
  // A failed load can be retried.
  loading.catch(() => { loading = null; });
  return loading;
}
