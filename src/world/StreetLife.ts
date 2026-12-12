import { inAirfield } from './AirstripLayout';
import * as THREE from 'three';
import { pbr, pbrUniforms, pbrDecl, PBR_GLSL } from './pbr';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng } from '../core/math';
import type { Physics } from '../physics/Physics';
import {
  BUILDINGS, LOCATIONS, PLAY_HALF, ROAD_WAYS, addGeneratedBuilding, buildingsNear, districtAt, insideBuilding, isIndustrial, onRoad, terrainHeight,
} from './CityLayout';
import { ATLAS, ATLAS_H, HOARDINGS, R, SHOP_SIGNS, WALL_ADS, hoardingTexture, streetAtlas, uvRect, type Rect } from './streetAtlas';
import { addFootprint } from './footprints';

/**
 * Street life that the map data does not have: the rows of small shops that line almost every
 * road in Bhiwadi (open shutters, painted boards, goods stacked to the ceiling, tarp awnings,
 * flats above), with handcarts, parked two-wheelers, cows, hoardings and rooftop water tanks.
 *
 * Shops go only on free frontage (no mapped building, road, pond or story lot), more of them where
 * the satellite footprints are dense. Each shop is registered as a building so trees, lamps and
 * the minimap respect it, and it gets a collider. All shops share one atlas material and are
 * merged per 400 m cell so the camera only draws the cells it can see.
 */

export interface StreetSpot {
  x: number;
  z: number;
  /** Direction a person standing here faces. */
  heading: number;
  kind: 'shop' | 'vendor' | 'shopper';
}

export interface StreetLifeHandles {
  spots: StreetSpot[];
  shopCount: number;
  /** 0..1, how busy the street is around (x, z): shops per cell, normalised. */
  busyness: (x: number, z: number) => number;
}

type V3 = THREE.Vector3;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

class Geo {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  glow: number[] = [];
  idx: number[] = [];

  /** Quad p0..p3 counter-clockwise as seen from the side it faces. */
  quad(p0: V3, p1: V3, p2: V3, p3: V3, uv: [number, number, number, number], c: THREE.Color, glow = 0) {
    const n = new THREE.Vector3().subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p3, p0)).normalize();
    const b = this.pos.length / 3;
    const [u0, v0, u1, v1] = uv;
    const uvs = [u0, v0, u1, v0, u1, v1, u0, v1];
    [p0, p1, p2, p3].forEach((p, i) => {
      this.pos.push(p.x, p.y, p.z);
      this.nor.push(n.x, n.y, n.z);
      this.uv.push(uvs[i * 2], uvs[i * 2 + 1]);
      this.col.push(c.r, c.g, c.b);
      this.glow.push(glow);
    });
    this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aGlow', new THREE.Float32BufferAttribute(this.glow, 1));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/** A shop's local frame: `a` along the road, `o` away from it, `y` up from the ground. */
class Frame {
  constructor(readonly ox: number, readonly oz: number, readonly gy: number, readonly ux: number, readonly uz: number, readonly nx: number, readonly nz: number) {}
  p(a: number, o: number, y: number) {
    return v(this.ox + this.ux * a + this.nx * o, this.gy + y, this.oz + this.uz * a + this.nz * o);
  }
}

const PASTELS = [0xf2d7a6, 0xf5b7b1, 0xaed6f1, 0xa9dfbf, 0xf9e79f, 0xe8daef, 0xfadbd8, 0xd6eaf8, 0xf0e6d2, 0xffffff, 0xe59866, 0xd5f5e3, 0xfdebd0, 0xc39bd3];
const WHITE = new THREE.Color(1, 1, 1);
const CONCRETE = new THREE.Color(0xb8b2a6);

/** Vertical face looking toward `-n` (the road) or along any horizontal normal, viewed upright. */
function vface(g: Geo, f: Frame, side: 'front' | 'back' | 'left' | 'right', a0: number, a1: number, o0: number, o1: number, y0: number, y1: number, uv: [number, number, number, number], c: THREE.Color, glow = 0) {
  // Corners listed bottom-left, bottom-right, top-right, top-left as seen from outside that face.
  if (side === 'front') g.quad(f.p(a1, o0, y0), f.p(a0, o0, y0), f.p(a0, o0, y1), f.p(a1, o0, y1), uv, c, glow);
  else if (side === 'back') g.quad(f.p(a0, o1, y0), f.p(a1, o1, y0), f.p(a1, o1, y1), f.p(a0, o1, y1), uv, c, glow);
  else if (side === 'left') g.quad(f.p(a0, o0, y0), f.p(a0, o1, y0), f.p(a0, o1, y1), f.p(a0, o0, y1), uv, c, glow);
  else g.quad(f.p(a1, o1, y0), f.p(a1, o0, y0), f.p(a1, o0, y1), f.p(a1, o1, y1), uv, c, glow);
}

/** Horizontal face (up or down). */
function hface(g: Geo, f: Frame, up: boolean, a0: number, a1: number, o0: number, o1: number, y: number, uv: [number, number, number, number], c: THREE.Color, glow = 0) {
  const p0 = f.p(a0, o0, y), p1 = f.p(a1, o0, y), p2 = f.p(a1, o1, y), p3 = f.p(a0, o1, y);
  const n = new THREE.Vector3().subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p3, p0));
  if ((n.y > 0) === up) g.quad(p0, p1, p2, p3, uv, c, glow);
  else g.quad(p0, p3, p2, p1, uv, c, glow);
}

/** Sub-rectangle of the plaster region, so dirt at the bottom of the texture lands at the bottom of the wall. */
function plasterUV(a0: number, a1: number, y0: number, y1: number, W: number, H: number): [number, number, number, number] {
  const [x, y, w, h] = R.plaster;
  const sub: Rect = [x + (a0 / W) * w, y + (1 - y1 / H) * h, ((a1 - a0) / W) * w, ((y1 - y0) / H) * h];
  return uvRect(sub, 0.5);
}

/** A wall in exposed brick, tiled in ~2 m squares so the bricks keep their real size. */
function brickFace(g: Geo, f: Frame, side: 'front' | 'back' | 'left' | 'right', a0: number, a1: number, o0: number, o1: number, y0: number, y1: number, c: THREE.Color) {
  const [x, y, w, h] = R.brick;
  const along = side === 'front' || side === 'back';
  const s0 = along ? a0 : o0, s1 = along ? a1 : o1;
  const T = 2.0;
  for (let ys = y0; ys < y1 - 1e-3; ys += T) {
    const ye = Math.min(y1, ys + T);
    for (let ss = s0; ss < s1 - 1e-3; ss += T) {
      const se = Math.min(s1, ss + T);
      const sub: Rect = [x, y + (1 - (ye - ys) / T) * h, ((se - ss) / T) * w, ((ye - ys) / T) * h];
      const uv = uvRect(sub, 0.5);
      if (along) vface(g, f, side, ss, se, o0, o1, ys, ye, uv, c);
      else vface(g, f, side, a0, a1, ss, se, ys, ye, uv, c);
    }
  }
}

interface ShopSpec { f: Frame; a0: number; W: number; o0: number; D: number; storeys: number; open: boolean; awning: number; sign: number; color: THREE.Color; balcony: boolean; rnd: () => number; brickTop: boolean; adLeft: number; adRight: number }

