import * as THREE from 'three';
import type { Physics } from '../physics/Physics';
import { collapseGroups, mergeByMaterial } from '../render/meshUtils';
import { Humanoid, type HumanoidLook } from '../player/Humanoid';
import { LOCATIONS, locPoint, terrainHeight, type Location } from './CityLayout';

/**
 * Enterable interiors. Each one sits in its own sealed room 60 m under the building it belongs to,
 * so the minimap, the story's map positions and the traffic around the player stay right. Walking
 * through the front door fades to black and moves Mara down; the room has its own light (the sun
 * is turned into a ceiling light by Environment.setIndoor), its own camera framing and sound.
 *
 * Layouts follow real Bhiwadi building types (see docs/INTERIORS.md): a 2BHK society flat, a
 * highway dhaba, a kirana store, a chai stall, a chemist, an RIICO logistics shed, a thana.
 *
 * Interior frame: x across the room, z from the entrance wall (z = 0) inward, y up from the floor.
 * Heading 0 faces +z (into the room).
 */
export const INTERIOR_FLOOR_Y = -60;

export type InteriorAction = 'sleep' | 'eat' | 'chai' | 'heal' | 'none';

export interface Interactable {
  x: number;
  z: number;
  prompt: string;
  action: InteriorAction;
  cost?: number;
}

export interface LightPreset {
  color: number;
  intensity: number;
  ambient: number;
  sky: number;
  ground: number;
  /** Tilt of the ceiling light (x, z), so furniture throws short shadows. */
  tilt?: [number, number];
}

export interface InteriorDef {
  id: string;
  /** Location (lot) the interior belongs to. */
  loc: string;
  name: string;
  /** Front door on the lot building: metres along the road and out from the pavement spot. */
  door: [number, number];
  /** Room size: across, depth, height. */
  size: [number, number, number];
  light: LightPreset;
  /** Ambient sound bed while inside. */
  ambience: 'home' | 'dhaba' | 'office' | 'shed' | 'shop';
  interact?: Interactable[];
  build: (k: Kit) => void;
}

// ---------------------------------------------------------------------------------------------
// Coordinates
// ---------------------------------------------------------------------------------------------

function lot(def: InteriorDef): Location {
  return LOCATIONS[def.loc];
}

/** World position of the exterior door face. */
export function doorPoint(def: InteriorDef) {
  return locPoint(lot(def), def.door[0], def.door[1]);
}

/** Where Mara stands outside the door (and where she reappears on leaving). */
export function doorStep(def: InteriorDef) {
  const l = lot(def);
  const p = locPoint(l, def.door[0], def.door[1] - 1.4);
  return { x: p.x, z: p.z, heading: Math.atan2(-l.nx, -l.nz) };
}

/** Interior origin in the world (room entrance, floor level). */
export function interiorOrigin(def: InteriorDef) {
  const p = doorPoint(def);
  return new THREE.Vector3(p.x, INTERIOR_FLOOR_Y, p.z);
}

/** World position of a point given in an interior's own frame. */
export function interiorPoint(id: string, x: number, z: number) {
  const o = interiorOrigin(INTERIORS[id]);
  return { x: o.x + x, y: o.y, z: o.z + z };
}

// ---------------------------------------------------------------------------------------------
// Materials and textures
// ---------------------------------------------------------------------------------------------

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d')! };
}

function rnd(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296);
}

function tex(c: HTMLCanvasElement, repeat: [number, number] = [1, 1], srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const texCache = new Map<string, THREE.Texture>();
function cached(key: string, make: () => THREE.Texture) {
  let t = texCache.get(key);
  if (!t) texCache.set(key, (t = make()));
  return t.clone();
}

/** Floor tiles: vitrified (polished, faint veining), terrazzo, or plain cement. */
function tileTexture(kind: 'vitrified' | 'terrazzo' | 'cement' | 'checker', base: string, line: string, tiles = 4) {
  return cached(`tile-${kind}-${base}-${line}-${tiles}`, () => {
    const { c, g } = canvas(512, 512);
    const r = rnd(base.length * 97 + tiles);
    g.fillStyle = base;
    g.fillRect(0, 0, 512, 512);
    const s = 512 / tiles;
    if (kind === 'checker') {
      for (let i = 0; i < tiles; i++) for (let j = 0; j < tiles; j++) if ((i + j) % 2) { g.fillStyle = line; g.fillRect(i * s, j * s, s, s); }
    }
    if (kind === 'vitrified') {
      g.globalAlpha = 0.08;
      for (let i = 0; i < 40; i++) {
        g.strokeStyle = r() < 0.5 ? '#ffffff' : '#7a6a58';
        g.lineWidth = 1 + r() * 3;
        g.beginPath();
        let x = r() * 512, y = r() * 512;
        g.moveTo(x, y);
        for (let k = 0; k < 6; k++) g.lineTo((x += (r() - 0.5) * 120), (y += (r() - 0.5) * 120));
        g.stroke();
      }
      g.globalAlpha = 1;
    }
    if (kind === 'terrazzo') {
      for (let i = 0; i < 2600; i++) {
        g.fillStyle = ['#8d8478', '#efe7da', '#5a5249', '#b5a48d', '#c9c1b3'][Math.floor(r() * 5)];
        const d = 1 + r() * 4;
        g.fillRect(r() * 512, r() * 512, d, d * (0.6 + r()));
      }
    }
    if (kind === 'cement') {
      for (let i = 0; i < 5000; i++) {
        g.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,255,255'},${0.03 + r() * 0.05})`;
        g.fillRect(r() * 512, r() * 512, 2 + r() * 6, 2 + r() * 6);
      }
    }
    if (kind !== 'cement') {
      g.strokeStyle = line;
      g.lineWidth = kind === 'checker' ? 1 : 3;
      for (let i = 0; i <= tiles; i++) {
        g.beginPath(); g.moveTo(i * s, 0); g.lineTo(i * s, 512); g.stroke();
        g.beginPath(); g.moveTo(0, i * s); g.lineTo(512, i * s); g.stroke();
      }
    }
    return tex(c);
  });
}

function plasterTexture() {
  return cached('plaster', () => {
    const { c, g } = canvas(256, 256);
    const r = rnd(7);
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 3000; i++) {
      g.fillStyle = `rgba(0,0,0,${0.015 + r() * 0.03})`;
      g.fillRect(r() * 256, r() * 256, 1 + r() * 3, 1 + r() * 3);
    }
    return tex(c, [3, 1]);
  });
}

function woodTexture(base = '#8a5a35') {
  return cached(`wood-${base}`, () => {
    const { c, g } = canvas(256, 256);
    const r = rnd(base.charCodeAt(2));
    g.fillStyle = base;
    g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 2) {
      g.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,220,170'},${0.04 + r() * 0.08})`;
      g.fillRect(0, y + Math.sin(y * 0.15) * 2, 256, 1 + r() * 2);
    }
    return tex(c);
  });
}

/** Woven charpai top (jute rope weave). */
function weaveTexture() {
  return cached('weave', () => {
    const { c, g } = canvas(128, 128);
    g.fillStyle = '#c9a66b';
    g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 16; i++) {
      for (let j = 0; j < 16; j++) {
        g.fillStyle = (i + j) % 2 ? '#a88552' : '#dcc08a';
        g.fillRect(i * 8 + 1, j * 8 + 1, 6, 6);
      }
    }
    return tex(c, [3, 6]);
  });
}

function textPanel(lines: { t: string; size: number; color: string; bold?: boolean }[], bg: string, w = 512, h = 512, border?: string) {
  const { c, g } = canvas(w, h);
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  if (border) {
    g.strokeStyle = border;
    g.lineWidth = 14;
    g.strokeRect(10, 10, w - 20, h - 20);
  }
  let y = 0;
  const total = lines.reduce((a, l) => a + l.size * 1.3, 0);
  y = (h - total) / 2;
  g.textAlign = 'center';
  g.textBaseline = 'top';
  for (const l of lines) {
    g.fillStyle = l.color;
    g.font = `${l.bold === false ? '' : 'bold '}${l.size}px "Segoe UI", Arial, sans-serif`;
    g.fillText(l.t, w / 2, y);
    y += l.size * 1.3;
  }
  return tex(c);
}

function menuBoard(title: string, items: [string, string][], bg = '#1e3a2a', fg = '#fff6d8', accent = '#ffcf5a') {
  const { c, g } = canvas(512, 640);
  g.fillStyle = bg;
  g.fillRect(0, 0, 512, 640);
  g.strokeStyle = accent;
  g.lineWidth = 10;
  g.strokeRect(12, 12, 488, 616);
  g.fillStyle = accent;
  g.font = 'bold 54px "Segoe UI", Arial, sans-serif';
  g.textAlign = 'center';
  g.fillText(title, 256, 86);
  g.font = '30px "Segoe UI", Arial, sans-serif';
  items.forEach(([n, p], i) => {
    const y = 160 + i * 52;
    g.textAlign = 'left';
    g.fillStyle = fg;
    g.fillText(n, 44, y);
    g.textAlign = 'right';
    g.fillStyle = accent;
    g.fillText(p, 468, y);
  });
  return tex(c);
}

