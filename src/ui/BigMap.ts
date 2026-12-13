import { POIS, WORLD_SIZE } from '../world/CityLayout';
import { formatDistance } from '../ai/Navigator';
import { poiStyle, type PoiStyle } from '../world/Places';

type P = { x: number; z: number };

/** Map scale (CSS px per metre) from which each rank of place shows its icon, and its name. */
const ICON_AT = [0.17, 0.42, 0.8, 1.5];
const NAME_AT = [0.42, 0.8, 1.35, 2.2];
const LABEL_FONT = '600 12px "Trebuchet MS", sans-serif';
interface MapPoi { name: string; x: number; z: number; style: PoiStyle; area: 'city' | 'place' | null }

export interface BigMapHost {
  /** The pre-rendered city (WORLD_SIZE metres square). */
  image(): HTMLCanvasElement;
  info(): { x: number; z: number; heading: number; objective: P | null; waypoint: P | null; route: P[] | null; remaining: number | null };
  places(): { name: string; x: number; z: number }[];
  setWaypoint(p: P | null): void;
}

/**
 * The full-screen city map: drag to pan, pinch or scroll to zoom, tap or click a place to drop a
 * waypoint (tap the pin again, or Clear, to remove it). The route the navigator plans is drawn
 * over it. Opened from the minimap (tap or click), the M key, or the phone.
 */
export class BigMap {
  readonly root: HTMLDivElement;
  open = false;
  onClose: (() => void) | null = null;
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private status: HTMLDivElement;
  private clearBtn: HTMLButtonElement;
  /** View: world point at the canvas centre, and CSS pixels per metre. */
  private cx = 0;
  private cz = 0;
  private scale = 0.5;
  private pointers = new Map<number, { x: number; y: number; sx: number; sy: number }>();
  private pinch: { d: number; scale: number } | null = null;
  private dragged = false;
  private raf = 0;
  /** Real places (from the map data), most important first. */
  private poiList: MapPoi[] | null = null;
  /** Place icons drawn this frame (screen position), so a tap on one picks the place. */
  private shown: { sx: number; sy: number; p: MapPoi }[] = [];
  /** The place a waypoint was dropped on, while that waypoint stands. */
  private picked: { name: string; x: number; z: number } | null = null;