/** Emit one shop unit into the geometry. Returns its total height. */
function emitShop(g: Geo, s: ShopSpec) {
  const { f, a0, W, o0, D, storeys, open, awning, sign, color, balcony, rnd, brickTop, adLeft, adRight } = s;
  const a1 = a0 + W, o1 = o0 + D;
  const H1 = 3.3;
  const H = H1 + (storeys - 1) * 3.1;
  // An unplastered brick top floor (built, never finished) has no parapet: the slab is bare.
  const brick = brickTop && storeys >= 2;
  const top = brick ? H : H + 0.6;
  const wallTop = brick ? H - 3.1 : top;
  const BRICK = new THREE.Color(1, 1, 1).multiplyScalar(0.9 + rnd() * 0.1);
  const kind = SHOP_SIGNS[sign].kind;
  // Plinth step in front (chabutra), and the roof.
  hface(g, f, true, a0, a1, o0 - 0.8, o0, 0.2, uvRect(R.floor), CONCRETE);
  vface(g, f, 'front', a0, a1, o0 - 0.8, o0, 0, 0.2, uvRect(R.floor), CONCRETE.clone().multiplyScalar(0.8));
  vface(g, f, 'left', a0, a1, o0 - 0.8, o0, 0, 0.2, uvRect(R.floor), CONCRETE.clone().multiplyScalar(0.8));
  vface(g, f, 'right', a0, a1, o0 - 0.8, o0, 0, 0.2, uvRect(R.floor), CONCRETE.clone().multiplyScalar(0.8));
  hface(g, f, true, a0, a1, o0, o1, H, uvRect(R.floor), CONCRETE.clone().multiplyScalar(0.7));
  // Side and back walls, full height, with the roof parapet.
  vface(g, f, 'left', a0, a1, o0, o1, 0, wallTop, plasterUV(0, 1, 0, wallTop, 1, top), color);
  vface(g, f, 'right', a0, a1, o0, o1, 0, wallTop, plasterUV(0, 1, 0, wallTop, 1, top), color);
  vface(g, f, 'back', a0, a1, o0, o1, 0, wallTop, plasterUV(0, W, 0, wallTop, W, top), color);
  if (brick) {
    for (const sd of ['left', 'right', 'back'] as const) brickFace(g, f, sd, a0, a1, o0, o1, wallTop, top, BRICK);
  } else vface(g, f, 'front', a0, a1, o0, o1, H, top, plasterUV(0, W, H, top, W, top), color);
  // Painted adverts on the side walls left bare at the ends of a row.
  for (const [ad, sd] of [[adLeft, 'left'], [adRight, 'right']] as const) {
    if (ad < 0) continue;
    const ay0 = Math.min(1.2, wallTop - 1.6), ay1 = Math.min(wallTop - 0.25, ay0 + (D - 1.2) / 3);
    if (ay1 - ay0 < 1) continue;
    const e = sd === 'left' ? -0.02 : 0.02;
    vface(g, f, sd, a0 + e, a1 + e, o0 + 0.6, o1 - 0.6, ay0, ay1, uvRect(R.wallAds[ad]), WHITE.clone().multiplyScalar(0.95));
  }
  // Ground floor front: pillars, lintel with the signboard, shop opening.
  const ox0 = a0 + 0.3, ox1 = a1 - 0.3, oy = 2.6;
  vface(g, f, 'front', a0, ox0, o0, o1, 0.2, H1, plasterUV(0, 0.3, 0.2, H1, W, H), color);
  vface(g, f, 'front', ox1, a1, o0, o1, 0.2, H1, plasterUV(W - 0.3, W, 0.2, H1, W, H), color);
  vface(g, f, 'front', ox0, ox1, o0, o1, oy, H1, plasterUV(0.3, W - 0.3, oy, H1, W, H), color);
  // Signboard proud of the lintel, lit at night.
  const so = o0 - 0.1;
  vface(g, f, 'front', a0 + 0.08, a1 - 0.08, so, o0, oy + 0.03, H1 - 0.04, uvRect(R.signs[sign]), WHITE, 0.45);
  hface(g, f, true, a0 + 0.08, a1 - 0.08, so, o0, H1 - 0.04, uvRect(R.floor), color);
  hface(g, f, false, a0 + 0.08, a1 - 0.08, so, o0, oy + 0.03, uvRect(R.floor), color);
  if (open) {
    const rd = Math.min(D - 0.6, 3.6);
    vface(g, f, 'front', ox0, ox1, o0 + rd, o1, 0.2, oy, uvRect(R.goods[kind]), WHITE, 0.55);
    // Inside walls face inward: the left wall of the recess is seen from its right side.
    vface(g, f, 'right', ox0 - (ox1 - ox0), ox0, o0, o0 + rd, 0.2, oy, uvRect(R.sideShelf), WHITE, 0.45);
    vface(g, f, 'left', ox1, ox1 + (ox1 - ox0), o0, o0 + rd, 0.2, oy, uvRect(R.sideShelf), WHITE, 0.45);
    hface(g, f, true, ox0, ox1, o0, o0 + rd, 0.2, uvRect(R.floor), WHITE, 0.15);
    hface(g, f, false, ox0, ox1, o0, o0 + rd, oy, uvRect(R.ceiling), WHITE, 1.0);
    // Counter across most of the front, and the rolled-up shutter in its box.
    const ca0 = ox0 + (ox1 - ox0) * (rnd() < 0.5 ? 0.0 : 0.35), ca1 = ca0 + (ox1 - ox0) * 0.65;
    const co0 = o0 + 0.7, co1 = o0 + 1.25;
    vface(g, f, 'front', ca0, ca1, co0, co1, 0.2, 1.15, uvRect(R.counter[kind]), WHITE, 0.25);
    hface(g, f, true, ca0, ca1, co0, co1, 1.15, uvRect(R.counter[kind]), WHITE.clone().multiplyScalar(0.8), 0.2);
    vface(g, f, 'left', ca0, ca1, co0, co1, 0.2, 1.15, uvRect(R.counter[kind]), WHITE.clone().multiplyScalar(0.7));
    vface(g, f, 'right', ca0, ca1, co0, co1, 0.2, 1.15, uvRect(R.counter[kind]), WHITE.clone().multiplyScalar(0.7));
    vface(g, f, 'front', ox0, ox1, o0 - 0.06, o0, oy - 0.28, oy, uvRect(R.shutter), WHITE.clone().multiplyScalar(0.85));
    hface(g, f, false, ox0, ox1, o0 - 0.06, o0, oy - 0.28, uvRect(R.shutter), WHITE.clone().multiplyScalar(0.6));
  } else {
    vface(g, f, 'front', ox0, ox1, o0 + 0.05, o1, 0.2, oy, uvRect(rnd() < 0.2 ? R.shutterAd : R.shutter), WHITE);
  }
  // Awning: tarp or tin, sloping down toward the road.
  if (awning > 0) {
    const uv = uvRect(awning === 1 ? R.tarpStripe : awning === 2 ? R.tarpBlue : R.tin);
    const p0 = f.p(a1, o0 - 1.3, oy - 0.38), p1 = f.p(a0, o0 - 1.3, oy - 0.38), p2 = f.p(a0, o0 - 0.1, oy - 0.02), p3 = f.p(a1, o0 - 0.1, oy - 0.02);
    g.quad(p0, p1, p2, p3, uv, WHITE);
    g.quad(p1, p0, p3, p2, uv, WHITE.clone().multiplyScalar(0.7));
  }
  // Upper floors: windows, and a balcony on the first floor of some.
  for (let k = 1; k < storeys; k++) {
    const y0 = H1 + (k - 1) * 3.1, y1 = y0 + 3.1;
    const bare = brick && k === storeys - 1;
    if (bare) brickFace(g, f, 'front', a0, a1, o0, o1, y0, y1, BRICK);
    else vface(g, f, 'front', a0, a1, o0, o1, y0, y1, plasterUV(0, W, y0, y1, W, H), color);
    const nW = W > 4.8 ? 2 : 1;
    for (let i = 0; i < nW; i++) {
      const cx = a0 + (W * (i + 0.5)) / nW, ww = 1.2;
      // Bare floors have empty openings (dark, no glass); finished ones windows, often lit.
      if (bare) vface(g, f, 'front', cx - ww / 2, cx + ww / 2, o0 - 0.02, o1, y0 + 0.9, y0 + 2.3, uvRect(R.window2), WHITE.clone().multiplyScalar(0.18));
      else vface(g, f, 'front', cx - ww / 2, cx + ww / 2, o0 - 0.03, o1, y0 + 0.9, y0 + 2.3, uvRect(rnd() < 0.5 ? R.window : R.window2), WHITE, rnd() < 0.55 ? 0.35 : 0);
    }
    if (k === 1 && balcony) {
      const bo = o0 - 0.9;
      hface(g, f, true, a0 + 0.1, a1 - 0.1, bo, o0, y0 + 0.12, uvRect(R.floor), CONCRETE);
      hface(g, f, false, a0 + 0.1, a1 - 0.1, bo, o0, y0 - 0.05, uvRect(R.floor), CONCRETE.clone().multiplyScalar(0.7));
      const pc = color.clone().multiplyScalar(0.92);
      vface(g, f, 'front', a0 + 0.1, a1 - 0.1, bo, o0, y0 - 0.05, y0 + 1.0, plasterUV(0, W, y0, y0 + 1, W, H), pc);
      vface(g, f, 'back', a0 + 0.1, a1 - 0.1, bo, bo + 0.08, y0 + 0.12, y0 + 1.0, plasterUV(0, W, y0, y0 + 1, W, H), pc.clone().multiplyScalar(0.85));
      vface(g, f, 'left', a0 + 0.1, a1 - 0.1, bo, o0, y0 - 0.05, y0 + 1.0, plasterUV(0, 1, 0, 1, 1, 1), pc);
      vface(g, f, 'right', a0 + 0.1, a1 - 0.1, bo, o0, y0 - 0.05, y0 + 1.0, plasterUV(0, 1, 0, 1, 1, 1), pc);
    }
  }
  return H;
}

