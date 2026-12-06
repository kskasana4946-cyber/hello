import { clamp, fbm, lerp, rng, smoothstep } from '../core/math';

/**
 * Harbor Vale layout. Pure data + pure functions, no Three.js: shared by the world builder,
 * physics, minimap, AI road graph and mission scripting.
 *
 * Axes: +X east, -Z north, +Z south (toward the sea). Units are metres.
 */
export const WORLD_SIZE = 1600;
export const WORLD_HALF = WORLD_SIZE / 2;
export const WORLD_LIMIT = 785;
export const SEA_LEVEL = -1.2;
export const TERRAIN_SAMPLES = 256;

export const AVENUES_X = [-480, -360, -240, -120, 0, 120, 240, 360, 480];
export const STREETS_Z = [-280, -160, -40, 80, 200, 280];
export const ROAD_WIDTH = 12;
export const HIGHWAY_WIDTH = 18;
export const ISLAND = { x: 430, z: 600, r: 170 };

export type District = 'downtown' | 'harbor' | 'westside' | 'eastside' | 'hillcrest' | 'airfield' | 'beach';

export interface Vec2 { x: number; z: number }

export interface RoadSegment {
  a: Vec2;
  b: Vec2;
  width: number;
  kind: 'street' | 'highway' | 'hill' | 'pier';
  name: string;
}

export interface Location {
  id: string;
  name: string;
  x: number;
  z: number;
  /** Heading (radians, rotation about +Y) used when placing the player or a car here. */
  heading?: number;
  district: District;
  /** Radius kept free of procedural buildings. */
  clear?: number;
  /** Whether courier side jobs can start or end here. */
  courier?: boolean;
}

// ---------------------------------------------------------------------------------------------
// Terrain
// ---------------------------------------------------------------------------------------------

/** Ground height at (x, z). Deterministic and cheap: used by the mesh, physics and spawners. */
export function terrainHeight(x: number, z: number): number {
  let h = 0;
  // North slope up to the Hillcrest plateau, then the northern ridge.
  h += 30 * smoothstep(-250, -470, z);
  h += 110 * smoothstep(-640, -800, z);
  // Western hills.
  const west = smoothstep(-540, -770, x);
  h += 70 * west;
  // Natural roughness only away from the city, roads and the plateau.
  const rough =
    Math.max(smoothstep(-640, -720, z), west) * 14 +
    smoothstep(260, 420, Math.abs(x)) * smoothstep(-260, -400, z) * smoothstep(-640, -470, z) * 5;
  if (rough > 0) h += fbm(x / 140, z / 140) * rough + rough * 0.4;

  // Southern coast: a steep harbour quay in the east, a gentle beach in the west.
  const quay = smoothstep(297, 304, z);
  const beach = smoothstep(190, 340, z);
  const w = smoothstep(-340, -400, x);
  const seaT = lerp(quay, beach, w);
  const seaFloor = lerp(-11, -9, w);
  h = lerp(h, seaFloor, seaT);
  if (z > 340) h = Math.min(h, lerp(-9, -12, smoothstep(340, 420, z)));

  // Gull Rock island.
  const d = Math.hypot(x - ISLAND.x, z - ISLAND.z);
  if (d < ISLAND.r + 20) {
    const island = lerp(-12, 6 + fbm(x / 40, z / 40) * 1.5, 1 - smoothstep(60, ISLAND.r, d));
    h = Math.max(h, island);
  }
  return h;
}

export function isWater(x: number, z: number) {
  return terrainHeight(x, z) < SEA_LEVEL - 0.05;
}

export function districtAt(x: number, z: number): District {
  if (z < -400) return 'hillcrest';
  if (x > 500) return 'airfield';
  if (z > 190 && x < -360) return 'beach';
  if (z > 190) return 'harbor';
  if (x < -240) return 'westside';
  if (x > 240) return 'eastside';
  return 'downtown';
}

// ---------------------------------------------------------------------------------------------
// Roads
// ---------------------------------------------------------------------------------------------