  constructor(parent: HTMLElement, private host: BigMapHost) {
    this.root = document.createElement('div');
    this.root.className = 'bigmap hidden';
    this.root.innerHTML = `
      <canvas class="bigmap-canvas"></canvas>
      <div class="bigmap-bar">
        <div class="bigmap-title">Map</div>
        <div class="bigmap-status"></div>
        <button class="bigmap-btn bm-centre" aria-label="Centre on me">◎ Me</button>
        <button class="bigmap-btn bm-clear" aria-label="Clear waypoint">✕ Waypoint</button>
        <button class="bigmap-btn bm-close" aria-label="Close map">Close</button>
      </div>
      <div class="bigmap-zoom"><button class="bigmap-btn bm-in" aria-label="Zoom in">+</button><button class="bigmap-btn bm-out" aria-label="Zoom out">−</button></div>
      <div class="bigmap-hint">Tap a place to set a waypoint · drag to move · pinch or scroll to zoom</div>`;
    parent.appendChild(this.root);
    this.canvas = this.root.querySelector('.bigmap-canvas')!;
    this.g = this.canvas.getContext('2d')!;
    this.status = this.root.querySelector('.bigmap-status')!;
    this.clearBtn = this.root.querySelector('.bm-clear')!;
    this.root.querySelector('.bm-close')!.addEventListener('click', () => this.close());
    this.root.querySelector('.bm-centre')!.addEventListener('click', () => { const i = this.host.info(); this.cx = i.x; this.cz = i.z; });
    this.clearBtn.addEventListener('click', () => this.host.setWaypoint(null));
    this.root.querySelector('.bm-in')!.addEventListener('click', () => this.zoomBy(1.5));
    this.root.querySelector('.bm-out')!.addEventListener('click', () => this.zoomBy(1 / 1.5));
    this.canvas.addEventListener('pointerdown', (e) => this.down(e));
    this.canvas.addEventListener('pointermove', (e) => this.move(e));
    this.canvas.addEventListener('pointerup', (e) => this.up(e));
    this.canvas.addEventListener('pointercancel', (e) => { this.pointers.delete(e.pointerId); this.pinch = null; });
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.offsetX, e.offsetY);
    }, { passive: false });
    // Keys while open: Esc / M close (the game loop also listens), arrows pan, +/- zoom.
    window.addEventListener('keydown', (e) => {
      if (!this.open) return;
      const step = 120 / this.scale;
      if (e.code === 'Escape' || e.code === 'KeyM') { this.close(); e.preventDefault(); e.stopImmediatePropagation(); return; }
      else if (e.code === 'ArrowUp' || e.code === 'KeyW') this.cz -= step;
      else if (e.code === 'ArrowDown' || e.code === 'KeyS') this.cz += step;
      else if (e.code === 'ArrowLeft' || e.code === 'KeyA') this.cx -= step;
      else if (e.code === 'ArrowRight' || e.code === 'KeyD') this.cx += step;
      else if (e.code === 'Equal' || e.code === 'NumpadAdd') this.zoomBy(1.5);
      else if (e.code === 'Minus' || e.code === 'NumpadSubtract') this.zoomBy(1 / 1.5);
      else return;
      e.stopImmediatePropagation();
    }, true);
  }

  toggle() {
    if (this.open) this.close();
    else this.show();
  }

  show() {
    if (this.open) return;
    this.open = true;
    this.root.classList.remove('hidden');
    const i = this.host.info();
    // Centre between the player and where they are going, zoomed to fit both.
    const t = i.waypoint ?? i.objective;
    const w = window.innerWidth, h = window.innerHeight;
    if (t) {
      this.cx = (i.x + t.x) / 2;
      this.cz = (i.z + t.z) / 2;
      const span = Math.max(Math.abs(t.x - i.x), Math.abs(t.z - i.z), 300) * 1.5;
      this.scale = Math.min(w, h) / span;
    } else {
      this.cx = i.x;
      this.cz = i.z;
      this.scale = Math.min(w, h) / 900;
    }
    this.clampView();
    const loop = () => {
      if (!this.open) return;
      this.draw();
      this.raf = requestAnimationFrame(loop);
    };
    loop();
  }

  close() {
    if (!this.open) return;
    this.open = false;
    cancelAnimationFrame(this.raf);
    this.root.classList.add('hidden');
    this.pointers.clear();
    this.pinch = null;
    this.onClose?.();
  }

  // ---- Input ---------------------------------------------------------------------------------

  private down(e: PointerEvent) {
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY, sx: e.offsetX, sy: e.offsetY });
    if (this.pointers.size === 1) this.dragged = false;
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, scale: this.scale };
      this.dragged = true;
    }
  }

  private move(e: PointerEvent) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.offsetX - p.x, dy = e.offsetY - p.y;
    p.x = e.offsetX;
    p.y = e.offsetY;
    if (this.pinch && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const target = this.pinch.scale * (d / this.pinch.d);
      this.zoomAt(target / this.scale, (a.x + b.x) / 2, (a.y + b.y) / 2);
      return;
    }
    if (Math.hypot(e.offsetX - p.sx, e.offsetY - p.sy) > 8) this.dragged = true;
    if (this.dragged) {
      this.cx -= dx / this.scale;
      this.cz -= dy / this.scale;
      this.clampView();
    }
  }

  private up(e: PointerEvent) {
    const p = this.pointers.get(e.pointerId);
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinch = null;
    if (!p || this.dragged || this.pointers.size) return;
    // A tap: drop a waypoint there, or pick it up again if the tap is on the pin.
    const w = this.toWorld(e.offsetX, e.offsetY);
    const cur = this.host.info().waypoint;
    if (cur) {
      const s = this.toScreen(cur.x, cur.z);
      if (Math.hypot(s.x - e.offsetX, s.y - e.offsetY) < 22) { this.host.setWaypoint(null); return; }
    }
    // A tap on a place's icon drops the waypoint on that place (if it is close by in the world too).
    let best: MapPoi | null = null, bestD = 11;
    for (const s of this.shown) {
      const d = Math.hypot(s.sx - e.offsetX, s.sy - e.offsetY);
      if (d < bestD && Math.hypot(s.p.x - w.x, s.p.z - w.z) < 12) { best = s.p; bestD = d; }
    }
    const half = WORLD_SIZE / 2;
    if (best) {
      this.picked = { name: best.name.trim() || 'Waypoint', x: best.x, z: best.z };
      this.host.setWaypoint({ x: best.x, z: best.z });
    } else if (Math.abs(w.x) < half && Math.abs(w.z) < half) this.host.setWaypoint(w);
  }

  private zoomBy(f: number) {
    this.zoomAt(f, this.canvas.clientWidth / 2, this.canvas.clientHeight / 2);
  }

  /** Zoom by `f` keeping the world point under (sx, sy) where it is. */
  private zoomAt(f: number, sx: number, sy: number) {
    const before = this.toWorld(sx, sy);
    const minScale = Math.min(this.canvas.clientWidth, this.canvas.clientHeight) / WORLD_SIZE;
    this.scale = Math.min(6, Math.max(minScale, this.scale * f));
    const after = this.toWorld(sx, sy);
    this.cx += before.x - after.x;
    this.cz += before.z - after.z;
    this.clampView();
  }

  private clampView() {
    const half = WORLD_SIZE / 2;
    this.cx = Math.max(-half, Math.min(half, this.cx));
    this.cz = Math.max(-half, Math.min(half, this.cz));
  }

  private toWorld(sx: number, sy: number): P {
    return { x: this.cx + (sx - this.canvas.clientWidth / 2) / this.scale, z: this.cz + (sy - this.canvas.clientHeight / 2) / this.scale };
  }

  private toScreen(x: number, z: number) {
    return { x: (x - this.cx) * this.scale + this.canvas.clientWidth / 2, y: (z - this.cz) * this.scale + this.canvas.clientHeight / 2 };
  }

  // ---- Drawing -------------------------------------------------------------------------------

  private draw() {
    const c = this.canvas, g = this.g;
    const w = c.clientWidth, h = c.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#6f6656';
    g.fillRect(0, 0, w, h);
    const img = this.host.image();
    const o = this.toScreen(-WORLD_SIZE / 2, -WORLD_SIZE / 2);
    g.imageSmoothingEnabled = true;
    g.drawImage(img, o.x, o.y, WORLD_SIZE * this.scale, WORLD_SIZE * this.scale);

    const info = this.host.info();
    // Route: a dark casing under a bright line, as navigation apps draw it.
    if (info.route && info.route.length > 1) {
      g.lineCap = g.lineJoin = 'round';
      for (const [col, width] of [['rgba(10,40,90,0.9)', 9], ['#3d9bff', 5]] as const) {
        g.strokeStyle = col;
        g.lineWidth = width;
        g.beginPath();
        info.route.forEach((p, i) => { const s = this.toScreen(p.x, p.z); if (i) g.lineTo(s.x, s.y); else g.moveTo(s.x, s.y); });
        g.stroke();
      }
    }

    this.drawPlaces(w, h);

    if (info.objective) {
      const s = this.toScreen(info.objective.x, info.objective.z);
      g.fillStyle = '#ffd23f';
      g.strokeStyle = '#0b1a24';
      g.lineWidth = 2.5;
      g.beginPath();
      g.moveTo(s.x, s.y - 11); g.lineTo(s.x + 11, s.y); g.lineTo(s.x, s.y + 11); g.lineTo(s.x - 11, s.y); g.closePath();
      g.fill(); g.stroke();
    }
    if (info.waypoint) this.pin(info.waypoint);

    // Player arrow.
    const me = this.toScreen(info.x, info.z);
    g.save();
    g.translate(me.x, me.y);
    g.rotate(Math.PI - info.heading);
    g.fillStyle = '#ffffff';
    g.strokeStyle = '#0b1a24';
    g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(0, -12); g.lineTo(8.5, 9); g.lineTo(0, 4.5); g.lineTo(-8.5, 9); g.closePath();
    g.fill(); g.stroke();
    g.restore();

    // North arrow and scale bar.
    g.fillStyle = '#ffd23f';
    g.strokeStyle = '#0b1a24';
    g.lineWidth = 3;
    g.font = 'bold 16px "Trebuchet MS", sans-serif';
    g.textBaseline = 'middle';
    g.strokeText('N ↑', w - 34, 80);
    g.fillText('N ↑', w - 34, 80);
    const metres = [50, 100, 200, 500, 1000, 2000].find((m) => m * this.scale > 70) ?? 2000;
    const bx = 18, by = h - 26;
    g.fillStyle = 'rgba(11,26,36,0.75)';
    g.fillRect(bx - 6, by - 18, metres * this.scale + 12, 26);
    g.fillStyle = '#fff';
    g.fillRect(bx, by, metres * this.scale, 3);
    g.font = '600 12px "Trebuchet MS", sans-serif';
    g.textAlign = 'left';
    g.fillText(metres >= 1000 ? `${metres / 1000} km` : `${metres} m`, bx, by - 8);

    const t = info.waypoint ?? info.objective;
    const pk = this.picked && info.waypoint && info.waypoint.x === this.picked.x && info.waypoint.z === this.picked.z ? this.picked.name : null;
    this.status.textContent = t
      ? `${pk ?? (info.waypoint ? 'Waypoint' : 'Objective')} · ${info.remaining != null ? formatDistance(info.remaining) + ' by road' : formatDistance(Math.hypot(t.x - info.x, t.z - info.z))}`
      : 'Tap the map to set a waypoint';
    this.clearBtn.disabled = !info.waypoint;
  }

  private places(): MapPoi[] {
    if (!this.poiList) {
      // Unnamed places show as icons only, and not at all when the icon says nothing on its own
      // (the many unnamed factories in the industrial areas would only be clutter).
      const quiet = new Set(['factory', 'office', 'shop', 'place', 'city', 'landfill', 'waste']);
      this.poiList = POIS.filter((p) => p.name.trim() || !quiet.has(p.kind)).map((p) => ({
        name: p.name, x: p.x, z: p.z, style: poiStyle(p.kind), area: p.kind === 'city' ? 'city' as const : p.kind === 'place' ? 'place' as const : null,
      }));
      // Most important first (stable within a rank), so they win the space for their labels.
      this.poiList.sort((a, b) => a.style.rank - b.style.rank);
    }
    return this.poiList;
  }

  /**
   * Place names: the story places, then the real places from the map data by importance, more of
   * them as the map zooms in. Each label (and icon) takes its box only if no earlier one is there.
   */
  private drawPlaces(w: number, h: number) {
    const g = this.g, sc = this.scale;
    const CELL = 64;
    const grid = new Map<number, number[]>();
    const keyOf = (i: number, j: number) => (i + 512) * 2048 + (j + 512);
    const free = (x0: number, y0: number, x1: number, y1: number) => {
      for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(y0 / CELL); j <= Math.floor(y1 / CELL); j++) {
        const l = grid.get(keyOf(i, j));
        if (l) for (let k = 0; k < l.length; k += 4) if (x0 < l[k + 2] && x1 > l[k] && y0 < l[k + 3] && y1 > l[k + 1]) return false;
      }
      return true;
    };
    const take = (x0: number, y0: number, x1: number, y1: number) => {
      for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(y0 / CELL); j <= Math.floor(y1 / CELL); j++) {
        const k = keyOf(i, j);
        const l = grid.get(k);
        if (l) l.push(x0, y0, x1, y1);
        else grid.set(k, [x0, y0, x1, y1]);
      }
    };
    const label = (text: string, x: number, y: number, fill: string, halo: string) => {
      g.lineWidth = 3;
      g.lineJoin = 'round'; // mitred joins put spikes on the halo of letters like M and A
      g.strokeStyle = halo;
      g.strokeText(text, x, y);
      g.fillStyle = fill;
      g.fillText(text, x, y);
    };
    const onScreen = (s: { x: number; y: number }) => s.x > -60 && s.y > -20 && s.x < w + 60 && s.y < h + 20;
    this.shown = [];

    // Story places (jobs, the depot...): first pick, as before.
    g.font = '600 13px "Trebuchet MS", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'bottom';
    if (sc > 0.22) {
      for (const p of this.host.places()) {
        const s = this.toScreen(p.x, p.z);
        if (!onScreen(s)) continue;
        g.fillStyle = '#0b1a24';
        g.beginPath();
        g.arc(s.x, s.y, 4, 0, Math.PI * 2);
        g.fill();
        const tw = g.measureText(p.name).width;
        // Two story places at one spot (the depot and its parking) would print over each other.
        if (!free(s.x - tw / 2 - 2, s.y - 22, s.x + tw / 2 + 2, s.y - 4)) continue;
        label(p.name, s.x, s.y - 6, '#fff6df', 'rgba(11,26,36,0.85)');
        take(s.x - tw / 2 - 2, s.y - 22, s.x + tw / 2 + 2, s.y + 5);
      }
    }

    const list = this.places();
    // Locality names, under everything else: the town from far out, neighbourhoods closer in.
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const p of list) {
      if (!p.area) continue;
      const big = p.area === 'city';
      if (big ? sc > 0.5 : sc < 0.3 || sc > 3) continue;
      const s = this.toScreen(p.x, p.z);
      if (!onScreen(s)) continue;
      g.font = big ? 'italic bold 22px "Trebuchet MS", sans-serif' : 'italic 600 14px "Trebuchet MS", sans-serif';
      const tw = g.measureText(p.name).width;
      if (!free(s.x - tw / 2, s.y - 10, s.x + tw / 2, s.y + 10)) continue;
      take(s.x - tw / 2, s.y - 10, s.x + tw / 2, s.y + 10);
      label(p.name, s.x, s.y, 'rgba(35,30,24,0.9)', 'rgba(255,248,230,0.75)');
    }

    // Real places: icon, then the name beside it when there is room.
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.font = LABEL_FONT;
    for (const p of list) {
      if (p.area) continue;
      const st = p.style;
      if (sc < ICON_AT[st.rank]) continue;
      const s = this.toScreen(p.x, p.z);
      if (!onScreen(s)) continue;
      const r = st.rank >= 3 ? 4.5 : 7;
      if (!free(s.x - r, s.y - r, s.x + r, s.y + r)) continue;
      take(s.x - r, s.y - r, s.x + r, s.y + r);
      this.icon(s.x, s.y, r, st);
      this.shown.push({ sx: s.x, sy: s.y, p });
      if (sc < NAME_AT[st.rank] || !p.name.trim()) continue;
      g.font = LABEL_FONT;
      const tw = g.measureText(p.name).width;
      // Right of the icon, or left of it if that side is taken.
      for (const x0 of [s.x + r + 3, s.x - r - 3 - tw]) {
        if (!free(x0, s.y - 7, x0 + tw, s.y + 7)) continue;
        take(x0, s.y - 7, x0 + tw, s.y + 7);
        label(p.name, x0, s.y, '#fff6df', 'rgba(11,26,36,0.85)');
        break;
      }
    }
    g.textAlign = 'center';
  }

  /** A place icon: a coloured disc with a white symbol. */
  private icon(x: number, y: number, r: number, st: PoiStyle) {
    const g = this.g;
    g.fillStyle = st.color;
    g.strokeStyle = 'rgba(11,26,36,0.9)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    if (r < 6) return;
    drawGlyph(g, x, y, r, st);
  }

  private pin(p: P) {
    const g = this.g;
    const s = this.toScreen(p.x, p.z);
    g.fillStyle = '#e0408a';
    g.strokeStyle = '#0b1a24';
    g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(s.x, s.y);
    g.bezierCurveTo(s.x - 4, s.y - 10, s.x - 11, s.y - 14, s.x - 11, s.y - 22);
    g.arc(s.x, s.y - 22, 11, Math.PI, 0);
    g.bezierCurveTo(s.x + 11, s.y - 14, s.x + 4, s.y - 10, s.x, s.y);
    g.fill(); g.stroke();
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(s.x, s.y - 22, 4, 0, Math.PI * 2);
    g.fill();
  }
}

