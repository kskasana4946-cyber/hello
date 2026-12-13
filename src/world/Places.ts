import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Physics } from '../physics/Physics';
import {
  LOCATIONS, PLAYER_START, PLAY_HALF, POIS, buildingsNear, isWater, nearestRoad, pointInPoly, roadsNear, terrainHeight,
  type Poi, type RoadSegment,
} from './CityLayout';
import { inAirfield } from './AirstripLayout';
import { addFootprint, footprintAt } from './footprints';
import { worldUniforms } from './CityBuilder';

/**
 * Real Bhiwadi places from OpenStreetMap (shops, temples, schools, banks, fuel stations...), each
 * marked in the street by a small prop at the roadside nearest to it, facing the road, with the
 * place's name on a board: a fuel-station canopy, a bus shelter, an ATM kiosk, a shrine, a Nishan
 * Sahib, a minaret, a cross-topped gable, a school gateway, red- and green-cross light boxes, shop
 * signboards, a water tower, a public toilet block (tools/blender/places/places.py builds the kit).
 *
 * Every prop is drawn by one BatchedMesh (one draw call, culled per prop) and every name board by
 * one InstancedMesh reading its text from a single-channel texture array (one draw call). Props
 * never stand on a road, in a building or on anything placed before them, and register their
 * footprints so later clutter keeps clear. The maps label the same places (see POI_STYLE).
 */

export type PropKind =
  | 'fuel' | 'bus_stop' | 'atm' | 'temple' | 'gurudwara' | 'mosque' | 'church' | 'school'
  | 'hospital' | 'pharmacy' | 'shop' | 'water_tower' | 'toilets';

export interface PoiStyle {
  /** Second line on the name board (left out when the name already says it). */
  sub: string;
  /** Board and map-icon colour. */
  color: string;
  /** Map icon: a character, or a drawn symbol ('cross', 'spire', 'crescent', 'flag', 'church'). */
  glyph: string;
  /** Importance on the maps: 0 shows first (from far out), 3 only when zoomed right in. */
  rank: number;
  /** Prop in the street, or null for map-only places. */
  prop: PropKind | null;
  /** Shown on the minimap near the player. */
  mini?: boolean;
}

const S = (sub: string, color: string, glyph: string, rank: number, prop: PropKind | null, mini = false): PoiStyle => ({ sub, color, glyph, rank, prop, mini });

/** How each OpenStreetMap place kind looks in the street and on the maps. */
export const POI_STYLE: Record<string, PoiStyle> = {
  hospital: S('HOSPITAL', '#c62828', 'cross', 0, 'hospital', true),
  clinic: S('CLINIC', '#d0544a', 'cross', 1, 'hospital', true),
  pharmacy: S('MEDICAL STORE', '#1f8a4c', 'cross', 2, 'pharmacy', true),
  fuel: S('PETROL PUMP', '#d9480f', 'P', 0, 'fuel', true),
  bus_station: S('BUS STAND', '#1f5f99', 'B', 0, 'bus_stop', true),
  bus_stop: S('BUS STOP', '#2b6f9e', 'B', 2, 'bus_stop', true),
  police: S('POLICE', '#1d3557', '★', 0, 'shop', true),
  fire_station: S('FIRE STATION', '#b91c1c', 'F', 0, 'shop', true),
  college: S('COLLEGE', '#2f4fa2', 'S', 0, 'school', true),
  school: S('SCHOOL', '#3a5bb0', 'S', 1, 'school', true),
  temple: S('MANDIR', '#c2570c', 'spire', 1, 'temple', true),
  mosque: S('MASJID', '#1b6e3a', 'crescent', 1, 'mosque', true),
  gurudwara: S('GURUDWARA', '#1e3a8a', 'flag', 1, 'gurudwara', true),
  church: S('CHURCH', '#5a3d8a', 'church', 1, 'church', true),
  mall: S('MALL', '#8a2160', 'M', 0, 'shop'),
  cinema: S('CINEMA', '#4a2470', '▶', 0, 'shop'),
  market: S('MARKET', '#8a2160', 'M', 1, 'shop'),
  bank: S('BANK', '#0f4c6e', '₹', 1, 'shop', true),
  atm: S('ATM', '#14699b', '₹', 2, 'atm', true),
  post_office: S('POST OFFICE', '#b42318', '✉', 1, 'shop', true),
  hotel: S('HOTEL', '#5b2a86', 'H', 1, 'shop'),
  park: S('', '#2f7a2f', '♣', 1, 'shop'), // parks, grounds, the stadium: the name says it
  water_tower: S('', '#5d7486', 'W', 1, 'water_tower'),
  factory: S('WORKS', '#4b5563', '▪', 2, 'shop'),
  office: S('OFFICE', '#3f4f63', '▪', 2, 'shop'),
  restaurant: S('RESTAURANT', '#a4161a', 'R', 2, 'shop'),
  fastfood: S('FAST FOOD', '#b4431a', 'R', 2, 'shop'),
  cafe: S('CAFE', '#7a4a1e', 'C', 2, 'shop'),
  gym: S('GYM', '#2d3748', 'G', 2, 'shop'),
  toilets: S('PUBLIC TOILET', '#0e7490', 'WC', 2, 'toilets', true),
  landfill: S('', '#7c6a4f', '♻', 2, null),
  waste: S('', '#7c6a4f', '♻', 2, null),
  shop: S('', '#8c5a1e', '•', 3, 'shop'),
  place: S('', '#2b2b2b', '', 1, null),
  city: S('', '#2b2b2b', '', 0, null),
};