/** Painted truck-art panel: flowers, border bands and the classic slogans. */
function truckArtTexture() {
  return cached('truckart', () => {
    const { c, g } = canvas(1024, 384);
    const r = rnd(42);
    g.fillStyle = '#f4c430';
    g.fillRect(0, 0, 1024, 384);
    const bands = ['#d7263d', '#1b998b', '#2e294e', '#f46036', '#1b998b', '#d7263d'];
    bands.forEach((col, i) => {
      g.fillStyle = col;
      g.fillRect(0, i * 10, 1024, 10);
      g.fillRect(0, 384 - (i + 1) * 10, 1024, 10);
    });
    for (let i = 0; i < 60; i++) {
      const x = r() * 1024, y = 70 + r() * 240, s = 8 + r() * 16;
      g.fillStyle = ['#d7263d', '#ffffff', '#1b998b', '#f46036', '#7b2cbf'][Math.floor(r() * 5)];
      for (let p = 0; p < 6; p++) {
        g.beginPath();
        g.ellipse(x + Math.cos((p / 6) * Math.PI * 2) * s, y + Math.sin((p / 6) * Math.PI * 2) * s, s * 0.6, s * 0.35, (p / 6) * Math.PI * 2, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = '#2e294e';
      g.beginPath();
      g.arc(x, y, s * 0.35, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.fillRect(212, 120, 600, 150);
    g.textAlign = 'center';
    g.fillStyle = '#d7263d';
    g.font = 'bold 76px "Segoe UI", Arial, sans-serif';
    g.fillText('HORN OK PLEASE', 512, 205);
    g.fillStyle = '#2e294e';
    g.font = 'bold 34px "Segoe UI", Arial, sans-serif';
    g.fillText('USE DIPPER AT NIGHT', 512, 252);
    return tex(c);
  });
}

/** View from a 7th-floor balcony: Bhiwadi's low roofs, a few towers, the Aravalli ridge. */
function skylineTexture() {
  return cached('skyline', () => {
    const { c, g } = canvas(1024, 512);
    const r = rnd(11);
    const sky = g.createLinearGradient(0, 0, 0, 512);
    sky.addColorStop(0, '#9cc4e8');
    sky.addColorStop(0.55, '#e8eef0');
    sky.addColorStop(1, '#d9cfbf');
    g.fillStyle = sky;
    g.fillRect(0, 0, 1024, 512);
    // Aravalli hills.
    g.fillStyle = '#8c9a8a';
    g.beginPath();
    g.moveTo(0, 300);
    for (let x = 0; x <= 1024; x += 32) g.lineTo(x, 250 + Math.sin(x * 0.012) * 26 + Math.sin(x * 0.041) * 10);
    g.lineTo(1024, 512); g.lineTo(0, 512); g.fill();
    // Towers and low blocks.
    for (let i = 0; i < 70; i++) {
      const tall = r() < 0.12;
      const w = 20 + r() * 50, h = tall ? 110 + r() * 120 : 20 + r() * 50;
      const x = r() * 1024, y = 512 - 120 - h + r() * 40;
      g.fillStyle = tall ? ['#c9bfae', '#b8b0a3', '#d8cdb8'][Math.floor(r() * 3)] : ['#cfb79a', '#d8c8a8', '#b9a588', '#e0d4c0'][Math.floor(r() * 4)];
      g.fillRect(x, y, w, h + 140);
      g.fillStyle = 'rgba(40,50,60,0.55)';
      for (let wy = y + 8; wy < y + h; wy += 14) for (let wx = x + 5; wx < x + w - 6; wx += 12) if (r() < 0.7) g.fillRect(wx, wy, 6, 7);
    }
    g.fillStyle = '#6d7a5c';
    for (let i = 0; i < 40; i++) {
      g.beginPath();
      g.arc(r() * 1024, 420 + r() * 80, 10 + r() * 18, 0, Math.PI * 2);
      g.fill();
    }
    return tex(c);
  });
}

/** Mara's case board: index cards, photos and red string. */
function caseBoardTexture() {
  return cached('caseboard', () => {
    const { c, g } = canvas(768, 512);
    const r = rnd(5);
    g.fillStyle = '#b58a5a';
    g.fillRect(0, 0, 768, 512);
    for (let i = 0; i < 4000; i++) {
      g.fillStyle = `rgba(${r() < 0.5 ? '60,30,10' : '230,200,160'},0.12)`;
      g.fillRect(r() * 768, r() * 512, 2, 2);
    }
    const cards: [number, number, string, string][] = [
      [60, 50, 'SILAS CRANE?', '#fff8dc'], [300, 40, 'BAY 7 · GATE 2', '#fff8dc'], [540, 70, 'PERMIT 7781', '#ffe4e1'],
      [90, 290, 'ARAVALLI MINERALS', '#e0ffff'], [360, 300, 'SALTMARKET DOCK B', '#fff8dc'], [560, 300, 'TEO — SCARED', '#f0fff0'],
    ];
    const pins: [number, number][] = [];
    for (const [x, y, t, col] of cards) {
      g.save();
      g.translate(x + 85, y + 60);
      g.rotate((r() - 0.5) * 0.12);
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.fillRect(-82, -52, 176, 116);
      g.fillStyle = col;
      g.fillRect(-88, -58, 176, 116);
      g.fillStyle = '#222';
      g.font = 'bold 22px "Segoe UI", Arial, sans-serif';
      g.textAlign = 'center';
      g.fillText(t, 0, 0);
      g.font = '15px "Segoe UI", Arial, sans-serif';
      g.fillStyle = '#555';
      g.fillText('??', 0, 30);
      g.restore();
      pins.push([x + 85, y + 10]);
    }
    g.strokeStyle = '#c0392b';
    g.lineWidth = 3;
    g.beginPath();
    [[0, 2], [2, 5], [1, 4], [3, 4], [0, 3]].forEach(([a, b]) => { g.moveTo(...pins[a]); g.lineTo(...pins[b]); });
    g.stroke();
    for (const [x, y] of pins) {
      g.fillStyle = '#e74c3c';
      g.beginPath();
      g.arc(x, y, 7, 0, Math.PI * 2);
      g.fill();
    }
    return tex(c);
  });
}

/** Shelf of packed goods: rows of colourful packets and bottles. */
/** A hanging strip of snack sachets (the kind clipped above every kirana counter). */
function sachetStripTexture(hue: string) {
  return cached(`sachets-${hue}`, () => {
    const { c, g } = canvas(64, 256);
    g.clearRect(0, 0, 64, 256);
    for (let i = 0; i < 6; i++) {
      const y = 4 + i * 42;
      g.fillStyle = hue;
      g.fillRect(6, y, 52, 38);
      g.fillStyle = 'rgba(255,255,255,0.8)';
      g.fillRect(12, y + 12, 40, 10);
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.fillRect(6, y, 52, 4);
      g.fillRect(6, y + 34, 52, 4);
    }
    g.fillStyle = '#ddd';
    g.fillRect(31, 0, 2, 256);
    return tex(c);
  });
}

function shelfGoodsTexture(seed: number, palette: string[]) {
  return cached(`goods-${seed}`, () => {
    const { c, g } = canvas(512, 256);
    const r = rnd(seed);
    g.fillStyle = '#3a2a1a';
    g.fillRect(0, 0, 512, 256);
    for (let row = 0; row < 4; row++) {
      let x = 4;
      const y0 = row * 64;
      while (x < 508) {
        const w = 14 + r() * 26, h = 30 + r() * 28;
        g.fillStyle = palette[Math.floor(r() * palette.length)];
        g.fillRect(x, y0 + 60 - h, w, h);
        g.fillStyle = 'rgba(255,255,255,0.55)';
        g.fillRect(x + 2, y0 + 60 - h * 0.7, w - 4, h * 0.18);
        x += w + 2;
      }
      g.fillStyle = '#8a6a48';
      g.fillRect(0, y0 + 60, 512, 4);
    }
    return tex(c);
  });
}

/** Painted corrugated tin for shop-door awnings: ribs, chipped paint, rust streaks at the lip. */
function tinTexture(paint: string) {
  return cached(`tin-${paint}`, () => {
    const { c, g } = canvas(256, 128);
    const r = rnd(paint.length * 977 + paint.charCodeAt(1));
    g.fillStyle = paint;
    g.fillRect(0, 0, 256, 128);
    for (let x = 0; x < 256; x += 16) {
      const gr = g.createLinearGradient(x, 0, x + 16, 0);
      gr.addColorStop(0, 'rgba(0,0,0,0.22)');
      gr.addColorStop(0.45, 'rgba(255,255,255,0.18)');
      gr.addColorStop(1, 'rgba(0,0,0,0.22)');
      g.fillStyle = gr;
      g.fillRect(x, 0, 16, 128);
    }
    for (let i = 0; i < 60; i++) {
      g.fillStyle = `rgba(${140 + r() * 40},${70 + r() * 30},${30 + r() * 20},${0.15 + r() * 0.35})`;
      g.fillRect(r() * 256, 100 + r() * 28, 1 + r() * 3, 4 + r() * 20);
    }
    for (let i = 0; i < 90; i++) {
      g.fillStyle = `rgba(170,170,165,${0.2 + r() * 0.4})`;
      g.fillRect(r() * 256, r() * 128, 1 + r() * 4, 1 + r() * 3);
    }
    return tex(c);
  });
}
const AWNING_PAINT = ['#2f7d6d', '#2b5c9e', '#b8462e', '#3f7f3a', '#c08a1e', '#6d4c8f'];

const matCache = new Map<string, THREE.MeshStandardMaterial>();
function mat(key: string, make: () => THREE.MeshStandardMaterial) {
  let m = matCache.get(key);
  if (!m) matCache.set(key, (m = make()));
  return m;
}
const solid = (color: number, roughness = 0.8, metalness = 0) =>
  mat(`s-${color}-${roughness}-${metalness}`, () => new THREE.MeshStandardMaterial({ color, roughness, metalness }));
const glow = (color: number, intensity = 1.5) =>
  mat(`g-${color}-${intensity}`, () => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, roughness: 0.5 }));
const textured = (key: string, map: THREE.Texture, o: THREE.MeshStandardMaterialParameters = {}) =>
  mat(`t-${key}`, () => new THREE.MeshStandardMaterial({ map, roughness: 0.8, ...o }));
const STEEL = () => solid(0xc8ccd0, 0.28, 0.9);
const DARK_STEEL = () => solid(0x55595e, 0.45, 0.8);
const plaster = (color: number) => mat(`p-${color}`, () => new THREE.MeshStandardMaterial({ color, map: plasterTexture(), roughness: 0.92 }));

// ---------------------------------------------------------------------------------------------
// Building kit
// ---------------------------------------------------------------------------------------------

const BOX = new THREE.BoxGeometry(1, 1, 1);
/** A box whose top face (+Y) has its own material: edges first, then the top (two draws, not six). */
const TOPPED_BOX = collapseGroups(BOX, [0, 0, 1, 0, 0, 0]);
const CYL = new THREE.CylinderGeometry(1, 1, 1, 16);

export class Kit {
  readonly fans: THREE.Object3D[] = [];
  readonly flicker: THREE.MeshStandardMaterial[] = [];
  readonly windows: THREE.MeshBasicMaterial[] = [];
  readonly npcs: Humanoid[] = [];
  /** Loose objects simulated by Jolt; their meshes follow the bodies. */
  readonly loose: { obj: THREE.Object3D; id: ReturnType<Physics['addDynamicBox']>; off: THREE.Vector3; cooldown: number; mass: number; size: number; h: number }[] = [];

  constructor(readonly group: THREE.Group, private origin: THREE.Vector3, private physics: Physics) {}

  /**
   * Make an object loose: a dynamic box of the given size resting on `y`, which Mara (or a thrown
   * thing) can knock over. `obj` is moved with the body; its own origin may sit at the bottom.
   */
  dynamic(obj: THREE.Object3D, x: number, y: number, z: number, w: number, h: number, d: number, rot: number, mass: number, originAtBottom = false) {
    const o = this.origin;
    const id = this.physics.addDynamicBox(o.x + x, o.y + y + h / 2 + 0.005, o.z + z, w / 2, h / 2, d / 2, rot, mass, { comY: originAtBottom ? -h * 0.15 : 0 });
    obj.userData.keep = true; // moves: never merged with the static furniture
    this.loose.push({ obj, id, off: new THREE.Vector3(0, originAtBottom ? -h / 2 : 0, 0), cooldown: 0, mass, size: Math.max(w, d) / 2, h });
    return obj;
  }

  /** A loose box (parcel, crate, sack). */
  looseBox(x: number, y: number, z: number, w: number, h: number, d: number, m: THREE.Material, mass: number, rot = 0) {
    const mesh = this.box(x, y, z, w, h, d, m, { rot });
    return this.dynamic(mesh, x, y, z, w, h, d, rot, mass);
  }

  /** Box resting on `y` (its bottom), centred on x/z. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, m: THREE.Material, o: { collide?: boolean; rot?: number; cast?: boolean; parent?: THREE.Object3D } = {}) {
    const mesh = new THREE.Mesh(BOX, m);
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y + h / 2, z);
    mesh.rotation.y = o.rot ?? 0;
    mesh.castShadow = o.cast ?? true;
    mesh.receiveShadow = true;
    (o.parent ?? this.group).add(mesh);
    if (o.collide) this.collider(x, y, z, w, h, d, o.rot ?? 0);
    return mesh;
  }

  cyl(x: number, y: number, z: number, r: number, h: number, m: THREE.Material, o: { collide?: boolean; rTop?: number; seg?: number } = {}) {
    const geo = o.rTop !== undefined || o.seg ? new THREE.CylinderGeometry(o.rTop ?? r, r, 1, o.seg ?? 16) : CYL;
    const mesh = new THREE.Mesh(geo, m);
    mesh.scale.set(o.rTop !== undefined || o.seg ? 1 : r, h, o.rTop !== undefined || o.seg ? 1 : r);
    mesh.position.set(x, y + h / 2, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    if (o.collide) this.collider(x, y, z, r * 2, h, r * 2);
    return mesh;
  }

  /** Flat picture/sign on a wall: centre x/y/z, facing `rot` (0 = facing +z). */
  panel(x: number, y: number, z: number, w: number, h: number, rot: number, m: THREE.Material) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
    mesh.position.set(x, y, z);
    mesh.rotation.y = rot;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    return mesh;
  }

  collider(x: number, y: number, z: number, w: number, h: number, d: number, rot = 0) {
    const o = this.origin;
    this.physics.addStaticBox(o.x + x, o.y + y + h / 2, o.z + z, w / 2, h / 2, d / 2, rot);
  }

  /** Floor, ceiling and four walls; the entrance wall (z = 0) carries the front door. */
  shell(w: number, d: number, h: number, floor: THREE.Material, wall: THREE.Material, ceiling: THREE.Material, opts: { door?: THREE.Material; dado?: THREE.Material; skirting?: number } = {}) {
    const t = 0.25;
    this.box(0, -0.3, d / 2, w + 1, 0.3, d + 1, floor, { collide: true, cast: false });
    // The ceiling only sees light bounced off the floor and walls: fake that with a soft glow.
    const cm = (ceiling as THREE.MeshStandardMaterial).clone();
    cm.emissive = cm.color.clone().multiplyScalar(0.32);
    if (cm.map) cm.emissiveMap = cm.map;
    const ceil = this.box(0, h, d / 2, w + 1, 0.3, d + 1, cm, { collide: true, cast: false });
    ceil.receiveShadow = false;
    this.box(-w / 2 - t / 2, 0, d / 2, t, h, d + 0.5, wall, { collide: true, cast: false });
    this.box(w / 2 + t / 2, 0, d / 2, t, h, d + 0.5, wall, { collide: true, cast: false });
    this.box(0, 0, d + t / 2, w + 0.5, h, t, wall, { collide: true, cast: false });
    this.box(0, 0, -t / 2, w + 0.5, h, t, wall, { collide: true, cast: false });
    // Skirting / painted dado along the walls.
    const sk = opts.dado ? 1.1 : 0.1;
    const skm = opts.dado ?? solid(opts.skirting ?? 0x5a4a3a, 0.6);
    this.box(-w / 2 + 0.01, 0, d / 2, 0.02, sk, d, skm, { cast: false });
    this.box(w / 2 - 0.01, 0, d / 2, 0.02, sk, d, skm, { cast: false });
    this.box(0, 0, d - 0.01, w, sk, 0.02, skm, { cast: false });
    this.box(0, 0, 0.01, w, sk, 0.02, skm, { cast: false });
    // Front door (exit) with frame and handle.
    const doorM = opts.door ?? textured('door-wood', woodTexture('#6b4226'), { roughness: 0.6 });
    this.box(0, 0, 0.04, 1.3, 2.2, 0.06, doorM, { cast: false });
    this.box(-0.7, 0, 0.05, 0.1, 2.3, 0.1, solid(0x3b2a1e, 0.6), { cast: false });
    this.box(0.7, 0, 0.05, 0.1, 2.3, 0.1, solid(0x3b2a1e, 0.6), { cast: false });
    this.box(0, 2.2, 0.05, 1.5, 0.1, 0.1, solid(0x3b2a1e, 0.6), { cast: false });
    this.box(0.45, 1.0, 0.1, 0.12, 0.04, 0.05, STEEL(), { cast: false });
    // Exit sign over the door.
    const exitTex = textPanel([{ t: 'EXIT', size: 70, color: '#ffffff' }], '#1e8449', 256, 96);
    this.panel(0, 2.55, 0.06, 0.6, 0.22, 0, mat('exit-sign', () => new THREE.MeshStandardMaterial({ map: exitTex, emissive: 0xffffff, emissiveMap: exitTex, emissiveIntensity: 0.8 })));
  }

  /** Tube light (wall-mounted fluorescent) or round ceiling light. */
  tubeLight(x: number, y: number, z: number, rot = 0) {
    const m = this.box(x, y, z, 1.2, 0.06, 0.08, glow(0xf4fbff, 2.2), { rot, cast: false });
    this.box(x, y + 0.06, z, 1.25, 0.04, 0.12, solid(0xeeeeee, 0.6), { rot, cast: false });
    return m;
  }

  ceilingFan(x: number, z: number, h: number) {
    const fan = new THREE.Group();
    fan.position.set(x, h - 0.55, z);
    const body = new THREE.Mesh(CYL, solid(0xdedede, 0.4, 0.3));
    body.scale.set(0.12, 0.12, 0.12);
    fan.add(body);
    for (let i = 0; i < 3; i++) {
      const blade = new THREE.Mesh(BOX, solid(0xe8e4dc, 0.5));
      blade.scale.set(0.62, 0.015, 0.11);
      blade.position.set(Math.cos((i / 3) * Math.PI * 2) * 0.38, 0, Math.sin((i / 3) * Math.PI * 2) * 0.38);
      blade.rotation.y = -(i / 3) * Math.PI * 2;
      blade.rotation.x = 0.12;
      blade.castShadow = true;
      fan.add(blade);
    }
    const rod = new THREE.Mesh(CYL, solid(0xdedede, 0.4, 0.3));
    rod.scale.set(0.015, 0.5, 0.015);
    rod.position.y = 0.3;
    fan.add(rod);
    this.group.add(fan);
    this.fans.push(fan);
  }

  chair(x: number, z: number, rot: number, color = 0xb22222) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    const m = solid(color, 0.45);
    const seat = new THREE.Mesh(BOX, m);
    seat.scale.set(0.44, 0.05, 0.42);
    seat.position.y = 0.45;
    const back = new THREE.Mesh(BOX, m);
    back.scale.set(0.44, 0.45, 0.04);
    back.position.set(0, 0.7, -0.2);
    g.add(seat, back);
    for (const [lx, lz] of [[-0.19, -0.18], [0.19, -0.18], [-0.19, 0.18], [0.19, 0.18]]) {
      const leg = new THREE.Mesh(BOX, m);
      leg.scale.set(0.035, 0.45, 0.035);
      leg.position.set(lx, 0.225, lz);
      g.add(leg);
    }
    g.traverse((o) => { o.castShadow = true; });
    this.group.add(g);
    // Chairs are loose: walk into one and it scrapes away or tips over.
    this.dynamic(g, x, 0, z, 0.46, 0.92, 0.44, rot, color === 0xb22222 || color === 0xc0392b || color === 0xf4f6f6 ? 3.5 : 7, true);
    return g;
  }

  table(x: number, z: number, w: number, d: number, h: number, top: THREE.Material, legs: THREE.Material = top, collide = true) {
    this.box(x, h - 0.04, z, w, 0.04, d, top);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) this.box(x + sx * (w / 2 - 0.06), 0, z + sz * (d / 2 - 0.06), 0.05, h - 0.04, 0.05, legs);
    if (collide) this.collider(x, 0, z, w, h, d);
  }

  /** Steel almirah (the cupboard every Indian home and office has). */
  almirah(x: number, z: number, rot: number, color = 0x7d8a86) {
    const m = solid(color, 0.45, 0.6);
    this.box(x, 0, z, 0.9, 1.95, 0.5, m, { rot, collide: true });
    const nx = Math.sin(rot), nz = Math.cos(rot);
    this.box(x + nx * 0.26, 0.05, z + nz * 0.26, 0.012, 1.85, 0.012, solid(0x3e4645, 0.5, 0.6), { rot });
    this.box(x + nx * 0.27 + Math.cos(rot) * 0.06, 1.0, z + nz * 0.27 - Math.sin(rot) * 0.06, 0.03, 0.14, 0.03, STEEL(), { rot });
  }

  /** Simple standing person. */
  npc(look: HumanoidLook, x: number, z: number, heading: number) {
    const h = new Humanoid(look);
    h.root.position.set(x, 0, z);
    h.root.rotation.y = heading;
    this.group.add(h.root);
    this.npcs.push(h);
    this.collider(x, 0, z, 0.5, 1.75, 0.5); // people are solid
    return h;
  }

  /** A "window" with a painted view whose brightness follows the time of day. */
  view(x: number, y: number, z: number, w: number, h: number, rot: number, map: THREE.Texture) {
    const m = new THREE.MeshBasicMaterial({ map, toneMapped: true });
    this.windows.push(m);
    this.panel(x, y, z, w, h, rot, m);
    // Frame and mullions.
    const f = solid(0xf2f2f2, 0.4, 0.2);
    const ux = Math.cos(rot), uz = -Math.sin(rot);
    this.box(x, y - h / 2 - 0.05, z, w + 0.1, 0.08, 0.06, f, { rot, cast: false });
    this.box(x, y + h / 2 - 0.03, z, w + 0.1, 0.08, 0.06, f, { rot, cast: false });
    for (const s of [-0.5, 0, 0.5]) this.box(x + ux * s * w, y - h / 2, z + uz * s * w, 0.06, h, 0.06, f, { rot, cast: false });
  }
}

