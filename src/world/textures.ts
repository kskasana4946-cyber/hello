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

export function makeRoadTexture(kind: 'street' | 'highway'): THREE.CanvasTexture {
  const { c, g } = canvas(256, 512);
  g.fillStyle = '#3b3d40';
  g.fillRect(0, 0, 256, 512);
  speckle(g, 256, 512, 9000, 0.18, kind === 'street' ? 3 : 4);
  // Edge lines.
  g.fillStyle = '#d9d6cc';
  g.fillRect(10, 0, 5, 512);
  g.fillRect(241, 0, 5, 512);
  if (kind === 'street') {
    g.fillStyle = '#e7c34a';
    for (let y = 0; y < 512; y += 128) g.fillRect(125, y + 16, 6, 70);
  } else {
    g.fillStyle = '#e7c34a';
    g.fillRect(120, 0, 5, 512);
    g.fillRect(131, 0, 5, 512);
    g.fillStyle = '#d9d6cc';
    for (let y = 0; y < 512; y += 128) {
      g.fillRect(66, y + 16, 4, 64);
      g.fillRect(186, y + 16, 4, 64);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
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
