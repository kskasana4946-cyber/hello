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
  const W = 256, H = 512;
  const { c, g } = canvas(W, H);
  const r = rng(kind.length * 31 + 7);
  const base: Record<RoadTextureKind, string> = {
    highway: '#3a3b3d', main: '#3d3e40', street: '#47484a', lane: '#6b6a66', track: '#8a7556', footpath: '#9c958a', junction: '#3e3f41',
  };
  g.fillStyle = base[kind];
  g.fillRect(0, 0, W, H);
  if (kind === 'track') {
    // Packed dirt with two worn wheel ruts.
    speckle(g, W, H, 16000, 0.3, 11);
    g.fillStyle = 'rgba(70,55,38,0.35)';
    g.fillRect(52, 0, 34, H);
    g.fillRect(170, 0, 34, H);
  } else if (kind === 'footpath') {
    // Interlocking pavers.
    for (let y = 0; y < H; y += 16) {
      for (let x = (y / 16) % 2 ? -12 : 0; x < W; x += 24) {
        const v = 140 + Math.floor(r() * 30);
        g.fillStyle = `rgb(${v},${v - 6},${v - 16})`;
        g.fillRect(x + 1, y + 1, 22, 14);
      }
    }
    speckle(g, W, H, 3000, 0.15, 12);
  } else if (kind === 'lane') {
    // Concrete slabs with joints and patches.
    speckle(g, W, H, 9000, 0.2, 13);
    g.fillStyle = 'rgba(40,40,40,0.35)';
    for (let y = 0; y < H; y += 96) g.fillRect(0, y, W, 2);
    g.fillRect(127, 0, 2, H);
    for (let i = 0; i < 6; i++) {
      g.fillStyle = `rgba(60,60,58,${0.2 + r() * 0.2})`;
      g.fillRect(r() * W, r() * H, 20 + r() * 50, 15 + r() * 40);
    }
  } else {
    speckle(g, W, H, 12000, 0.2, kind.length);
    // Patches and wear.
    for (let i = 0; i < 10; i++) {
      g.fillStyle = `rgba(${r() < 0.5 ? '20,20,22' : '90,88,84'},${0.08 + r() * 0.12})`;
      g.beginPath();
      g.ellipse(r() * W, r() * H, 10 + r() * 40, 8 + r() * 30, r() * 3, 0, Math.PI * 2);
      g.fill();
    }
    // Dusty edges.
    const grad = g.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, 'rgba(160,140,105,0.55)');
    grad.addColorStop(0.08, 'rgba(160,140,105,0)');
    grad.addColorStop(0.92, 'rgba(160,140,105,0)');
    grad.addColorStop(1, 'rgba(160,140,105,0.55)');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    if (kind === 'highway' || kind === 'main') {
      g.fillStyle = 'rgba(236,234,226,0.85)';
      g.fillRect(14, 0, 4, H);
      g.fillRect(W - 18, 0, 4, H);
    }
    if (kind === 'highway') {
      // Central divider kerb (painted black/white) and lane dashes.
      for (let y = 0; y < H; y += 32) {
        g.fillStyle = (y / 32) % 2 ? '#1b1b1b' : '#e8e8e0';
        g.fillRect(W / 2 - 7, y, 14, 32);
      }
      g.fillStyle = 'rgba(236,234,226,0.8)';
      for (let y = 0; y < H; y += 128) {
        g.fillRect(W * 0.25 - 2, y + 20, 4, 60);
        g.fillRect(W * 0.75 - 2, y + 20, 4, 60);
      }
    } else if (kind === 'main') {
      g.fillStyle = 'rgba(236,234,226,0.8)';
      for (let y = 0; y < H; y += 128) g.fillRect(W / 2 - 3, y + 24, 6, 64);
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

export function makeSignTexture(text: string, bg: string, fg: string, w = 512, h = 128, sub?: string): THREE.CanvasTexture {
  const { c, g } = canvas(w, h);
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = fg;
  g.lineWidth = 6;
  g.strokeRect(8, 8, w - 16, h - 16);
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `bold ${Math.floor(h * (sub ? 0.36 : 0.46))}px "Trebuchet MS", "Segoe UI", sans-serif`;
  g.fillText(text, w / 2, sub ? h * 0.4 : h / 2);
  if (sub) {
    g.font = `${Math.floor(h * 0.2)}px "Trebuchet MS", "Segoe UI", sans-serif`;
    g.fillText(sub, w / 2, h * 0.75);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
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
  const { c, g } = canvas(16, 128);
  for (let y = 0; y < 128; y += 32) {
    g.fillStyle = (y / 32) % 2 ? '#1c1c1c' : '#e8c23a';
    g.fillRect(0, y, 16, 32);
  }
  g.fillStyle = 'rgba(120,110,90,0.35)';
  g.fillRect(0, 0, 16, 2);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  return t;
}
