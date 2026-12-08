import * as THREE from 'three';
import { rng } from '../core/math';

/**
 * One 2048x2048 canvas atlas for the street frontage: plaster, shutters, windows, tarps, shop
 * interiors (goods on shelves) and painted signboards, so every shop in the city shares one
 * material and the whole frontage draws in a handful of calls.
 *
 * Rects are [x, y, w, h] in pixels; `uvRect` converts to texture space (flipY = true).
 */
export type Rect = [number, number, number, number];

export const ATLAS = 2048;
/** The atlas is taller than wide: an extra band for brick and painted wall adverts. */
export const ATLAS_H = 2560;

export const R = {
  plaster: [0, 0, 512, 512] as Rect,
  shutter: [512, 0, 512, 256] as Rect,
  shutterAd: [512, 256, 512, 256] as Rect,
  window: [1024, 0, 256, 256] as Rect,
  window2: [1280, 0, 256, 256] as Rect,
  tarpStripe: [1536, 0, 256, 256] as Rect,
  tarpBlue: [1792, 0, 256, 256] as Rect,
  floor: [1024, 256, 256, 256] as Rect,
  ceiling: [1280, 256, 256, 256] as Rect,
  sideShelf: [1536, 256, 256, 256] as Rect,
  tin: [1792, 256, 256, 256] as Rect,
  goods: Array.from({ length: 8 }, (_, i) => [i * 256, 512, 256, 256] as Rect),
  counter: Array.from({ length: 8 }, (_, i) => [i * 256, 768, 256, 256] as Rect),
  signs: Array.from({ length: 32 }, (_, i) => [(i % 4) * 512, 1024 + Math.floor(i / 4) * 128, 512, 128] as Rect),
  brick: [0, 2048, 512, 512] as Rect,
  wallAds: [[512, 2048, 768, 256], [1280, 2048, 768, 256], [512, 2304, 768, 256], [1280, 2304, 768, 256]] as Rect[],
};

// Adverts painted straight onto side walls and boundary walls (fictional brands, the usual
// subjects: cement, steel bars, schools, clinics, pipes).
export const WALL_ADS: { title: string; hi?: string; sub: string; bg: string; fg: string; band: string }[] = [
  { title: 'MAHAVIR CEMENT', hi: 'मज़बूत नींव, मज़बूत घर', sub: 'Dealer: Gupta Traders, Bhiwadi', bg: '#f4f1ea', fg: '#b03a2e', band: '#1f4e9e' },
  { title: 'RAJ TMT SARIYA', hi: 'जंग रहित · भूकंप रोधी', sub: 'Since 1998 · Alwar Bypass', bg: '#1f4e9e', fg: '#ffffff', band: '#f1c40f' },
  { title: 'ARAVALI PUBLIC SCHOOL', hi: 'प्रवेश प्रारंभ', sub: 'Nursery to XII · English Medium · UIT Sector 4', bg: '#f1c40f', fg: '#7b241c', band: '#7b241c' },
  { title: 'DR. VERMA CLINIC', hi: 'हर रोग का इलाज', sub: 'Bhagat Singh Colony · 9 am - 9 pm', bg: '#f4f1ea', fg: '#145a32', band: '#c0392b' },
];

/** UV corners for a rect, inset half a texel so mip levels do not bleed in neighbours. */
export function uvRect(r: Rect, inset = 2): [number, number, number, number] {
  const u0 = (r[0] + inset) / ATLAS, u1 = (r[0] + r[2] - inset) / ATLAS;
  const v1 = 1 - (r[1] + inset) / ATLAS_H, v0 = 1 - (r[1] + r[3] - inset) / ATLAS_H;
  return [u0, v0, u1, v1];
}