/** The white symbol inside a place icon (shared with the minimap). */
export function drawGlyph(g: CanvasRenderingContext2D, x: number, y: number, r: number, st: PoiStyle) {
  g.fillStyle = '#ffffff';
  g.strokeStyle = '#ffffff';
  const k = r / 7;
  g.beginPath();
  switch (st.glyph) {
    case 'cross':
      g.rect(x - 1.4 * k, y - 4.4 * k, 2.8 * k, 8.8 * k);
      g.rect(x - 4.4 * k, y - 1.4 * k, 8.8 * k, 2.8 * k);
      g.fill();
      return;
    case 'church':
      g.rect(x - 0.9 * k, y - 4.6 * k, 1.8 * k, 9.2 * k);
      g.rect(x - 3.4 * k, y - 2.4 * k, 6.8 * k, 1.8 * k);
      g.fill();
      return;
    case 'spire':
      g.moveTo(x, y - 4.8 * k); g.lineTo(x + 3.6 * k, y + 3.8 * k); g.lineTo(x - 3.6 * k, y + 3.8 * k); g.closePath();
      g.fill();
      return;
    case 'crescent':
      g.arc(x - 0.6 * k, y, 4.4 * k, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = st.color;
      g.beginPath();
      g.arc(x + 1.4 * k, y - 0.8 * k, 3.6 * k, 0, Math.PI * 2);
      g.fill();
      return;
    case 'flag':
      g.rect(x - 2.8 * k, y - 4.8 * k, 1.3 * k, 9.6 * k);
      g.fill();
      g.beginPath();
      g.moveTo(x - 1.5 * k, y - 4.8 * k); g.lineTo(x + 4 * k, y - 2.6 * k); g.lineTo(x - 1.5 * k, y - 0.4 * k); g.closePath();
      g.fill();
      return;
    default: {
      if (!st.glyph || st.glyph === '•') return;
      g.font = `bold ${Math.round((st.glyph.length > 1 ? 6.5 : 9.5) * k)}px "Trebuchet MS", sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(st.glyph, x, y + 0.5 * k);
      g.textAlign = 'left';
    }
  }
}
