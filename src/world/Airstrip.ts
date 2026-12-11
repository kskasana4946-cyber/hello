import * as THREE from 'three';
import { mergeByMaterial } from '../render/meshUtils';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng } from '../core/math';
import type { Physics } from '../physics/Physics';
import {
  CLUBHOUSE, HANGAR, PLANE_STANDS, RUNWAY_HEADING, RUNWAY_LENGTH, RUNWAY_WIDTH, RUNWAY_X, RUNWAY_Z, STRIP, stripPoint,
  type StripRect,
} from './AirstripLayout';
import { makeSignTexture } from './textures';

/**
 * Bhiwadi Flying Club: a 1 km asphalt strip with a parallel taxi lead-off, a concrete apron, an
 * arched hangar, the clubhouse with its little glass tower, a fuel tank, windsock, edge and
 * threshold lights and PAPI glide-slope lights that really change colour with the approach angle.
 *
 * Everything is built in the runway's own frame (x = across, towards town; z = along, towards the
 * east end) inside one group that is placed and turned onto the map.
 */

export interface AirstripMaterials {
  asphalt: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  grass: THREE.Material;
}

export interface AirstripHandles {
  /** Lights by night, PAPI colours for the viewer's glide angle, the windsock in the gusts. */
  update(dt: number, night: number, rain: number, viewer: THREE.Vector3, time: number): void;
}