// ---------------------------------------------------------------------------------------------
// Props: low-poly merged geometries with baked vertex colours (instance colour tints the "paint").
// ---------------------------------------------------------------------------------------------

function part(g: THREE.BufferGeometry, color: number, paint = false) {
  const n = g.getAttribute('position').count;
  const c = new THREE.Color(color);
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = paint ? 1 : c.r; arr[i * 3 + 1] = paint ? 1 : c.g; arr[i * 3 + 2] = paint ? 1 : c.b; }
  const out = g.index ? g.toNonIndexed() : g;
  out.deleteAttribute('uv');
  if (out.getAttribute('position').count !== n) {
    const m = out.getAttribute('position').count;
    const a2 = new Float32Array(m * 3);
    for (let i = 0; i < m; i++) { a2[i * 3] = paint ? 1 : c.r; a2[i * 3 + 1] = paint ? 1 : c.g; a2[i * 3 + 2] = paint ? 1 : c.b; }
    out.setAttribute('color', new THREE.BufferAttribute(a2, 3));
  } else out.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return out;
}

/** Parked scooter (Activa-style step-through), about 1.8 m long, facing +Z, origin on the ground. */
/**
 * `lite`: the same scooter with fewer sides (~320 triangles instead of ~1,700), for when it is
 * under ~50 pixels on screen and the extra facets can't show.
 */
function bikeGeometry(lite = false) {
  const n = (full: number, low: number) => (lite ? low : full);
  const parts: THREE.BufferGeometry[] = [];
  for (const z of [-0.6, 0.6]) {
    parts.push(part(new THREE.TorusGeometry(0.22, 0.07, n(8, 4), n(16, 10)).rotateY(Math.PI / 2).translate(0, 0.29, z), 0x141414));
    parts.push(part(new THREE.CylinderGeometry(0.15, 0.15, 0.08, n(12, 6)).rotateZ(Math.PI / 2).translate(0, 0.29, z), 0x8a8a8a));
  }
  // Rear body: a rounded shell over the engine, with the seat on top.
  parts.push(part(new THREE.CapsuleGeometry(0.2, 0.55, n(6, 2), n(12, 6)).rotateX(Math.PI / 2).scale(0.85, 0.95, 1).translate(0, 0.55, -0.35), 0, true));
  parts.push(part(new THREE.CapsuleGeometry(0.15, 0.5, n(4, 1), n(10, 6)).rotateX(Math.PI / 2).scale(1, 0.45, 1).translate(0, 0.78, -0.32), 0x1b1b1b));
  // Floorboard and the curved front apron with the leg shield.
  parts.push(part(new THREE.BoxGeometry(0.3, 0.06, 0.55).translate(0, 0.33, 0.12), 0x222222));
  parts.push(part(new THREE.CylinderGeometry(0.24, 0.2, 0.75, n(14, 6), 1, false, -Math.PI / 2, Math.PI).scale(1, 1, 0.45).rotateX(-0.22).translate(0, 0.68, 0.42), 0, true));
  // Handlebar housing with headlamp, mirrors, and the front fork.
  parts.push(part(new THREE.CapsuleGeometry(0.07, 0.42, n(4, 1), n(8, 4)).rotateZ(Math.PI / 2).translate(0, 1.05, 0.48), 0, true));
  parts.push(part(new THREE.SphereGeometry(0.06, n(10, 5), n(8, 3)).scale(1.2, 0.9, 0.6).translate(0, 1.05, 0.55), 0xf4f6f6));
  for (const sx of [-0.2, 0.2]) {
    parts.push(part(new THREE.CylinderGeometry(0.008, 0.008, 0.22, n(4, 3)).translate(sx, 1.17, 0.46), 0x222222));
    parts.push(part(new THREE.SphereGeometry(0.035, n(8, 4), n(6, 2)).scale(1.3, 1, 0.4).translate(sx, 1.29, 0.46), 0x222222));
  }
  parts.push(part(new THREE.CylinderGeometry(0.03, 0.03, 0.55, n(6, 3)).rotateX(-0.3).translate(0, 0.55, 0.57), 0x555555));
  parts.push(part(new THREE.BoxGeometry(0.2, 0.07, 0.05).translate(0, 0.62, -0.78), 0xc0392b)); // tail lamp
  parts.push(part(new THREE.CylinderGeometry(0.035, 0.045, 0.4, n(8, 4)).rotateX(Math.PI / 2).translate(0.15, 0.3, -0.45), 0x999999)); // silencer
  return mergeGeometries(parts)!;
}

