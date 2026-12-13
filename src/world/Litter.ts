import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Physics } from '../physics/Physics';
import {
  AREAS, BUILDINGS, LOCATIONS, PLAY_HALF, PLAYER_START, POIS, ROAD_WAYS, areaKindAt, districtAt, insideBuilding, isIndustrial,
  isWater, onRoad, pointInPoly, terrainHeight, type Vec2,
} from './CityLayout';
import { inAirfield } from './AirstripLayout';
import { footprintAt } from './footprints';
import { rng } from '../core/math';

/**
 * Street litter and rubbish where it really collects in Bhiwadi, from the Blender kit
 * (tools/blender/litter/litter.py -> models/city/litter_kit.glb):
 *
 * - plastic bags, crushed bottles, tea cups and wrappers in the gutter and along the verge of
 *   every road, thickest by shop rows, markets, dhabas and the bus stand;
 * - garbage heaps, overflowing community bins and masonry dhalaos at colony street corners;
 * - heaps, construction rubble and burnt patches on vacant plots between houses;
 * - drums, pallets, slag and scrap along the roads of the RIICO industrial phases;
 * - rubbish along the pond banks, and whole dumping grounds where the map has a landfill.
 *
 * Placement is seeded (the same city every run). The kit is drawn with two BatchedMeshes (one
 * draw each per pass, whatever mix of pieces): solid pieces that cast shadows and have box
 * colliders, and near-flat litter and burn marks that have neither. Pieces far from the camera
 * are switched off (flat litter past FLAT_RANGE, heaps past SOLID_RANGE), and neither is drawn
 * into the low-resolution reflection probe.
 */

const SOLID = ['heap_a', 'heap_b', 'heap_c', 'dhalao', 'bin_green', 'bin_blue', 'rubble', 'scrap'] as const;
const FLAT = ['litter_a', 'litter_b', 'litter_c', 'burnt'] as const;
type Piece = (typeof SOLID)[number] | (typeof FLAT)[number];

const FLAT_RANGE = 170;
const SOLID_RANGE = 480;

/** Kit geometry (position, normal, colour), in the piece's own frame: +Z is its front, toward the road. */
const kit = new Map<Piece, THREE.BufferGeometry>();
const bounds = new Map<Piece, THREE.Box3>();

