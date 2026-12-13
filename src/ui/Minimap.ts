import { AREAS, BUILDINGS, POIS, ROAD_WAYS, WORLD_SIZE, buildingsNear, isIndustrial, roadsNear } from '../world/CityLayout';
import { poiStyle, type PoiStyle } from '../world/Places';
import { drawGlyph } from './BigMap';

export interface Blip {
  x: number;
  z: number;
  kind: 'objective' | 'police' | 'car' | 'job' | 'home' | 'poi' | 'waypoint';
}

const MAP_RES = 2048; // overview image for the phone map
const PX = MAP_RES / WORLD_SIZE;

const COL = {
  ground: '#b9a27c',
  industrial: '#a39684',
  park: '#7f9a59',
  water: '#3a6f8f',
  house: '#d9cbb3',
  tower: '#f2eee6',
  shed: '#8d969c',
  road: ['#f2c94c', '#f2c94c', '#ffffff', '#ffffff', '#ece8df', '#e4e0d6', '#cfc9bd', '#b49a73'],
  edge: '#5b5145',
};

/**
 * Player-centred rotating minimap drawn as vectors (real Bhiwadi streets and footprints near the
 * player, so it stays crisp at any zoom), plus a pre-rendered overview for the phone.
 */
export class Minimap {
  readonly canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private baseCanvas: HTMLCanvasElement | null = null;
  zoom = 1.35; // pixels per metre on screen
  /** The navigator's route (world points), drawn over the streets. */
  route: { x: number; z: number }[] | null = null;
  private size: number;
  /** Real places worth an icon on the minimap (fuel, hospitals, ATMs, bus stops, temples...). */
  private poiIcons: { x: number; z: number; style: PoiStyle }[] | null = null;

  constructor(size = 210) {
    this.size = size;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'minimap-canvas';
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = size * dpr;
    this.canvas.height = size * dpr;
    this.canvas.style.width = `${size}px`;
    this.canvas.style.height = `${size}px`;
    this.g = this.canvas.getContext('2d')!;
    this.g.scale(dpr, dpr);
  }

  /** Whole-city overview (built on first use). */
  get base(): HTMLCanvasElement {
    if (!this.baseCanvas) this.baseCanvas = Minimap.renderBase();
    return this.baseCanvas;
  }

  static renderBase(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = c.height = MAP_RES;
    const g = c.getContext('2d')!;
    g.fillStyle = COL.ground;
    g.fillRect(0, 0, MAP_RES, MAP_RES);
    const tx = (x: number) => (x + WORLD_SIZE / 2) * PX;
    for (const a of AREAS) {
      const fill = a.kind === 'industrial' ? COL.industrial : a.kind === 'park' || a.kind === 'pitch' ? COL.park : a.kind === 'water' ? COL.water : null;
      if (!fill) continue;
      g.fillStyle = fill;
      g.beginPath();
      a.pts.forEach((p, i) => (i ? g.lineTo(tx(p.x), tx(p.z)) : g.moveTo(tx(p.x), tx(p.z))));
      g.fill();
    }
    for (const b of BUILDINGS) {
      if (b.cleared) continue;
      g.fillStyle = b.kind === 'tower' ? COL.tower : b.kind === 'shed' ? COL.shed : COL.house;
      g.beginPath();
      b.pts.forEach((p, i) => (i ? g.lineTo(tx(p.x), tx(p.z)) : g.moveTo(tx(p.x), tx(p.z))));
      g.fill();
    }
    g.lineCap = g.lineJoin = 'round';
    const order = [...ROAD_WAYS].sort((a, b) => b.cls - a.cls);
    for (const w of order) {
      g.strokeStyle = COL.road[w.cls] ?? '#ddd';
      g.lineWidth = Math.max(1.5, w.width * PX * 1.4);
      g.beginPath();
      w.pts.forEach((p, i) => (i ? g.lineTo(tx(p.x), tx(p.z)) : g.moveTo(tx(p.x), tx(p.z))));
      g.stroke();
    }
    return c;
  }