// Fictional shop names, the sort painted above shutters all over Bhiwadi. Kinds index the goods.
export const GOODS_KINDS = ['kirana', 'clothes', 'mobile', 'hardware', 'sweets', 'medical', 'tyres', 'electrical'] as const;
export const SHOP_SIGNS: { en: string; hi?: string; sub: string; kind: number; bg: string; fg: string }[] = [
  { en: 'SHARMA GENERAL STORE', hi: 'शर्मा जनरल स्टोर', sub: 'Atta · Dal · Masale', kind: 0, bg: '#c0392b', fg: '#fff6d5' },
  { en: 'GUPTA SWEETS', hi: 'गुप्ता मिष्ठान भंडार', sub: 'Shudh Desi Ghee', kind: 4, bg: '#f1c40f', fg: '#7b241c' },
  { en: 'JAI MATA DI MOBILES', hi: 'जय माता दी मोबाइल', sub: 'Recharge · Repair', kind: 2, bg: '#1f4e9e', fg: '#ffffff' },
  { en: 'BALAJI HARDWARE', hi: 'बालाजी हार्डवेयर', sub: 'Pipes · Paints · Sanitary', kind: 3, bg: '#e67e22', fg: '#1b1b1b' },
  { en: 'NEW RAJASTHAN TAILORS', sub: 'Gents & Ladies', kind: 1, bg: '#6c3483', fg: '#fdebd0' },
  { en: 'KRISHNA MEDICOS', hi: 'कृष्णा मेडिकोज़', sub: 'Chemist & Druggist', kind: 5, bg: '#1e8449', fg: '#ffffff' },
  { en: 'SHIV SHAKTI KIRANA', hi: 'शिव शक्ति किराना', sub: 'Daily Needs', kind: 0, bg: '#d35400', fg: '#ffffff' },
  { en: 'AGARWAL CLOTH HOUSE', hi: 'अग्रवाल क्लॉथ हाउस', sub: 'Saree · Suit · Lehenga', kind: 1, bg: '#922b21', fg: '#f9e79f' },
  { en: 'YADAV DAIRY', hi: 'यादव डेयरी', sub: 'Doodh · Dahi · Paneer', kind: 0, bg: '#ecf0f1', fg: '#1a5276' },
  { en: 'ROYAL HAIR SALON', sub: 'A/C · Unisex', kind: 1, bg: '#17202a', fg: '#f4d03f' },
  { en: 'SAI ELECTRICALS', hi: 'साईं इलेक्ट्रिकल्स', sub: 'Fan · Cooler · Wiring', kind: 7, bg: '#2874a6', fg: '#fdfefe' },
  { en: 'HARYANA TYRE CENTRE', sub: 'Puncture · Alignment', kind: 6, bg: '#1c2833', fg: '#f5b041' },
  { en: 'BHIWADI PHOTOSTAT', sub: 'Print · Lamination · Online Form', kind: 2, bg: '#f7dc6f', fg: '#1b2631' },
  { en: 'MAA DURGA BHOJNALAYA', hi: 'माँ दुर्गा भोजनालय', sub: 'Thali Rs 80', kind: 4, bg: '#b03a2e', fg: '#fef9e7' },
  { en: 'SHYAM AUTO PARTS', hi: 'श्याम ऑटो पार्ट्स', sub: 'Two Wheeler Spares', kind: 6, bg: '#212f3c', fg: '#e5e7e9' },
  { en: 'VERMA PAINTS', sub: 'Colour Mixing Available', kind: 3, bg: '#28b463', fg: '#ffffff' },
  { en: 'GOYAL BOOK DEPOT', hi: 'गोयल बुक डिपो', sub: 'School Books · Stationery', kind: 0, bg: '#1a5276', fg: '#f9e79f' },
  { en: 'PREM CHAPPAL HOUSE', sub: 'Footwear for All', kind: 1, bg: '#7d3c98', fg: '#ffffff' },
  { en: 'NEW STAR BAKERY', sub: 'Cake · Pastry · Rusk', kind: 4, bg: '#f5cba7', fg: '#78281f' },
  { en: 'KHANDELWAL JEWELLERS', hi: 'खंडेलवाल ज्वैलर्स', sub: 'Gold · Silver', kind: 2, bg: '#7b241c', fg: '#f7dc6f' },
  { en: 'DEEPAK FRUIT CENTRE', sub: 'Fresh Fruits Daily', kind: 0, bg: '#239b56', fg: '#fdfefe' },
  { en: 'RAJ PAN BHANDAR', hi: 'राज पान भंडार', sub: 'Cold Drinks', kind: 0, bg: '#cb4335', fg: '#ffffff' },
  { en: 'ANKIT CYBER CAFE', sub: 'Internet · Xerox', kind: 2, bg: '#2e86c1', fg: '#ffffff' },
  { en: 'OM SAI RESTAURANT', hi: 'ओम साईं रेस्टोरेंट', sub: 'Pure Veg · Family', kind: 4, bg: '#d4ac0d', fg: '#4a235a' },
  { en: 'SONU MOTOR GARAGE', sub: 'Car · Bike Service', kind: 6, bg: '#566573', fg: '#f4f6f6' },
  { en: 'PARMAR STEEL FURNITURE', sub: 'Almirah · Bed · Chair', kind: 3, bg: '#5d6d7e', fg: '#fdfefe' },
  { en: 'SURYA OPTICALS', sub: 'Eye Testing Free', kind: 2, bg: '#f39c12', fg: '#17202a' },
  { en: 'MAHALAXMI TRADERS', hi: 'महालक्ष्मी ट्रेडर्स', sub: 'Wholesale & Retail', kind: 0, bg: '#a93226', fg: '#fdebd0' },
  { en: 'SHIVAM TIFFIN CENTRE', sub: 'Ghar Jaisa Khana', kind: 4, bg: '#117a65', fg: '#fdfefe' },
  { en: 'CHAUHAN ELECTRONICS', hi: 'चौहान इलेक्ट्रॉनिक्स', sub: 'TV · Fridge · Cooler', kind: 7, bg: '#154360', fg: '#f7f9f9' },
  { en: 'MEENA GAS STOVE REPAIR', sub: 'All Brands', kind: 7, bg: '#c0392b', fg: '#fdfefe' },
  { en: 'KUMAR KIRANA & FANCY', hi: 'कुमार किराना', sub: 'Cosmetics · Gifts', kind: 0, bg: '#e74c3c', fg: '#fdfefe' },
];