function gridNodeExists(x: number, z: number) {
  if (z === 280 && x < -360) return false; // the beach
  if (x === -480 && z > 200) return false;
  return true;
}

function buildRoads(): RoadSegment[] {
  const roads: RoadSegment[] = [];
  const isHighwayX = (x: number) => x === -480 || x === 480;
  const isHighwayZ = (z: number) => z === -280;
  const avenueNames = ['Ring West', 'Larch Ave', 'Ferry Ave', 'Mason Ave', 'Central Ave', 'Tidewater Ave', 'Copper Ave', 'Signal Ave', 'Ring East'];
  const streetNames = ['Ring North', 'Kestrel St', 'Union St', 'Market St', 'Harbor St', 'Quay Road'];
  AVENUES_X.forEach((x, i) => {
    for (let j = 0; j < STREETS_Z.length - 1; j++) {
      const z0 = STREETS_Z[j], z1 = STREETS_Z[j + 1];
      if (!gridNodeExists(x, z0) || !gridNodeExists(x, z1)) continue;
      roads.push({ a: { x, z: z0 }, b: { x, z: z1 }, width: isHighwayX(x) ? HIGHWAY_WIDTH : ROAD_WIDTH, kind: isHighwayX(x) ? 'highway' : 'street', name: avenueNames[i] });
    }
  });
  STREETS_Z.forEach((z, j) => {
    for (let i = 0; i < AVENUES_X.length - 1; i++) {
      const x0 = AVENUES_X[i], x1 = AVENUES_X[i + 1];
      if (!gridNodeExists(x0, z) || !gridNodeExists(x1, z)) continue;
      roads.push({ a: { x: x0, z }, b: { x: x1, z }, width: isHighwayZ(z) ? HIGHWAY_WIDTH : ROAD_WIDTH, kind: isHighwayZ(z) ? 'highway' : 'street', name: streetNames[j] });
    }
  });
  // Hillcrest Drive climbs north from Central Ave to the plateau.
  roads.push({ a: { x: 0, z: -280 }, b: { x: 0, z: -400 }, width: ROAD_WIDTH, kind: 'hill', name: 'Hillcrest Drive' });
  roads.push({ a: { x: 0, z: -400 }, b: { x: 0, z: -520 }, width: ROAD_WIDTH, kind: 'hill', name: 'Hillcrest Drive' });
  for (const [x0, x1] of [[-240, -120], [-120, 0], [0, 120], [120, 240]]) {
    roads.push({ a: { x: x0, z: -520 }, b: { x: x1, z: -520 }, width: ROAD_WIDTH, kind: 'street', name: 'Terrace Lane' });
  }
  // Airfield access road.
  roads.push({ a: { x: 480, z: -40 }, b: { x: 560, z: -40 }, width: ROAD_WIDTH, kind: 'street', name: 'Airfield Road' });
  // Piers 5, 6 and 7 are drivable decks.
  [[0, 'Pier 5'], [120, 'Pier 6'], [240, 'Pier 7']].forEach(([x, name]) => {
    roads.push({ a: { x: x as number, z: 280 }, b: { x: x as number, z: 372 }, width: 14, kind: 'pier', name: name as string });
  });
  return roads;
}

export const ROADS: RoadSegment[] = buildRoads();

/** Distance from point to the nearest road centreline, and that road. */
export function nearestRoad(x: number, z: number): { dist: number; road: RoadSegment; t: number } {
  let best = { dist: Infinity, road: ROADS[0], t: 0 };
  for (const r of ROADS) {
    const dx = r.b.x - r.a.x, dz = r.b.z - r.a.z;
    const len2 = dx * dx + dz * dz;
    const t = clamp(((x - r.a.x) * dx + (z - r.a.z) * dz) / len2, 0, 1);
    const px = r.a.x + dx * t, pz = r.a.z + dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best.dist) best = { dist: d, road: r, t };
  }
  return best;
}

export function onRoad(x: number, z: number, margin = 0) {
  const n = nearestRoad(x, z);
  return n.dist < n.road.width / 2 + margin;
}