// ---------------------------------------------------------------------------------------------
// Looks for the people who work inside
// ---------------------------------------------------------------------------------------------

const LOOKS: Record<string, HumanoidLook> = {
  juno: { crowd: 'juno', body: 'woman', skin: 0xc68642, top: 0x6c3483, bottom: 0x1c2833, hair: 0x1b1b1b },
  cook: { crowd: 'm15', body: 'man', skin: 0x8d5524, top: 0xf2f3f4, bottom: 0x424949, hair: 0x111111 },
  waiter: { crowd: 'm06', body: 'man', skin: 0xa0662f, top: 0xd35400, bottom: 0x17202a, hair: 0x1b1b1b },
  grocer: { crowd: 'm14', body: 'man', skin: 0x9c6b3c, top: 0xf4f6f6, bottom: 0x7b7d7d, hair: 0x4d4d4d },
  chaiwala: { crowd: 'm07', body: 'man', skin: 0x7b4a24, top: 0x5d6d7e, bottom: 0x2c3e50, hair: 0x111111 },
  chemist: { crowd: 'f05', body: 'woman', skin: 0xd2a56d, top: 0xffffff, bottom: 0x2e4053, hair: 0x2b1a10 },
  // Rajasthan Police wear khaki with a khaki cap.
  officer: { body: 'man', skin: 0x9c6b3c, top: 0xb39a6b, bottom: 0xa88f60, hair: 0x111111, hat: 0x9c8455, shoes: 0x1b1b1b },
  loader: { body: 'man', skin: 0x7b4a24, top: 0x1f618d, bottom: 0x2c3e50, hair: 0x111111, hat: 0xf1c40f },
  clerk: { crowd: 'f06', body: 'woman', skin: 0xe0ac69, top: 0x117a65, bottom: 0x1b2631, hair: 0x2b1a10 },
  photog: { crowd: 'm04', body: 'man', skin: 0xc68642, top: 0x212f3d, bottom: 0x5d6d7e, hair: 0x1b1b1b },
};

// ---------------------------------------------------------------------------------------------
// The interiors
// ---------------------------------------------------------------------------------------------

const HOME_LIGHT: LightPreset = { color: 0xffe6c4, intensity: 1.9, ambient: 0.75, sky: 0xfff4e2, ground: 0x8c7a66, tilt: [0.25, 0.18] };
const TUBE_LIGHT: LightPreset = { color: 0xf2f8ff, intensity: 2.0, ambient: 0.8, sky: 0xf4f8ff, ground: 0x7d7a74, tilt: [0.2, 0.3] };
const SHOP_LIGHT: LightPreset = { color: 0xfff2dc, intensity: 2.1, ambient: 0.85, sky: 0xfff8ec, ground: 0x8a7b68, tilt: [0.15, 0.25] };