export async function loadLitterKit(onProgress?: (f: number) => void): Promise<void> {
  if (kit.size) return;
  let gltf;
  try {
    gltf = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL ?? '/'}models/city/litter_kit.glb`, (e) => {
      if (onProgress && e.total) onProgress(e.loaded / e.total);
    });
  } catch (err) {
    console.warn('Litter kit failed to load; the streets stay clean.', err);
    return;
  }
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !(SOLID as readonly string[]).concat(FLAT).includes(m.name)) return;
    const src = m.geometry;
    const pos = src.getAttribute('position');
    const col = src.getAttribute('color');
    if (!pos || !col || !src.index) return;
    // Same attribute layout for every piece (BatchedMesh needs it): float position, normal, RGB.
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3));
    const rgb = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      g.attributes.position.setXYZ(i, pos.getX(i), pos.getY(i), pos.getZ(i));
      rgb[i * 3] = col.getX(i);
      rgb[i * 3 + 1] = col.getY(i);
      rgb[i * 3 + 2] = col.getZ(i);
    }
    g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(src.index.array), 1));
    g.applyMatrix4(m.matrixWorld);
    // Every face is flat and owns its vertices (the kit is exported without normals to stay small).
    g.computeVertexNormals();
    g.computeBoundingBox();
    g.computeBoundingSphere();
    kit.set(m.name as Piece, g);
    bounds.set(m.name as Piece, g.boundingBox!.clone());
  });
  onProgress?.(1);
}

interface Spot { p: Piece; x: number; y: number; z: number; rot: number; s: number; sy: number; tint: THREE.Color }

/** Static boxes per solid piece, in its own frame: centre x, y, z and half extents (metres). */
const COLLIDERS: Partial<Record<Piece, [number, number, number, number, number, number][]>> = {
  dhalao: [
    [0, 0.9, -3.28, 2.5, 0.9, 0.12], // back wall
    [-2.38, 0.9, -1.7, 0.12, 0.9, 1.7], // side walls
    [2.38, 0.9, -1.7, 0.12, 0.9, 1.7],
    [0, 0.4, -1.5, 2.2, 0.4, 1.45], // the heap inside
  ],
  bin_green: [[0, 0.75, 0, 0.68, 0.6, 0.53]],
  bin_blue: [[0, 0.75, 0, 0.68, 0.6, 0.53]],
  scrap: [
    [-0.55, 0.44, -0.47, 0.94, 0.44, 0.72], // standing drums
    [0.65, 0.29, 0.62, 0.6, 0.29, 0.6], // drums on their side
  ],
};

export function buildLitter(scene: THREE.Scene, physics: Physics): void {
  if (!kit.size) return;
  const r = rng(6061);
  const solids: Spot[] = [];
  const flats: Spot[] = [];
  const locs = Object.values(LOCATIONS);
  const pick = <T,>(arr: readonly T[]) => arr[Math.floor(r() * arr.length)];
  const inPlay = (x: number, z: number, m: number) => Math.abs(x) < PLAY_HALF - m && Math.abs(z) < PLAY_HALF - m;
  // Story lots and the spots missions use around them stay clear of anything solid.
  const nearStory = (x: number, z: number) =>
    locs.some((l) => Math.hypot(l.x - x, l.z - z) < (l.clear ?? 0) + 18) || Math.hypot(PLAYER_START.x - x, PLAYER_START.z - z) < 25;
  const toWorld = (x: number, z: number, rot: number, lx: number, lz: number): Vec2 => {
    const c = Math.cos(rot), s = Math.sin(rot);
    return { x: x + lx * c + lz * s, z: z - lx * s + lz * c };
  };
  const grey = (k: number) => new THREE.Color(k, k, k);

  /** A solid piece, if its whole footprint is open ground off every carriageway. Adds its colliders. */
  const placeSolid = (p: Piece, x: number, z: number, rot: number, s = 1, tint = grey(0.9 + r() * 0.2)) => {
    const b = bounds.get(p);
    if (!b || !inPlay(x, z, 30) || nearStory(x, z)) return false;
    const cx = (b.min.x + b.max.x) / 2, cz = (b.min.z + b.max.z) / 2;
    const hx = ((b.max.x - b.min.x) / 2) * 0.85 * s, hz = ((b.max.z - b.min.z) / 2) * 0.85 * s;
    for (const u of [-1, 0, 1]) for (const v of [-1, 0, 1]) {
      const q = toWorld(x, z, rot, cx * s + u * hx, cz * s + v * hz);
      if (onRoad(q.x, q.z, 0.45) || insideBuilding(q.x, q.z, 0.15) || isWater(q.x, q.z) || inAirfield(q.x, q.z, 3)) return false;
    }
    const c = toWorld(x, z, rot, cx * s, cz * s);
    if (footprintAt(c.x, c.z, Math.min(hx, hz) * 0.9)) return false;
    const y = terrainHeight(x, z);
    solids.push({ p, x, y, z, rot, s, sy: s * (0.9 + r() * 0.2), tint });
    const boxes = COLLIDERS[p] ?? [[cx, (b.max.y - 0) * 0.32, cz, (b.max.x - b.min.x) * 0.3, b.max.y * 0.32, (b.max.z - b.min.z) * 0.3]];
    for (const [lx, ly, lz, bx, by, bz] of boxes) {
      const w = toWorld(x, z, rot, lx * s, lz * s);
      physics.addStaticBox(w.x, y + ly * s, w.z, bx * s, by * s, bz * s, rot);
    }
    return true;
  };

  /** Flat litter or a burn mark: anywhere but a carriageway, a building or water. */
  const placeFlat = (p: Piece, x: number, z: number, rot: number, s = 0.8 + r() * 0.45, tint = grey(0.85 + r() * 0.25)) => {
    if (!inPlay(x, z, 5) || onRoad(x, z, 0) || insideBuilding(x, z, 0.2) || isWater(x, z) || inAirfield(x, z, 3)) return false;
    flats.push({ p, x, y: terrainHeight(x, z) + 0.03, z, rot, s, sy: 1, tint });
    return true;
  };
  const LITTER: Piece[] = ['litter_a', 'litter_b', 'litter_c'];
  const HEAPS: Piece[] = ['heap_a', 'heap_b', 'heap_c', 'heap_c'];
  /** Rubbish was burnt here: a heap often has a burn mark beside it. */
  const burnBeside = (x: number, z: number, d: number) => {
    const a = r() * Math.PI * 2;
    placeFlat('burnt', x + Math.cos(a) * d, z + Math.sin(a) * d, r() * Math.PI * 2, 0.8 + r() * 0.5);
  };

  // Shop rows and real places where people buy, eat and wait: litter collects in front of them.
  const busy: Vec2[] = [];
  for (const b of BUILDINGS) if (b.kind === 'shops' && !b.cleared) busy.push({ x: b.obb.x, z: b.obb.z });
  const BUSY_POI = ['marketplace', 'market', 'bus_station', 'bus_stop', 'restaurant', 'fast_food', 'cafe', 'dhaba', 'fuel', 'school', 'hospital', 'clinic'];
  for (const p of POIS) if (BUSY_POI.includes(p.kind)) busy.push({ x: p.x, z: p.z });
  for (const id of ['market', 'diner', 'airfield', 'bistro', 'tower', 'studio', 'boatyard']) {
    const l = LOCATIONS[id];
    if (l) busy.push({ x: l.x, z: l.z });
  }
  const busyGrid = new Map<number, number>();
  const bkey = (x: number, z: number) => Math.floor(x / 40) * 4096 + Math.floor(z / 40);
  for (const b of busy) {
    for (const dx of [-1, 0, 1]) for (const dz of [-1, 0, 1]) {
      const k = bkey(b.x + dx * 40, b.z + dz * 40);
      busyGrid.set(k, (busyGrid.get(k) ?? 0) + 1);
    }
  }
  const busyAt = (x: number, z: number) => busyGrid.get(bkey(x, z)) ?? 0;

  // ---- 1. Gutters and verges along every road ------------------------------------------------
  // Chance of a strip of litter per ~11 m of kerb, by road class (trunk ... track).
  const VERGE = [0.42, 0.4, 0.36, 0.34, 0.28, 0.18, 0.22, 0.08];
  for (const w of ROAD_WAYS) {
    if (w.cls > 7) continue;
    for (let i = 0; i < w.pts.length - 1; i++) {
      const a = w.pts[i], b = w.pts[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz);
      if (L < 3) continue;
      const ux = dx / L, uz = dz / L;
      for (let t = r() * 8; t < L; t += 7 + r() * 8) {
        for (const side of [-1, 1]) {
          const nx = -uz * side, nz = ux * side;
          const kerb = w.width / 2 + 0.05 + r() * 0.45;
          const x = a.x + ux * t + nx * kerb, z = a.z + uz * t + nz * kerb;
          let p = VERGE[w.cls] ?? 0.2;
          const d = districtAt(x, z);
          if (d === 'central') p *= 1.25;
          else if (d === 'industrial') p *= 1.15;
          else if (d === 'outskirts') p *= 0.7;
          const n = busyAt(x, z);
          if (n) p = Math.min(0.95, p * (1.5 + Math.min(n, 4) * 0.25));
          if (r() > p) continue;
          // The strip lies along the kerb and spreads 1-2 m onto the verge: that ground must be open.
          const mx = x + nx * 0.7, mz = z + nz * 0.7;
          if (onRoad(mx, mz, 0) || insideBuilding(mx, mz, 0.2)) continue;
          // Local -Z (the verge side of the strip) points away from the road.
          placeFlat(pick(LITTER), x, z, Math.atan2(-nx, -nz), 0.75 + r() * 0.6);
        }
      }
    }
  }

  // ---- 2. Colony street corners: dhalaos, community bins, heaps -------------------------------
  const deg = new Map<string, { x: number; z: number; dirs: number[]; w: number; cls: number }>();
  for (const w of ROAD_WAYS) {
    w.pts.forEach((p, i) => {
      const k = `${p.x},${p.z}`;
      const j = deg.get(k) ?? { x: p.x, z: p.z, dirs: [], w: 0, cls: 9 };
      for (const q of [w.pts[i - 1], w.pts[i + 1]]) if (q) j.dirs.push(Math.atan2(q.z - p.z, q.x - p.x));
      j.w = Math.max(j.w, w.width);
      j.cls = Math.min(j.cls, w.cls);
      deg.set(k, j);
    });
  }
  for (const j of deg.values()) {
    if (j.dirs.length < 3 || j.cls < 3) continue;
    const dirs = [...j.dirs].sort((a, b) => a - b);
    // The corners between neighbouring arms, widest first.
    const corners = dirs.map((a, i) => {
      const b = i + 1 < dirs.length ? dirs[i + 1] : dirs[0] + Math.PI * 2;
      return { mid: (a + b) / 2, gap: b - a };
    }).filter((c) => c.gap > 0.7).sort((a, b) => b.gap - a.gap);
    if (!corners.length) continue;
    const roll = r();
    const piece: Piece | null = roll < 0.07 ? 'dhalao' : roll < 0.17 ? (r() < 0.6 ? 'bin_green' : 'bin_blue') : roll < 0.4 ? pick(HEAPS) : roll < 0.46 ? 'rubble' : null;
    const c = corners[Math.floor(r() * Math.min(2, corners.length))];
    const half = Math.min(c.gap / 2, 1.3);
    if (piece) {
      const rad = piece === 'dhalao' ? 3.2 : piece.startsWith('bin') ? 1.3 : 2.2;
      for (const extra of [0, 2.5, 5]) {
        const d = (j.w / 2 + 1.5 + rad) / Math.sin(half) + extra;
        const x = j.x + Math.cos(c.mid) * d, z = j.z + Math.sin(c.mid) * d;
        // Open side (+Z) to the junction.
        const rot = Math.atan2(j.x - x, j.z - z);
        const s = piece === 'dhalao' || piece.startsWith('bin') ? 1 : 0.8 + r() * 0.35;
        if (placeSolid(piece, x, z, rot, s)) {
          // Spill: bags and wrappers in front, often a burn mark where the overflow was set alight.
          const f = toWorld(x, z, rot, 0, rad * 0.9 + 1);
          placeFlat(pick(LITTER), f.x, f.z, rot + (r() - 0.5) * 0.8, 0.9 + r() * 0.4);
          if (r() < 0.3) burnBeside(x, z, rad + 1.5);
          break;
        }
      }
    }
    if (r() < 0.45) {
      const d = (j.w / 2 + 1.2) / Math.sin(half);
      const x = j.x + Math.cos(c.mid) * d, z = j.z + Math.sin(c.mid) * d;
      placeFlat(pick(LITTER), x, z, Math.atan2(j.x - x, j.z - z) + Math.PI, 0.9 + r() * 0.5);
    }
  }

  // ---- 3. Vacant plots between houses, and the industrial roads --------------------------------
  for (const w of ROAD_WAYS) {
    if (w.cls < 1 || w.cls > 6) continue;
    for (let i = 0; i < w.pts.length - 1; i++) {
      const a = w.pts[i], b = w.pts[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz);
      if (L < 10) continue;
      const ux = dx / L, uz = dz / L;
      for (let t = 4 + r() * 20; t < L - 3; t += 22 + r() * 18) {
        const side = r() < 0.5 ? -1 : 1;
        const nx = -uz * side, nz = ux * side;
        const px = a.x + ux * t, pz = a.z + uz * t;
        const rot = r() * Math.PI * 2;
        if (isIndustrial(px, pz)) {
          // Outside the factory walls: scrap, drums, slag, and the odd heap of packaging waste.
          if (r() > 0.3) continue;
          const k = r();
          const face = Math.atan2(-nx, -nz) + (r() - 0.5) * 0.6;
          const s = 0.8 + r() * 0.35;
          // The verge between road and factory wall is narrow: try a few distances out.
          for (const extra of [2.6, 4.2, 6.5]) {
            const x = px + nx * (w.width / 2 + extra), z = pz + nz * (w.width / 2 + extra);
            if (k < 0.55 ? placeSolid('scrap', x, z, face, s)
              : k < 0.8 ? placeSolid('rubble', x, z, rot, s, new THREE.Color(0.5, 0.5, 0.53)) // slag and ash
                : k < 0.92 ? placeSolid(pick(HEAPS), x, z, rot, s)
                  : placeFlat('burnt', x, z, rot)) break;
          }
          continue;
        }
        // A plot with no house on it: open ground a few metres in from the road.
        const off = w.width / 2 + 4 + r() * 9;
        const x = px + nx * off, z = pz + nz * off;
        if (insideBuilding(x, z, 4.5) || onRoad(x, z, 3) || areaKindAt(x, z) === 'pitch') continue;
        const k = r();
        if (k < 0.12) {
          if (placeSolid(pick(HEAPS), x, z, rot, 0.8 + r() * 0.4) && r() < 0.35) burnBeside(x, z, 2.6);
        } else if (k < 0.19) placeSolid('rubble', x, z, rot, 0.8 + r() * 0.35);
        else if (k < 0.26) placeFlat('burnt', x, z, rot, 0.8 + r() * 0.5);
        else if (k < 0.45) placeFlat(pick(LITTER), x, z, rot, 0.9 + r() * 0.5);
      }
    }
  }

  // ---- 4. Shop rows and busy places: a heap or a bin at the end of the row, litter in front -----
  for (const b of BUILDINGS) {
    if (b.kind !== 'shops' || b.cleared || r() > 0.16) continue;
    const end = r() < 0.5 ? -1 : 1;
    const ca = Math.cos(b.obb.angle), sa = Math.sin(b.obb.angle);
    const along = b.obb.w / 2 + 2.2;
    const x = b.obb.x + ca * along * end, z = b.obb.z + sa * along * end;
    if (r() < 0.5) placeSolid(r() < 0.5 ? 'bin_green' : 'bin_blue', x, z, r() * Math.PI * 2);
    else if (placeSolid(r() < 0.6 ? 'heap_c' : 'heap_a', x, z, r() * Math.PI * 2, 0.75 + r() * 0.3)) burnBeside(x, z, 2.2);
  }
  for (const id of ['market', 'diner', 'airfield', 'bistro']) {
    const l = LOCATIONS[id];
    if (!l) continue;
    for (let k = 0; k < 9; k++) {
      const a = r() * Math.PI * 2, d = 6 + r() * 20;
      placeFlat(pick(LITTER), l.x + Math.cos(a) * d, l.z + Math.sin(a) * d, r() * Math.PI * 2, 0.9 + r() * 0.4);
    }
  }

  // ---- 5. Pond banks -----------------------------------------------------------------------
  for (const a of AREAS) {
    if (a.kind !== 'water') continue;
    const p = a.pts;
    for (let i = 0; i < p.length; i++) {
      const q0 = p[i], q1 = p[(i + 1) % p.length];
      const L = Math.hypot(q1.x - q0.x, q1.z - q0.z);
      for (let t = r() * 6; t < L; t += 6 + r() * 6) {
        if (r() > 0.55) continue;
        const ux = (q1.x - q0.x) / L, uz = (q1.z - q0.z) / L;
        let nx = -uz, nz = ux;
        const bx = q0.x + ux * t, bz = q0.z + uz * t;
        if (pointInPoly(bx + nx * 2, bz + nz * 2, p)) { nx = -nx; nz = -nz; }
        const off = 1.5 + r() * 3;
        const x = bx + nx * off, z = bz + nz * off;
        if (r() < 0.12) placeSolid(pick(HEAPS), x + nx * 2, z + nz * 2, r() * 6.28, 0.8 + r() * 0.3);
        else placeFlat(pick(LITTER), x, z, Math.atan2(nx, nz), 0.9 + r() * 0.5);
      }
    }
  }

  // ---- 6. Dumping grounds and waste points, where the map has them -----------------------------
  const DUMP_AREA = ['landfill', 'waste', 'dump'];
  for (const a of AREAS) {
    if (!DUMP_AREA.includes(a.kind as string)) continue;
    let n = 0;
    for (let x = a.minX + 3; x < a.maxX - 3 && n < 260; x += 6.5) {
      for (let z = a.minZ + 3; z < a.maxZ - 3 && n < 260; z += 6.5) {
        const jx = x + (r() - 0.5) * 4, jz = z + (r() - 0.5) * 4;
        if (!pointInPoly(jx, jz, a.pts)) continue;
        const k = r();
        if (k < 0.45 && placeSolid(pick(['heap_a', 'heap_b', 'heap_b'] as Piece[]), jx, jz, r() * 6.28, 1.1 + r() * 0.7)) n++;
        else if (k < 0.65) placeFlat('burnt', jx, jz, r() * 6.28, 1 + r() * 0.8);
        else placeFlat(pick(LITTER), jx, jz, r() * 6.28, 1 + r() * 0.5);
      }
    }
  }
  for (const p of POIS) {
    const k = p.kind;
    if (DUMP_AREA.includes(k) || k === 'waste_transfer_station') {
      for (let i = 0; i < 18; i++) {
        const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 24;
        const x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
        if (r() < 0.5) placeSolid(pick(HEAPS), x, z, r() * 6.28, 1 + r() * 0.5);
        else placeFlat(r() < 0.4 ? 'burnt' : pick(LITTER), x, z, r() * 6.28);
      }
    } else if (k === 'waste_disposal' || k === 'recycling' || k === 'waste_basket') {
      // Snap to open ground beside the point.
      for (let i = 0; i < 8; i++) {
        const a = r() * Math.PI * 2, d = 1 + i;
        if (placeSolid(r() < 0.5 ? 'bin_green' : 'bin_blue', p.x + Math.cos(a) * d, p.z + Math.sin(a) * d, r() * 6.28)) break;
      }
    }
  }

  const group = new THREE.Group();
  group.name = 'litter';
  const solidMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 });
  // Near-flat pieces lie a few millimetres over the road edge and footpath: keep them in front.
  const flatMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const solid = batch('litter-solid', solids, solidMat, SOLID_RANGE);
  const flat = batch('litter-flat', flats, flatMat, FLAT_RANGE);
  if (solid) {
    solid.castShadow = true;
    solid.receiveShadow = true;
    group.add(solid);
  }
  if (flat) {
    flat.receiveShadow = true;
    group.add(flat);
  }
  scene.add(group);
  const count = (list: Spot[]) => list.reduce<Record<string, number>>((o, s) => ((o[s.p] = (o[s.p] ?? 0) + 1), o), {});
  console.info('Litter:', JSON.stringify({ ...count(solids), ...count(flats) }));
}

/** One BatchedMesh for a list of placed pieces, with distance culling round the camera. */
function batch(name: string, list: Spot[], material: THREE.Material, range: number) {
  if (!list.length) return null;
  const used = [...new Set(list.map((s) => s.p))];
  let verts = 0, indices = 0;
  for (const p of used) {
    const g = kit.get(p)!;
    verts += g.attributes.position.count;
    indices += g.index!.count;
  }
  const mesh = new THREE.BatchedMesh(list.length, verts, indices, material);
  mesh.name = name;
  mesh.sortObjects = false;
  const geo = new Map<Piece, number>();
  for (const p of used) geo.set(p, mesh.addGeometry(kit.get(p)!));
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), scl = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const ids = new Int32Array(list.length);
  const xz = new Float32Array(list.length * 2);
  list.forEach((s, i) => {
    const id = mesh.addInstance(geo.get(s.p)!);
    q.setFromAxisAngle(up, s.rot);
    mesh.setMatrixAt(id, m4.compose(pos.set(s.x, s.y, s.z), q, scl.set(s.s, s.sy, s.s)));
    mesh.setColorAt(id, s.tint);
    ids[i] = id;
    xz[i * 2] = s.x;
    xz[i * 2 + 1] = s.z;
  });
  // Only what is near the camera goes through BatchedMesh's per-instance frustum test (main view
  // and shadow map): updated when the camera has moved a few metres. The reflection probe's
  // 128-pixel faces get none of it.
  const shown = new Uint8Array(list.length).fill(1);
  const last = new THREE.Vector3(1e9, 0, 1e9), eye = new THREE.Vector3();
  const r2 = range * range;
  const base = mesh.onBeforeRender;
  mesh.onBeforeRender = function (renderer, scene, camera, geometry, mat, group) {
    const probe = camera.parent?.type === 'CubeCamera';
    if (!probe) {
      eye.setFromMatrixPosition(camera.matrixWorld);
      if ((eye.x - last.x) ** 2 + (eye.z - last.z) ** 2 > 36) {
        last.copy(eye);
        for (let i = 0; i < ids.length; i++) {
          const dx = xz[i * 2] - eye.x, dz = xz[i * 2 + 1] - eye.z;
          const v = dx * dx + dz * dz < r2 ? 1 : 0;
          if (v !== shown[i]) {
            shown[i] = v;
            mesh.setVisibleAt(ids[i], v === 1);
          }
        }
      }
    }
    base.call(this, renderer, scene, camera, geometry, mat, group);
    // BatchedMesh draws the ranges it just collected; none for a probe face.
    if (probe) (this as unknown as { _multiDrawCount: number })._multiDrawCount = 0;
  };
  return mesh;
}
