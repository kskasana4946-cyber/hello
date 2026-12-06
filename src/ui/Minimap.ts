import { LOTS, ROADS, WORLD_SIZE, SEA_LEVEL, terrainHeight } from '../world/CityLayout';

export interface Blip {
  x: number;
  z: number;
  kind: 'objective' | 'police' | 'car' | 'job' | 'home' | 'poi';
}

const MAP_RES = 1024; // pixels for the full 1600 m map
const PX = MAP_RES / WORLD_SIZE;

/** Pre-renders the city once, then draws a rotating, player-centred view every frame. */
export class Minimap {
  readonly canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  readonly base: HTMLCanvasElement;
  zoom = 1.6; // pixels per metre on screen
  private size: number;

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
    this.base = Minimap.renderBase();
  }

  static renderBase(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = c.height = MAP_RES;
    const g = c.getContext('2d')!;
    const img = g.createImageData(MAP_RES, MAP_RES);
    for (let py = 0; py < MAP_RES; py++) {
      for (let px = 0; px < MAP_RES; px++) {
        const x = px / PX - WORLD_SIZE / 2, z = py / PX - WORLD_SIZE / 2;
        const h = terrainHeight(x, z);
        let r: number, gg: number, b: number;
        if (h < SEA_LEVEL) { r = 22; gg = 58; b = 78; }
        else if (h < SEA_LEVEL + 1.4) { r = 168; gg = 156; b = 118; }
        else if (Math.abs(x) < 492 && z > -292 && z < 299 && Math.abs(h) < 0.4) { r = 62; gg = 66; b = 70; }
        else { const k = Math.min(1, h / 90); r = 52 + k * 50; gg = 74 + k * 30; b = 50 + k * 30; }
        const i = (py * MAP_RES + px) * 4;
        img.data[i] = r; img.data[i + 1] = gg; img.data[i + 2] = b; img.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    const tx = (x: number) => (x + WORLD_SIZE / 2) * PX;
    g.fillStyle = '#7e8287';
    for (const l of LOTS) g.fillRect(tx(l.x - l.w / 2), tx(l.z - l.d / 2), l.w * PX, l.d * PX);
    g.lineCap = 'round';
    for (const r of ROADS) {
      g.strokeStyle = r.kind === 'highway' ? '#e8c46a' : r.kind === 'pier' ? '#a08060' : '#d8d8d8';
      g.lineWidth = r.width * PX * 0.8;
      g.beginPath();
      g.moveTo(tx(r.a.x), tx(r.a.z));
      g.lineTo(tx(r.b.x), tx(r.b.z));
      g.stroke();
    }
    g.fillStyle = '#ffffff';
    g.font = 'bold 7px "Trebuchet MS", sans-serif';
    g.textAlign = 'center';
    for (const [label, x, z] of [['DOWNTOWN', 0, -100], ['HARBOR', 120, 250], ['HILLCREST', 0, -580], ['AIRFIELD', 640, 60], ['GULL ROCK', 430, 700], ['WESTSIDE', -300, 40]] as const) {
      g.globalAlpha = 0.45;
      g.fillText(label, tx(x), tx(z));
    }
    g.globalAlpha = 1;
    return c;
  }

  draw(px: number, pz: number, heading: number, camYaw: number, blips: Blip[], time: number) {
    const g = this.g;
    const s = this.size;
    const half = s / 2;
    g.clearRect(0, 0, s, s);
    g.save();
    g.beginPath();
    g.arc(half, half, half - 2, 0, Math.PI * 2);
    g.clip();
    g.fillStyle = '#16384a';
    g.fillRect(0, 0, s, s);
    // Rotate so the camera's view direction (-sin yaw, -cos yaw) points up the screen.
    const rot = camYaw;
    g.translate(half, half);
    g.rotate(rot);
    const k = this.zoom / PX;
    g.scale(k, k);
    g.translate(-(px + WORLD_SIZE / 2) * PX, -(pz + WORLD_SIZE / 2) * PX);
    g.drawImage(this.base, 0, 0);
    g.restore();

    // Blips (clamped to the edge when off-map).
    const cos = Math.cos(rot), sin = Math.sin(rot);
    for (const b of blips) {
      const dx = (b.x - px) * this.zoom, dz = (b.z - pz) * this.zoom;
      let sx = dx * cos - dz * sin, sy = dx * sin + dz * cos;
      const r = Math.hypot(sx, sy);
      const edge = half - 12;
      const clamped = r > edge;
      if (clamped) { sx *= edge / r; sy *= edge / r; }
      if (b.kind === 'police' && Math.floor(time * 6) % 2) g.fillStyle = '#ff3b3b';
      else if (b.kind === 'police') g.fillStyle = '#3b7bff';
      else g.fillStyle = b.kind === 'objective' ? '#ffd23f' : b.kind === 'job' ? '#6bdc8c' : b.kind === 'home' ? '#67d1c9' : b.kind === 'car' ? '#c7ced6' : '#ffffff';
      g.strokeStyle = '#0b1a24';
      g.lineWidth = 2;
      g.beginPath();
      if (b.kind === 'objective' || b.kind === 'job') {
        // Diamond: shape plus colour, readable for colour-blind players.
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

    // Player arrow (points in facing direction relative to the rotated map).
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
    g.font = 'bold 12px "Trebuchet MS", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('N', half + north.x, half + north.y);
  }
}