const HALF = RUNWAY_LENGTH / 2;
const HW = RUNWAY_WIDTH / 2;

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d')! };
}
function tex(c: HTMLCanvasElement, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** Worn road paint: mostly solid, scuffed through to the asphalt here and there. */
function paintTexture() {
  const { c, g } = canvas(256, 256);
  const r = rng(91);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 9000; i++) {
    const v = 150 + Math.floor(r() * 90);
    g.fillStyle = `rgba(${v},${v},${v},${0.25 + r() * 0.5})`;
    g.fillRect(r() * 256, r() * 256, 1 + r() * 3, 1 + r() * 3);
  }
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(70,70,72,${0.3 + r() * 0.4})`;
    g.beginPath();
    g.ellipse(r() * 256, r() * 256, 2 + r() * 9, 1 + r() * 4, r() * 3, 0, Math.PI * 2);
    g.fill();
  }
  return tex(c);
}

/** Rubber laid down where wheels touch: dark streaks, heaviest on the main-gear tracks. */
function tyreMarkTexture() {
  const { c, g } = canvas(256, 1024);
  const r = rng(17);
  g.clearRect(0, 0, 256, 1024);
  for (let i = 0; i < 260; i++) {
    // Two bands either side of the centreline, plus strays.
    const band = r() < 0.85 ? (r() < 0.5 ? 0.36 : 0.64) : r();
    const x = (band + (r() - 0.5) * 0.12) * 256;
    const y0 = r() * 1024, len = 40 + r() * 380;
    const grad = g.createLinearGradient(0, y0, 0, y0 + len);
    const a = 0.12 + r() * 0.35;
    grad.addColorStop(0, 'rgba(18,18,18,0)');
    grad.addColorStop(0.12, `rgba(18,18,18,${a})`);
    grad.addColorStop(1, 'rgba(18,18,18,0)');
    g.fillStyle = grad;
    g.fillRect(x, y0, 2 + r() * 5, len);
  }
  return tex(c);
}

/** Corrugated sheet metal: ribs, faded paint, rust runs from the fixings, dust at the bottom. */
function corrugatedTexture(base: string, ribs: number, rusty: number) {
  const { c, g } = canvas(512, 512);
  const r = rng(ribs * 7 + 3);
  g.fillStyle = base;
  g.fillRect(0, 0, 512, 512);
  const w = 512 / ribs;
  for (let i = 0; i < ribs; i++) {
    const grad = g.createLinearGradient(i * w, 0, (i + 1) * w, 0);
    grad.addColorStop(0, 'rgba(0,0,0,0.16)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.12)');
    grad.addColorStop(0.6, 'rgba(255,255,255,0.02)');
    grad.addColorStop(1, 'rgba(0,0,0,0.16)');
    g.fillStyle = grad;
    g.fillRect(i * w, 0, w, 512);
  }
  for (let i = 0; i < rusty; i++) {
    const x = r() * 512, y = r() * 300, len = 30 + r() * 200;
    const grad = g.createLinearGradient(0, y, 0, y + len);
    grad.addColorStop(0, `rgba(120,62,30,${0.25 + r() * 0.3})`);
    grad.addColorStop(1, 'rgba(120,62,30,0)');
    g.fillStyle = grad;
    g.fillRect(x, y, 2 + r() * 4, len);
  }
  const dust = g.createLinearGradient(0, 380, 0, 512);
  dust.addColorStop(0, 'rgba(150,128,96,0)');
  dust.addColorStop(1, 'rgba(150,128,96,0.55)');
  g.fillStyle = dust;
  g.fillRect(0, 380, 512, 132);
  return tex(c);
}

/** Clubhouse front: two floors of windows with sunshades, the door and the tower stair window. */
function clubhouseTexture(front: boolean) {
  const { c, g } = canvas(1024, 512);
  const r = rng(front ? 5 : 6);
  g.fillStyle = '#ece2cc';
  g.fillRect(0, 0, 1024, 512);
  for (let i = 0; i < 3000; i++) {
    g.fillStyle = `rgba(${150 + r() * 60 | 0},${130 + r() * 50 | 0},${100 + r() * 40 | 0},${r() * 0.12})`;
    g.fillRect(r() * 1024, r() * 512, 2 + r() * 8, 2 + r() * 8);
  }
  // Plinth and floor band.
  g.fillStyle = '#9b8f7d';
  g.fillRect(0, 470, 1024, 42);
  g.fillStyle = '#d9cdb4';
  g.fillRect(0, 238, 1024, 18);
  const win = (x: number, y: number, w: number, h: number) => {
    g.fillStyle = '#3b4650';
    g.fillRect(x, y, w, h);
    const sky = g.createLinearGradient(0, y, 0, y + h);
    sky.addColorStop(0, 'rgba(190,215,235,0.55)');
    sky.addColorStop(1, 'rgba(60,80,95,0.2)');
    g.fillStyle = sky;
    g.fillRect(x + 4, y + 4, w - 8, h - 8);
    g.fillStyle = '#f4f1ea';
    g.fillRect(x + w / 2 - 3, y, 6, h);
    g.fillRect(x, y + h * 0.45, w, 5);
    // Sunshade (chajja) and its shadow.
    g.fillStyle = '#cbbd9f';
    g.fillRect(x - 10, y - 16, w + 20, 10);
    g.fillStyle = 'rgba(0,0,0,0.18)';
    g.fillRect(x - 6, y - 6, w + 12, 10);
  };
  const cols = front ? [70, 250, 640, 820] : [90, 300, 510, 720, 900];
  for (const x of cols) {
    win(x, 300, 130, 120);
    win(x, 60, 130, 130);
  }
  if (front) {
    // Glass double door under a canopy.
    g.fillStyle = '#2c3138';
    g.fillRect(450, 300, 130, 170);
    g.fillStyle = 'rgba(160,190,210,0.4)';
    g.fillRect(456, 306, 56, 160);
    g.fillRect(518, 306, 56, 160);
    g.fillStyle = '#b8ab90';
    g.fillRect(420, 280, 190, 14);
  }
  return tex(c);
}

function windsockTexture() {
  const { c, g } = canvas(64, 256);
  for (let i = 0; i < 5; i++) {
    g.fillStyle = i % 2 === 0 ? '#e8541e' : '#f2efe8';
    g.fillRect(0, i * 51.2, 64, 51.2);
  }
  return tex(c);
}

/** Axis-aligned quads in the runway frame, all facing up. */
class Flat {
  pos: number[] = [];
  uv: number[] = [];
  idx: number[] = [];
  constructor(private uScale: number, private vScale: number) {}
  rect(a0: number, a1: number, c0: number, c1: number, y: number) {
    const b = this.pos.length / 3;
    for (const [c, a] of [[c0, a0], [c1, a0], [c1, a1], [c0, a1]]) {
      this.pos.push(c, y, a);
      this.uv.push(c / this.uScale, a / this.vScale);
    }
    this.idx.push(b, b + 3, b + 1, b + 1, b + 3, b + 2);
  }
  r(rect: StripRect, y: number) {
    this.rect(rect.a0, rect.a1, rect.c0, rect.c1, y);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    const n = new Float32Array(this.pos.length);
    for (let i = 1; i < n.length; i += 3) n[i] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/**
 * Runway designator digits as painted bars (a stencil style). `along0` is where the foot of the
 * number sits; `dir` is the way the approaching pilot looks (+1 east, -1 west).
 */
function paintNumber(f: Flat, text: string, along0: number, dir: 1 | -1, y: number) {
  const H = 9, W = 3.6, S = 0.9, GAP = 1.8;
  const seg: Record<string, [number, number, number, number][]> = {};
  // Segments in digit space: u 0..1 to the pilot's right, v 0..1 up the runway.
  const A: [number, number, number, number] = [0, 1, 1 - S / H, 1];
  const B: [number, number, number, number] = [1 - S / W, 1, 0.5, 1];
  const C: [number, number, number, number] = [1 - S / W, 1, 0, 0.5];
  const D: [number, number, number, number] = [0, 1, 0, S / H];
  const E: [number, number, number, number] = [0, S / W, 0, 0.5];
  const F: [number, number, number, number] = [0, S / W, 0.5, 1];
  const G: [number, number, number, number] = [0, 1, 0.5 - S / H / 2, 0.5 + S / H / 2];
  seg['0'] = [A, B, C, D, E, F];
  seg['1'] = [[0.5 - S / W / 2, 0.5 + S / W / 2, 0, 1]];
  seg['2'] = [A, [1 - S / W, 1, 0.5, 1], G, [0, S / W, 0, 0.5], D];
  seg['8'] = [A, B, C, D, E, F, G];
  const total = text.length * W + (text.length - 1) * GAP;
  text.split('').forEach((ch, k) => {
    const left = -total / 2 + k * (W + GAP); // pilot's-right coordinate of the digit's left edge
    for (const [u0, u1, v0, v1] of seg[ch] ?? []) {
      const r0 = left + u0 * W, r1 = left + u1 * W;
      const a0 = along0 + dir * v0 * H, a1 = along0 + dir * v1 * H;
      // Pilot's right is -across looking east (+along), +across looking west.
      const c0 = dir > 0 ? -r1 : r0, c1 = dir > 0 ? -r0 : r1;
      f.rect(Math.min(a0, a1), Math.max(a0, a1), c0, c1, y);
    }
  });
}

export function buildAirstrip(scene: THREE.Scene, physics: Physics, mats: AirstripMaterials): AirstripHandles {
  const root = new THREE.Group();
  root.name = 'airstrip';
  root.position.set(RUNWAY_X, 0, RUNWAY_Z);
  root.rotation.y = RUNWAY_HEADING;
  scene.add(root);
  const add = (g: THREE.BufferGeometry, m: THREE.Material | THREE.Material[], shadow: 'cast' | 'receive' | 'both' = 'receive') => {
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = shadow !== 'cast';
    mesh.castShadow = shadow !== 'receive';
    root.add(mesh);
    return mesh;
  };
  const collider = (a0: number, a1: number, c0: number, c1: number, y0: number, y1: number) => {
    const p = stripPoint((a0 + a1) / 2, (c0 + c1) / 2);
    physics.addStaticBox(p.x, (y0 + y1) / 2, p.z, (c1 - c0) / 2, (y1 - y0) / 2, (a1 - a0) / 2, RUNWAY_HEADING, 0.7);
  };

  // --- Surfaces ---------------------------------------------------------------------------------
  const grass = new Flat(6, 6);
  grass.r(STRIP.cleared, 0.014);
  add(grass.build(), mats.grass);

  const asphalt = new Flat(RUNWAY_WIDTH, RUNWAY_WIDTH * 2);
  asphalt.r(STRIP.runway, 0.03);
  asphalt.r(STRIP.taxiway, 0.032);
  asphalt.rect(-537, STRIP.access.a1 + 1, STRIP.access.c0, STRIP.access.c1, 0.026);
  const runwayMesh = add(asphalt.build(), mats.asphalt);
  runwayMesh.renderOrder = 1;

  const concrete = new Flat(16, 32);
  concrete.r(STRIP.apron, 0.028);
  add(concrete.build(), mats.concrete).renderOrder = 1;

  // --- Markings -------------------------------------------------------------------------------
  const PY = 0.046;
  const white = new Flat(4, 4);
  for (const end of [-1, 1] as const) {
    // Threshold "piano keys".
    const t0 = end < 0 ? -HALF + 6 : HALF - 36;
    for (let i = 0; i < 4; i++) {
      for (const s of [-1, 1]) {
        const c = s * (2.7 + i * 3.6);
        white.rect(t0, t0 + 30, c - 0.9, c + 0.9, PY);
      }
    }
    // Designator: 10 at the west end (heading ~096), 28 at the east end.
    paintNumber(white, end < 0 ? '10' : '28', end < 0 ? -HALF + 48 : HALF - 48, end < 0 ? 1 : -1, PY);
    // Aiming point (250 m in) and touchdown-zone bars (150 m in).
    const aim = end < 0 ? -HALF + 250 : HALF - 280;
    for (const s of [-1, 1]) white.rect(aim, aim + 30, s > 0 ? 3 : -7, s > 0 ? 7 : -3, PY);
    const tdz = end < 0 ? -HALF + 150 : HALF - 172.5;
    for (const s of [-1, 1]) {
      for (const k of [0, 1]) {
        const c0 = 3 + k * 3.6;
        white.rect(tdz, tdz + 22.5, s > 0 ? c0 : -c0 - 1.8, s > 0 ? c0 + 1.8 : -c0, PY);
      }
    }
  }
  // Centreline dashes and side stripes.
  for (let a = -HALF + 66; a + 30 < HALF - 66; a += 50) white.rect(a, a + 30, -0.45, 0.45, PY);
  for (const s of [-1, 1]) white.rect(-HALF + 2, HALF - 2, s * (HW - 0.9) - 0.45, s * (HW - 0.9) + 0.45, PY);
  const paintMap = paintTexture();
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf2f0e8, map: paintMap, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
  add(white.build(), whiteMat).renderOrder = 3;

  const yellow = new Flat(4, 4);
  const TX = (STRIP.taxiway.a0 + STRIP.taxiway.a1) / 2;
  // Taxiway centreline from the runway centreline up to the apron, then along the stands.
  yellow.rect(TX - 0.15, TX + 0.15, 0, 60, PY);
  yellow.rect(TX - 0.15, PLANE_STANDS[PLANE_STANDS.length - 1].along + 0.15, 59.85, 60.15, PY);
  for (const st of PLANE_STANDS) {
    yellow.rect(st.along - 0.15, st.along + 0.15, 60, st.across + 4, PY); // lead-in line
    yellow.rect(st.along - 2.2, st.along + 2.2, st.across + 3.85, st.across + 4.15, PY); // stop bar (nose wheel)
  }
  // Holding point: two solid lines on the taxiway side, two dashed towards the runway.
  for (const [c, dashed] of [[31.4, true], [31.85, true], [32.45, false], [32.9, false]] as const) {
    if (!dashed) yellow.rect(STRIP.taxiway.a0 + 0.5, STRIP.taxiway.a1 - 0.5, c - 0.12, c + 0.12, PY);
    else for (let a = STRIP.taxiway.a0 + 0.5; a < STRIP.taxiway.a1 - 0.5; a += 2) yellow.rect(a, Math.min(a + 1, STRIP.taxiway.a1 - 0.5), c - 0.12, c + 0.12, PY);
  }
  // Apron edge line.
  yellow.rect(STRIP.apron.a0 + 1, STRIP.apron.a1 - 1, STRIP.apron.c0 + 1, STRIP.apron.c0 + 1.25, PY);
  const yellowMat = new THREE.MeshStandardMaterial({ color: 0xe8b42a, map: paintMap, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
  add(yellow.build(), yellowMat).renderOrder = 3;

  // Rubber deposits in both touchdown zones.
  const marksMat = new THREE.MeshStandardMaterial({
    map: tyreMarkTexture(), transparent: true, depthWrite: false, roughness: 0.95,
    polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8,
  });
  const marks = new Flat(1, 1);
  const tm = new THREE.BufferGeometry();
  marks.rect(-HALF + 120, -HALF + 420, -8, 8, 0.05);
  marks.rect(HALF - 420, HALF - 120, -8, 8, 0.05);
  const mg = marks.build();
  // Map the streak texture once across each patch (u across the 16 m, v along the 300 m).
  const uv = mg.getAttribute('uv') as THREE.BufferAttribute;
  const pos = mg.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) + 8) / 16, ((pos.getZ(i) % 300) + 300) / 300);
  tm.dispose();
  add(mg, marksMat).renderOrder = 4;

  // --- Hangar: an arched corrugated shed, open towards the runway ---------------------------------
  {
    const { a0, a1, c0, c1, h } = HANGAR;
    const wallH = h - 3.3;
    const chord = (a1 - a0) / 2, rise = h - wallH;
    const R = (chord * chord + rise * rise) / (2 * rise);
    const zc = (a0 + a1) / 2, yc = h - R;
    const th = Math.asin(chord / R);
    const N = 20;
    const archY = (z: number) => yc + Math.sqrt(R * R - (z - zc) * (z - zc));
    // Roof: a barrel along x (across), overhanging the walls a little.
    const roofPos: number[] = [], roofNor: number[] = [], roofUv: number[] = [], roofIdx: number[] = [];
    for (let i = 0; i <= N; i++) {
      const p = -th + (2 * th * i) / N;
      const z = zc + (R + 0.05) * Math.sin(p), y = yc + (R + 0.05) * Math.cos(p);
      for (const x of [c0 - 0.5, c1 + 0.5]) {
        roofPos.push(x, y, z);
        roofNor.push(0, Math.cos(p), Math.sin(p));
        roofUv.push(((p + th) * R) / 6, x / 10);
      }
      if (i < N) {
        const b = i * 2;
        roofIdx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
      }
    }
    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(roofPos, 3));
    roofGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roofNor, 3));
    roofGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roofUv, 2));
    roofGeo.setIndex(roofIdx);
    const roofMat = new THREE.MeshStandardMaterial({ map: corrugatedTexture('#9aa3a8', 48, 30), roughness: 0.5, metalness: 0.55, side: THREE.DoubleSide });
    add(roofGeo, roofMat, 'both');

    // Walls: gable ends (the front one with the door opening) and the long sides.
    const doorA0 = a0 + 6, doorA1 = a1 - 6, doorH = 5.6;
    const gable = (withDoor: boolean) => {
      const s = new THREE.Shape();
      s.moveTo(a0, 0);
      if (withDoor) {
        s.lineTo(doorA0, 0);
        s.lineTo(doorA0, doorH);
        s.lineTo(doorA1, doorH);
        s.lineTo(doorA1, 0);
      }
      s.lineTo(a1, 0);
      s.lineTo(a1, wallH);
      for (let i = N; i >= 0; i--) {
        const z = a0 + ((a1 - a0) * i) / N;
        s.lineTo(z, archY(z));
      }
      s.lineTo(a0, wallH);
      s.lineTo(a0, 0);
      const g = new THREE.ShapeGeometry(s, 4);
      // Shape space (z, y) -> runway frame: rotate the plane to stand across x.
      const p = g.getAttribute('position') as THREE.BufferAttribute;
      const u = g.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const z = p.getX(i), y = p.getY(i);
        p.setXYZ(i, 0, y, z);
        u.setXY(i, z / 10, y / 10);
      }
      g.computeVertexNormals();
      return g;
    };
    const front = gable(true);
    front.translate(c0, 0, 0);
    const back = gable(false);
    back.translate(c1, 0, 0);
    const side = (z: number) => new THREE.PlaneGeometry(c1 - c0, wallH).rotateY(Math.PI / 2).translate((c0 + c1) / 2, wallH / 2, z);
    const sides = [side(a0), side(a1)];
    for (const g of sides) {
      const u = g.getAttribute('uv') as THREE.BufferAttribute;
      const p = g.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < u.count; i++) u.setXY(i, p.getX(i) / 10, p.getY(i) / 10);
    }
    const wallMat = new THREE.MeshStandardMaterial({ map: corrugatedTexture('#b9c2c4', 40, 18), roughness: 0.55, metalness: 0.45, side: THREE.DoubleSide });
    add(mergeGeometries([front, back, ...sides]), wallMat, 'both');
    // Door frame posts and the header beam, in painted steel.
    const steel = new THREE.MeshStandardMaterial({ color: 0x3d5a73, roughness: 0.5, metalness: 0.5 });
    const frame = mergeGeometries([
      new THREE.BoxGeometry(0.4, doorH, 0.4).translate(c0 - 0.2, doorH / 2, doorA0),
      new THREE.BoxGeometry(0.4, doorH, 0.4).translate(c0 - 0.2, doorH / 2, doorA1),
      new THREE.BoxGeometry(0.5, 0.5, doorA1 - doorA0 + 0.4).translate(c0 - 0.25, doorH + 0.25, (doorA0 + doorA1) / 2),
      // Sliding door leaves stacked behind the side walls.
      new THREE.BoxGeometry(0.12, doorH - 0.1, 7.4).translate(c0 + 0.5, doorH / 2, doorA0 + 3.2),
      new THREE.BoxGeometry(0.12, doorH - 0.1, 7.4).translate(c0 + 0.8, doorH / 2, doorA1 - 3.2),
    ]);
    add(frame, steel, 'both');
    // Club name on the gable above the door.
    const board = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 1.9),
      new THREE.MeshStandardMaterial({ map: makeSignTexture('BHIWADI FLYING CLUB', '#f3efe4', '#173a63', 2048, 216), roughness: 0.7 }),
    );
    board.rotation.y = -Math.PI / 2;
    board.position.set(c0 - 0.08, wallH + 1.05, zc);
    root.add(board);
    // Workshop clutter inside: drums, crates and a tool bench.
    const r = rng(311);
    const drumGeo = new THREE.CylinderGeometry(0.29, 0.29, 0.88, 12).translate(0, 0.44, 0);
    const drums: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 7; i++) drums.push(drumGeo.clone().translate(c1 - 1.2 - (i % 2) * 0.7, 0, a0 + 2 + i * 0.66 + r() * 0.1));
    add(mergeGeometries(drums), new THREE.MeshStandardMaterial({ color: 0x2f5d8a, roughness: 0.55, metalness: 0.4 }), 'both');
    const crates: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 5; i++) {
      const s = 0.8 + r() * 0.5;
      crates.push(new THREE.BoxGeometry(s, s, s).translate(c1 - 2 - r() * 3, s / 2, a1 - 2 - i * 1.4));
    }
    crates.push(new THREE.BoxGeometry(1.2, 0.9, 4).translate(c1 - 0.8, 0.45, zc));
    add(mergeGeometries(crates), new THREE.MeshStandardMaterial({ color: 0x8a6a45, roughness: 0.85 }), 'both');
    // Colliders: back and side walls, the door posts' wall stubs, the gable above the door, the roof.
    collider(a0, a1, c1 - 0.15, c1 + 0.15, 0, h);
    collider(a0 - 0.15, a0 + 0.15, c0, c1, 0, wallH);
    collider(a1 - 0.15, a1 + 0.15, c0, c1, 0, wallH);
    collider(a0, doorA0, c0 - 0.15, c0 + 0.15, 0, wallH);
    collider(doorA1, a1, c0 - 0.15, c0 + 0.15, 0, wallH);
    collider(doorA0, doorA1, c0 - 0.3, c0 + 0.15, doorH, h);
    collider(a0, a1, c0, c1, wallH, h);
  }

  // --- Clubhouse with a glass tower cab --------------------------------------------------------
  {
    const { a0, a1, c0, c1, h } = CLUBHOUSE;
    const frontMat = new THREE.MeshStandardMaterial({ map: clubhouseTexture(true), roughness: 0.85 });
    const sideMat = new THREE.MeshStandardMaterial({ map: clubhouseTexture(false), roughness: 0.85 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xb9b1a2, roughness: 0.95 });
    for (const m of [frontMat.map!, sideMat.map!]) m.wrapS = m.wrapT = THREE.ClampToEdgeWrapping;
    // BoxGeometry faces: +x, -x, +y, -y, +z, -z. The front (towards the runway) is -x.
    const body = new THREE.Mesh(new THREE.BoxGeometry(c1 - c0, h, a1 - a0), [sideMat, frontMat, roofMat, roofMat, sideMat, sideMat]);
    body.position.set((c0 + c1) / 2, h / 2, (a0 + a1) / 2);
    body.castShadow = body.receiveShadow = true;
    root.add(body);
    // Parapet, the tower cab (glass all round, flat cap) and the sign.
    const trim = new THREE.MeshStandardMaterial({ color: 0xd8ccb2, roughness: 0.9 });
    const parapet = mergeGeometries([
      new THREE.BoxGeometry(c1 - c0 + 0.3, 0.7, 0.25).translate((c0 + c1) / 2, h + 0.35, a0),
      new THREE.BoxGeometry(c1 - c0 + 0.3, 0.7, 0.25).translate((c0 + c1) / 2, h + 0.35, a1),
      new THREE.BoxGeometry(0.25, 0.7, a1 - a0).translate(c0, h + 0.35, (a0 + a1) / 2),
      new THREE.BoxGeometry(0.25, 0.7, a1 - a0).translate(c1, h + 0.35, (a0 + a1) / 2),
      new THREE.BoxGeometry(4.6, 0.35, 4.6).translate(c0 + 3, h + 3.4, a1 - 3),
      new THREE.BoxGeometry(4.2, 0.4, 4.2).translate(c0 + 3, h + 0.2, a1 - 3),
      new THREE.BoxGeometry(5, 0.25, 2).translate(c0 - 1, 3.1, (a0 + a1) / 2), // entrance canopy
    ]);
    add(parapet, trim, 'both');
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x23323c, roughness: 0.08, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 });
    const cab = new THREE.Mesh(new THREE.BoxGeometry(4, 2.8, 4).translate(c0 + 3, h + 1.8, a1 - 3), glass);
    cab.castShadow = true;
    root.add(cab);
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(9, 1.1),
      new THREE.MeshStandardMaterial({ map: makeSignTexture('FLYING CLUB', '#173a63', '#f3efe4', 1024, 125), roughness: 0.6 }),
    );
    sign.rotation.y = -Math.PI / 2;
    sign.position.set(c0 - 0.06, 3.9, (a0 + a1) / 2 - 3.6);
    root.add(sign);
    collider(a0, a1, c0, c1, 0, h + 0.7);
    collider(a1 - 5, a1 - 1, c0 + 1, c0 + 5, h, h + 3.6);
  }

  // --- Fuel tank, windsock, entrance sign --------------------------------------------------------
  {
    const tankMat = new THREE.MeshStandardMaterial({ color: 0xb8261e, roughness: 0.45, metalness: 0.35 });
    const tank = mergeGeometries([
      new THREE.CylinderGeometry(1.05, 1.05, 4.2, 20).rotateX(Math.PI / 2).translate(100, 1.65, -404),
      new THREE.SphereGeometry(1.05, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).translate(100, 1.65, -401.9),
      new THREE.SphereGeometry(1.05, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(-Math.PI / 2).translate(100, 1.65, -406.1),
    ]);
    add(tank, tankMat, 'both');
    add(mergeGeometries([
      new THREE.BoxGeometry(2.2, 0.7, 0.3).translate(100, 0.35, -402.8),
      new THREE.BoxGeometry(2.2, 0.7, 0.3).translate(100, 0.35, -405.2),
      new THREE.CylinderGeometry(0.15, 0.15, 1.2, 8).translate(98.6, 0.6, -404), // dispenser post
    ]), new THREE.MeshStandardMaterial({ color: 0x555a5e, roughness: 0.6, metalness: 0.5 }), 'both');
    collider(-406.2, -401.8, 98.9, 101.1, 0, 2.7);

    const entry = stripPoint(-532, 84);
    void entry;
    const signTex = makeSignTexture('BHIWADI FLYING CLUB', '#173a63', '#f3efe4', 1024, 256, 'Airstrip · Members & visitors');
    const board = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.5), new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.65 }));
    board.rotation.y = Math.PI; // face west, down the access road
    board.position.set(84, 2.6, -531.9);
    root.add(board);
    add(mergeGeometries([
      new THREE.BoxGeometry(0.12, 3.4, 0.12).translate(81.6, 1.7, -531.8),
      new THREE.BoxGeometry(0.12, 3.4, 0.12).translate(86.4, 1.7, -531.8),
      new THREE.BoxGeometry(6.2, 1.7, 0.06).translate(84, 2.6, -531.75),
    ]), new THREE.MeshStandardMaterial({ color: 0x4a4f54, roughness: 0.6, metalness: 0.4 }), 'both');
  }

  // Windsock: a mast, a hoop and a striped sock that points downwind and droops in a lull.
  const sockPivot = new THREE.Group();
  {
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 6.2, 8).translate(0, 3.1, 0), new THREE.MeshStandardMaterial({ color: 0xd8d8d2, roughness: 0.5, metalness: 0.5 }));
    mast.position.set(38, 0, -300);
    mast.castShadow = true;
    root.add(mast);
    sockPivot.position.set(38, 6.1, -300);
    root.add(sockPivot);
    const sock = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.42, 3.6, 14, 4, true).translate(0, 1.8, 0).rotateX(Math.PI / 2),
      new THREE.MeshStandardMaterial({ map: windsockTexture(), roughness: 0.8, side: THREE.DoubleSide }),
    );
    sock.castShadow = true;
    sockPivot.add(sock);
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.43, 0.025, 6, 20), new THREE.MeshStandardMaterial({ color: 0xcccccc, metalness: 0.6, roughness: 0.4 }));
    sockPivot.add(hoop);
    physics.addStaticCylinders([{ ...(() => { const p = stripPoint(-300, 38); return { x: p.x, z: p.z }; })(), y: 3.1, halfHeight: 3.1, radius: 0.1 }]);
  }

  // --- Lights ----------------------------------------------------------------------------------
  type Lamp = { c: number; a: number; y: number; color: THREE.Color; s?: number };
  const lamps: Lamp[] = [];
  const WHITE = new THREE.Color(1, 0.95, 0.82), GREEN = new THREE.Color(0.25, 1, 0.45), BLUE = new THREE.Color(0.3, 0.45, 1), AMBER = new THREE.Color(1, 0.78, 0.5);
  for (let a = -HALF; a <= HALF + 0.1; a += 50) for (const s of [-1, 1]) lamps.push({ c: s * (HW + 1.5), a, y: 0.42, color: WHITE });
  for (const end of [-1, 1]) for (let c = -HW; c <= HW + 0.1; c += 2.5) lamps.push({ c, a: end * (HALF + 2), y: 0.38, color: GREEN });
  for (let c = HW + 4; c <= STRIP.taxiway.c1; c += 7.5) for (const a of [STRIP.taxiway.a0 - 1, STRIP.taxiway.a1 + 1]) lamps.push({ c, a, y: 0.38, color: BLUE });
  const posts = lamps.length;
  // Apron floodlights on two masts.
  for (const a of [STRIP.apron.a0 + 4, STRIP.apron.a1 - 4]) lamps.push({ c: STRIP.apron.c1 - 2, a, y: 11.6, color: AMBER, s: 3.2 });
  const lampGeo = new THREE.SphereGeometry(0.14, 8, 6);
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const lampMesh = new THREE.InstancedMesh(lampGeo, lampMat, lamps.length);
  const postMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.05, 0.07, 0.36, 6).translate(0, 0.18, 0), new THREE.MeshStandardMaterial({ color: 0x9a9a92, roughness: 0.6, metalness: 0.4 }), posts);
  const m4 = new THREE.Matrix4();
  lamps.forEach((l, i) => {
    const s = l.s ?? 1;
    m4.makeScale(s, s * 0.7, s).setPosition(l.c, l.y, l.a);
    lampMesh.setMatrixAt(i, m4);
    lampMesh.setColorAt(i, l.color);
    if (i < posts) {
      m4.makeTranslation(l.c, 0, l.a);
      postMesh.setMatrixAt(i, m4);
    }
  });
  root.add(lampMesh, postMesh);
  const mastGeo = mergeGeometries([
    new THREE.CylinderGeometry(0.12, 0.18, 11.5, 8).translate(0, 5.75, 0),
    new THREE.BoxGeometry(1.4, 0.5, 0.5).translate(0, 11.6, 0),
  ]);
  for (const a of [STRIP.apron.a0 + 4, STRIP.apron.a1 - 4]) {
    const mast = new THREE.Mesh(mastGeo, new THREE.MeshStandardMaterial({ color: 0x8c9196, roughness: 0.5, metalness: 0.5 }));
    mast.position.set(STRIP.apron.c1 - 2, 0, a);
    mast.castShadow = true;
    root.add(mast);
  }

  // PAPI: four boxes beside each touchdown point, each white above its angle and red below.
  const PAPI_ANGLES = [3.5, 3.17, 2.83, 2.5].map((d) => (d * Math.PI) / 180);
  const papi: { c: number; a: number; dir: 1 | -1; angle: number }[] = [];
  for (const dir of [1, -1] as const) {
    const a = dir > 0 ? -HALF + 250 : HALF - 250;
    PAPI_ANGLES.forEach((angle, k) => {
      const c = dir > 0 ? HW + 7 + k * 9 : -(HW + 7 + k * 9); // left of the landing aircraft
      papi.push({ c, a, dir, angle });
    });
  }
  const papiBox = new THREE.InstancedMesh(new THREE.BoxGeometry(1.4, 0.55, 0.7).translate(0, 0.45, 0), new THREE.MeshStandardMaterial({ color: 0x2a2c2e, roughness: 0.6 }), papi.length);
  const papiLamp = new THREE.InstancedMesh(new THREE.BoxGeometry(1.1, 0.32, 0.06), new THREE.MeshBasicMaterial({ color: 0xffffff }), papi.length);
  papi.forEach((p, i) => {
    m4.makeTranslation(p.c, 0, p.a);
    papiBox.setMatrixAt(i, m4);
    m4.makeTranslation(p.c, 0.5, p.a - p.dir * 0.37);
    papiLamp.setMatrixAt(i, m4);
    papiLamp.setColorAt(i, new THREE.Color(1, 0.1, 0.06));
  });
  root.add(papiBox, papiLamp);

  // Hangar, clubhouse, signs, fences and markings: one draw per material (none of them move).
  mergeByMaterial(root);
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const local = new THREE.Vector3();
  const red = new THREE.Color(1.6, 0.08, 0.05), whiteLamp = new THREE.Color(1.6, 1.55, 1.45);
  let papiTimer = 0;
  let sockYaw = 0, sockDroop = 1;

  return {
    update(dt, night, rain, viewer, time) {
      lampMat.color.setScalar(0.35 + night * 5.5);
      (papiLamp.material as THREE.MeshBasicMaterial).color.setScalar(0.9 + night * 3);
      // PAPI: glide angle from each unit to the viewer, for viewers on its approach side.
      papiTimer -= dt;
      if (papiTimer <= 0) {
        papiTimer = 0.1;
        local.copy(viewer).applyMatrix4(inv);
        papi.forEach((p, i) => {
          const back = (p.a - local.z) * p.dir; // distance out on the approach
          const ang = Math.atan2(local.y - 0.5, Math.max(back, 1));
          papiLamp.setColorAt(i, back > 0 && ang > p.angle ? whiteLamp : red);
        });
        papiLamp.instanceColor!.needsUpdate = true;
      }
      // Windsock: the same gusts that move the cloth (blowing towards +x, +z), a little shiver.
      const gust = 0.6 + 0.5 * Math.sin(time * 0.9) * Math.sin(time * 0.37 + 1.3) + rain * 0.3;
      const yawTarget = Math.atan2(0.9, 0.5) - RUNWAY_HEADING + Math.sin(time * 3.1) * 0.05 * gust;
      sockYaw += (yawTarget - sockYaw) * Math.min(1, dt * 2);
      const droopTarget = THREE.MathUtils.lerp(1.2, 0.1, THREE.MathUtils.clamp(gust, 0, 1)) + Math.sin(time * 5.3) * 0.03;
      sockDroop += (droopTarget - sockDroop) * Math.min(1, dt * 1.5);
      sockPivot.rotation.set(sockDroop, sockYaw, 0, 'YXZ');
    },
  };
}