// ---------------------------------------------------------------------------------------------
// Locations
// ---------------------------------------------------------------------------------------------

export const LOCATIONS: Record<string, Location> = {
  depot: { id: 'depot', name: 'Quinn & Co. Courier Depot', x: -300, z: -58, heading: 0, district: 'westside', clear: 34, courier: true },
  depotCar: { id: 'depotCar', name: 'Depot parking', x: -282, z: -43, heading: Math.PI / 2, district: 'westside' },
  warehouse: { id: 'warehouse', name: 'Saltmarket Warehouse', x: -60, z: 222, heading: Math.PI, district: 'harbor', clear: 30 },
  pier7: { id: 'pier7', name: 'Pier 7', x: 240, z: 352, heading: 0, district: 'harbor' },
  cannery: { id: 'cannery', name: 'Old Cannery', x: 420, z: 222, heading: Math.PI, district: 'harbor', clear: 32 },
  apartment: { id: 'apartment', name: "Mara's apartment, Hillcrest Terrace", x: -100, z: -508, heading: Math.PI, district: 'hillcrest', clear: 16 },
  hospital: { id: 'hospital', name: 'Vale General Hospital', x: 180, z: -50, heading: 0, district: 'downtown', clear: 30 },
  policeHQ: { id: 'policeHQ', name: 'Harbor Vale Police, Central Precinct', x: -60, z: 92, heading: Math.PI, district: 'downtown', clear: 30 },
  airfield: { id: 'airfield', name: 'Vale Airfield', x: 600, z: -40, heading: 0, district: 'airfield', courier: true },
  diner: { id: 'diner', name: 'Marlow Diner', x: 300, z: -150, heading: 0, district: 'eastside', clear: 14, courier: true },
  market: { id: 'market', name: 'Cedar Street Market', x: 60, z: 70, heading: 0, district: 'downtown', clear: 14, courier: true },
  studio: { id: 'studio', name: 'Studio Nine', x: -180, z: -170, heading: 0, district: 'westside', clear: 14, courier: true },
  bistro: { id: 'bistro', name: 'Bayfront Bistro', x: -420, z: 190, heading: 0, district: 'beach', clear: 14, courier: true },
  lookout: { id: 'lookout', name: 'Ridge Lookout', x: 160, z: -510, heading: 0, district: 'hillcrest', clear: 12, courier: true },
  tower: { id: 'tower', name: 'Vale Trade Tower', x: 14, z: -50, heading: 0, district: 'downtown', courier: true },
  boatyard: { id: 'boatyard', name: 'Gull Rock Ferry Slip', x: 360, z: 290, heading: 0, district: 'harbor', courier: true },
};

export const PLAYER_START = { x: -300, z: -50, heading: 0 };

// ---------------------------------------------------------------------------------------------
// City blocks and building lots
// ---------------------------------------------------------------------------------------------

export interface Lot {
  x: number;
  z: number;
  w: number; // along X
  d: number; // along Z
  h: number;
  kind: 'tower' | 'office' | 'apartment' | 'warehouse' | 'house' | 'hangar';
  color: number;
}

const FACADE_COLORS = {
  tower: [0x8ea3b0, 0x6f8796, 0xa9b6bd, 0x5d7484, 0xb7c3c7],
  office: [0xc9b79c, 0xa89a87, 0xd8cbb5, 0x9aa5a9, 0xb98f73],
  apartment: [0xd7a982, 0xc98e6b, 0xe3c7a1, 0xb5a28c, 0x9fb2a1],
  warehouse: [0x7c8a8f, 0x8d7a66, 0x6e7b6a, 0x9a8f80],
  house: [0xe9dcc4, 0xc7d6d0, 0xe0b9a0, 0xb7c8de, 0xf0e2b6],
  hangar: [0xa0a8ad],
};