export const INTERIORS: Record<string, InteriorDef> = {
  // Mara's flat: a 2BHK of about 900 sq ft, the size Bhiwadi societies (Ashiana, Omaxe) sell most.
  // Living-dining room with an open kitchen, Mara's bedroom behind a partition, balcony window.
  flat: {
    id: 'flat', loc: 'apartment', name: 'Flat 704, Greenview Towers, UIT Sector 9', door: [0, 7.15], size: [12, 10, 3.0],
    light: HOME_LIGHT, ambience: 'home',
    interact: [{ x: 3.9, z: 7.6, prompt: 'Sleep until morning (saves the game)', action: 'sleep' }],
    build(k) {
      const [w, d, h] = this.size;
      k.shell(w, d, h, textured('floor-vit', tileTexture('vitrified', '#e9dcc6', '#cbbba3', 4), { roughness: 0.22 }), plaster(0xf3ece0), plaster(0xfbf8f2), { skirting: 0x9a8670 });
      (k.group.children[0] as THREE.Mesh).material = textured('floor-vit', tileTexture('vitrified', '#e9dcc6', '#cbbba3', 4), { roughness: 0.22 });
      ((k.group.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).map!.repeat.set(3, 2.5);
      // Partition: bedroom on the right (x > 2), doorway at z 2.3-3.3.
      const wallM = plaster(0xf3ece0);
      k.box(2.1, 0, 1.15, 0.15, h, 2.3, wallM, { collide: true });
      k.box(2.1, 0, 6.65, 0.15, h, 6.7, wallM, { collide: true });
      k.box(2.1, 2.2, 2.8, 0.15, h - 2.2, 1.0, wallM, { collide: true });
      // Shoe rack and mirror by the door.
      k.box(-1.6, 0, 0.3, 0.9, 0.85, 0.32, textured('wood-dark', woodTexture('#5c3a21'), { roughness: 0.55 }), { collide: true });
      for (let i = 0; i < 4; i++) k.box(-1.95 + i * 0.22, 0.85, 0.3, 0.12, 0.08, 0.26, solid([0x222222, 0x7b241c, 0xe5e7e9, 0x1a5276][i], 0.6));
      // Living area: L-shaped sofa, coffee table, rug, TV unit.
      const sofa = solid(0x5d6d7e, 0.9);
      k.box(-5.4, 0, 4.2, 0.9, 0.42, 3.0, sofa, { collide: true });
      k.box(-5.75, 0.42, 4.2, 0.2, 0.45, 3.0, sofa);
      k.box(-4.4, 0, 2.85, 2.1, 0.42, 0.9, sofa, { collide: true });
      k.box(-4.4, 0.42, 2.5, 2.1, 0.45, 0.2, sofa);
      for (const z of [3.4, 4.4, 5.2]) k.box(-5.35, 0.42, z, 0.5, 0.35, 0.42, solid(0xd68910, 0.9), { rot: 0.2 });
      k.panel(-3.9, 0.011, 4.3, 2.6, 1.8, 0, textured('rug', textPanel([], '#7b241c', 64, 64, '#f5cba7'), { roughness: 1 })).rotation.x = -Math.PI / 2;
      k.table(-3.9, 4.3, 1.1, 0.6, 0.42, textured('wood-mid', woodTexture('#8a5a35'), { roughness: 0.5 }));
      k.box(-3.9, 0.42, 4.3, 0.25, 0.02, 0.18, solid(0x1a5276, 0.7));
      k.box(-1.0, 0, 4.4, 0.45, 0.5, 2.2, textured('wood-dark', woodTexture('#5c3a21'), { roughness: 0.55 }), { collide: true });
      const tv = k.box(-0.85, 0.5, 4.4, 0.06, 0.72, 1.25, solid(0x0b0b0b, 0.25, 0.4));
      tv.rotation.y = 0;
      k.panel(-0.87, 0.86, 4.4, 1.18, 0.66, -Math.PI / 2, mat('tv-screen', () => new THREE.MeshStandardMaterial({ color: 0x0a0a0a, emissive: 0x24405e, emissiveIntensity: 0.5, roughness: 0.15 })));
      // Dining table for four and the open kitchen along the back wall.
      k.table(-3.0, 7.6, 1.4, 0.85, 0.76, textured('wood-mid', woodTexture('#8a5a35'), { roughness: 0.5 }));
      for (const [cx, cz, r] of [[-3.45, 7.0, 0], [-2.55, 7.0, 0], [-3.45, 8.2, Math.PI], [-2.55, 8.2, Math.PI]] as const) k.chair(cx, cz, r, 0x6e4b2e);
      const granite = textured('granite', tileTexture('terrazzo', '#2b2b2b', '#2b2b2b', 1), { roughness: 0.25 });
      k.box(-3.6, 0, 9.65, 4.6, 0.86, 0.62, textured('kitchen-cab', woodTexture('#d5c4a1'), { roughness: 0.6 }), { collide: true });
      k.box(-3.6, 0.86, 9.65, 4.7, 0.04, 0.66, granite);
      k.box(-5.2, 0.9, 9.6, 0.7, 0.08, 0.42, DARK_STEEL()); // two-burner stove
      for (const bx of [-5.38, -5.02]) k.cyl(bx, 0.98, 9.6, 0.09, 0.02, solid(0x111111, 0.4, 0.5));
      k.cyl(-5.75, 0, 9.4, 0.17, 0.62, solid(0xc0392b, 0.45, 0.3)); // LPG cylinder
      k.cyl(-2.6, 0.9, 9.6, 0.12, 0.18, STEEL()); // pressure cooker
      k.box(-4.1, 0.9, 9.75, 0.5, 0.06, 0.32, STEEL()); // sink
      k.box(-3.6, 1.45, 9.82, 4.6, 0.7, 0.32, textured('kitchen-cab', woodTexture('#d5c4a1'), { roughness: 0.6 }));
      k.box(-1.25, 0, 9.55, 0.7, 1.75, 0.65, solid(0xb3b6b7, 0.35, 0.5), { collide: true }); // fridge
      // Pooja shelf with a small lamp.
      k.box(-5.8, 1.4, 1.6, 0.3, 0.04, 0.6, textured('wood-mid', woodTexture('#8a5a35')));
      k.cyl(-5.8, 1.44, 1.6, 0.04, 0.04, glow(0xffa53c, 3));
      k.panel(-5.98, 1.75, 1.6, 0.3, 0.4, Math.PI / 2, solid(0xf39c12, 0.5));
      // Balcony window on the back wall with a view.
      k.view(-0.2, 1.6, d - 0.14, 2.6, 1.6, Math.PI, skylineTexture());
      // Wall-mounted split AC.
      k.box(-3.5, 2.35, d - 0.2, 0.95, 0.3, 0.22, solid(0xf8f9f9, 0.4));
      // Bedroom: bed, almirah, study desk with laptop and the case board.
      const sheet = solid(0x2e86c1, 0.9);
      k.box(3.9, 0, 7.6, 1.6, 0.45, 2.0, textured('wood-dark', woodTexture('#5c3a21'), { roughness: 0.55 }), { collide: true });
      k.box(3.9, 0.45, 7.6, 1.5, 0.16, 1.9, sheet);
      k.box(3.9, 0.61, 8.35, 1.2, 0.12, 0.35, solid(0xf4f6f6, 0.9));
      k.box(3.9, 0, 8.65, 1.7, 1.0, 0.08, textured('wood-dark', woodTexture('#5c3a21'), { roughness: 0.55 }));
      k.almirah(5.6, 4.0, -Math.PI / 2);
      k.table(4.6, 1.2, 1.2, 0.55, 0.75, textured('wood-mid', woodTexture('#8a5a35'), { roughness: 0.5 }));
      k.chair(4.6, 1.75, Math.PI, 0x34495e);
      k.box(4.6, 0.75, 1.15, 0.36, 0.02, 0.25, solid(0x2c3e50, 0.3, 0.6));
      k.panel(4.6, 0.88, 1.02, 0.34, 0.22, 0, mat('laptop-screen', () => new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0x5dade2, emissiveIntensity: 0.6 })));
      k.panel(4.4, 1.75, 0.14, 1.9, 1.25, 0, textured('caseboard', caseBoardTexture(), { roughness: 0.9 }));
      k.ceilingFan(-3.4, 4.5, h);
      k.ceilingFan(4.1, 5.2, h);
      k.tubeLight(-5.85, 2.4, 5.0, Math.PI / 2);
      k.tubeLight(5.85, 2.4, 6.0, Math.PI / 2);
      k.tubeLight(-3.6, 2.4, 9.85);
    },
  },

  // Highway dhaba: charpais and steel tables, a clay tandoor and an open kitchen you can watch.
  dhaba: {
    id: 'dhaba', loc: 'diner', name: 'Highway Dhaba, NH-919', door: [0, 7.9], size: [14, 8, 3.6],
    light: { color: 0xffd29a, intensity: 1.8, ambient: 0.75, sky: 0xffe8c8, ground: 0x7a5a3a, tilt: [0.3, 0.2] }, ambience: 'dhaba',
    interact: [{ x: -2.2, z: 5.6, prompt: 'Eat a thali (₹60, full health)', action: 'eat', cost: 60 }],
    build(k) {
      const [w, d, h] = this.size;
      k.shell(w, d, h, textured('floor-dhaba', tileTexture('cement', '#9c8f7c', '#000', 1), { roughness: 0.9 }), plaster(0xf0d9a8), textured('ceil-wood', woodTexture('#6e4b2e'), { roughness: 0.8 }), { dado: solid(0x2e7d6b, 0.7) });
      // Truck-art wall and menu board.
      k.panel(-2.5, 2.2, d - 0.14, 6.4, 2.4 * (6.4 / 2.66) / 2.4 * 0.9, Math.PI, textured('truckart', truckArtTexture(), { roughness: 0.7 }));
      k.panel(w / 2 - 0.14, 2.0, 2.6, 1.4, 1.75, -Math.PI / 2, textured('dhaba-menu', menuBoard('MENU', [['Dal Makhani', '₹120'], ['Shahi Paneer', '₹180'], ['Aloo Paratha', '₹60'], ['Tandoori Roti', '₹10'], ['Veg Thali', '₹60'], ['Lassi', '₹40'], ['Kadak Chai', '₹15']]), { roughness: 0.8 }));
      // Open kitchen: counter, tandoor, kadhai on a burner, steel pots, thali stack.
      const counterM = textured('steel-counter', tileTexture('cement', '#c8ccd0', '#000', 1), { roughness: 0.35, metalness: 0.7 });
      k.box(4.2, 0, 6.6, 4.6, 0.9, 0.9, counterM, { collide: true });
      const tandoor = k.cyl(6.0, 0, 7.4, 0.42, 0.95, textured('terracotta', tileTexture('cement', '#a0522d', '#000', 1), { roughness: 0.95 }), { rTop: 0.34 });
      tandoor.castShadow = true;
      k.collider(6.0, 0, 7.4, 0.84, 0.95, 0.84);
      const ember = glow(0xff6a1a, 3);
      k.flicker.push(ember);
      k.cyl(6.0, 0.95, 7.4, 0.26, 0.02, ember);
      k.cyl(3.0, 0.9, 6.6, 0.32, 0.14, DARK_STEEL(), { rTop: 0.38 }); // kadhai
      k.cyl(3.0, 0.9, 6.6, 0.3, 0.02, glow(0xd4a017, 0.4));
      for (const [px, r] of [[4.0, 0.2], [4.6, 0.24], [5.2, 0.18]] as const) k.cyl(px, 0.9, 6.7, r, r * 1.4, STEEL());
      for (let i = 0; i < 8; i++) k.cyl(2.3, 0.9 + i * 0.02, 6.35, 0.16, 0.015, STEEL());
      k.box(4.2, 0, d - 0.35, 4.6, 1.9, 0.5, solid(0x5d6d7e, 0.6, 0.4)); // shelves of supplies
      for (let i = 0; i < 10; i++) k.cyl(2.3 + i * 0.45, 1.9, d - 0.35, 0.14, 0.32, STEEL());
      // Charpais with a plank table across each.
      const frame = textured('wood-charpai', woodTexture('#7a4b23'), { roughness: 0.7 });
      const weave = textured('weave', weaveTexture(), { roughness: 0.95 });
      for (const [cx, cz] of [[-5.2, 2.2], [-5.2, 5.4], [-2.2, 5.6]] as const) {
        k.box(cx, 0, cz, 1.0, 0.42, 1.9, frame, { collide: true });
        k.box(cx, 0.42, cz, 0.9, 0.04, 1.8, weave);
        k.box(cx + 0.95, 0, cz, 0.5, 0.55, 1.4, frame, { collide: true }); // plank table
        for (let i = 0; i < 2; i++) k.cyl(cx + 0.95, 0.55, cz - 0.35 + i * 0.7, 0.15, 0.015, STEEL());
        k.cyl(cx + 0.95, 0.55, cz, 0.04, 0.12, solid(0xdbe9f5, 0.15, 0.1));
      }
      // Steel tables with plastic chairs.
      for (const [tx, tz] of [[-1.6, 2.0], [1.4, 2.2], [1.4, 4.4]] as const) {
        k.table(tx, tz, 1.1, 0.7, 0.75, STEEL());
        k.chair(tx - 0.35, tz - 0.6, 0, 0xc0392b);
        k.chair(tx + 0.35, tz - 0.6, 0, 0xf4f6f6);
        k.chair(tx - 0.35, tz + 0.6, Math.PI, 0xf4f6f6);
        k.chair(tx + 0.35, tz + 0.6, Math.PI, 0xc0392b);
      }
      // Water cooler, cash counter with a bowl of saunf, string lights, fans.
      k.box(-6.4, 0, 0.6, 0.6, 1.3, 0.5, STEEL(), { collide: true });
      k.box(4.6, 0, 1.0, 1.6, 1.0, 0.6, textured('wood-dark', woodTexture('#5c3a21'), { roughness: 0.55 }), { collide: true });
      k.cyl(4.2, 1.0, 1.0, 0.1, 0.05, solid(0x58d68d, 0.6));
      const bulbs = [glow(0xffe08a, 2.5), glow(0xff8a8a, 2.5), glow(0x8affc1, 2.5)];
      for (let i = 0; i < 26; i++) {
        const x = -w / 2 + 0.4 + (i / 25) * (w - 0.8);
        const s = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), bulbs[i % 3]);
        s.position.set(x, h - 0.35 - Math.sin((i / 25) * Math.PI * 3) ** 2 * 0.25, 0.4);
        k.group.add(s);
      }
      k.ceilingFan(-3.5, 3.5, h);
      k.ceilingFan(1.5, 3.5, h);
      k.tubeLight(-6.85, 2.7, 4.0, Math.PI / 2);
      k.tubeLight(4.2, 2.9, d - 0.15);
      k.npc(LOOKS.cook, 4.4, 7.35, Math.PI);
      k.npc(LOOKS.waiter, 0.0, 3.3, -0.6);
    },
  },

  // Courier depot office: parcel racks, sorting table, Juno's dispatch desk.
  depot: {
    id: 'depot', loc: 'depot', name: 'Quinn & Co. Couriers', door: [0, 7.95], size: [12, 9, 3.4],
    light: TUBE_LIGHT, ambience: 'office',
    build(k) {
      const [w, d, h] = this.size;
      k.shell(w, d, h, textured('floor-terrazzo', tileTexture('terrazzo', '#b9b2a6', '#8b8579', 3), { roughness: 0.35 }), plaster(0xe8eef0), plaster(0xf8f9f9), { dado: solid(0x1f4e79, 0.6) });
      // Counter facing the door.
      const counter = textured('counter-laminate', woodTexture('#b08d57'), { roughness: 0.45 });
      k.box(0, 0, 3.3, 3.6, 1.05, 0.6, counter, { collide: true });
      k.box(-0.9, 1.05, 3.3, 0.3, 0.02, 0.2, solid(0x111111, 0.4)); // receipt printer
      k.cyl(0.8, 1.05, 3.3, 0.05, 0.05, STEEL()); // service bell
      // Parcel racks along the back wall.
      const rack = solid(0x2e86c1, 0.5, 0.6);
      const r = rnd(3);
      for (let i = 0; i < 4; i++) {
        const x = -4.5 + i * 3.0;
        k.box(x, 0, d - 0.55, 2.6, 2.4, 0.08, rack, { collide: true });
        for (let s = 0; s < 4; s++) {
          k.box(x, 0.1 + s * 0.6, d - 0.5, 2.6, 0.04, 0.8, solid(0x95a5a6, 0.5, 0.5));
          let px = x - 1.2;
          while (px < x + 1.1) {
            const bw = 0.25 + r() * 0.35, bh = 0.18 + r() * 0.3;
            k.box(px + bw / 2, 0.14 + s * 0.6, d - 0.5 + (r() - 0.5) * 0.2, bw, bh, 0.3 + r() * 0.3, solid(r() < 0.8 ? 0xb9875a : 0xe5d3b3, 0.9));
            px += bw + 0.05;
          }
        }
      }
      // Sorting table with parcels and a hand trolley.
      k.table(-2.5, 5.4, 2.4, 1.0, 0.85, STEEL(), DARK_STEEL());
      for (let i = 0; i < 6; i++) k.looseBox(-3.4 + i * 0.36, 0.85, 5.3 + (i % 2) * 0.25, 0.3, 0.2 + (i % 3) * 0.08, 0.26, solid(0xb9875a, 0.9), 2.5);
      for (let i = 0; i < 5; i++) k.looseBox(-4.6 + (i % 3) * 0.5, i < 3 ? 0 : 0.42, 7.0, 0.45, 0.42, 0.4, solid(0xb9875a, 0.9), 6, (i - 2) * 0.1); // parcels waiting on the floor
      // Juno's dispatch desk: two monitors, phone, route map.
      k.table(3.6, 5.6, 1.8, 0.8, 0.76, counter);
      for (const mx of [3.2, 4.0]) {
        k.box(mx, 0.76, 5.85, 0.55, 0.35, 0.04, solid(0x111111, 0.3));
        k.panel(mx, 1.0, 5.82, 0.5, 0.3, Math.PI, mat('screen-blue', () => new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0x3498db, emissiveIntensity: 0.7 })));
      }
      k.chair(3.6, 5.0, Math.PI, 0x1c2833);
      k.panel(w / 2 - 0.14, 1.8, 5.2, 2.4, 1.4, -Math.PI / 2, textured('route-board', textPanel([{ t: "TODAY'S DROPS", size: 46, color: '#1f4e79' }, { t: 'Bus Stand ✓   Chai Corner ✓', size: 30, color: '#333', bold: false }, { t: 'Medical Store · Trade Centre', size: 30, color: '#333', bold: false }, { t: 'Saltmarket — ASK JUNO', size: 30, color: '#c0392b' }], '#fdfefe', 512, 300, '#1f4e79')));
      k.box(-w / 2 + 0.4, 0, 1.2, 0.5, 1.2, 0.45, solid(0x5dade2, 0.3, 0.1), { collide: true }); // water dispenser
      k.panel(-w / 2 + 0.14, 2.3, 4.0, 0.5, 0.5, Math.PI / 2, textured('clock', textPanel([{ t: '10:10', size: 120, color: '#111' }], '#ffffff', 256, 256, '#111111')));
      k.tubeLight(-3, h - 0.15, 3.0);
      k.tubeLight(3, h - 0.15, 3.0);
      k.tubeLight(0, h - 0.15, 7.0);
      k.ceilingFan(-2.5, 5.0, h);
      k.npc(LOOKS.juno, 3.6, 6.3, Math.PI);
    },
  },

  // Police station front office: duty officer's desk with the general diary, public benches,
  // the SHO's glass cabin, file almirahs and the lockup at the back.
  thana: {
    id: 'thana', loc: 'policeHQ', name: 'Bhiwadi Police Station', door: [0, 7.95], size: [16, 11, 3.6],
    light: TUBE_LIGHT, ambience: 'office',
    build(k) {
      const [w, d, h] = this.size;
      k.shell(w, d, h, textured('floor-checker', tileTexture('checker', '#d8d2c4', '#8f8676', 6), { roughness: 0.5 }), plaster(0xf4efe4), plaster(0xfbfbfb), { dado: solid(0x9c7a4b, 0.7) });
      // Duty officer's desk with the general diary register, phone and wireless set.
      const desk = textured('wood-desk', woodTexture('#6e4b2e'), { roughness: 0.55 });
      k.table(0, 4.0, 2.6, 1.0, 0.78, desk);
      k.box(-0.4, 0.78, 3.9, 0.7, 0.07, 0.5, solid(0xc0392b, 0.8)); // general diary
      k.box(0.6, 0.78, 3.9, 0.25, 0.08, 0.2, solid(0x111111, 0.5)); // phone
      k.box(1.0, 0.78, 4.2, 0.3, 0.2, 0.2, solid(0x2c3e50, 0.5, 0.4)); // wireless set
      k.cyl(1.05, 0.98, 4.2, 0.008, 0.4, solid(0x111111, 0.5));
      k.chair(0, 4.65, Math.PI, 0x6e2c00);
      k.box(0, 0.9, 4.88, 0.46, 0.45, 0.02, solid(0xffffff, 0.95)); // the towel on the chair back
      // Benches for the public along the left wall.
      for (const bz of [2.0, 4.0, 6.0]) k.box(-w / 2 + 0.5, 0, bz, 0.5, 0.45, 1.6, DARK_STEEL(), { collide: true });
      // Notice board.
      k.panel(-w / 2 + 0.14, 1.9, 8.2, 2.0, 1.2, Math.PI / 2, textured('notices', textPanel([{ t: 'EMERGENCY  112', size: 56, color: '#c0392b' }, { t: 'Cyber fraud? Call 1930', size: 34, color: '#1d3557' }, { t: 'Women helpline 1091', size: 34, color: '#1d3557' }, { t: 'Keep your vehicle papers with you', size: 26, color: '#333', bold: false }], '#fffbe6', 512, 320, '#1d3557')));
      // SHO's cabin: glass partition, desk, flagless wall, files.
      const glass = mat('glass-cabin', () => new THREE.MeshStandardMaterial({ color: 0xbfd9e6, transparent: true, opacity: 0.28, roughness: 0.05, metalness: 0.1 }));
      // Glass partition with a doorway (z 4.9-6.1) into the cabin.
      for (const [cz, len] of [[4.15, 1.5], [6.85, 1.5]] as const) {
        k.box(4.0, 0, cz, 0.08, h, len, glass, { collide: true, cast: false });
        k.box(4.0, 0, cz, 0.1, 1.0, len, solid(0x6e4b2e, 0.6));
      }
      k.box(4.0, 2.25, 5.5, 0.1, h - 2.25, 1.2, solid(0x6e4b2e, 0.6), { collide: true });
      k.box(6.0, 0, 3.4, 4.0, h, 0.08, glass, { collide: true, cast: false });
      k.box(6.0, 0, 3.4, 4.0, 1.0, 0.1, solid(0x6e4b2e, 0.6));
      k.table(6.0, 6.0, 1.8, 0.9, 0.78, desk);
      k.chair(6.0, 6.7, Math.PI, 0x1c2833);
      for (const cx of [5.6, 6.4]) k.chair(cx, 5.2, 0, 0x6e2c00);
      k.almirah(w / 2 - 0.35, 4.6, -Math.PI / 2, 0x6b7b73);
      k.almirah(w / 2 - 0.35, 5.6, -Math.PI / 2, 0x6b7b73);
      // File bundles tied in red cloth (bastas) on a rack.
      // An open steel rack: back panel, uprights and three shelves.
      k.box(-3.5, 0, d - 0.14, 3.2, 2.0, 0.04, DARK_STEEL());
      for (const ux of [-5.08, -1.92]) k.box(ux, 0, d - 0.35, 0.04, 2.0, 0.45, DARK_STEEL());
      for (let s = 0; s < 4; s++) k.box(-3.5, 0.08 + s * 0.6, d - 0.35, 3.2, 0.03, 0.45, DARK_STEEL());
      k.collider(-3.5, 0, d - 0.35, 3.2, 2.0, 0.5);
      for (let i = 0; i < 18; i++) k.box(-4.9 + (i % 6) * 0.55, 0.11 + Math.floor(i / 6) * 0.6, d - 0.38 + ((i * 7) % 3) * 0.03, 0.45, 0.24 + (i % 3) * 0.04, 0.36, solid(i % 4 ? 0xb03a2e : 0xd5c4a1, 0.9));
      // Lockup: a barred cell in the back corner.
      const cellX = 5.6, cellZ0 = 8.2;
      for (let i = 0; i <= 18; i++) k.cyl(cellX - 2.2 + i * 0.25, 0, cellZ0, 0.02, h - 0.4, DARK_STEEL());
      k.box(cellX, h - 0.45, cellZ0, 4.6, 0.08, 0.08, DARK_STEEL());
      k.collider(cellX, 0, cellZ0, 4.6, h, 0.1);
      k.box(cellX, 0, d - 0.4, 2.5, 0.45, 0.6, solid(0x7f8c8d, 0.8), { collide: true });
      // CCTV monitor on the wall, tube lights, fans.
      k.box(-1.5, 2.2, d - 0.18, 0.9, 0.55, 0.06, solid(0x111111, 0.4));
      k.panel(-1.5, 2.475, d - 0.21, 0.84, 0.49, Math.PI, mat('cctv-screen', () => new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0x7fb3d5, emissiveIntensity: 0.45 })));
      k.tubeLight(-3.5, h - 0.15, 3.5);
      k.tubeLight(1.5, h - 0.15, 3.5);
      k.tubeLight(-1.0, h - 0.15, 8.0);
      k.ceilingFan(-3.0, 4.0, h);
      k.ceilingFan(1.0, 6.5, h);
      k.npc(LOOKS.officer, 0, 4.55, Math.PI);
    },
  },

  // Saltmarket's shed: concrete floor, pallet racking, the forklift, the crates from Chapter 2.
  shed: {
    id: 'shed', loc: 'warehouse', name: 'Saltmarket Logistics, Dock B', door: [10.5, 10.9], size: [26, 18, 8],
    light: { color: 0xe4ecf2, intensity: 2.0, ambient: 0.7, sky: 0xe8f0f6, ground: 0x6a6a66, tilt: [0.35, 0.25] }, ambience: 'shed',
    build(k) {
      const [w, d, h] = this.size;
      k.shell(w, d, h, textured('floor-concrete', tileTexture('cement', '#8e8d88', '#000', 1), { roughness: 0.75 }), mat('shed-wall', () => new THREE.MeshStandardMaterial({ color: 0x9aa4a8, roughness: 0.6, metalness: 0.4 })), solid(0x7f8a90, 0.6, 0.5), { skirting: 0x2c3e50 });
      ((k.group.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).map!.repeat.set(6, 4);
      // Painted aisle lines.
      for (const lx of [-3.4, 3.4]) k.box(lx, 0.002, d / 2, 0.12, 0.004, d - 1, solid(0xf1c40f, 0.6), { cast: false });
      // Pallet racking: blue uprights, orange beams, pallets with crates and sacks.
      const up = solid(0x1f4e9c, 0.5, 0.5), beam = solid(0xe67e22, 0.5, 0.5);
      const crate = textured('crate', textPanel([{ t: 'ARAVALLI', size: 44, color: '#3b2a1e' }, { t: 'MINERALS', size: 40, color: '#3b2a1e' }, { t: 'PERMIT 7781', size: 28, color: '#7b241c' }], '#c49a6c', 256, 256, '#7a5230'), { roughness: 0.85 });
      const r = rnd(9);
      for (const rx of [-8.5, 8.5]) {
        for (let bay = 0; bay < 4; bay++) {
          const z = 4 + bay * 3.2;
          for (const sx of [-1.3, 1.3]) for (const sz of [-1.4, 1.4]) k.box(rx + sx, 0, z + sz, 0.1, 5.6, 0.1, up);
          k.collider(rx, 0, z, 2.8, 5.6, 3.0);
          for (const ly of [0.1, 2.0, 3.9]) {
            for (const sx of [-1.3, 1.3]) k.box(rx + sx, ly, z, 0.1, 0.12, 2.9, beam);
            k.box(rx, ly + 0.12, z, 2.5, 0.14, 2.6, textured('pallet', woodTexture('#b9935a'), { roughness: 0.9 }));
            if (r() < 0.85) k.box(rx, ly + 0.26, z, 2.2, 0.9 + r() * 0.5, 2.3, r() < 0.6 ? crate : solid(0xd9cbb3, 0.95));
          }
        }
      }
      // Loose crates in the middle aisle (the shipment Mara photographed).
      for (let i = 0; i < 5; i++) k.looseBox(-1.2 + (i % 3) * 1.25 + (i < 3 ? 0 : 0.6), i < 3 ? 0 : 1.1, 9 + (i % 2) * 0.2, 1.1, 1.1, 1.1, crate, 35, (r() - 0.5) * 0.2);
      for (let i = 0; i < 8; i++) k.looseBox(-5.2 + (i % 4) * 0.62, Math.floor(i / 4) * 0.5, 15.5, 0.55, 0.5, 0.45, solid(0xb9875a, 0.9), 8);
      // Forklift.
      const fk = solid(0xf1c40f, 0.5, 0.3);
      k.box(2.0, 0.25, 13.5, 1.2, 1.1, 2.0, fk, { collide: true });
      k.box(2.0, 1.35, 14.0, 1.1, 0.08, 1.0, DARK_STEEL());
      for (const sx of [-0.5, 0.5]) k.box(2.0 + sx, 0.3, 13.6, 0.06, 2.1, 0.06, DARK_STEEL());
      for (const sx of [-0.55, 0.55]) k.box(2.0 + sx, 1.35, 14.4, 0.06, 1.0, 0.06, DARK_STEEL());
      k.box(2.0, 0, 12.0, 0.9, 1.6, 0.08, DARK_STEEL());
      for (const fx of [-0.25, 0.25]) k.box(2.0 + fx, 0.05, 11.6, 0.1, 0.05, 1.1, DARK_STEEL());
      for (const [wx, wz] of [[-0.62, 12.9], [0.62, 12.9], [-0.62, 14.1], [0.62, 14.1]]) k.cyl(2.0 + wx, 0, wz, 0.25, 0.5, solid(0x111111, 0.8)).rotation.z = Math.PI / 2;
      // Roller shutter at the dock, site office with a window, roof trusses and skylights.
      k.panel(-5, 2.2, 0.14, 4.5, 4.2, 0, textured('shutter', (() => { const { c, g } = canvas(128, 256); for (let y = 0; y < 256; y += 8) { g.fillStyle = y % 16 ? '#9aa1a6' : '#7d858a'; g.fillRect(0, y, 128, 8); } return tex(c); })(), { roughness: 0.5, metalness: 0.6 }));
      k.box(w / 2 - 2.2, 0, d - 2.4, 4.2, 2.8, 4.6, plaster(0xe5e8e8), { collide: true });
      k.view(w / 2 - 4.32, 1.6, d - 2.4, 2.0, 1.0, -Math.PI / 2, textPanel([], '#cfe8f5', 64, 64));
      for (let i = 0; i < 6; i++) {
        const z = 1.5 + i * 3.0;
        k.box(0, h - 0.6, z, w, 0.15, 0.15, DARK_STEEL(), { cast: false });
        k.box(0, h - 0.25, z + 1.5, w - 2, 0.05, 0.8, glow(0xf4f9ff, 1.2), { cast: false });
      }
      for (const lx of [-6, 0, 6]) k.box(lx, h - 1.2, d / 2, 0.5, 0.2, 0.5, glow(0xfdfefe, 2.5), { cast: false });
      k.npc(LOOKS.loader, -2.0, 7.6, 0.4);
    },
  },

  // Kirana store: covered bins of rice and dal in front of the counter, the scale on it,
  // packed goods on the shelves behind, the owner where he can see the door.
  kirana: {
    id: 'kirana', loc: 'market', name: 'Bhagat Singh Colony General Store', door: [0, 3.95], size: [8, 6.5, 3.2],
    light: SHOP_LIGHT, ambience: 'shop',
    build(k) {
      const [w, d, h] = this.size;
      k.shell(w, d, h, textured('floor-kirana', tileTexture('vitrified', '#d6cdbd', '#a89f8f', 4), { roughness: 0.4 }), plaster(0xfdf2d9), plaster(0xfdfefe), { skirting: 0x7b5e3b });
      const wood = textured('wood-shelf', woodTexture('#7b5e3b'), { roughness: 0.65 });
      // Counter across the shop, owner behind it.
      k.box(0, 0, 3.6, 4.4, 1.0, 0.7, wood, { collide: true });
      k.box(-1.3, 1.0, 3.6, 0.35, 0.08, 0.3, solid(0xf4f6f6, 0.4)); // digital scale
      k.panel(-1.3, 1.09, 3.44, 0.2, 0.06, 0, glow(0x58d68d, 1.4));
      k.box(1.4, 1.0, 3.6, 0.45, 0.04, 0.35, solid(0xc0392b, 0.7)); // khata ledger
      for (let i = 0; i < 4; i++) k.cyl(-0.3 + i * 0.3, 1.0, 3.55, 0.09, 0.22, mat('jar', () => new THREE.MeshStandardMaterial({ color: 0xe8f6f3, transparent: true, opacity: 0.55, roughness: 0.05 })));
      // Covered grain bins in front of the counter.
      for (let i = 0; i < 4; i++) {
        const bx = -1.5 + i * 1.0;
        k.box(bx, 0, 2.7, 0.8, 0.7, 0.6, solid(0x95a5a6, 0.35, 0.7), { collide: true });
        k.box(bx, 0.7, 2.7, 0.82, 0.03, 0.62, mat('bin-lid', () => new THREE.MeshStandardMaterial({ color: 0xd6eaf8, transparent: true, opacity: 0.5, roughness: 0.05 })));
        k.box(bx, 0.6, 2.7, 0.74, 0.08, 0.54, solid([0xf7f1e3, 0xf5b041, 0xe6b0aa, 0xfdfefe][i], 0.95));
      }
      // Packed goods on the wall shelves behind and along the sides.
      const goods = textured('goods-1', shelfGoodsTexture(21, ['#e74c3c', '#f1c40f', '#2ecc71', '#3498db', '#e67e22', '#9b59b6', '#ecf0f1', '#16a085']), { roughness: 0.7 });
      k.box(0, 0, d - 0.3, w - 0.4, 2.6, 0.5, wood, { collide: true });
      k.panel(0, 1.4, d - 0.56, w - 0.6, 2.2, Math.PI, goods);
      for (const sx of [-1, 1]) {
        k.box(sx * (w / 2 - 0.3), 0, 1.6, 0.5, 2.4, 2.6, wood, { collide: true });
        k.panel(sx * (w / 2 - 0.56), 1.3, 1.6, 2.5, 2.0, sx < 0 ? Math.PI / 2 : -Math.PI / 2, textured('goods-2', shelfGoodsTexture(37, ['#c0392b', '#f39c12', '#27ae60', '#2980b9', '#ecf0f1', '#8e44ad']), { roughness: 0.7 }));
      }
      // Strips of snack sachets hanging from the ceiling, a cold-drinks fridge, sacks.
      for (let i = 0; i < 9; i++) {
        const hue = ['#e74c3c', '#f1c40f', '#2ecc71', '#3498db', '#e67e22'][i % 5];
        const m = textured(`sachets-${hue}`, sachetStripTexture(hue), { roughness: 0.35, metalness: 0.3, alphaTest: 0.5, side: THREE.DoubleSide });
        k.panel(-1.9 + i * 0.475, h - 0.75, 3.3, 0.16, 0.64, Math.PI, m);
      }
      k.box(3.3, 0, 5.2, 0.7, 1.8, 0.65, solid(0xc0392b, 0.4, 0.2), { collide: true });
      k.panel(3.3, 1.0, 4.86, 0.55, 1.3, 0, mat('fridge-door', () => new THREE.MeshStandardMaterial({ color: 0x9fd3e8, emissive: 0x4aa3c8, emissiveIntensity: 0.35, roughness: 0.1 })));
      for (let i = 0; i < 3; i++) k.looseBox(-3.3, 0, 4.6 + i * 0.6, 0.6, 0.75, 0.5, solid(0xe5d3b3, 1), 25); // rice sacks
      k.tubeLight(0, h - 0.15, 2.0);
      k.tubeLight(0, h - 0.15, 5.0);
      k.npc(LOOKS.grocer, 0.2, 4.4, Math.PI);
    },
  },

  // Chai stall: a kettle that never leaves the flame, rusk jars, benches, the menu board.
  chai: {
    id: 'chai', loc: 'bistro', name: 'Chai Corner, Kamal Chowk', door: [0, 3.95], size: [8, 6.5, 3.2],
    light: { color: 0xffdcae, intensity: 1.9, ambient: 0.8, sky: 0xffefd8, ground: 0x7a5a3a, tilt: [0.25, 0.2] }, ambience: 'shop',
    interact: [{ x: 0.9, z: 3.7, prompt: 'Cutting chai (₹10, +30 health)', action: 'chai', cost: 10 }],
    build(k) {
      const [w, d, h] = this.size;
      k.shell(w, d, h, textured('floor-chai', tileTexture('checker', '#e5d3b3', '#7b4a24', 6), { roughness: 0.55 }), plaster(0xf9e0b0), textured('ceil-wood', woodTexture('#6e4b2e'), { roughness: 0.8 }), { dado: solid(0x7b241c, 0.7) });
      const wood = textured('wood-shelf', woodTexture('#7b5e3b'), { roughness: 0.65 });
      k.box(0, 0, 4.4, 4.2, 1.0, 0.7, wood, { collide: true });
      k.box(-1.2, 1.0, 4.45, 0.6, 0.12, 0.4, DARK_STEEL()); // gas stove
      k.cyl(-1.2, 1.12, 4.45, 0.17, 0.32, solid(0xb7950b, 0.35, 0.8), { rTop: 0.12 }); // brass kettle
      k.cyl(-1.2, 1.12, 4.45, 0.12, 0.01, glow(0x3d8bff, 2.5));
      for (let i = 0; i < 5; i++) k.cyl(0.0 + i * 0.32, 1.0, 4.3, 0.11, 0.28, mat('jar', () => new THREE.MeshStandardMaterial({ color: 0xe8f6f3, transparent: true, opacity: 0.55, roughness: 0.05 })));
      for (let i = 0; i < 6; i++) k.cyl(1.4 + (i % 3) * 0.1, 1.0, 4.6 + Math.floor(i / 3) * 0.1, 0.03, 0.08, mat('chai-glass', () => new THREE.MeshStandardMaterial({ color: 0xc87533, roughness: 0.1, transparent: true, opacity: 0.85 })));
      k.panel(0, 2.1, d - 0.14, 2.2, 1.7, Math.PI, textured('chai-menu', menuBoard('CHAI CORNER', [['Cutting Chai', '₹10'], ['Masala Chai', '₹15'], ['Bun Maska', '₹25'], ['Samosa', '₹15'], ['Rusk (packet)', '₹20']], '#5c2c0f', '#fff3d6', '#f5b041')));
      for (const [bx, bz] of [[-2.6, 1.6], [2.6, 1.6], [-2.6, 3.0]] as const) {
        k.box(bx, 0, bz, 1.6, 0.42, 0.4, wood, { collide: true });
        k.table(bx, bz + 0.6, 1.0, 0.5, 0.7, STEEL(), DARK_STEEL());
      }
      k.panel(-w / 2 + 0.14, 1.9, 4.6, 1.6, 0.9, Math.PI / 2, textured('chai-photo', textPanel([{ t: 'SINCE 1998', size: 48, color: '#5c2c0f' }, { t: 'Bhiwadi ka apna chai adda', size: 28, color: '#333', bold: false }], '#fdf2e9', 512, 288, '#5c2c0f')));
      k.ceilingFan(0, 2.8, h);
      k.tubeLight(0, h - 0.15, 1.5);
      k.npc(LOOKS.chaiwala, -0.6, 5.2, Math.PI);
    },
  },

  // Chemist: glass counter, white shelves of medicine boxes, the green cross.
  chemist: {
    id: 'chemist', loc: 'boatyard', name: 'Sector 2 Medical Store', door: [0, 3.95], size: [8, 6.5, 3.2],
    light: { color: 0xf4fbff, intensity: 1.55, ambient: 0.6, sky: 0xeef6f2, ground: 0x6f726f, tilt: [0.15, 0.2] }, ambience: 'shop',
    interact: [{ x: 0.6, z: 3.2, prompt: 'Buy a first-aid kit (₹50, full health)', action: 'heal', cost: 50 }],
    build(k) {
      const [w, d, h] = this.size;
      k.shell(w, d, h, textured('floor-white', tileTexture('vitrified', '#d9dcd8', '#b3b7b2', 4), { roughness: 0.25 }), plaster(0xd8e8dc), plaster(0xe9ecea), { skirting: 0x1e8449 });
      const glass = mat('glass-counter', () => new THREE.MeshStandardMaterial({ color: 0xd6eaf8, transparent: true, opacity: 0.35, roughness: 0.05 }));
      k.box(0, 0, 3.8, 4.6, 0.95, 0.65, glass, { collide: true, cast: false });
      k.box(0, 0, 3.8, 4.6, 0.12, 0.65, solid(0xffffff, 0.4));
      for (let i = 0; i < 14; i++) k.box(-2.0 + (i % 7) * 0.6, 0.15 + Math.floor(i / 7) * 0.35, 3.8, 0.4, 0.2, 0.3, solid([0xffffff, 0x5dade2, 0xf1948a, 0x82e0aa][i % 4], 0.6));
      k.box(1.6, 0.95, 3.8, 0.3, 0.25, 0.25, solid(0x111111, 0.4)); // billing screen
      const medGoods = textured('goods-med', shelfGoodsTexture(55, ['#ffffff', '#d6eaf8', '#fadbd8', '#d5f5e3', '#fcf3cf', '#5dade2']), { roughness: 0.6 });
      k.box(0, 0, d - 0.3, w - 0.4, 2.6, 0.5, solid(0xf8f9f9, 0.5), { collide: true });
      k.panel(0, 1.4, d - 0.56, w - 0.6, 2.2, Math.PI, medGoods);
      k.panel(0, 2.85, 0.14, 1.2, 0.35, 0, textured('chem-sign', textPanel([{ t: '✚ PHARMACY', size: 64, color: '#ffffff' }], '#1e8449', 512, 140)));
      k.box(-3.4, 0, 5.2, 0.7, 1.8, 0.6, solid(0xf8f9f9, 0.4), { collide: true });
      k.panel(-3.06, 1.0, 5.2, 0.5, 1.3, Math.PI / 2, mat('fridge-door', () => new THREE.MeshStandardMaterial({ color: 0x9fd3e8, emissive: 0x4aa3c8, emissiveIntensity: 0.35, roughness: 0.1 })));
      k.tubeLight(-1.5, h - 0.15, 2.5);
      k.tubeLight(1.5, h - 0.15, 2.5);
      k.npc(LOOKS.chemist, 0, 4.5, Math.PI);
    },
  },

  // Photo lab: a studio corner with a backdrop and umbrella light, and the print counter.
  photo: {
    id: 'photo', loc: 'studio', name: 'Studio Nine Photo Lab, Phool Bagh', door: [0, 3.95], size: [8, 6.5, 3.2],
    light: SHOP_LIGHT, ambience: 'shop',
    build(k) {
      const [w, d, h] = this.size;
      k.shell(w, d, h, textured('floor-photo', tileTexture('vitrified', '#3b3b3b', '#2a2a2a', 4), { roughness: 0.3 }), plaster(0xeae6f0), plaster(0xfafafa), { skirting: 0x1c2547 });
      k.box(1.6, 0, d - 0.25, 3.4, 2.8, 0.05, solid(0x5d6d7e, 0.95));
      k.panel(1.6, 0.02, d - 1.3, 3.4, 2.0, 0, solid(0x5d6d7e, 0.95)).rotation.x = -Math.PI / 2;
      k.chair(1.6, d - 1.4, Math.PI, 0x6e2c00);
      k.cyl(-0.2, 0, d - 2.0, 0.02, 1.8, DARK_STEEL());
      const umb = k.cyl(-0.2, 1.8, d - 2.0, 0.55, 0.35, solid(0xffffff, 0.6), { rTop: 0.02, seg: 12 });
      umb.rotation.x = -0.8;
      k.cyl(-0.2, 1.75, d - 2.05, 0.08, 0.1, glow(0xffffff, 2));
      k.cyl(2.0, 0, 1.8, 0.02, 1.4, DARK_STEEL());
      k.box(2.0, 1.4, 1.8, 0.2, 0.14, 0.12, solid(0x111111, 0.3));
      k.box(-2.0, 0, 2.6, 3.0, 1.0, 0.6, textured('wood-dark', woodTexture('#5c3a21'), { roughness: 0.55 }), { collide: true });
      k.box(-2.6, 1.0, 2.6, 0.5, 0.35, 0.35, solid(0xd5d8dc, 0.4)); // printer
      const frames = ['WEDDING', 'PASSPORT\n35×45', 'BIRTHDAY', 'GRADUATION'];
      frames.forEach((t, i) => k.panel(-w / 2 + 0.14, 1.8, 1.4 + i * 1.2, 0.9, 0.7, Math.PI / 2, textured(`photo-${i}`, textPanel([{ t: t.split('\n')[0], size: 40, color: '#ffffff' }], ['#7d3c98', '#2471a3', '#c0392b', '#117a65'][i], 256, 200, '#f8c471'))));
      k.tubeLight(0, h - 0.15, 2.0);
      k.npc(LOOKS.photog, -2.0, 3.3, Math.PI);
    },
  },

  // Trade Centre lobby: reception desk, waiting sofa, lift doors, plants.
  lobby: {
    id: 'lobby', loc: 'tower', name: 'Trade Centre, Alwar Bypass Road', door: [0, 3.95], size: [8, 6.5, 3.4],
    light: SHOP_LIGHT, ambience: 'office',
    build(k) {
      const [w, d, h] = this.size;
      k.shell(w, d, h, textured('floor-granite', tileTexture('vitrified', '#3a3c40', '#24262a', 2), { roughness: 0.12, metalness: 0.1 }), plaster(0xe5e8e8), plaster(0xfafafa), { skirting: 0x22313f });
      // Building directory by the lifts, and the logo over them (as in every Bhiwadi office block).
      k.panel(w / 2 - 0.14, 1.6, 4.6, 1.1, 1.4, -Math.PI / 2, textured('tc-directory', textPanel([
        { t: 'DIRECTORY', size: 40, color: '#f4d03f' },
        { t: '5  Aravalli Minerals Pvt Ltd', size: 24, color: '#ecf0f1', bold: false },
        { t: '5  S. Crane & Associates', size: 24, color: '#ecf0f1', bold: false },
        { t: '4  Mehta & Co. Chartered Accts', size: 24, color: '#ecf0f1', bold: false },
        { t: '3  RIICO Plot Services', size: 24, color: '#ecf0f1', bold: false },
        { t: '2  Shree Ram Insurance', size: 24, color: '#ecf0f1', bold: false },
        { t: '1  Bhiwadi Tiffin Co.', size: 24, color: '#ecf0f1', bold: false },
      ], '#1c2833', 360, 460, '#7f8c8d')));
      k.panel(-0.8, 2.82, d - 0.14, 2.2, 0.36, Math.PI, textured('tc-logo-back', textPanel([{ t: 'TRADE CENTRE · BHIWADI', size: 40, color: '#22313f' }], '#d5d8dc', 512, 84)));
      k.box(1.5, 0, 3.0, 2.6, 1.05, 0.7, textured('wood-desk', woodTexture('#6e4b2e'), { roughness: 0.55 }), { collide: true });
      k.panel(1.5, 0.55, 2.64, 2.4, 0.5, 0, textured('tc-logo', textPanel([{ t: 'TRADE CENTRE', size: 54, color: '#f8f9f9' }], '#22313f', 512, 110)));
      for (const lx of [-1.6, 0.0]) {
        k.box(lx, 0, d - 0.15, 1.1, 2.2, 0.06, STEEL());
        k.box(lx, 0, d - 0.12, 0.02, 2.2, 0.08, DARK_STEEL());
      }
      k.panel(-0.8, 2.5, d - 0.14, 0.5, 0.25, Math.PI, glow(0xf39c12, 1.2));
      k.box(-3.3, 0, 2.6, 0.8, 0.42, 2.0, solid(0x1c2833, 0.8), { collide: true });
      k.box(-3.6, 0.42, 2.6, 0.2, 0.45, 2.0, solid(0x1c2833, 0.8));
      for (const pz of [1.0, 4.3]) {
        k.cyl(-3.4, 0, pz, 0.22, 0.5, solid(0x8e7c63, 0.7));
        const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(0.5, 0), solid(0x1e8449, 0.8));
        leaf.position.set(-3.4, 1.0, pz);
        leaf.castShadow = true;
        k.group.add(leaf);
      }
      k.tubeLight(-1.5, h - 0.15, 2.0);
      k.tubeLight(1.5, h - 0.15, 4.0);
      k.npc(LOOKS.clerk, 1.5, 3.7, Math.PI);
    },
  },
};