/** Vegetable handcart (thela) with a heap of produce, facing +Z. */
function cartGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(part(new THREE.BoxGeometry(0.95, 0.12, 1.8).translate(0, 0.78, 0), 0x6e4b2a));
  parts.push(part(new THREE.BoxGeometry(1.0, 0.16, 0.06).translate(0, 0.9, 0.9), 0x5a3d22));
  parts.push(part(new THREE.BoxGeometry(1.0, 0.16, 0.06).translate(0, 0.9, -0.9), 0x5a3d22));
  for (const sx of [-0.52, 0.52]) parts.push(part(new THREE.TorusGeometry(0.33, 0.05, 6, 14).rotateY(Math.PI / 2).translate(sx, 0.36, 0.25), 0x2b2b2b));
  parts.push(part(new THREE.CylinderGeometry(0.03, 0.03, 1.2, 5).rotateZ(Math.PI / 2).translate(0, 0.36, 0.25), 0x444444));
  parts.push(part(new THREE.CylinderGeometry(0.03, 0.03, 0.75, 5).translate(0, 0.38, -0.8), 0x444444));
  // Produce: three mounds in the instance colour and two fixed colours.
  parts.push(part(new THREE.SphereGeometry(0.42, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.55, 1.1).translate(0, 0.84, -0.4), 0, true));
  parts.push(part(new THREE.SphereGeometry(0.36, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.1, 0.6, 1).translate(0, 0.84, 0.35), 0x2e8b3a));
  parts.push(part(new THREE.SphereGeometry(0.22, 7, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.5, 0.7, 0.8).translate(0.15, 0.84, 0.0), 0xe67e22));
  // Weighing scale on a pole and a sun umbrella.
  parts.push(part(new THREE.CylinderGeometry(0.025, 0.025, 1.7, 5).translate(0.4, 1.7, 0.85), 0x555555));
  parts.push(part(new THREE.ConeGeometry(1.0, 0.45, 8, 1, true).translate(0.4, 2.55, 0.85), 0, true));
  return mergeGeometries(parts)!;
}

/** Cow, standing, facing +Z (about 2 m long, 1.35 m at the hump). */
function cowGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(part(new THREE.CapsuleGeometry(0.36, 1.1, 4, 8).rotateX(Math.PI / 2).scale(0.95, 1.05, 1).translate(0, 1.0, 0), 0, true));
  parts.push(part(new THREE.SphereGeometry(0.22, 8, 6).scale(0.9, 1, 1.2).translate(0, 1.35, 0.42), 0, true)); // hump
  parts.push(part(new THREE.CapsuleGeometry(0.15, 0.32, 4, 8).rotateX(Math.PI / 2 - 0.5).translate(0, 1.18, 0.95), 0, true)); // neck/head
  parts.push(part(new THREE.SphereGeometry(0.12, 7, 5).scale(1, 0.9, 1.3).translate(0, 1.05, 1.17), 0x6b4e3d)); // muzzle
  for (const sx of [-1, 1]) {
    parts.push(part(new THREE.ConeGeometry(0.035, 0.25, 5).rotateZ(-sx * 0.6).translate(sx * 0.13, 1.47, 0.98), 0xd9cfb8)); // horns
    parts.push(part(new THREE.BoxGeometry(0.16, 0.05, 0.1).translate(sx * 0.17, 1.33, 0.96), 0, true)); // ears
    for (const z of [-0.5, 0.5]) parts.push(part(new THREE.CylinderGeometry(0.07, 0.055, 0.75, 6).translate(sx * 0.2, 0.38, z), 0, true));
    for (const z of [-0.5, 0.5]) parts.push(part(new THREE.CylinderGeometry(0.06, 0.06, 0.06, 6).translate(sx * 0.2, 0.03, z), 0x2b2520));
  }
  parts.push(part(new THREE.CylinderGeometry(0.02, 0.015, 0.7, 4).rotateX(0.25).translate(0, 0.75, -0.75), 0, true)); // tail
  return mergeGeometries(parts)!;
}

function tankGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(part(new THREE.CylinderGeometry(0.55, 0.6, 1.15, 12).translate(0, 0.78, 0), 0, true));
  parts.push(part(new THREE.CylinderGeometry(0.2, 0.2, 0.08, 10).translate(0, 1.39, 0), 0x333333));
  parts.push(part(new THREE.BoxGeometry(1.3, 0.2, 1.3).translate(0, 0.1, 0), 0x9c968a)); // brick stand
  return mergeGeometries(parts)!;
}

/** Roadside garbage heap: a dark mound of waste, plastic bags and paper in bright colours. */
function garbageGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  const rr = rng(11);
  const mound = new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  const pos = mound.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const k = 0.75 + rr() * 0.4;
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * (0.85 + rr() * 0.3), pos.getZ(i) * k);
  }
  mound.computeVertexNormals();
  parts.push(part(mound.scale(1.3, 0.45, 1.0), 0, true));
  const bits = [0xf4f4f0, 0x2e86c1, 0xc0392b, 0xf1c40f, 0x1b1b1b, 0x27ae60, 0xe8e2d0, 0xff69b4];
  for (let i = 0; i < 26; i++) {
    const a = rr() * Math.PI * 2, d = rr() * 1.25;
    const x = Math.cos(a) * d * 1.2, z = Math.sin(a) * d;
    const y = Math.max(0.03, 0.42 * Math.sqrt(Math.max(0, 1 - d * d / 1.6)));
    const g = rr() < 0.5 ? new THREE.SphereGeometry(0.06 + rr() * 0.08, 5, 4) : new THREE.BoxGeometry(0.12 + rr() * 0.15, 0.02, 0.1 + rr() * 0.12);
    parts.push(part(g.rotateY(rr() * 3).translate(x, y, z), bits[Math.floor(rr() * bits.length)]));
  }
  return mergeGeometries(parts)!;
}

/** A heap of building sand or gravel (paint tints it), dumped at the roadside for a house going up. */
function heapGeometry() {
  const g = new THREE.ConeGeometry(1.2, 0.95, 14, 3);
  const pos = g.getAttribute('position');
  const rr = rng(5);
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) < 0.47) pos.setXYZ(i, pos.getX(i) * (0.9 + rr() * 0.25), pos.getY(i), pos.getZ(i) * (0.9 + rr() * 0.25));
  }
  g.translate(0, 0.475, 0).scale(1.2, 1, 1);
  g.computeVertexNormals();
  return mergeGeometries([part(g, 0, true)])!;
}

/** A stack of red bricks with a few loose ones lying around. */
function brickStackGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(part(new THREE.BoxGeometry(1.6, 0.9, 0.8).translate(0, 0.45, 0), 0, true));
  parts.push(part(new THREE.BoxGeometry(1.0, 0.3, 0.8).translate(-0.3, 1.05, 0), 0, true));
  const rr = rng(9);
  for (let i = 0; i < 7; i++) parts.push(part(new THREE.BoxGeometry(0.23, 0.075, 0.11).rotateY(rr() * 3).translate(-1.2 + rr() * 2.4, 0.04, 0.6 + rr() * 0.5), 0, true));
  return mergeGeometries(parts)!;
}

/** A concrete column stub on a roof with four rusty rebars sticking up out of it. */
function stubGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(part(new THREE.BoxGeometry(0.28, 0.45, 0.28).translate(0, 0.225, 0), 0, true));
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    parts.push(part(new THREE.CylinderGeometry(0.011, 0.011, 1.0, 4).rotateX(sz * 0.06).rotateZ(-sx * 0.07).translate(sx * 0.09, 0.9, sz * 0.09), 0x5a3a28));
  }
  return mergeGeometries(parts)!;
}