  draw(px: number, pz: number, heading: number, camYaw: number, blips: Blip[], time: number) {
    const g = this.g;
    const s = this.size;
    const half = s / 2;
    const k = this.zoom;
    const radius = (half / k) * 1.45;
    g.clearRect(0, 0, s, s);
    g.save();
    g.beginPath();
    g.arc(half, half, half - 2, 0, Math.PI * 2);
    g.clip();
    g.fillStyle = isIndustrial(px, pz) ? COL.industrial : COL.ground;
    g.fillRect(0, 0, s, s);
    // Rotate so the camera's view direction points up the screen.
    const rot = camYaw;
    g.translate(half, half);
    g.rotate(rot);
    g.scale(k, k);
    g.translate(-px, -pz);

    for (const a of AREAS) {
      if (a.maxX < px - radius || a.minX > px + radius || a.maxZ < pz - radius || a.minZ > pz + radius) continue;
      const fill = a.kind === 'park' || a.kind === 'pitch' ? COL.park : a.kind === 'water' ? COL.water : null;
      if (!fill) continue;
      g.fillStyle = fill;
      g.beginPath();
      a.pts.forEach((p, i) => (i ? g.lineTo(p.x, p.z) : g.moveTo(p.x, p.z)));
      g.fill();
    }
    g.lineWidth = 0.6;
    g.strokeStyle = COL.edge;
    for (const b of buildingsNear(px, pz, radius)) {
      if (b.cleared) continue;
      g.fillStyle = b.kind === 'tower' ? COL.tower : b.kind === 'shed' ? COL.shed : COL.house;
      g.beginPath();
      b.pts.forEach((p, i) => (i ? g.lineTo(p.x, p.z) : g.moveTo(p.x, p.z)));
      g.closePath();
      g.fill();
      g.stroke();
    }
    g.lineCap = 'round';
    const segs = roadsNear(px, pz, radius).sort((a, b) => b.cls - a.cls);
    // Dark outline first, then the fill, so junctions read cleanly.
    for (const pass of [0, 1]) {
      for (const r of segs) {
        g.strokeStyle = pass === 0 ? 'rgba(40,34,28,0.55)' : COL.road[r.cls] ?? '#ddd';
        g.lineWidth = r.width * (pass === 0 ? 1.25 : 1) + (pass === 0 ? 1.2 : 0);
        g.beginPath();
        g.moveTo(r.a.x, r.a.z);
        g.lineTo(r.b.x, r.b.z);
        g.stroke();
      }
    }
    // The route, as a navigation app draws it: a dark casing under a bright line.
    if (this.route && this.route.length > 1) {
      g.lineJoin = 'round';
      for (const [col, w] of [['rgba(10,40,90,0.9)', 7.5 / k + 2.5], ['#3d9bff', 4.5 / k + 1.5]] as const) {
        g.strokeStyle = col;
        g.lineWidth = w;
        g.beginPath();
        this.route.forEach((p, i) => (i ? g.lineTo(p.x, p.z) : g.moveTo(p.x, p.z)));
        g.stroke();
      }
    }
    g.restore();

    // Real places near the player: small icons, upright, never crowding each other.
    const cos = Math.cos(rot), sin = Math.sin(rot);
    this.poiIcons ??= POIS.map((p) => ({ x: p.x, z: p.z, style: poiStyle(p.kind) })).filter((p) => p.style.mini);
    const drawn: number[] = [];
    for (const p of this.poiIcons) {
      const dx = (p.x - px) * k, dz = (p.z - pz) * k;
      const sx = dx * cos - dz * sin, sy = dx * sin + dz * cos;
      if (Math.hypot(sx, sy) > half - 14) continue;
      let near = false;
      for (let i = 0; i < drawn.length && !near; i += 2) near = Math.abs(drawn[i] - sx) < 11 && Math.abs(drawn[i + 1] - sy) < 11;
      if (near) continue;
      drawn.push(sx, sy);
      g.fillStyle = p.style.color;
      g.strokeStyle = 'rgba(11,26,36,0.9)';
      g.lineWidth = 1.2;
      g.beginPath();
      g.arc(half + sx, half + sy, 5.5, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      drawGlyph(g, half + sx, half + sy, 5.5, p.style);
    }

    // Blips (clamped to the edge when off-map).
    for (const b of blips) {
      const dx = (b.x - px) * k, dz = (b.z - pz) * k;
      let sx = dx * cos - dz * sin, sy = dx * sin + dz * cos;
      const r = Math.hypot(sx, sy);
      const edge = half - 12;
      const clamped = r > edge;
      if (clamped) { sx *= edge / r; sy *= edge / r; }
      if (b.kind === 'police' && Math.floor(time * 6) % 2) g.fillStyle = '#ff3b3b';
      else if (b.kind === 'police') g.fillStyle = '#3b7bff';
      else g.fillStyle = b.kind === 'objective' ? '#ffd23f' : b.kind === 'job' ? '#2fbf62' : b.kind === 'home' ? '#1fa59c' : b.kind === 'car' ? '#5d6670' : '#ffffff';
      g.strokeStyle = '#0b1a24';
      g.lineWidth = 2;
      g.beginPath();
      if (b.kind === 'waypoint') {
        g.fillStyle = '#e0408a';
        g.arc(half + sx, half + sy, 6.5, 0, Math.PI * 2);
        g.fill();
        g.stroke();
        g.fillStyle = '#ffffff';
        g.beginPath();
        g.arc(half + sx, half + sy, 2.4, 0, Math.PI * 2);
        g.fill();
        continue;
      }
      if (b.kind === 'objective' || b.kind === 'job') {
        const d = clamped ? 6 : 8;
        g.moveTo(half + sx, half + sy - d); g.lineTo(half + sx + d, half + sy); g.lineTo(half + sx, half + sy + d); g.lineTo(half + sx - d, half + sy); g.closePath();
      } else if (b.kind === 'home') {
        g.rect(half + sx - 5, half + sy - 5, 10, 10);
      } else {
        g.arc(half + sx, half + sy, b.kind === 'police' ? 5 : 3.5, 0, Math.PI * 2);
      }
      g.fill();
      g.stroke();
    }

    // Player arrow.
    g.save();
    g.translate(half, half);
    g.rotate(rot - heading + Math.PI);
    g.fillStyle = '#ffffff';
    g.strokeStyle = '#0b1a24';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, -9); g.lineTo(6.5, 7); g.lineTo(0, 3.5); g.lineTo(-6.5, 7); g.closePath();
    g.fill(); g.stroke();
    g.restore();

    // North marker.
    const north = { x: Math.sin(rot) * (half - 10), y: -Math.cos(rot) * (half - 10) };
    g.fillStyle = '#ffd23f';
    g.strokeStyle = '#0b1a24';
    g.lineWidth = 3;
    g.font = 'bold 12px "Trebuchet MS", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.strokeText('N', half + north.x, half + north.y);
    g.fillText('N', half + north.x, half + north.y);
  }
}