const FALLBACK_STYLE = S('', '#6b7280', '•', 3, 'shop');
export const poiStyle = (kind: string): PoiStyle => POI_STYLE[kind] ?? FALLBACK_STYLE;

/** Shop boards come in the colours painted signboards do in Bhiwadi bazaars. */
const SHOP_BOARDS = ['#8c1c13', '#1d4e89', '#2d6a4f', '#6a1b4d', '#7a4b0f', '#14213d', '#5c2a9d', '#9b2226', '#0b6e4f', '#a14a00'];

// ---------------------------------------------------------------------------------------------
// The kit
// ---------------------------------------------------------------------------------------------

interface KitProp {
  geometry: THREE.BufferGeometry;
  /** Local bounds on the ground (x across, z toward the road). */
  x0: number; x1: number; z0: number; z1: number;
  /** Name board: centre and width (height is a quarter of it), facing +z. */
  sign: { x: number; y: number; z: number; w: number } | null;
}

let kit: Map<string, KitProp> | null = null;

/** Loads the places kit (public/models/city/places_kit.glb) during the loading screen. */
export async function loadPlaceAssets(onProgress?: (f: number) => void): Promise<void> {
  if (kit) return;
  try {
    const gltf = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL ?? '/'}models/city/places_kit.glb`);
    gltf.scene.updateMatrixWorld(true);
    const out = new Map<string, KitProp>();
    const inv = new THREE.Matrix4(), rel = new THREE.Matrix4();
    for (const root of gltf.scene.children) {
      inv.copy(root.matrixWorld).invert();
      const parts: THREE.BufferGeometry[] = [];
      let sign: KitProp['sign'] = null;
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        rel.multiplyMatrices(inv, m.matrixWorld);
        const g = m.geometry.clone().applyMatrix4(rel);
        if (m.name.endsWith('__sign') || m.parent?.name.endsWith('__sign')) {
          g.computeBoundingBox();
          const b = g.boundingBox!;
          sign = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2, z: b.max.z, w: b.max.x - b.min.x };
          return;
        }
        const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
        const flat = g.index ? g.toNonIndexed() : g;
        for (const k of Object.keys(flat.attributes)) if (k !== 'position' && k !== 'normal') flat.deleteAttribute(k);
        const n = flat.attributes.position.count;
        const col = new Float32Array(n * 3), glow = new Float32Array(n);
        const c = mat.color ?? new THREE.Color(1, 1, 1);
        const lit = mat.name.startsWith('glow') ? 1 : 0;
        for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; glow[i] = lit; }
        flat.setAttribute('color', new THREE.BufferAttribute(col, 3));
        flat.setAttribute('glow', new THREE.BufferAttribute(glow, 1));
        parts.push(flat);
      });
      if (!parts.length) continue;
      const geometry = parts.length === 1 ? parts[0] : mergeGeometries(parts);
      if (!geometry) continue;
      geometry.computeBoundingBox();
      const b = geometry.boundingBox!;
      out.set(root.name, { geometry, x0: b.min.x, x1: b.max.x, z0: b.min.z, z1: b.max.z, sign });
    }
    kit = out;
  } catch (err) {
    console.warn('Places kit failed to load: places show on the maps only.', err);
  }
  onProgress?.(1);
}

/** Solid parts that get colliders, in the prop's frame: [x, z, half x, half z, bottom, top]. */
const COLLIDERS: Partial<Record<PropKind, [number, number, number, number, number, number][]>> = {
  fuel: [
    [-3.4, -1.9, 0.21, 0.21, 0, 5.2], [3.4, -1.9, 0.21, 0.21, 0, 5.2], [-3.4, 1.9, 0.21, 0.21, 0, 5.2], [3.4, 1.9, 0.21, 0.21, 0, 5.2],
    [-3.4, 0, 0.3, 0.55, 0, 1.9], [3.4, 0, 0.3, 0.55, 0, 1.9],
  ],
  bus_stop: [[0, -0.75, 2.2, 0.06, 0, 2.3], [-2.1, 0.7, 0.05, 0.05, 0, 2.55], [2.1, 0.7, 0.05, 0.05, 0, 2.55], [-2.1, -0.1, 0.03, 0.65, 0, 1.1], [2.1, -0.1, 0.03, 0.65, 0, 1.1]],
  atm: [[0, -0.05, 0.95, 0.9, 0, 2.95]],
  temple: [[0, 0, 0.75, 0.75, 0, 1.6]],
  gurudwara: [[0, 0, 1.0, 1.0, 0, 0.7], [0, 0, 0.13, 0.13, 0.7, 10]],
  mosque: [[0, 0, 0.8, 0.8, 0, 1.5], [0, 0, 0.5, 0.5, 1.5, 6.3]],
  church: [[0, 0, 1.3, 0.3, 0, 3.1]],
  school: [[-3.6, 0, 0.35, 0.35, 0, 3.6], [3.6, 0, 0.35, 0.35, 0, 3.6]],
  toilets: [[0, 0, 2.3, 1.5, 0, 3.3]],
  water_tower: [
    ...Array.from({ length: 6 }, (_, i): [number, number, number, number, number, number] => [Math.cos(i * Math.PI / 3) * 2.7, -Math.sin(i * Math.PI / 3) * 2.7, 0.25, 0.25, 0, 12]),
    [0, 0, 0.6, 0.6, 0, 12], [0, 0, 3.1, 3.1, 11.8, 18.6],
  ],
};

/** Gap between the road edge and the front of each prop (pavement, forecourt apron). */
const KERB: Record<PropKind, number> = {
  fuel: 3, bus_stop: 0.6, atm: 1.4, temple: 1.0, gurudwara: 1.5, mosque: 1.5, church: 1.2, school: 1.5,
  hospital: 0.6, pharmacy: 0.6, shop: 0.8, water_tower: 2.5, toilets: 1.5,
};

// ---------------------------------------------------------------------------------------------
// Placement
// ---------------------------------------------------------------------------------------------

interface Placed { poi: Poi; prop: PropKind; x: number; z: number; rot: number }

const ALONG = [0, 3, -3, 6, -6, 9, -9, 13, -13, 17, -17, 22, -22, 28, -28, 35, -35];

function segDist(x: number, z: number, r: RoadSegment) {
  const dx = r.b.x - r.a.x, dz = r.b.z - r.a.z;
  const len2 = dx * dx + dz * dz || 1e-9;
  const t = Math.max(0, Math.min(1, ((x - r.a.x) * dx + (z - r.a.z) * dz) / len2));
  return Math.hypot(x - r.a.x - dx * t, z - r.a.z - dz * t);
}

/** True when the prop's ground rectangle at (cx, cz), turned `rot`, is clear of roads, buildings, water and earlier things. */
function fits(p: KitProp, cx: number, cz: number, rot: number) {
  const reach = Math.max(-p.x0, p.x1, -p.z0, p.z1);
  if (Math.abs(cx) > PLAY_HALF - 20 - reach || Math.abs(cz) > PLAY_HALF - 20 - reach) return false;
  if (inAirfield(cx, cz, reach + 4)) return false;
  if (Math.hypot(cx - PLAYER_START.x, cz - PLAYER_START.z) < reach + 8) return false;
  for (const l of Object.values(LOCATIONS)) {
    if (Math.hypot(cx - l.x, cz - l.z) < reach + 5 || Math.hypot(cx - l.carX, cz - l.carZ) < reach + 5) return false;
  }
  const roads = roadsNear(cx, cz, reach + 14);
  const blds = buildingsNear(cx, cz, reach + 2);
  const c = Math.cos(rot), s = Math.sin(rot);
  const nu = Math.max(2, Math.ceil((p.x1 - p.x0) / 1.1) + 1), nv = Math.max(2, Math.ceil((p.z1 - p.z0) / 1.1) + 1);
  for (let i = 0; i < nu; i++) {
    const u = p.x0 + ((p.x1 - p.x0) * i) / (nu - 1);
    for (let j = 0; j < nv; j++) {
      const v = p.z0 + ((p.z1 - p.z0) * j) / (nv - 1);
      const x = cx + u * c + v * s, z = cz - u * s + v * c;
      for (const r of roads) if (segDist(x, z, r) < r.width / 2 + 0.5) return false;
      for (const b of blds) {
        if (b.cleared) continue;
        const bc = Math.cos(-b.obb.angle), bs = Math.sin(-b.obb.angle);
        const dx = x - b.obb.x, dz = z - b.obb.z;
        if (Math.abs(dx * bc - dz * bs) < b.obb.w / 2 + 0.3 && Math.abs(dx * bs + dz * bc) < b.obb.d / 2 + 0.3 && pointInPoly(x, z, b.pts)) return false;
      }
      if (footprintAt(x, z, 0.25) || isWater(x, z)) return false;
    }
  }
  return true;
}

/** The roadside spot nearest to the place, on its side of the road, where the prop fits. */
function roadside(poi: Poi, prop: PropKind, p: KitProp): Placed | null {
  const usable = (r: RoadSegment) => r.cls <= 6;
  const nr = nearestRoad(poi.x, poi.z, usable);
  if (!Number.isFinite(nr.dist) || nr.dist > 160) return null;
  const frame = (r: RoadSegment, t: number) => {
    const dx = r.b.x - r.a.x, dz = r.b.z - r.a.z, len = Math.hypot(dx, dz) || 1;
    return { r, ux: dx / len, uz: dz / len, px: r.a.x + dx * t, pz: r.a.z + dz * t };
  };
  const base = frame(nr.road, nr.t);
  // Normal pointing to the place's side of the road.
  let bnx = -base.uz, bnz = base.ux;
  if ((poi.x - base.px) * bnx + (poi.z - base.pz) * bnz < 0) { bnx = -bnx; bnz = -bnz; }
  for (const a of ALONG) {
    let f = base;
    if (a !== 0) {
      const q = nearestRoad(base.px + base.ux * a, base.pz + base.uz * a, (r) => r.way === base.r.way);
      if (q.dist > 6) continue;
      f = frame(q.road, q.t);
    }
    let nx = -f.uz, nz = f.ux;
    if (nx * bnx + nz * bnz < 0) { nx = -nx; nz = -nz; }
    for (const extra of [0, 1.2, 2.6]) {
      const off = f.r.width / 2 + KERB[prop] + extra + p.z1;
      const cx = f.px + nx * off, cz = f.pz + nz * off;
      const rot = Math.atan2(-nx, -nz);
      if (fits(p, cx, cz, rot)) return { poi, prop, x: cx, z: cz, rot };
    }
  }
  return null;
}

function placeOne(poi: Poi): Placed | null {
  if (!kit) return null;
  const style = poiStyle(poi.kind);
  if (!style.prop) return null;
  // A place with no name gets nothing in the street (a blank board says nothing), except a water
  // tower, which is a landmark in itself.
  if (!poi.name.trim() && style.prop !== 'water_tower') return null;
  const want = kit.get(style.prop);
  if (want && style.prop === 'water_tower') {
    // Water towers stand where they are (inside compounds), seen from afar; face the nearest road.
    const nr = nearestRoad(poi.x, poi.z);
    const dx = nr.road.b.x - nr.road.a.x, dz = nr.road.b.z - nr.road.a.z;
    const px = nr.road.a.x + dx * nr.t, pz = nr.road.a.z + dz * nr.t;
    const rot = Math.atan2(px - poi.x, pz - poi.z);
    if (fits(want, poi.x, poi.z, rot)) return { poi, prop: 'water_tower', x: poi.x, z: poi.z, rot };
    return roadside(poi, 'water_tower', want);
  }
  if (want) {
    const s = roadside(poi, style.prop, want);
    if (s) return s;
  }
  // No room for the big prop: a signboard with the name still marks the place.
  const board = kit.get('shop');
  return style.prop !== 'shop' && board ? roadside(poi, 'shop', board) : null;
}

// ---------------------------------------------------------------------------------------------
// Name boards: one single-channel texture array, 256 x 64 texels a board
// ---------------------------------------------------------------------------------------------

const CELL_W = 256, CELL_H = 64, COLS = 8, LAYER_W = CELL_W * COLS;

function boardText(poi: Poi) {
  const sub = poiStyle(poi.kind).sub;
  const name = poi.name.trim();
  const up = name.toUpperCase();
  const words = sub.split(' ');
  // Leave out the second line when the name already says it ("Garg Hospital" needs no "HOSPITAL").
  const said = !sub || words.some((w) => w.length > 3 && up.includes(w)) || (sub === 'MANDIR' && /TEMPLE|MANDIR|DHAM/.test(up)) || (sub === 'MASJID' && /MOSQUE|MASJID/.test(up));
  return { name, sub: said ? '' : sub };
}

function buildAtlas(texts: { name: string; sub: string }[]) {
  const perLayer = COLS * (2048 / CELL_H);
  const layers = Math.max(1, Math.ceil(texts.length / perLayer));
  // Rows per layer: no more than needed when there are only a few boards.
  const rowsNeeded = Math.ceil(Math.min(texts.length, perLayer) / COLS);
  const rows = Math.min(2048 / CELL_H, Math.max(1, 2 ** Math.ceil(Math.log2(Math.max(1, rowsNeeded)))));
  const H = rows * CELL_H;
  const data = new Uint8Array(LAYER_W * H * layers);
  const canvas = document.createElement('canvas');
  canvas.width = LAYER_W;
  canvas.height = H;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  const font = (px: number, bold: boolean) => `${bold ? 'bold ' : '600 '}${Math.floor(px)}px "Trebuchet MS", "Segoe UI", Roboto, sans-serif`;
  const fitText = (t: string, px: number, minPx: number, bold: boolean, maxW: number) => {
    g.font = font(px, bold);
    let w = g.measureText(t).width;
    if (w <= maxW) return t;
    const scaled = (px * maxW) / w;
    if (scaled >= minPx) { g.font = font(scaled, bold); return t; }
    g.font = font(minPx, bold);
    let s = t;
    while (s.length > 3 && (w = g.measureText(s + '…').width) > maxW) s = s.slice(0, -1);
    return s.trimEnd() + '…';
  };
  const cells: [number, number, number][] = [];
  for (let layer = 0; layer < layers; layer++) {
    g.fillStyle = '#000';
    g.fillRect(0, 0, LAYER_W, H);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let k = 0; k < rows * COLS; k++) {
      const i = layer * perLayer + k;
      if (i >= texts.length) break;
      const col = k % COLS, row = Math.floor(k / COLS);
      const x0 = col * CELL_W, y0 = row * CELL_H;
      const { name, sub } = texts[i];
      g.strokeStyle = '#fff';
      g.lineWidth = 2;
      g.strokeRect(x0 + 4, y0 + 4, CELL_W - 8, CELL_H - 8);
      g.fillStyle = '#fff';
      const maxW = CELL_W - 22;
      const t = fitText(name, sub ? 25 : 31, 14, true, maxW);
      g.fillText(t, x0 + CELL_W / 2, y0 + (sub ? 24 : CELL_H / 2 + 1));
      if (sub) {
        const s2 = fitText(sub, 13, 9, false, maxW);
        g.fillText(s2, x0 + CELL_W / 2, y0 + 47);
      }
      // Bottom-up rows in the texture (no flip on upload).
      cells.push([col, rows - 1 - row, layer]);
    }
    const img = g.getImageData(0, 0, LAYER_W, H).data;
    const off = layer * LAYER_W * H;
    for (let y = 0; y < H; y++) {
      const src = y * LAYER_W * 4, dst = off + (H - 1 - y) * LAYER_W;
      for (let x = 0; x < LAYER_W; x++) data[dst + x] = img[src + x * 4];
    }
  }
  const tex = new THREE.DataArrayTexture(data, LAYER_W, H, layers);
  tex.format = THREE.RedFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return { tex, rows, cells };
}

function boardMaterial(atlas: THREE.DataArrayTexture, rows: number) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.signAtlas = { value: atlas };
    shader.uniforms.uNight = worldUniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec3 signCell;\nvarying vec3 vSign;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvSign = vec3((signCell.x + position.x + 0.5) / ${COLS.toFixed(1)}, (signCell.y + position.y + 0.5) / ${rows.toFixed(1)}, signCell.z);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform highp sampler2DArray signAtlas;\nuniform float uNight;\nvarying vec3 vSign;`)
      .replace('#include <map_fragment>', `float signInk = texture(signAtlas, vSign).r;`)
      .replace('#include <color_fragment>', `diffuseColor.rgb = mix(vColor.rgb, vec3(0.96, 0.93, 0.84), signInk);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * (0.03 + 0.55 * uNight);`);
  };
  mat.customProgramCacheKey = () => `place-boards-${rows}`;
  return mat;
}