/** True when the browser has a Devanagari font (missing glyphs all measure the same as tofu). */
function hasDevanagari(g: CanvasRenderingContext2D) {
  g.font = '40px sans-serif';
  const a = g.measureText('कखगघ').width, b = g.measureText('').width;
  return Math.abs(a - b) > 2;
}

function fitFont(g: CanvasRenderingContext2D, text: string, px: number, maxW: number, weight = 'bold') {
  g.font = `${weight} ${Math.floor(px)}px "Trebuchet MS", "Segoe UI", "Nirmala UI", "Kohinoor Devanagari", sans-serif`;
  const w = g.measureText(text).width;
  if (w > maxW) g.font = `${weight} ${Math.floor((px * maxW) / w)}px "Trebuchet MS", "Segoe UI", "Nirmala UI", "Kohinoor Devanagari", sans-serif`;
}

let cached: THREE.CanvasTexture | null = null;

export function streetAtlas(): THREE.CanvasTexture {
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = ATLAS;
  c.height = ATLAS_H;
  const g = c.getContext('2d')!;
  const r = rng(2024);
  const deva = hasDevanagari(g);

  const fill = (rect: Rect, col: string) => { g.fillStyle = col; g.fillRect(rect[0], rect[1], rect[2], rect[3]); };
  const noise = (rect: Rect, n: number, a: number, dark = true) => {
    for (let i = 0; i < n; i++) {
      const v = dark ? Math.floor(r() * 90) : 150 + Math.floor(r() * 105);
      g.fillStyle = `rgba(${v},${v},${v},${a * r()})`;
      g.fillRect(rect[0] + r() * rect[2], rect[1] + r() * rect[3], 1 + r() * 3, 1 + r() * 3);
    }
  };
  const clip = (rect: Rect, fn: () => void) => { g.save(); g.beginPath(); g.rect(rect[0], rect[1], rect[2], rect[3]); g.clip(); fn(); g.restore(); };

  // Plaster: off-white (vertex colour tints it), with damp stains running down from the top,
  // splash dirt at the bottom and a few patched cracks.
  clip(R.plaster, () => {
    const [x, y, w, h] = R.plaster;
    fill(R.plaster, '#ece8e0');
    // Soft trowel marks, then fine grain (low contrast: walls are seen up close).
    for (let i = 0; i < 260; i++) {
      g.fillStyle = `rgba(${r() < 0.5 ? '120,110,95' : '255,255,250'},${0.03 + r() * 0.05})`;
      g.beginPath();
      g.ellipse(x + r() * w, y + r() * h, 8 + r() * 30, 4 + r() * 14, r() * 3, 0, Math.PI * 2);
      g.fill();
    }
    noise(R.plaster, 14000, 0.05);
    noise(R.plaster, 6000, 0.06, false);
    for (let i = 0; i < 14; i++) {
      const sx = x + r() * w, sw = 10 + r() * 40, sh = 40 + r() * 160;
      const gr = g.createLinearGradient(0, y, 0, y + sh);
      gr.addColorStop(0, 'rgba(90,80,60,0.28)');
      gr.addColorStop(1, 'rgba(90,80,60,0)');
      g.fillStyle = gr;
      g.fillRect(sx, y, sw, sh);
    }
    const gr = g.createLinearGradient(0, y + h * 0.82, 0, y + h);
    gr.addColorStop(0, 'rgba(110,90,60,0)');
    gr.addColorStop(1, 'rgba(110,90,60,0.45)');
    g.fillStyle = gr;
    g.fillRect(x, y + h * 0.82, w, h * 0.18);
    g.strokeStyle = 'rgba(60,55,50,0.35)';
    g.lineWidth = 1.2;
    for (let i = 0; i < 6; i++) {
      g.beginPath();
      let cx = x + r() * w, cy = y + r() * h;
      g.moveTo(cx, cy);
      for (let k = 0; k < 8; k++) { cx += (r() - 0.5) * 18; cy += r() * 12; g.lineTo(cx, cy); }
      g.stroke();
    }
  });

  // Rolling shutters: horizontal corrugations, a lock plate, rust and a painted notice.
  const shutter = (rect: Rect, ad?: string) => clip(rect, () => {
    const [x, y, w, h] = rect;
    fill(rect, '#aeb4b8');
    for (let yy = y; yy < y + h; yy += 8) {
      const gr = g.createLinearGradient(0, yy, 0, yy + 8);
      gr.addColorStop(0, 'rgba(255,255,255,0.35)');
      gr.addColorStop(0.5, 'rgba(0,0,0,0.05)');
      gr.addColorStop(1, 'rgba(0,0,0,0.35)');
      g.fillStyle = gr;
      g.fillRect(x, yy, w, 8);
    }
    for (let i = 0; i < 40; i++) {
      g.fillStyle = `rgba(${120 + r() * 40},${60 + r() * 20},${30},${0.1 + r() * 0.3})`;
      g.fillRect(x + r() * w, y + h * 0.6 + r() * h * 0.4, 2 + r() * 8, 2 + r() * 20);
    }
    g.fillStyle = '#5d6063';
    g.fillRect(x + w / 2 - 14, y + h - 30, 28, 18);
    g.fillRect(x, y + h - 8, w, 8);
    if (ad) {
      g.fillStyle = 'rgba(192,57,43,0.85)';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      fitFont(g, ad, 40, w - 60);
      g.fillText(ad, x + w / 2, y + h * 0.42);
      fitFont(g, 'CONTACT ON SHOP', 26, w - 80, 'normal');
      g.fillText('CONTACT ON SHOP', x + w / 2, y + h * 0.62);
    }
    noise(rect, 2500, 0.15);
  });
  shutter(R.shutter);
  shutter(R.shutterAd, 'SHOP FOR RENT');

  // Upper-floor windows: frame, iron grille, curtains, a bit of glow when lit (emissive by night).
  const windowTex = (rect: Rect, curtain: string) => clip(rect, () => {
    const [x, y, w, h] = rect;
    fill(rect, '#ece8e0');
    g.fillStyle = '#3b3f44';
    g.fillRect(x + 28, y + 28, w - 56, h - 56);
    g.fillStyle = curtain;
    g.fillRect(x + 34, y + 34, (w - 68) * 0.42, h - 68);
    g.fillRect(x + 34 + (w - 68) * 0.62, y + 34, (w - 68) * 0.38, h - 68);
    g.fillStyle = 'rgba(255,230,170,0.5)';
    g.fillRect(x + 34 + (w - 68) * 0.42, y + 34, (w - 68) * 0.2, h - 68);
    g.strokeStyle = '#2b2b2b';
    g.lineWidth = 4;
    for (let i = 1; i < 6; i++) { g.beginPath(); g.moveTo(x + 28 + (i * (w - 56)) / 6, y + 28); g.lineTo(x + 28 + (i * (w - 56)) / 6, y + h - 28); g.stroke(); }
    for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(x + 28, y + 28 + (i * (h - 56)) / 4); g.lineTo(x + w - 28, y + 28 + (i * (h - 56)) / 4); g.stroke(); }
    g.strokeStyle = '#8d8a84';
    g.lineWidth = 10;
    g.strokeRect(x + 23, y + 23, w - 46, h - 46);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(x + 18, y + h - 26, w - 36, 8);
  });
  windowTex(R.window, '#c0392b');
  windowTex(R.window2, '#2471a3');

  // Tarps for awnings: red-yellow stripes, and the ubiquitous blue plastic sheet.
  clip(R.tarpStripe, () => {
    const [x, y, w, h] = R.tarpStripe;
    for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#f4d03f' : '#c0392b'; g.fillRect(x + (i * w) / 8, y, w / 8, h); }
    noise(R.tarpStripe, 1500, 0.15);
    const gr = g.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(0, 'rgba(0,0,0,0)');
    gr.addColorStop(1, 'rgba(0,0,0,0.25)');
    g.fillStyle = gr;
    g.fillRect(x, y, w, h);
  });
  clip(R.tarpBlue, () => {
    const [x, y, w, h] = R.tarpBlue;
    fill(R.tarpBlue, '#2e6fb5');
    g.strokeStyle = 'rgba(255,255,255,0.18)';
    for (let i = 0; i < w; i += 12) { g.beginPath(); g.moveTo(x + i, y); g.lineTo(x + i, y + h); g.stroke(); }
    for (let i = 0; i < 20; i++) {
      g.fillStyle = `rgba(0,0,0,${0.05 + r() * 0.12})`;
      g.beginPath();
      g.ellipse(x + r() * w, y + r() * h, 10 + r() * 30, 5 + r() * 15, r() * 3, 0, Math.PI * 2);
      g.fill();
    }
  });
  clip(R.tin, () => {
    const [x, y, w, h] = R.tin;
    fill(R.tin, '#9aa3a8');
    for (let i = 0; i < w; i += 16) {
      const gr = g.createLinearGradient(x + i, 0, x + i + 16, 0);
      gr.addColorStop(0, 'rgba(0,0,0,0.25)');
      gr.addColorStop(0.5, 'rgba(255,255,255,0.25)');
      gr.addColorStop(1, 'rgba(0,0,0,0.25)');
      g.fillStyle = gr;
      g.fillRect(x + i, y, 16, h);
    }
    for (let i = 0; i < 60; i++) { g.fillStyle = `rgba(140,70,30,${0.1 + r() * 0.3})`; g.fillRect(x + r() * w, y + r() * h, 2 + r() * 6, 3 + r() * 14); }
  });

  // Shop interior surfaces.
  clip(R.floor, () => {
    const [x, y, w, h] = R.floor;
    fill(R.floor, '#8c8577');
    g.strokeStyle = 'rgba(40,35,30,0.4)';
    for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(x + (i * w) / 4, y); g.lineTo(x + (i * w) / 4, y + h); g.stroke(); g.beginPath(); g.moveTo(x, y + (i * h) / 4); g.lineTo(x + w, y + (i * h) / 4); g.stroke(); }
    noise(R.floor, 2000, 0.2);
  });
  clip(R.ceiling, () => {
    const [x, y, w, h] = R.ceiling;
    fill(R.ceiling, '#e9e6de');
    g.fillStyle = '#ffffff';
    g.fillRect(x + w * 0.15, y + h * 0.45, w * 0.7, h * 0.1);
    g.shadowColor = '#ffffff';
    g.shadowBlur = 20;
    g.fillRect(x + w * 0.15, y + h * 0.45, w * 0.7, h * 0.1);
    g.shadowBlur = 0;
  });
  clip(R.sideShelf, () => {
    const [x, y, w] = R.sideShelf;
    fill(R.sideShelf, '#d9d2c0');
    for (let s = 0; s < 5; s++) {
      const yy = y + 20 + s * 46;
      g.fillStyle = '#6e5238';
      g.fillRect(x, yy + 36, w, 6);
      for (let k = 0; k < 14; k++) {
        g.fillStyle = `hsl(${Math.floor(r() * 360)},${50 + r() * 40}%,${35 + r() * 35}%)`;
        const bw = 8 + r() * 14;
        g.fillRect(x + k * 18 + r() * 4, yy + 36 - (14 + r() * 20), bw, 14 + r() * 20);
      }
    }
  });

  // Goods on the back wall of each kind of shop, and what sits on the counter in front.
  // Goods on the back wall of each kind of shop. Items are drawn small and shaded (packets with a
  // label band, bottles, boxes) in believable, not candy, colours.
  const pal = ['#b03a2e', '#d4ac0d', '#1e8449', '#2471a3', '#ca6f1e', '#7d3c98', '#e5e8e8', '#a04000', '#145a32', '#f5b041', '#922b21', '#1a5276'];
  const pick = () => pal[Math.floor(r() * pal.length)];
  const packet = (px: number, py: number, pw: number, ph: number, col = pick()) => {
    g.fillStyle = col;
    g.fillRect(px, py, pw, ph);
    g.fillStyle = 'rgba(255,255,255,0.75)';
    g.fillRect(px + pw * 0.15, py + ph * 0.35, pw * 0.7, ph * 0.22);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(px + pw * 0.2, py + ph * 0.42, pw * 0.5, ph * 0.06);
    const gr = g.createLinearGradient(px, 0, px + pw, 0);
    gr.addColorStop(0, 'rgba(255,255,255,0.18)');
    gr.addColorStop(0.6, 'rgba(0,0,0,0)');
    gr.addColorStop(1, 'rgba(0,0,0,0.3)');
    g.fillStyle = gr;
    g.fillRect(px, py, pw, ph);
  };
  const bottle = (px: number, py: number, bw: number, bh: number, col: string) => {
    g.fillStyle = col;
    g.fillRect(px, py + bh * 0.25, bw, bh * 0.75);
    g.fillRect(px + bw * 0.3, py, bw * 0.4, bh * 0.28);
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.fillRect(px + 1, py + bh * 0.3, 2, bh * 0.6);
    g.fillStyle = 'rgba(255,255,255,0.8)';
    g.fillRect(px, py + bh * 0.5, bw, bh * 0.18);
  };
  const goods = (rect: Rect, kind: number) => clip(rect, () => {
    const [x, y, w, h] = rect;
    const shelves = (n: number, bg: string, draw: (sx: number, sy: number, sh: number) => void) => {
      fill(rect, bg);
      const sh = h / n;
      for (let i = 0; i < n; i++) {
        draw(x, y + i * sh, sh);
        g.fillStyle = '#4a3828';
        g.fillRect(x, y + (i + 1) * sh - 5, w, 5);
        g.fillStyle = 'rgba(0,0,0,0.25)';
        g.fillRect(x, y + (i + 1) * sh - 8, w, 3);
      }
    };
    switch (GOODS_KINDS[kind]) {
      case 'kirana':
        shelves(6, '#cfc4a8', (sx, sy, sh) => {
          let px = sx + 2;
          while (px < sx + w - 8) {
            const pw = 7 + r() * 9, ph = sh * (0.45 + r() * 0.4);
            if (r() < 0.3) bottle(px, sy + sh - 5 - ph, pw * 0.8, ph, pick()); else packet(px, sy + sh - 5 - ph, pw, ph);
            px += pw + 1 + r() * 2;
          }
        });
        // Sachet strips hanging along the front edge.
        for (let k = 0; k < 7; k++) { const col = pick(); for (let j = 0; j < 9; j++) packet(x + 6 + k * 36, y + 4 + j * 15, 12, 13, col); }
        break;
      case 'clothes':
        fill(rect, '#4a3a33');
        g.fillStyle = '#8c8c8c';
        g.fillRect(x, y + 12, w, 3);
        for (let k = 0; k < 16; k++) {
          const col = pick(), cx = x + 2 + k * 16, ch = h * (0.35 + r() * 0.25);
          g.fillStyle = col;
          g.beginPath();
          g.moveTo(cx, y + 15); g.lineTo(cx + 14, y + 15); g.lineTo(cx + 15, y + 15 + ch); g.lineTo(cx - 1, y + 15 + ch); g.closePath();
          g.fill();
          g.fillStyle = 'rgba(0,0,0,0.25)';
          g.fillRect(cx + 10, y + 15, 4, ch);
          if (r() < 0.5) { g.fillStyle = 'rgba(241,196,15,0.7)'; g.fillRect(cx, y + 15 + ch - 8, 14, 3); }
        }
        // Folded stacks on the lower shelf.
        for (let k = 0; k < 9; k++) for (let j = 0; j < 4; j++) { g.fillStyle = pick(); g.fillRect(x + 4 + k * 28, y + h * 0.72 + j * 15, 24, 13); g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x + 4 + k * 28, y + h * 0.72 + j * 15 + 11, 24, 2); }
        break;
      case 'mobile':
        fill(rect, '#eef0f1');
        for (let k = 0; k < 3; k++) {
          g.fillStyle = ['#1f3a68', '#7b241c', '#0e6251'][k];
          g.fillRect(x + 8 + k * 82, y + 8, 74, 96);
          g.fillStyle = '#111';
          g.fillRect(x + 28 + k * 82, y + 20, 34, 64);
          g.fillStyle = ['#5dade2', '#f5b7b1', '#76d7c4'][k];
          g.fillRect(x + 30 + k * 82, y + 24, 30, 54);
        }
        g.fillStyle = 'rgba(214,234,248,0.9)';
        g.fillRect(x, y + 120, w, h - 120);
        for (let k = 0; k < 12; k++) for (let j = 0; j < 3; j++) { g.fillStyle = '#1b1b1b'; g.fillRect(x + 6 + k * 21, y + 132 + j * 40, 14, 30); g.fillStyle = '#34495e'; g.fillRect(x + 7 + k * 21, y + 134 + j * 40, 12, 24); }
        break;
      case 'hardware':
        fill(rect, '#a79f8f');
        for (let k = 0; k < 20; k++) { g.fillStyle = r() < 0.5 ? '#d5d8dc' : '#717d7e'; g.fillRect(x + 2 + k * 13, y, 8, h * 0.5); g.fillStyle = 'rgba(255,255,255,0.3)'; g.fillRect(x + 3 + k * 13, y, 2, h * 0.5); }
        g.fillStyle = '#4a3828';
        g.fillRect(x, y + h * 0.52, w, 5);
        for (let k = 0; k < 9; k++) {
          const col = pick();
          g.fillStyle = col;
          g.fillRect(x + 4 + k * 28, y + h * 0.62, 24, 30);
          g.fillStyle = 'rgba(255,255,255,0.7)';
          g.fillRect(x + 8 + k * 28, y + h * 0.66, 16, 8);
          g.fillStyle = col;
          g.fillRect(x + 6 + k * 28, y + h * 0.82, 20, 34);
        }
        break;
      case 'sweets':
        shelves(4, '#efe3c8', (sx, sy, sh) => {
          for (let k = 0; k < 7; k++) {
            g.fillStyle = '#c0c4c8';
            g.fillRect(sx + 4 + k * 36, sy + sh * 0.6, 32, sh * 0.32);
            const col = ['#e67e22', '#f4d03f', '#fdfefe', '#d35400', '#784212', '#abebc6', '#f5cba7'][k];
            for (let d = 0; d < 6; d++) { g.fillStyle = col; g.beginPath(); g.arc(sx + 9 + k * 36 + (d % 3) * 10, sy + sh * 0.62 + Math.floor(d / 3) * 8, 5, 0, Math.PI * 2); g.fill(); }
          }
        });
        break;
      case 'medical':
        shelves(7, '#f4f6f6', (sx, sy, sh) => {
          let px = sx + 2;
          while (px < sx + w - 6) {
            const pw = 6 + r() * 8;
            g.fillStyle = r() < 0.65 ? '#fdfefe' : ['#aed6f1', '#a9dfbf', '#f9e79f', '#f5b7b1'][Math.floor(r() * 4)];
            g.fillRect(px, sy + sh * 0.25, pw, sh * 0.65);
            g.fillStyle = 'rgba(0,0,0,0.25)';
            g.fillRect(px + pw - 1, sy + sh * 0.25, 1, sh * 0.65);
            g.fillStyle = ['#c0392b', '#2471a3', '#1e8449'][Math.floor(r() * 3)];
            g.fillRect(px + 1, sy + sh * 0.45, pw - 2, 2);
            px += pw + 1;
          }
        });
        g.fillStyle = '#27ae60';
        g.fillRect(x + w / 2 - 22, y + 2, 44, 12);
        g.fillRect(x + w / 2 - 6, y - 14, 12, 44);
        break;
      case 'tyres':
        fill(rect, '#5f5a52');
        for (let k = 0; k < 5; k++) for (let j = 0; j < 5; j++) {
          const cx = x + 26 + k * 51, cy = y + 26 + j * 50;
          g.fillStyle = '#121212';
          g.beginPath(); g.arc(cx, cy, 24, 0, Math.PI * 2); g.fill();
          g.strokeStyle = '#2b2b2b'; g.lineWidth = 2;
          for (let t = 0; t < 12; t++) { g.beginPath(); g.moveTo(cx + Math.cos(t * 0.52) * 18, cy + Math.sin(t * 0.52) * 18); g.lineTo(cx + Math.cos(t * 0.52) * 24, cy + Math.sin(t * 0.52) * 24); g.stroke(); }
          g.fillStyle = '#3a3a3a';
          g.beginPath(); g.arc(cx, cy, 10, 0, Math.PI * 2); g.fill();
        }
        break;
      default: // electrical
        fill(rect, '#dfe3e4');
        for (let k = 0; k < 4; k++) {
          const cx = x + 32 + k * 64, cy = y + 46;
          g.strokeStyle = '#2c3e50'; g.lineWidth = 3;
          g.beginPath(); g.arc(cx, cy, 26, 0, Math.PI * 2); g.stroke();
          g.fillStyle = ['#f4f6f6', '#85929e', '#d4e6f1', '#fad7a0'][k];
          for (let bl = 0; bl < 3; bl++) { g.save(); g.translate(cx, cy); g.rotate(bl * 2.09 + k); g.beginPath(); g.ellipse(13, 0, 12, 5, 0, 0, Math.PI * 2); g.fill(); g.restore(); }
          g.fillStyle = '#2c3e50'; g.beginPath(); g.arc(cx, cy, 5, 0, Math.PI * 2); g.fill();
        }
        g.fillStyle = '#4a3828';
        g.fillRect(x, y + 100, w, 5);
        for (let k = 0; k < 8; k++) { g.strokeStyle = pick(); g.lineWidth = 6; g.beginPath(); g.arc(x + 16 + k * 31, y + 140, 12, 0, Math.PI * 2); g.stroke(); }
        for (let k = 0; k < 12; k++) { g.fillStyle = '#fdfefe'; g.beginPath(); g.arc(x + 12 + k * 21, y + 200, 8, 0, Math.PI * 2); g.fill(); g.fillStyle = '#b3b6b7'; g.fillRect(x + 9 + k * 21, y + 207, 6, 8); }
    }
    noise(rect, 500, 0.1);
    // Back of the shop is darker towards the floor and the corners.
    const gr = g.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(0, 'rgba(0,0,0,0.05)');
    gr.addColorStop(1, 'rgba(0,0,0,0.3)');
    g.fillStyle = gr;
    g.fillRect(x, y, w, h);
  });
  R.goods.forEach((rect, i) => goods(rect, i));
  R.counter.forEach((rect, i) => clip(rect, () => {
    const [x, y, w, h] = rect;
    fill(rect, i === 4 || i === 5 ? '#d6eaf8' : '#8e6e4e');
    if (i === 4 || i === 5) {
      // Glass counter with trays.
      for (let k = 0; k < 5; k++) { g.fillStyle = i === 4 ? ['#f39c12', '#f7dc6f', '#fdfefe', '#e59866', '#a04000'][k] : '#ffffff'; g.fillRect(x + 8 + k * 50, y + h * 0.3, 42, h * 0.35); }
      g.strokeStyle = 'rgba(255,255,255,0.8)';
      g.lineWidth = 6;
      g.strokeRect(x + 3, y + 3, w - 6, h - 6);
    } else {
      for (let k = 0; k < w; k += 32) { g.fillStyle = 'rgba(0,0,0,0.15)'; g.fillRect(x + k, y, 3, h); }
      g.fillStyle = 'rgba(255,255,255,0.15)';
      g.fillRect(x, y, w, 14);
    }
    noise(rect, 400, 0.15);
  }));

  // Painted signboards: name, Hindi line where the browser has a Devanagari font, and a tagline.
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  SHOP_SIGNS.forEach((s, i) => {
    const rect = R.signs[i];
    clip(rect, () => {
      const [x, y, w, h] = rect;
      fill(rect, s.bg);
      const gr = g.createLinearGradient(0, y, 0, y + h);
      gr.addColorStop(0, 'rgba(255,255,255,0.15)');
      gr.addColorStop(1, 'rgba(0,0,0,0.25)');
      g.fillStyle = gr;
      g.fillRect(x, y, w, h);
      g.strokeStyle = s.fg;
      g.lineWidth = 4;
      g.strokeRect(x + 6, y + 6, w - 12, h - 12);
      g.fillStyle = s.fg;
      if (deva && s.hi) {
        fitFont(g, s.hi, 40, w - 40);
        g.fillText(s.hi, x + w / 2, y + 34);
        fitFont(g, s.en, 30, w - 40);
        g.fillText(s.en, x + w / 2, y + 74);
        fitFont(g, s.sub, 18, w - 60, 'normal');
        g.fillText(s.sub, x + w / 2, y + 104);
      } else {
        fitFont(g, s.en, 46, w - 40);
        g.fillText(s.en, x + w / 2, y + 50);
        fitFont(g, s.sub, 24, w - 60, 'normal');
        g.fillText(s.sub, x + w / 2, y + 96);
      }
      // Sun-faded and dusty.
      noise(rect, 500, 0.18, false);
      noise(rect, 400, 0.12);
    });
  });

  // Exposed brick (the unplastered top floor nearly every second house has): red-orange bricks
  // in stretcher bond, uneven grey mortar, lime splashes and soot.
  clip(R.brick, () => {
    const [x, y, w, h] = R.brick;
    fill(R.brick, '#8f8a80');
    const bw = 58, bh = 21;
    for (let row = 0; row * bh < h + bh; row++) {
      const off = row % 2 ? bw / 2 : 0;
      for (let col = -1; col * bw < w + bw; col++) {
        const t = r();
        const rr = 150 + t * 45, gg = 70 + t * 30 + r() * 10, bb = 45 + t * 20;
        g.fillStyle = `rgb(${rr | 0},${gg | 0},${bb | 0})`;
        const bx = x + col * bw + off + 2 + r() * 1.5, by = y + row * bh + 2 + r() * 1.2;
        g.fillRect(bx, by, bw - 4 - r() * 2, bh - 4 - r() * 1.5);
        if (r() < 0.25) { g.fillStyle = `rgba(60,30,20,${0.1 + r() * 0.2})`; g.fillRect(bx, by, bw - 4, bh - 4); }
      }
    }
    noise(R.brick, 9000, 0.12);
    for (let i = 0; i < 30; i++) {
      g.fillStyle = `rgba(230,225,215,${0.05 + r() * 0.12})`;
      g.beginPath();
      g.ellipse(x + r() * w, y + r() * h, 6 + r() * 26, 3 + r() * 10, r() * 3, 0, Math.PI * 2);
      g.fill();
    }
  });
  // Painted wall adverts: flat paint on plaster, a border band, faded and flaking.
  WALL_ADS.forEach((ad, i) => {
    const rect = R.wallAds[i];
    clip(rect, () => {
      const [x, y, w, h] = rect;
      fill(rect, '#e9e4d8');
      g.fillStyle = ad.bg;
      g.fillRect(x + 10, y + 10, w - 20, h - 20);
      g.fillStyle = ad.band;
      g.fillRect(x + 10, y + h - 52, w - 20, 42);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = ad.fg;
      fitFont(g, ad.title, 74, w - 60);
      g.fillText(ad.title, x + w / 2, y + (deva && ad.hi ? 64 : 90));
      if (deva && ad.hi) {
        fitFont(g, ad.hi, 50, w - 80);
        g.fillText(ad.hi, x + w / 2, y + 140);
      }
      g.fillStyle = ad.band === ad.fg ? '#ffffff' : ad.bg === '#ffffff' ? '#1b1b1b' : '#ffffff';
      fitFont(g, ad.sub, 26, w - 60, 'normal');
      g.fillText(ad.sub, x + w / 2, y + h - 31);
      // Weathering: flaked paint, rain streaks, dust.
      noise(rect, 2500, 0.25, false);
      noise(rect, 1800, 0.2);
      for (let k = 0; k < 10; k++) {
        const sx = x + r() * w;
        const gr = g.createLinearGradient(0, y, 0, y + h);
        gr.addColorStop(0, 'rgba(80,70,55,0.25)');
        gr.addColorStop(1, 'rgba(80,70,55,0)');
        g.fillStyle = gr;
        g.fillRect(sx, y, 6 + r() * 20, h * (0.4 + r() * 0.6));
      }
    });
  });

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  cached = t;
  return t;
}

