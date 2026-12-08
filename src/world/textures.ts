import * as THREE from 'three';
import { rng } from '../core/math';

/** Procedural canvas textures, so the slice ships with no binary art assets. */

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d')! };
}

function speckle(g: CanvasRenderingContext2D, w: number, h: number, count: number, alpha: number, seed: number) {
  const r = rng(seed);
  for (let i = 0; i < count; i++) {
    const v = Math.floor(r() * 255);
    g.fillStyle = `rgba(${v},${v},${v},${alpha * r()})`;
    g.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 2);
  }
}

export type RoadTextureKind = 'highway' | 'main' | 'street' | 'lane' | 'track' | 'footpath' | 'junction';

/** Road surfaces. U runs across the carriageway (0..1), V along it (one tile ≈ two road widths). */
export function makeRoadTexture(kind: RoadTextureKind): THREE.CanvasTexture {
  const W = 512, H = 1024;
  const { c, g } = canvas(W, H);
  const r = rng(kind.length * 31 + 7);
  const base: Record<RoadTextureKind, string> = {
    highway: '#3a3b3d', main: '#3d3e40', street: '#47484a', lane: '#6b6a66', track: '#8a7556', footpath: '#9c958a', junction: '#3e3f41',
  };
  g.fillStyle = base[kind];
  g.fillRect(0, 0, W, H);
  // Soft blotches: a road is never one flat grey.
  const blotch = (n: number, rgb: string, a0: number, a1: number, s0: number, s1: number) => {
    for (let i = 0; i < n; i++) {
      const x = r() * W, y = r() * H, rad = s0 + r() * (s1 - s0);
      for (const dy of [-H, 0, H]) {
        const gr = g.createRadialGradient(x, y + dy, 0, x, y + dy, rad);
        gr.addColorStop(0, `rgba(${rgb},${a0 + r() * (a1 - a0)})`);
        gr.addColorStop(1, `rgba(${rgb},0)`);
        g.fillStyle = gr;
        g.fillRect(x - rad, y + dy - rad, rad * 2, rad * 2);
      }
    }
  };
  const crack = (x: number, y: number, len: number, dir: number, color: string, wdt: number) => {
    g.strokeStyle = color;
    g.lineWidth = wdt;
    g.beginPath();
    g.moveTo(x, y);
    let a = dir;
    for (let s = 0; s < len; s += 6) {
      a += (r() - 0.5) * 0.9;
      x += Math.cos(a) * 6;
      y += Math.sin(a) * 6;
      g.lineTo(x, y);
    }
    g.stroke();
  };
  if (kind === 'track') {
    // Packed dirt with two worn wheel ruts and loose stones.
    blotch(30, '110,90,62', 0.15, 0.35, 30, 110);
    speckle(g, W, H, 50000, 0.3, 11);
    g.fillStyle = 'rgba(70,55,38,0.3)';
    g.fillRect(104, 0, 68, H);
    g.fillRect(340, 0, 68, H);
    for (let i = 0; i < 400; i++) {
      const v = 120 + Math.floor(r() * 80);
      g.fillStyle = `rgba(${v},${v - 10},${v - 30},0.8)`;
      g.beginPath();
      g.ellipse(r() * W, r() * H, 1.5 + r() * 3, 1 + r() * 2.5, r() * 3, 0, Math.PI * 2);
      g.fill();
    }
  } else if (kind === 'footpath') {
    // Interlocking pavers with grout lines, a few cracked or sunken.
    for (let y = 0; y < H; y += 32) {
      for (let x = (y / 32) % 2 ? -24 : 0; x < W; x += 48) {
        const v = 136 + Math.floor(r() * 34);
        g.fillStyle = `rgb(${v},${v - 6},${v - 16})`;
        g.fillRect(x + 2, y + 2, 44, 28);
        g.fillStyle = 'rgba(255,255,255,0.08)';
        g.fillRect(x + 2, y + 2, 44, 3);
        g.fillStyle = 'rgba(0,0,0,0.1)';
        g.fillRect(x + 2, y + 27, 44, 3);
      }
    }
    blotch(18, '70,62,50', 0.1, 0.25, 20, 70);
    // Bhiwadi footpaths: a few red pavers in the grey, missing and sunken ones, and fine sand
    // blown over everything, drifting thick along the edges.
    for (let i = 0; i < 16; i++) {
      const y = Math.floor(r() * (H / 32)) * 32, x = Math.floor(r() * (W / 48)) * 48 + ((y / 32) % 2 ? -24 : 0);
      g.fillStyle = r() < 0.6 ? `rgba(150,85,65,${0.25 + r() * 0.2})` : 'rgba(70,62,50,0.5)';
      g.fillRect(x + 2, y + 2, 44, 28);
    }
    blotch(26, '176,150,112', 0.25, 0.55, 30, 120);
    for (const [x0, x1] of [[0, 90], [W - 70, W]]) {
      const gr = g.createLinearGradient(x0, 0, x1, 0);
      const outer = x0 === 0;
      gr.addColorStop(outer ? 0 : 1, 'rgba(170,145,108,0.75)');
      gr.addColorStop(outer ? 1 : 0, 'rgba(170,145,108,0)');
      g.fillStyle = gr;
      g.fillRect(x0, 0, x1 - x0, H);
    }
    // Litter: paper, wrappers, the odd plastic bag.
    for (let i = 0; i < 90; i++) {
      const cols = ['240,240,235', '200,60,50', '60,120,200', '230,200,60', '40,40,40', '90,160,90'];
      g.fillStyle = `rgba(${cols[Math.floor(r() * cols.length)]},${0.5 + r() * 0.4})`;
      g.save();
      g.translate(r() * W, r() * H);
      g.rotate(r() * 3);
      g.fillRect(-2, -1.5, 3 + r() * 7, 2 + r() * 4);
      g.restore();
    }
    speckle(g, W, H, 12000, 0.15, 12);
  } else if (kind === 'lane') {
    // Concrete slabs with joints, patches and hairline cracks.
    blotch(24, '80,78,72', 0.08, 0.22, 30, 120);
    speckle(g, W, H, 36000, 0.2, 13);
    g.fillStyle = 'rgba(40,40,40,0.4)';
    for (let y = 0; y < H; y += 192) g.fillRect(0, y, W, 3);
    g.fillRect(254, 0, 3, H);
    for (let i = 0; i < 8; i++) {
      g.fillStyle = `rgba(60,60,58,${0.15 + r() * 0.2})`;
      g.fillRect(r() * W, r() * H, 40 + r() * 100, 30 + r() * 80);
    }
    for (let i = 0; i < 10; i++) crack(r() * W, r() * H, 40 + r() * 120, r() * 6.28, 'rgba(30,30,30,0.45)', 1.2);
  } else {
    // Asphalt: big tonal blotches, fine aggregate, darker tyre paths, sealed cracks, oil drips.
    blotch(26, r() < 0.5 ? '25,25,27' : '30,30,32', 0.1, 0.25, 40, 140);
    blotch(14, '95,93,88', 0.06, 0.14, 30, 100);
    // Fine aggregate: small low-contrast stones, a few lighter chips.
    for (let i = 0; i < 70000; i++) {
      const v = 40 + Math.floor(r() * 50);
      g.fillStyle = `rgba(${v},${v},${v + 2},${0.25 + r() * 0.35})`;
      g.fillRect(r() * W, r() * H, 1 + r() * 1.5, 1 + r() * 1.5);
    }
    for (let i = 0; i < 2500; i++) {
      const v = 110 + Math.floor(r() * 50);
      g.fillStyle = `rgba(${v},${v - 2},${v - 6},${0.25 + r() * 0.3})`;
      g.fillRect(r() * W, r() * H, 1 + r(), 1 + r());
    }
    const lanes = kind === 'highway' ? [0.13, 0.37, 0.63, 0.87] : kind === 'street' ? [0.3, 0.7] : [0.25, 0.75];
    for (const lc of lanes) {
      for (const off of [-0.065, 0.065]) {
        const gr = g.createLinearGradient((lc + off - 0.04) * W, 0, (lc + off + 0.04) * W, 0);
        gr.addColorStop(0, 'rgba(18,18,20,0)');
        gr.addColorStop(0.5, 'rgba(18,18,20,0.18)');
        gr.addColorStop(1, 'rgba(18,18,20,0)');
        g.fillStyle = gr;
        g.fillRect((lc + off - 0.04) * W, 0, 0.08 * W, H);
      }
      // Oil drips down the middle of each lane.
      for (let i = 0; i < 7; i++) {
        g.fillStyle = `rgba(10,10,12,${0.1 + r() * 0.18})`;
        g.beginPath();
        g.ellipse((lc + (r() - 0.5) * 0.05) * W, r() * H, 3 + r() * 9, 5 + r() * 16, 0, 0, Math.PI * 2);
        g.fill();
      }
    }
    // Patches (rectangular repairs) and potholes filled with fresh tar.
    for (let i = 0; i < 5; i++) {
      g.fillStyle = `rgba(22,22,24,${0.25 + r() * 0.2})`;
      g.fillRect(r() * W * 0.8, r() * H, 40 + r() * 90, 30 + r() * 70);
    }
    for (let i = 0; i < 6; i++) crack(r() * W, r() * H, 40 + r() * 140, r() * 6.28, 'rgba(20,20,22,0.4)', 0.8 + r() * 0.8);
    // Dust and sand along both edges, where no tyre sweeps it away, and a scatter of grit.
    for (const [x0, x1] of [[0, 0.11 * W], [0.89 * W, W]]) {
      const gr = g.createLinearGradient(x0, 0, x1, 0);
      const left = x0 === 0;
      gr.addColorStop(left ? 0 : 1, 'rgba(160,138,104,0.7)');
      gr.addColorStop(left ? 1 : 0, 'rgba(160,138,104,0)');
      g.fillStyle = gr;
      g.fillRect(x0, 0, x1 - x0, H);
    }
    for (let i = 0; i < 30; i++) {
      const x = r() < 0.5 ? r() * 0.12 * W : W - r() * 0.12 * W, y = r() * H, rad = 15 + r() * 45;
      const gr = g.createRadialGradient(x, y, 0, x, y, rad);
      gr.addColorStop(0, `rgba(165,140,105,${0.25 + r() * 0.3})`);
      gr.addColorStop(1, 'rgba(165,140,105,0)');
      g.fillStyle = gr;
      g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    // Dusty edges where traffic does not sweep the road clean.
    const grad = g.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, 'rgba(160,140,105,0.6)');
    grad.addColorStop(0.09, 'rgba(160,140,105,0)');
    grad.addColorStop(0.91, 'rgba(160,140,105,0)');
    grad.addColorStop(1, 'rgba(160,140,105,0.6)');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    // Painted markings, worn: draw the paint then knock holes out of it.
    const paint = (x: number, y: number, w: number, h: number, a: number) => {
      g.fillStyle = `rgba(236,234,226,${a})`;
      g.fillRect(x, y, w, h);
      for (let i = 0; i < (w * h) / 40; i++) {
        g.fillStyle = `rgba(60,60,62,${0.3 + r() * 0.5})`;
        g.fillRect(x + r() * w, y + r() * h, 1 + r() * 3, 1 + r() * 3);
      }
    };
    if (kind === 'highway' || kind === 'main') {
      paint(28, 0, 8, H, 0.8);
      paint(W - 36, 0, 8, H, 0.8);
    }
    if (kind === 'highway') {
      // Central divider kerb (painted black/white) and lane dashes.
      for (let y = 0; y < H; y += 64) {
        g.fillStyle = (y / 64) % 2 ? '#1b1b1b' : '#e2e2da';
        g.fillRect(W / 2 - 14, y, 28, 64);
      }
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.fillRect(W / 2 - 14, 0, 4, H);
      for (let y = 0; y < H; y += 256) {
        paint(W * 0.25 - 4, y + 40, 8, 120, 0.8);
        paint(W * 0.75 - 4, y + 40, 8, 120, 0.8);
      }
    } else if (kind === 'main') {
      for (let y = 0; y < H; y += 256) paint(W / 2 - 6, y + 48, 12, 128, 0.8);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Tileable dusty ground (soil, dry grass tufts, pebbles). */
export function makeSoilTexture(): THREE.CanvasTexture {
  const { c, g } = canvas(512, 512);
  const r = rng(77);
  g.fillStyle = '#b29a74';
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 900; i++) {
    const x = r() * 512, y = r() * 512, rad = 6 + r() * 30;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    const dark = r() < 0.5;
    grd.addColorStop(0, dark ? 'rgba(120,100,70,0.25)' : 'rgba(205,190,150,0.25)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // Dry grass tufts.
  for (let i = 0; i < 2600; i++) {
    const x = r() * 512, y = r() * 512;
    g.strokeStyle = `rgba(${110 + r() * 40},${115 + r() * 40},${60 + r() * 20},${0.35 + r() * 0.4})`;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (r() - 0.5) * 6, y - 3 - r() * 6);
    g.stroke();
  }
  speckle(g, 512, 512, 9000, 0.25, 78);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Grass for parks and pitches. */
export function makeGrassTexture(): THREE.CanvasTexture {
  const { c, g } = canvas(256, 256);
  const r = rng(91);
  g.fillStyle = '#5f7f3a';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 5000; i++) {
    g.strokeStyle = `rgba(${70 + r() * 50},${100 + r() * 50},${40 + r() * 20},0.6)`;
    const x = r() * 256, y = r() * 256;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (r() - 0.5) * 3, y - 2 - r() * 4);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function makeGroundDetailTexture(): THREE.CanvasTexture {
  const { c, g } = canvas(256, 256);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 256, 256);
  speckle(g, 256, 256, 14000, 0.22, 9);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function makeSignTexture(text: string, bg: string, fg: string, w = 1024, h = 256, sub?: string): THREE.CanvasTexture {
  const { c, g } = canvas(w, h);
  // Painted board: base colour with a soft top-lit gradient and a little grime at the bottom.
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  const shade = g.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, 'rgba(255,255,255,0.10)');
  shade.addColorStop(0.55, 'rgba(255,255,255,0)');
  shade.addColorStop(1, 'rgba(0,0,0,0.22)');
  g.fillStyle = shade;
  g.fillRect(0, 0, w, h);
  const b = h / 16;
  g.strokeStyle = fg;
  g.lineWidth = b * 0.75;
  g.strokeRect(b, b, w - 2 * b, h - 2 * b);
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const font = (px: number, bold: boolean) => `${bold ? 'bold ' : ''}${Math.floor(px)}px "Trebuchet MS", "Segoe UI", sans-serif`;
  // Shrink long names (real Bhiwadi localities can be long) to fit inside the border.
  const fit = (t: string, px: number, bold: boolean) => {
    g.font = font(px, bold);
    const maxW = w - 5 * b;
    const tw = g.measureText(t).width;
    if (tw > maxW) g.font = font(px * maxW / tw, bold);
  };
  g.shadowColor = 'rgba(0,0,0,0.35)';
  g.shadowOffsetY = h * 0.015;
  g.shadowBlur = h * 0.02;
  fit(text, h * (sub ? 0.36 : 0.46), true);
  g.fillText(text, w / 2, sub ? h * 0.4 : h / 2);
  if (sub) {
    fit(sub, h * 0.2, false);
    g.fillText(sub, w / 2, h * 0.75);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function makeRunwayTexture(): THREE.CanvasTexture {
  const { c, g } = canvas(512, 128);
  g.fillStyle = '#34363a';
  g.fillRect(0, 0, 512, 128);
  speckle(g, 512, 128, 5000, 0.15, 21);
  g.fillStyle = '#e8e8e2';
  for (let x = 20; x < 512; x += 64) g.fillRect(x, 61, 36, 6);
  g.fillRect(0, 6, 512, 4);
  g.fillRect(0, 118, 512, 4);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Painted kerb stones: alternating black and yellow blocks, as on Indian main roads. */
export function makeKerbTexture(): THREE.CanvasTexture {
  // Painted once, years ago: faded yellow, chipped to bare concrete, dusty along the bottom.
  const { c, g } = canvas(32, 256);
  const r = rng(77);
  for (let y = 0; y < 256; y += 64) {
    const yellow = (y / 64) % 2 === 0;
    g.fillStyle = yellow ? `rgb(${205 + r() * 25 | 0},${170 + r() * 20 | 0},${70 + r() * 25 | 0})` : `rgb(${38 + r() * 15 | 0},${36 + r() * 12 | 0},${34 + r() * 10 | 0})`;
    g.fillRect(0, y, 32, 64);
  }
  for (let i = 0; i < 160; i++) {
    g.fillStyle = `rgba(${150 + r() * 40 | 0},${145 + r() * 35 | 0},${130 + r() * 30 | 0},${0.5 + r() * 0.4})`;
    g.fillRect(r() * 32, r() * 256, 2 + r() * 6, 2 + r() * 8);
  }
  speckle(g, 32, 256, 2500, 0.25, 21);
  const dust = g.createLinearGradient(0, 0, 32, 0);
  dust.addColorStop(0, 'rgba(150,128,96,0.45)');
  dust.addColorStop(0.5, 'rgba(150,128,96,0.12)');
  dust.addColorStop(1, 'rgba(150,128,96,0.3)');
  g.fillStyle = dust;
  g.fillRect(0, 0, 32, 256);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