// ---------------------------------------------------------------------------------------------
// Runtime
// ---------------------------------------------------------------------------------------------

interface Built {
  group: THREE.Group;
  kit: Kit;
}

export class Interiors {
  private built = new Map<string, Built>();
  current: InteriorDef | null = null;
  private t = 0;
  private tmp = new THREE.Vector3();

  constructor(private scene: THREE.Scene, private physics: Physics) {
    this.buildDoors();
  }

  /** Doors on the outside of every enterable building, with a small lamp over each. */
  private buildDoors() {
    const frameM = solid(0x2b2b2b, 0.5, 0.3);
    const doorM = mat('ext-door', () => new THREE.MeshStandardMaterial({ map: woodTexture('#5a3825'), roughness: 0.55 }));
    const glassM = mat('ext-door-glass', () => new THREE.MeshStandardMaterial({ color: 0x1c2833, roughness: 0.08, metalness: 0.4 }));
    const lampM = glow(0xffd8a0, 2.2);
    for (const def of Object.values(INTERIORS)) {
      const l = lot(def);
      const p = locPoint(l, def.door[0], def.door[1] - 0.06);
      const y = terrainHeight(p.x, p.z);
      const rot = Math.atan2(-l.nx, -l.nz);
      const g = new THREE.Group();
      g.position.set(p.x, y, p.z);
      g.rotation.y = rot;
      const shop = def.door[1] < 5;
      const add = (w: number, h: number, d: number, x: number, yy: number, z: number, m: THREE.Material) => {
        const b = new THREE.Mesh(BOX, m);
        b.scale.set(w, h, d);
        b.position.set(x, yy + h / 2, z);
        b.castShadow = true;
        b.receiveShadow = true;
        g.add(b);
      };
      add(1.5, 2.4, 0.12, 0, 0, 0.02, frameM);
      add(1.25, 2.2, 0.06, 0, 0, 0.09, shop ? glassM : doorM);
      if (shop) add(0.04, 2.0, 0.08, 0, 0.1, 0.12, frameM);
      add(0.1, 0.05, 0.05, 0.42, 1.0, 0.14, STEEL());
      add(0.22, 0.12, 0.16, 0, 2.55, 0.12, lampM);
      // Sloped tin awning over the door, painted a shop colour (reads as an awning, not a dark slab
      // when the camera is close above it).
      {
        const paint = AWNING_PAINT[[...def.id].reduce((a, ch) => a + ch.charCodeAt(0), 0) % AWNING_PAINT.length];
        const tinM = mat(`ext-tin-${paint}`, () => new THREE.MeshStandardMaterial({ map: tinTexture(paint), roughness: 0.55, metalness: 0.35 }));
        const edgeM = solid(0x8a8f94, 0.5, 0.6);
        const aw = new THREE.Mesh(TOPPED_BOX.geometry, TOPPED_BOX.materials.map((k) => (k ? tinM : edgeM)));
        aw.scale.set(1.9, 0.04, 0.85);
        aw.position.set(0, 2.5, 0.42);
        aw.rotation.x = 0.22;
        aw.castShadow = true;
        aw.receiveShadow = true;
        g.add(aw);
      }
      // Thin collider so the follow camera pulls in under the canopy instead of hovering on top of it.
      this.physics.addStaticBox(p.x + Math.sin(rot) * 0.42, y + 2.5, p.z + Math.cos(rot) * 0.42, 0.95, 0.08, 0.42, rot);
      this.scene.add(g);
    }
  }