function blockLots(): Lot[] {
  const r = rng(1337);
  const lots: Lot[] = [];
  const clears = Object.values(LOCATIONS).filter((l) => l.clear);
  const blocked = (x: number, z: number, w: number, d: number) =>
    clears.some((c) => Math.abs(c.x - x) < c.clear! + w / 2 && Math.abs(c.z - z) < c.clear! + d / 2);

  for (let i = 0; i < AVENUES_X.length - 1; i++) {
    for (let j = 0; j < STREETS_Z.length - 1; j++) {
      const x0 = AVENUES_X[i], x1 = AVENUES_X[i + 1];
      const z0 = STREETS_Z[j], z1 = STREETS_Z[j + 1];
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      const district = districtAt(cx, cz);
      if (district === 'beach') continue;
      const inset = 13;
      const bx0 = x0 + inset, bx1 = x1 - inset, bz0 = z0 + inset, bz1 = z1 - inset;
      const bw = bx1 - bx0, bd = bz1 - bz0;
      const harbor = district === 'harbor';
      const nx = harbor ? 2 : bw > 90 ? 3 : 2;
      const nz = harbor ? 1 : bd > 90 ? 3 : 2;
      const distCore = Math.hypot(cx, cz + 60);
      for (let a = 0; a < nx; a++) {
        for (let b = 0; b < nz; b++) {
          // Leave an occasional plaza / parking lot open.
          if (!harbor && r() < 0.12) continue;
          const cw = bw / nx, cd = bd / nz;
          const w = cw * (0.72 + r() * 0.2);
          const d = cd * (0.72 + r() * 0.2);
          const x = bx0 + cw * (a + 0.5);
          const z = bz0 + cd * (b + 0.5);
          if (blocked(x, z, w, d)) continue;
          let kind: Lot['kind'];
          let h: number;
          if (harbor) {
            kind = 'warehouse';
            h = 9 + r() * 7;
          } else if (distCore < 220) {
            kind = r() < 0.6 ? 'tower' : 'office';
            h = kind === 'tower' ? 45 + r() * (110 - distCore * 0.3) : 22 + r() * 25;
          } else if (district === 'westside' || district === 'eastside') {
            kind = r() < 0.5 ? 'apartment' : 'office';
            h = 12 + r() * 22;
          } else {
            kind = 'office';
            h = 14 + r() * 26;
          }
          const palette = FACADE_COLORS[kind];
          lots.push({ x, z, w, d, h, kind, color: palette[Math.floor(r() * palette.length)] });
        }
      }
    }
  }

  // Hillcrest houses along Terrace Lane (both sides).
  for (let x = -230; x <= 230; x += 26) {
    for (const side of [-1, 1]) {
      const z = -520 + side * 22;
      if (Math.abs(x) < 14) continue; // Hillcrest Drive
      if (blocked(x, z, 14, 12)) continue;
      const palette = FACADE_COLORS.house;
      lots.push({ x: x + (r() - 0.5) * 4, z, w: 11 + r() * 4, d: 10 + r() * 3, h: 5 + r() * 3, kind: 'house', color: palette[Math.floor(r() * palette.length)] });
    }
  }

  // Airfield hangars.
  for (const [x, z] of [[580, -110], [640, -110], [700, -110]]) {
    lots.push({ x, z, w: 44, d: 34, h: 14, kind: 'hangar', color: FACADE_COLORS.hangar[0] });
  }
  return lots;
}

export const LOTS: Lot[] = blockLots();

/** Sidewalk rectangles (pedestrian loops) around every built city block. */
export interface WalkLoop { x0: number; z0: number; x1: number; z1: number }
export const WALK_LOOPS: WalkLoop[] = (() => {
  const loops: WalkLoop[] = [];
  for (let i = 0; i < AVENUES_X.length - 1; i++) {
    for (let j = 0; j < STREETS_Z.length - 1; j++) {
      const x0 = AVENUES_X[i], x1 = AVENUES_X[i + 1], z0 = STREETS_Z[j], z1 = STREETS_Z[j + 1];
      if (districtAt((x0 + x1) / 2, (z0 + z1) / 2) === 'beach') continue;
      const inset = 9.5;
      loops.push({ x0: x0 + inset, z0: z0 + inset, x1: x1 - inset, z1: z1 - inset });
    }
  }
  return loops;
})();