const footBox = new THREE.Box3();
function instanced(scene: THREE.Scene, geo: THREE.BufferGeometry, mat: THREE.Material, items: { m: THREE.Matrix4; c: THREE.Color }[], shadow = true) {
  if (!items.length) return null;
  const mesh = new THREE.InstancedMesh(geo, mat, items.length);
  items.forEach((it, i) => { mesh.setMatrixAt(i, it.m); mesh.setColorAt(i, it.c); });
  // Remember where each one stands (most have no collider) so later builders keep clear.
  if (!geo.boundingBox) geo.computeBoundingBox();
  for (const it of items) {
    footBox.copy(geo.boundingBox!).applyMatrix4(it.m);
    if (footBox.min.y > 3) continue; // rooftop tanks
    addFootprint((footBox.min.x + footBox.max.x) / 2, (footBox.min.z + footBox.max.z) / 2, (footBox.max.x - footBox.min.x) / 2, (footBox.max.z - footBox.min.z) / 2);
  }
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  scene.add(mesh);
  return mesh;
}

// ---------------------------------------------------------------------------------------------
// Placement
// ---------------------------------------------------------------------------------------------

const CELL = 400;
const BUSY_CELL = 50;

export function buildStreetLife(scene: THREE.Scene, physics: Physics, uNight: { value: number }): StreetLifeHandles {
  const r = rng(80085);
  const cells = new Map<string, Geo>();
  const busy = new Map<string, number>();
  const spots: StreetSpot[] = [];
  const bikes: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  const carts: { m: THREE.Matrix4; c: THREE.Color; yaw: number }[] = [];
  const cows: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  const tanks: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  const stubs: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  const garbage: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  const heaps: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  const brickStacks: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  const hoardings: { m: THREE.Matrix4; ad: number }[] = [];
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const mat4 = (x: number, y: number, z: number, yaw: number, s = 1) => new THREE.Matrix4().compose(v(x, y, z), q.clone().setFromAxisAngle(up, yaw), v(s, s, s));
  const BIKE_COLS = [0x1b1b1b, 0xc0392b, 0x2c3e50, 0xecf0f1, 0x7f8c8d, 0x1f618d, 0x922b21, 0x0e6655];
  const COW_COLS = [0xf2efe6, 0xe8e2d0, 0xcfc6b4, 0x9a8a78, 0x5b4a3c, 0x2e2925, 0xd8d0c0];
  const PRODUCE = [0xc0392b, 0xf39c12, 0x27ae60, 0xf1c40f, 0x8e44ad, 0xd35400];
  const locs = Object.values(LOCATIONS);
  let shopCount = 0;

  const free = (x: number, z: number, roadMargin: number) =>
    !insideBuilding(x, z, 0.35) && !onRoad(x, z, roadMargin) && Math.abs(terrainHeight(x, z)) < 0.3 && Math.max(Math.abs(x), Math.abs(z)) < PLAY_HALF - 60 && !inAirfield(x, z, 6);
  const nearLocation = (x: number, z: number) => locs.some((l) => Math.hypot(l.x - x, l.z - z) < (l.clear ?? 0) + 12);

  for (const w of ROAD_WAYS) {
    if (w.cls > 5) continue;
    const footpath = w.cls <= 4;
    const o0 = w.width / 2 + (footpath ? 2.85 : 1.3);
    const kerbOut = w.width / 2 + (footpath ? 0.6 : 0.45);
    for (let i = 0; i < w.pts.length - 1; i++) {
      const A = w.pts[i], B = w.pts[i + 1];
      const dx = B.x - A.x, dz = B.z - A.z, len = Math.hypot(dx, dz);
      if (len < 14) continue;
      const ux = dx / len, uz = dz / len;
      const mx = (A.x + B.x) / 2, mz = (A.z + B.z) / 2;
      // How built-up the area is: mapped footprints nearby, the town centre, the road's rank.
      const dist = districtAt(mx, mz);
      let density = Math.min(1, buildingsNear(mx, mz, 60).length / 30);
      if (dist === 'central') density = Math.min(1, density * 1.3 + 0.15);
      if (w.cls <= 3) density = Math.min(1, density * 1.15 + 0.1);
      else if (w.cls === 5) density *= dist === 'central' ? 0.5 : 0.2;
      if (isIndustrial(mx, mz)) density *= 0.3;
      if (dist === 'outskirts') density *= 0.1;
      // Markets cluster: thin stretches get nothing, busy ones get long unbroken rows.
      density = Math.max(0, (density - 0.3) / 0.7);
      for (const side of [-1, 1]) {
        const nx = -uz * side, nz = ux * side;
        // Right-handed shop frame: from the road, a shop's +a runs to the viewer's left, so the
        // frame starts at A on one side of the road and at B on the other.
        const fx = side > 0 ? A.x : B.x, fz = side > 0 ? A.z : B.z, fux = ux * side, fuz = uz * side;
        let a = 4 + r() * 4;
        let run = 0;
        let first = false;
        while (a < len - 8) {
          if (run <= 0) {
            first = true;
            if (r() < density * 0.85) run = 3 + Math.floor(r() * 10 * density + 2);
            else { a += 10 + r() * 25; continue; }
          }
          const W = 3.6 + r() * 2.4;
          if (a + W > len - 4) break;
          let D = 7 + r() * 3;
          const f = new Frame(fx, fz, 0, fux, fuz, nx, nz);
          const ok = (DD: number) => {
            const corners: [number, number, number][] = [[a, o0 - 0.8, 2.2], [a + W, o0 - 0.8, 2.2], [a + W / 2, o0 + DD / 2, 0.8], [a, o0 + DD, 0.8], [a + W, o0 + DD, 0.8], [a + W / 2, o0 + 0.2, 1.6]];
            return corners.every(([ca, co, m]) => { const p = f.p(ca, co, 0); return free(p.x, p.z, Math.min(m, co - w.width / 2 - 0.3)); });
          };
          if (!ok(D)) { D = 6; if (!ok(D)) { run = 0; a += 3; continue; } }
          const c = f.p(a + W / 2, o0 + D / 2, 0);
          if (nearLocation(c.x, c.z)) { run = 0; a += 8; continue; }
          const gy = terrainHeight(c.x, c.z);
          const fr = new Frame(fx, fz, gy, fux, fuz, nx, nz);
          const storeys = r() < 0.35 + density * 0.2 ? 1 : r() < 0.75 ? 2 : 3;
          const open = r() < 0.78;
          const sign = Math.floor(r() * SHOP_SIGNS.length);
          const key = `${Math.floor(c.x / CELL)},${Math.floor(c.z / CELL)}`;
          let geo = cells.get(key);
          if (!geo) cells.set(key, (geo = new Geo()));
          const color = new THREE.Color(PASTELS[Math.floor(r() * PASTELS.length)]).multiplyScalar(0.92 + r() * 0.08);
          const brickTop = r() < 0.3;
          const adLeft = first && r() < 0.4 ? Math.floor(r() * WALL_ADS.length) : -1;
          const adRight = run === 1 && r() < 0.4 ? Math.floor(r() * WALL_ADS.length) : -1;
          first = false;
          const H = emitShop(geo, { f: fr, a0: a, W, o0, D, storeys, open, awning: r() < 0.55 ? 1 + Math.floor(r() * 3) : 0, sign, color, balcony: r() < 0.5, rnd: r, brickTop, adLeft, adRight });
          // Columns left standing on the roof with their steel sticking out, ready for the next
          // floor: on bare-brick buildings and plenty of finished ones.
          if ((brickTop && storeys >= 2) || r() < 0.22) {
            for (const [ca, co] of [[0.2, 0.3], [W - 0.2, 0.3], [0.2, D - 0.3], [W - 0.2, D - 0.3]]) {
              const sp = fr.p(a + ca, o0 + co, 0);
              stubs.push({ m: mat4(sp.x, gy + H, sp.z, Math.atan2(ux, uz) + (r() - 0.5) * 0.2, 0.9 + r() * 0.25), c: new THREE.Color(0xa49e92).multiplyScalar(0.85 + r() * 0.2) });
            }
          }
          shopCount++;
          // Register as a building (for placement, collisions queries and the minimap) and collide.
          const angle = Math.atan2(uz, ux);
          const pts = [fr.p(a, o0, 0), fr.p(a + W, o0, 0), fr.p(a + W, o0 + D, 0), fr.p(a, o0 + D, 0)].map((p) => ({ x: p.x, z: p.z }));
          addGeneratedBuilding({ kind: 'shops', height: H, levels: storeys, osm: false, obb: { x: c.x, z: c.z, w: W, d: D, angle }, pts, generated: true });
          const cc = fr.p(a + W / 2, o0 + (open ? 1.3 : 0) + (D - (open ? 1.3 : 0)) / 2, 0);
          physics.addStaticBox(cc.x, gy + H / 2, cc.z, W / 2, H / 2, (D - (open ? 1.3 : 0)) / 2, Math.atan2(-uz, ux));
          const bk = `${Math.floor(c.x / BUSY_CELL)},${Math.floor(c.z / BUSY_CELL)}`;
          busy.set(bk, (busy.get(bk) ?? 0) + 1);
          // Somebody minding the shop and shoppers at the counter.
          const faceRoad = Math.atan2(-nx, -nz);
          if (open) {
            const sp = fr.p(a + W * (0.3 + r() * 0.4), o0 - 0.45, 0);
            spots.push({ x: sp.x, z: sp.z, heading: faceRoad + Math.PI, kind: 'shopper' });
            const sk = fr.p(a + W / 2, o0 + 1.6, 0);
            spots.push({ x: sk.x, z: sk.z, heading: faceRoad, kind: 'shop' });
          }
          // Water tank on the roof.
          if (r() < 0.45) {
            const tp = fr.p(a + W * (0.25 + r() * 0.5), o0 + D * (0.5 + r() * 0.3), 0);
            tanks.push({ m: mat4(tp.x, gy + H, tp.z, r() * 6), c: new THREE.Color(r() < 0.75 ? 0x1c1c1c : 0xd8cfa8) });
          }
          // Two-wheelers parked at the kerb in front.
          if (r() < 0.55) {
            const n = 1 + Math.floor(r() * 3);
            for (let k = 0; k < n; k++) {
              const bp = fr.p(a + 0.6 + k * 1.0 + r() * 0.3, kerbOut, 0);
              bikes.push({ m: mat4(bp.x, gy + 0.02, bp.z, Math.atan2(nx, nz) + (r() - 0.5) * 0.5 + Math.PI * Math.round(r())), c: new THREE.Color(BIKE_COLS[Math.floor(r() * BIKE_COLS.length)]) });
            }
          } else if (density > 0.4 && r() < 0.18) {
            // A vegetable or fruit cart at the kerb, with its seller.
            const cp = fr.p(a + W / 2, kerbOut + 0.15, 0);
            const yaw = Math.atan2(ux, uz);
            carts.push({ m: mat4(cp.x, gy, cp.z, yaw), c: new THREE.Color(PRODUCE[Math.floor(r() * PRODUCE.length)]), yaw });
            const vp = fr.p(a + W / 2 + 1.2, kerbOut + 0.9, 0);
            spots.push({ x: vp.x, z: vp.z, heading: faceRoad, kind: 'vendor' });
            spots.push({ x: cp.x - nx * 0.9, z: cp.z - nz * 0.9, heading: Math.atan2(nx, nz), kind: 'shopper' });
          }
          a += W;
          run--;
          if (run <= 0) {
            // Gaps between rows: a cow, a hoarding on the big roads, or just open plot.
            const gp = fr.p(a + 3, o0 + 1.5, 0);
            if (r() < 0.22 && free(gp.x, gp.z, 1.5) && !nearLocation(gp.x, gp.z)) {
              cows.push({ m: mat4(gp.x, terrainHeight(gp.x, gp.z), gp.z, r() * Math.PI * 2, 0.9 + r() * 0.2), c: new THREE.Color(COW_COLS[Math.floor(r() * COW_COLS.length)]) });
              physics.addStaticBox(gp.x, terrainHeight(gp.x, gp.z) + 0.7, gp.z, 0.45, 0.7, 0.45);
            } else if (r() < 0.3 && free(gp.x, gp.z, 1.2) && !nearLocation(gp.x, gp.z)) {
              // Garbage dumped in the gap between rows (markets make a lot of it).
              garbage.push({ m: mat4(gp.x, terrainHeight(gp.x, gp.z) - 0.05, gp.z, r() * 6, 0.8 + r() * 0.6), c: new THREE.Color(0x4a3f33).multiplyScalar(0.8 + r() * 0.4) });
            } else if (r() < 0.25 && free(gp.x, gp.z, 1.2) && !nearLocation(gp.x, gp.z)) {
              // Building material at the roadside: sand, gravel or a brick stack.
              const y = terrainHeight(gp.x, gp.z);
              if (r() < 0.6) {
                heaps.push({ m: mat4(gp.x, y - 0.05, gp.z, r() * 6, 0.8 + r() * 0.5), c: new THREE.Color(r() < 0.6 ? 0xc9a877 : 0x8d8a85) });
                physics.addStaticBox(gp.x, y + 0.3, gp.z, 0.9, 0.3, 0.9);
              } else {
                brickStacks.push({ m: mat4(gp.x, y, gp.z, faceRoad + (r() - 0.5) * 0.4), c: new THREE.Color(0xb5603c).multiplyScalar(0.85 + r() * 0.2) });
                physics.addStaticBox(gp.x, y + 0.6, gp.z, 0.8, 0.6, 0.4, faceRoad);
              }
            } else if (w.cls <= 3 && r() < 0.25) {
              const hp = fr.p(a + 4, o0 + 1.0, 0);
              // Both posts clear of every road too (the board is 5 m wide: at a junction one leg
              // stood in the side street).
              const l0 = fr.p(a + 1.6, o0 + 1.0, 0), l1 = fr.p(a + 6.4, o0 + 1.0, 0);
              if (free(hp.x, hp.z, 1.5) && free(l0.x, l0.z, 0.6) && free(l1.x, l1.z, 0.6) && !nearLocation(hp.x, hp.z)) {
                hoardings.push({ m: mat4(hp.x, terrainHeight(hp.x, hp.z), hp.z, faceRoad), ad: Math.floor(r() * HOARDINGS) });
                for (const sa of [-2.4, 2.4]) {
                  const pp = fr.p(a + 4 + sa, o0 + 1.0, 0);
                  physics.addStaticBox(pp.x, terrainHeight(pp.x, pp.z) + 2.5, pp.z, 0.12, 2.5, 0.12);
                }
              }
            }
            a += 4 + r() * 10;
          }
        }
      }
    }
  }

  // RIICO: factory compound walls along the industrial roads, whitewashed with a painted band
  // at the foot, broken by steel gates, with adverts painted on the long stretches.
  const WALL_WASH = [0xece4d0, 0xf0e2b6, 0xe8d9c4, 0xdedad0];
  const WALL_BAND = [0x7b241c, 0x34495e, 0x6e2c00, 0x1e8449];
  for (const w of ROAD_WAYS) {
    if (w.cls > 5 || w.cls < 1) continue;
    const off = w.width / 2 + (w.cls <= 4 ? 3.2 : 1.6);
    for (let i = 0; i < w.pts.length - 1; i++) {
      const A = w.pts[i], B = w.pts[i + 1];
      const dx = B.x - A.x, dz = B.z - A.z, len = Math.hypot(dx, dz);
      if (len < 20 || !isIndustrial((A.x + B.x) / 2, (A.z + B.z) / 2)) continue;
      const ux = dx / len, uz = dz / len;
      for (const side of [-1, 1]) {
        const nx = -uz * side, nz = ux * side;
        const fx = side > 0 ? A.x : B.x, fz = side > 0 ? A.z : B.z;
        const fr0 = new Frame(fx, fz, 0, ux * side, uz * side, nx, nz);
        const wash = new THREE.Color(WALL_WASH[Math.floor(r() * WALL_WASH.length)]);
        const band = new THREE.Color(WALL_BAND[Math.floor(r() * WALL_BAND.length)]);
        // Walk in 3 m steps, collecting runs where the wall line is clear.
        const STEP = 3;
        let start = -1;
        const flush = (a0: number, a1: number) => {
          if (a1 - a0 < 8) return;
          const mid = fr0.p((a0 + a1) / 2, off, 0);
          const gy = terrainHeight(mid.x, mid.z);
          const fr = new Frame(fx, fz, gy, ux * side, uz * side, nx, nz);
          const key = `${Math.floor(mid.x / CELL)},${Math.floor(mid.z / CELL)}`;
          let geo = cells.get(key);
          if (!geo) cells.set(key, (geo = new Geo()));
          // Gate somewhere along longer runs.
          const gate = a1 - a0 > 24 ? a0 + 6 + r() * (a1 - a0 - 14) : -1;
          const pieces: [number, number][] = gate > 0 ? [[a0, gate], [gate + 5, a1]] : [[a0, a1]];
          const Hh = 2.3, T = 0.23;
          for (const [p0, p1] of pieces) {
            if (p1 - p0 < 1) continue;
            const L = p1 - p0;
            vface(geo, fr, 'front', p0, p1, off, off + T, 0.45, Hh, plasterUV(0, Math.min(L, 6), 0.45, Hh, 6, Hh), wash);
            vface(geo, fr, 'front', p0, p1, off, off + T, 0, 0.45, plasterUV(0, Math.min(L, 6), 0, 0.45, 6, Hh), band);
            vface(geo, fr, 'back', p0, p1, off, off + T, 0, Hh, plasterUV(0, Math.min(L, 6), 0, Hh, 6, Hh), wash.clone().multiplyScalar(0.92));
            hface(geo, fr, true, p0, p1, off, off + T, Hh, uvRect(R.floor), CONCRETE);
            vface(geo, fr, 'left', p0, p1, off, off + T, 0, Hh, uvRect(R.floor), wash);
            vface(geo, fr, 'right', p0, p1, off, off + T, 0, Hh, uvRect(R.floor), wash);
            // Pillars every 3 m, slightly proud.
            for (let pa = p0; pa <= p1 - 0.3; pa += 3) vface(geo, fr, 'front', pa, pa + 0.3, off - 0.05, off, 0, Hh + 0.08, plasterUV(0, 0.3, 0, Hh, 6, Hh), wash.clone().multiplyScalar(0.97));
            // A painted advert on long stretches.
            if (L > 9 && r() < 0.4) {
              const aa = p0 + 1 + r() * (L - 8.5);
              vface(geo, fr, 'front', aa, aa + 6.9, off - 0.015, off, 0.5, 2.2, uvRect(R.wallAds[Math.floor(r() * WALL_ADS.length)]), WHITE.clone().multiplyScalar(0.95));
            }
            const cc = fr.p((p0 + p1) / 2, off + T / 2, 0);
            physics.addStaticBox(cc.x, gy + Hh / 2, cc.z, L / 2, Hh / 2, T / 2, Math.atan2(-uz * side, ux * side));
          }
          if (gate > 0) {
            // Steel gate (dark grey sheet, shut) between two gate pillars.
            const steel = new THREE.Color(0x3d4347);
            vface(geo, fr, 'front', gate, gate + 5, off + 0.05, off + 0.1, 0.05, 2.1, uvRect(R.shutter), steel);
            vface(geo, fr, 'back', gate, gate + 5, off + 0.05, off + 0.1, 0.05, 2.1, uvRect(R.shutter), steel);
            for (const ga of [gate - 0.25, gate + 5]) {
              vface(geo, fr, 'front', ga, ga + 0.25, off - 0.08, off + 0.3, 0, 2.7, uvRect(R.floor), wash);
              vface(geo, fr, 'left', ga, ga + 0.25, off - 0.08, off + 0.3, 0, 2.7, uvRect(R.floor), wash.clone().multiplyScalar(0.9));
              vface(geo, fr, 'right', ga, ga + 0.25, off - 0.08, off + 0.3, 0, 2.7, uvRect(R.floor), wash.clone().multiplyScalar(0.9));
              hface(geo, fr, true, ga, ga + 0.25, off - 0.08, off + 0.3, 2.7, uvRect(R.floor), CONCRETE);
            }
            const gc = fr.p(gate + 2.5, off + 0.075, 0);
            physics.addStaticBox(gc.x, gy + 1.05, gc.z, 2.5, 1.05, 0.05, Math.atan2(-uz * side, ux * side));
          }
        };
        for (let a = 4; a < len - 4; a += STEP) {
          const p0 = fr0.p(a, off, 0), p1 = fr0.p(a + STEP, off, 0), pi = fr0.p(a + STEP / 2, off + 1.5, 0);
          const pm = fr0.p(a + STEP / 2, off, 0);
          const ok = free(p0.x, p0.z, 0.6) && free(p1.x, p1.z, 0.6) && free(pm.x, pm.z, 0.6) && !insideBuilding(pi.x, pi.z, 0.2) && !nearLocation(p0.x, p0.z) && isIndustrial(p0.x, p0.z);
          if (ok && start < 0) start = a;
          if (!ok && start >= 0) { flush(start, a); start = -1; }
        }
        if (start >= 0) flush(start, len - 4);
      }
    }
  }

  // Rooftop water tanks on mapped houses and blocks too: the black tank is the Bhiwadi skyline.
  for (const b of BUILDINGS) {
    if (b.generated || b.cleared || (b.kind !== 'house' && b.kind !== 'block') || b.height > 30 || r() > 0.35) continue;
    const gy = terrainHeight(b.obb.x, b.obb.z);
    const ca = Math.cos(b.obb.angle), sa = Math.sin(b.obb.angle);
    const du = (r() - 0.5) * b.obb.w * 0.5, dv = (r() - 0.5) * b.obb.d * 0.5;
    tanks.push({ m: mat4(b.obb.x + ca * du - sa * dv, gy + b.height, b.obb.z + sa * du + ca * dv, r() * 6, 0.9 + r() * 0.3), c: new THREE.Color(r() < 0.8 ? 0x1c1c1c : 0xd8cfa8) });
    if (b.height < 14 && r() < 0.45) {
      for (const [su, sv] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const lu = su * (b.obb.w / 2 - 0.25), lv = sv * (b.obb.d / 2 - 0.25);
        stubs.push({ m: mat4(b.obb.x + ca * lu - sa * lv, gy + b.height, b.obb.z + sa * lu + ca * lv, b.obb.angle, 0.9 + r() * 0.25), c: new THREE.Color(0xa49e92).multiplyScalar(0.85 + r() * 0.2) });
      }
    }
  }

  // Shop geometry, one mesh per 400 m cell, with night glow from shop lights and lit signs.
  const mat = new THREE.MeshStandardMaterial({ map: streetAtlas(), vertexColors: true, roughness: 0.86, side: THREE.FrontSide });
  const usePbr = !!pbr.plaster;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = uNight;
    if (usePbr) {
      pbrUniforms(shader, 'uPl', pbr.plaster);
      pbrUniforms(shader, 'uBr', pbr.brick);
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aGlow;\nvarying float vGlow;\nvarying vec3 vSW;\nvarying vec3 vSN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;\nvSW = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvSN = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uNight;
        varying float vGlow;
        varying vec3 vSW;
        varying vec3 vSN;
        #define SHOP_PBR ${usePbr ? 1 : 0}
        #if SHOP_PBR
        ${usePbr ? pbrDecl('uPl') + '\n' + pbrDecl('uBr') + '\n' + PBR_GLSL : ''}
        PbrS pbrS = PbrS(vec3(1.0), vec3(0.0, 0.0, 1.0), vec3(1.0, 0.9, 0.0));
        vec2 pbrUv = vec2(0.0);
        float pbrK = 0.0;
        #endif`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        #if SHOP_PBR
        {
          // Plaster and brick parts of the atlas get photoscanned surfaces, mapped along the wall
          // itself in metres (so angled walls are not stretched); roofs and ledges use plan x/z.
          float isPlaster = step(vMapUv.x, ${(R.plaster[2] / ATLAS).toFixed(4)}) * step(${(1 - (R.plaster[1] + R.plaster[3]) / ATLAS_H).toFixed(4)}, vMapUv.y);
          float isBrick = step(vMapUv.x, ${(R.brick[2] / ATLAS).toFixed(4)}) * step(vMapUv.y, ${(1 - R.brick[1] / ATLAS_H).toFixed(4)});
          vec3 n = normalize(vSN);
          vec3 t = normalize(vec3(-n.z, 0.0, n.x) + vec3(1e-4, 0.0, 0.0));
          vec2 wuv = abs(n.y) > 0.7 ? vSW.xz : vec2(dot(vSW, t), vSW.y);
          if (isBrick > 0.5) {
            pbrUv = wuv / 1.6;
            pbrS = pbrFetch(uBrD, uBrN, uBrA, pbrUv);
            diffuseColor.rgb = pbrS.alb * mix(vec3(1.0), vColor.rgb, 0.35) * 1.1;
            pbrK = 1.0;
          } else if (isPlaster > 0.5) {
            pbrUv = wuv / 2.6;
            pbrS = pbrFetch(uPlD, uPlN, uPlA, pbrUv);
            diffuseColor.rgb *= mix(vec3(1.0), pbrS.alb / uPlM, 0.9);
            pbrK = 1.0;
          }
        }
        #endif`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        #if SHOP_PBR
        roughnessFactor = mix(roughnessFactor, pbrS.arm.g, 0.85 * pbrK);
        #endif`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        #if SHOP_PBR
        if (pbrK > 0.5) {
          vec3 pn = pbrS.nrm;
          pn.xy *= 1.3 * pbrFade(pbrUv, 2048.0);
          normal = normalize(pbrTBN(normal, -vViewPosition, pbrUv) * pn);
        }
        #endif`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        #if SHOP_PBR
        { float ao = mix(1.0, pbrS.arm.r, 0.85 * pbrK); reflectedLight.indirectDiffuse *= ao; reflectedLight.directDiffuse *= mix(1.0, ao, 0.4); }
        #endif`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vGlow * (0.06 + uNight * 0.85);');
  };
  mat.customProgramCacheKey = () => `street-shops-${usePbr ? 'pbr' : 'flat'}`;
  for (const geo of cells.values()) {
    const mesh = new THREE.Mesh(geo.build(), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    scene.add(mesh);
  }

  const propMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.15 });
  const matteMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  const bikeMesh = instanced(scene, bikeGeometry(), propMat, bikes);
  // Far away the cells switch to the lighter scooter (see chunkInstances).
  if (bikeMesh) bikeMesh.userData.lite = bikeGeometry(true);
  instanced(scene, cartGeometry(), matteMat, carts);
  instanced(scene, cowGeometry(), matteMat, cows);
  instanced(scene, tankGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }), tanks);
  instanced(scene, stubGeometry(), matteMat, stubs);
  instanced(scene, garbageGeometry(), matteMat, garbage);
  instanced(scene, heapGeometry(), matteMat, heaps);
  instanced(scene, brickStackGeometry(), matteMat, brickStacks);
  for (const c of carts) {
    const p = new THREE.Vector3().setFromMatrixPosition(c.m);
    physics.addStaticBox(p.x, p.y + 0.5, p.z, 0.5, 0.5, 0.95, c.yaw);
  }

  // Hoardings: a board on two steel posts, one instanced mesh per advert.
  if (hoardings.length) {
    const tex = hoardingTexture();
    const posts = mergeGeometries([
      part(new THREE.BoxGeometry(0.18, 5.2, 0.18).translate(-2.4, 2.6, 0.1), 0x6b6f73),
      part(new THREE.BoxGeometry(0.18, 5.2, 0.18).translate(2.4, 2.6, 0.1), 0x6b6f73),
      part(new THREE.BoxGeometry(6.4, 1.7, 0.12).translate(0, 4.15, 0.12), 0x4a4d50),
    ])!;
    instanced(scene, posts, matteMat, hoardings.map((h) => ({ m: h.m, c: new THREE.Color(1, 1, 1) })));
    for (let ad = 0; ad < HOARDINGS; ad++) {
      const items = hoardings.filter((h) => h.ad === ad);
      if (!items.length) continue;
      const g = new THREE.PlaneGeometry(6.2, 1.55).translate(0, 4.15, 0);
      // The texture holds four boards stacked vertically.
      const uv = g.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - (ad + 1 - uv.getY(i)) / HOARDINGS);
      const m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.15 });
      // Boards face the road: the plane's +Z normal points along the hoarding's yaw.
      instanced(scene, g, m, items.map((h) => ({ m: h.m, c: new THREE.Color(1, 1, 1) })), false);
    }
  }

  const maxBusy = Math.max(1, ...busy.values());
  return {
    spots,
    shopCount,
    busyness: (x, z) => Math.min(1, (busy.get(`${Math.floor(x / BUSY_CELL)},${Math.floor(z / BUSY_CELL)}`) ?? 0) / Math.min(maxBusy, 10)),
  };
}