  private build(def: InteriorDef): Built {
    let b = this.built.get(def.id);
    if (b) return b;
    const origin = interiorOrigin(def);
    const group = new THREE.Group();
    group.position.copy(origin);
    group.visible = false;
    const kit = new Kit(group, origin, this.physics);
    def.build(kit);
    // Walls, shelves, stock and furniture are hundreds of separate boxes: merged per material they
    // draw in a few dozen calls (same triangles, same materials). Loose things and fans stay apart.
    for (const f of kit.fans) f.userData.keep = true;
    mergeByMaterial(group);
    this.scene.add(group);
    b = { group, kit };
    this.built.set(def.id, b);
    return b;
  }

  /** Prepare an interior's colliders and meshes (story code places NPCs inside). */
  ensure(id: string) {
    this.build(INTERIORS[id]);
  }

  /** The interior whose front door is within `radius` of the player (outside). */
  doorNear(x: number, z: number, radius = 1.7): InteriorDef | null {
    for (const def of Object.values(INTERIORS)) {
      const s = doorStep(def);
      const p = doorPoint(def);
      // Close to the door face, and on the street side of it.
      if (Math.hypot(x - p.x, z - p.z) < radius + 0.3 && Math.hypot(x - s.x, z - s.z) < radius + 0.6) return def;
    }
    return null;
  }