function propMaterial() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = worldUniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float glow;\nvarying float vGlow;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvGlow = glow;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uNight;\nvarying float vGlow;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vGlow * (0.45 + 1.8 * uNight);`);
  };
  mat.customProgramCacheKey = () => 'place-props';
  return mat;
}

// ---------------------------------------------------------------------------------------------
// Building
// ---------------------------------------------------------------------------------------------

/** What was placed, for the record (and QA). */
export const placeStats = { pois: 0, placed: 0, boards: 0, fallbacks: 0, colliders: 0 };
/** Every prop placed: the place, the prop and where it stands (front facing (sin rot, cos rot)). */
export const placedProps: { name: string; kind: string; prop: PropKind; x: number; z: number; rot: number }[] = [];

/** POIs worth placing: inside the map, one per name and kind (the data can list a place twice). */
function uniquePois() {
  const seen = new Map<string, Poi[]>();
  const out: Poi[] = [];
  for (const p of POIS) {
    const k = `${p.kind}|${p.name.trim().toLowerCase()}`;
    const prev = seen.get(k);
    if (prev?.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 80)) continue;
    if (prev) prev.push(p);
    else seen.set(k, [p]);
    out.push(p);
  }
  return out;
}

export function buildPlaces(scene: THREE.Scene, physics: Physics): void {
  // ?places=0 leaves them out (to measure what they cost).
  if (!kit || (typeof location !== 'undefined' && new URLSearchParams(location.search).get('places') === '0')) return;
  const t0 = performance.now();
  const pois = uniquePois();
  // The important places get first pick of the roadside.
  pois.sort((a, b) => poiStyle(a.kind).rank - poiStyle(b.kind).rank);
  const placed: Placed[] = [];
  for (const poi of pois) {
    const s = placeOne(poi);
    if (!s) continue;
    if (s.prop !== poiStyle(poi.kind).prop) placeStats.fallbacks++;
    placed.push(s);
    placedProps.push({ name: poi.name, kind: poi.kind, prop: s.prop, x: s.x, z: s.z, rot: s.rot });
    const p = kit.get(s.prop)!;
    // Colliders for the solid parts (they record their own footprints), a footprint for the rest.
    const c = Math.cos(s.rot), sn = Math.sin(s.rot);
    const gy = terrainHeight(s.x, s.z);
    const solids = COLLIDERS[s.prop];
    if (solids) {
      for (const [lx, lz, hx, hz, y0, y1] of solids) {
        physics.addStaticBox(s.x + lx * c + lz * sn, gy + (y0 + y1) / 2, s.z - lx * sn + lz * c, hx, (y1 - y0) / 2, hz, s.rot);
        placeStats.colliders++;
      }
    }
    const mx = (p.x0 + p.x1) / 2, mz = (p.z0 + p.z1) / 2;
    addFootprint(s.x + mx * c + mz * sn, s.z - mx * sn + mz * c, (p.x1 - p.x0) / 2, (p.z1 - p.z0) / 2, s.rot);
  }
  placeStats.pois = pois.length;
  placeStats.placed = placed.length;
  if (!placed.length) return;

  // Props: one batch, culled prop by prop.
  const kinds = [...new Set(placed.map((s) => s.prop))];
  let verts = 0;
  for (const k of kinds) verts += kit.get(k)!.geometry.attributes.position.count;
  const batch = new THREE.BatchedMesh(placed.length, verts, 0, propMaterial());
  batch.name = 'places';
  batch.sortObjects = false;
  const geo = new Map<string, number>();
  for (const k of kinds) geo.set(k, batch.addGeometry(kit.get(k)!.geometry));
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
  for (const s of placed) {
    q.setFromAxisAngle(up, s.rot);
    m4.compose(pos.set(s.x, terrainHeight(s.x, s.z), s.z), q, one);
    batch.setMatrixAt(batch.addInstance(geo.get(s.prop)!), m4);
  }
  batch.computeBoundingBox();
  batch.computeBoundingSphere();
  batch.castShadow = true;
  batch.receiveShadow = true;
  scene.add(batch);

  // Name boards.
  const boards = placed.filter((s) => kit!.get(s.prop)!.sign);
  if (boards.length) {
    const { tex, rows, cells } = buildAtlas(boards.map((s) => boardText(s.poi)));
    const geom = new THREE.PlaneGeometry(1, 1);
    const cellAttr = new Float32Array(boards.length * 3);
    const mesh = new THREE.InstancedMesh(geom, boardMaterial(tex, rows), boards.length);
    const col = new THREE.Color(), scale = new THREE.Vector3();
    boards.forEach((s, i) => {
      const sign = kit!.get(s.prop)!.sign!;
      const c = Math.cos(s.rot), sn = Math.sin(s.rot);
      const lz = sign.z + 0.012;
      q.setFromAxisAngle(up, s.rot);
      pos.set(s.x + sign.x * c + lz * sn, terrainHeight(s.x, s.z) + sign.y, s.z - sign.x * sn + lz * c);
      m4.compose(pos, q, scale.set(sign.w, sign.w / 4, 1));
      mesh.setMatrixAt(i, m4);
      const style = poiStyle(s.poi.kind);
      let hex = style.color;
      if (s.poi.kind === 'shop' || !POI_STYLE[s.poi.kind]) {
        let h = 0;
        for (const ch of s.poi.name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
        hex = SHOP_BOARDS[h % SHOP_BOARDS.length];
      }
      mesh.setColorAt(i, col.set(hex));
      cellAttr.set(cells[i], i * 3);
    });
    geom.setAttribute('signCell', new THREE.InstancedBufferAttribute(cellAttr, 3));
    mesh.name = 'place-boards';
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.userData.dynamic = true; // one draw call for every board; not worth splitting into cells
    mesh.computeBoundingSphere();
    scene.add(mesh);
    placeStats.boards = boards.length;
  }
  console.info(`Places: ${placed.length} of ${pois.length} places marked in the street (${placeStats.fallbacks} as signboards), ${placeStats.boards} name boards, ${placeStats.colliders} colliders, ${(performance.now() - t0).toFixed(0)} ms`);
}