/** Hoarding adverts (fictional), 1024x1024 holding four 1024x256 boards. */
export const HOARDINGS = 4;
export function hoardingTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const g = c.getContext('2d')!;
  const ads: [string, string, string, string][] = [
    ['SHREE GANESH ESTATES', 'Plots near Alwar Bypass · Easy EMI', '#0b5345', '#f9e79f'],
    ['NAVYUG COACHING', 'IIT-JEE · NEET · Bank PO · Bhiwadi', '#1a5276', '#ffffff'],
    ['RAJWADA WEDDING POINT', 'Lawn · AC Hall · Catering', '#7b241c', '#f7dc6f'],
    ['AROGYA MULTISPECIALITY', '24x7 Emergency · ICU · Ambulance', '#ffffff', '#1f618d'],
  ];
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  ads.forEach(([t1, t2, bg, fg], i) => {
    const y = i * 256;
    g.fillStyle = bg;
    g.fillRect(0, y, 1024, 256);
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.beginPath();
    g.arc(880, y + 128, 150, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = fg;
    fitFont(g, t1, 92, 940);
    g.fillText(t1, 512, y + 100);
    fitFont(g, t2, 44, 900, 'normal');
    g.fillText(t2, 512, y + 186);
    g.strokeStyle = fg;
    g.lineWidth = 8;
    g.strokeRect(10, y + 10, 1004, 236);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