  /** The interior containing a world point (by its sealed room), if any. */
  containing(p: THREE.Vector3): InteriorDef | null {
    if (p.y > INTERIOR_FLOOR_Y + 12) return null;
    for (const def of Object.values(INTERIORS)) {
      const o = interiorOrigin(def);
      const [w, d] = def.size;
      if (Math.abs(p.x - o.x) < w / 2 + 1 && p.z - o.z > -1 && p.z - o.z < d + 1) return def;
    }
    return null;
  }

  /** Near the inside of the front door. */
  atExit(p: THREE.Vector3) {
    if (!this.current) return false;
    const o = interiorOrigin(this.current);
    return Math.hypot(p.x - o.x, p.z - (o.z + 0.6)) < 1.0;
  }

  interactableNear(p: THREE.Vector3): Interactable | null {
    const def = this.current;
    if (!def?.interact) return null;
    const o = interiorOrigin(def);
    for (const it of def.interact) if (Math.hypot(p.x - (o.x + it.x), p.z - (o.z + it.z)) < 1.6) return it;
    return null;
  }

  /** Spawn point just inside the front door. */
  spawnInside(def: InteriorDef) {
    const o = interiorOrigin(def);
    return { pos: new THREE.Vector3(o.x, o.y + 0.05, o.z + 2.0), heading: 0 };
  }

  setCurrent(def: InteriorDef | null) {
    if (this.current && this.current !== def) this.built.get(this.current.id)!.group.visible = false;
    this.current = def;
    if (def) this.build(def).group.visible = true;
  }

  /** Out of every room (a new game, a load, quitting to the title): the current room is hidden and forgotten. */
  reset() {
    this.setCurrent(null);
  }

  update(dt: number, day: number, night: number, knocks?: { at: THREE.Vector3; strength: number }[], walker?: { position: THREE.Vector3; velocity: THREE.Vector3 }) {
    if (!this.current) return;
    this.t += dt;
    const b = this.built.get(this.current.id)!;
    const bi = this.physics.bi;
    const o = b.group.position;
    // Mara walking into a loose object shoves it: an impulse along her direction of travel,
    // applied above its centre so tall light things (chairs) tip and heavy ones (sacks) slide.
    if (walker) {
      const v = walker.velocity, sp = Math.hypot(v.x, v.z);
      if (sp > 0.6) {
        for (const it of b.kit.loose) {
          const p = bi.GetPosition(it.id);
          const dx = p.GetX() - walker.position.x, dz = p.GetZ() - walker.position.z;
          const dist = Math.hypot(dx, dz);
          if (dist > it.size + 0.42 || p.GetY() > walker.position.y + 1.6 || p.GetY() < walker.position.y - 0.3) continue;
          const along = (dx * v.x + dz * v.z) / (dist * sp || 1);
          if (along < 0.2) continue;
          // Up to 70 kg of walker momentum, shared out by mass (heavy crates barely move).
          const j = Math.min(sp * 70, sp * it.mass * 2.2) * dt * 6;
          const ux = (v.x / sp) * 0.7 + (dx / (dist || 1)) * 0.3, uz = (v.z / sp) * 0.7 + (dz / (dist || 1)) * 0.3;
          bi.AddImpulse(it.id, this.physics.vec(ux * j, j * 0.05, uz * j), this.physics.rvec(p.GetX(), p.GetY() + it.h * 0.3, p.GetZ()));
        }
      }
    }
    // Loose objects follow their bodies (only while awake).
    for (const it of b.kit.loose) {
      it.cooldown -= dt;
      if (!bi.IsActive(it.id)) continue;
      const p = bi.GetPosition(it.id), q = bi.GetRotation(it.id);
      it.obj.quaternion.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());
      it.obj.position.set(p.GetX() - o.x, p.GetY() - o.y, p.GetZ() - o.z).add(this.tmp.copy(it.off).applyQuaternion(it.obj.quaternion));
      const v = bi.GetLinearVelocity(it.id);
      const speed = Math.hypot(v.GetX(), v.GetY(), v.GetZ());
      if (knocks && speed > 1.8 && it.cooldown <= 0) {
        knocks.push({ at: new THREE.Vector3(p.GetX(), p.GetY(), p.GetZ()), strength: speed });
        it.cooldown = 0.4;
      }
    }
    for (const f of b.kit.fans) f.rotation.y += dt * 9;
    for (const m of b.kit.flicker) m.emissiveIntensity = 2.6 + Math.sin(this.t * 13) * 0.4 + Math.sin(this.t * 7.3) * 0.3;
    // Painted views: bright by day, a dim blue dusk at night.
    const k = 0.25 + 0.95 * day;
    for (const m of b.kit.windows) m.color.setRGB(k * (1 - night * 0.3), k * (1 - night * 0.2), k + night * 0.08);
    for (const h of b.kit.npcs) {
      h.speed01 = 0;
      h.update(dt);
    }
  }
}
