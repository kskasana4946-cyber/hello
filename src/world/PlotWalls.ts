import * as THREE from 'three';
import type { Physics } from '../physics/Physics';
import { LOCATIONS, PLAY_HALF, ROAD_WAYS, insideBuilding, isIndustrial, onRoad, terrainHeight } from './CityLayout';
import { inAirfield } from './AirstripLayout';
import { addFootprint, footprintAt } from './footprints';
import { rng } from '../core/math';

/**
 * Empty plots along the colony roads, as they are all over Bhiwadi: bought, walled in and left
 * for later. A boundary wall (bare brick or plastered and painted) with pillars, often a gate in
 * it, sometimes side and back walls going in; inside, a stack of bricks or a heap of sand waiting
 * for the builder. It turns the stretches of flat dirt between houses into places.
 *
 * Everything is instanced (walls, pillars, gates, piles, heaps: five draws for the whole city) and
 * each wall run gets one box collider. Walls keep clear of whatever already stands there (trees,
 * poles, stalls, parked two-wheelers: see footprints), of the factory compounds, and of every
 * story location, and every plot can be walked or driven into through its open gate.
 */
export function buildPlotWalls(scene: THREE.Scene, physics: Physics) {
  const r = rng(7331);
  const runs: { ax: number; az: number; bx: number; bz: number; h: number; colour: THREE.Color }[] = [];
  const pillars: { x: number; z: number; h: number; rot: number; colour: THREE.Color; s: number }[] = [];
  const gates: { x: number; z: number; rot: number; colour: THREE.Color; w: number; h: number }[] = [];
  const locs = Object.values(LOCATIONS);
  const views: { x: number; z: number; heading: number }[] = [];
  const piles: { x: number; z: number; rot: number }[] = [];
  const heaps: { x: number; z: number; s: number }[] = [];
  const PALETTE = [0xa4563a, 0x9c5038, 0xb0603f, 0xd9cdb4, 0xd4c08e, 0xc9a596, 0xb7b3a8, 0xe1d6c2, 0xa9b39c];
  const colourOf = () => {
    const c = new THREE.Color(PALETTE[Math.floor(r() * PALETTE.length)]);
    // Sun-faded, dusty: no two walls quite the same.
    return c.multiplyScalar(0.88 + r() * 0.16);
  };
  const GATE_PAINT = [0x2f4f5f, 0x3b5d3a, 0x5a2e2a, 0x2b2b2b, 0x6b6f72];
  const clear = (x: number, z: number, margin: number) =>
    !onRoad(x, z, margin) && !insideBuilding(x, z, margin + 0.5) && !inAirfield(x, z, 8) && Math.abs(x) < PLAY_HALF - 20 && Math.abs(z) < PLAY_HALF - 20;
  // Story places (and the spots the missions use around them) stay open.
  const nearStory = (x: number, z: number) => locs.some((l) => Math.hypot(l.x - x, l.z - z) < (l.clear ?? 0) + 24);
  let plots = 0;
  for (const w of ROAD_WAYS) {
    if (w.cls < 3 || w.cls > 6 || plots >= 1100) continue;
    for (let i = 0; i < w.pts.length - 1 && plots < 1100; i++) {
      const a = w.pts[i], b = w.pts[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz);
      if (L < 18) continue;
      const ux = dx / L, uz = dz / L;
      for (const side of [-1, 1]) {
        const nx = -uz * side, nz = ux * side;
        // A verge between the carriageway and the wall: parked cars, walkers, weeds, poles.
        const off = w.width / 2 + 3.2;
        const at = (s: number, d: number) => ({ x: a.x + ux * s + nx * (off + d), z: a.z + uz * s + nz * (off + d) });
        let t = 4 + r() * 8;
        while (t + 10 < L - 4) {
          const t1 = Math.min(L - 4, t + 10 + r() * 9);
          const depth = 10 + r() * 8;
          const mid = at((t + t1) / 2, depth / 2);
          let ok = r() < 0.6 && !isIndustrial(mid.x, mid.z);
          for (const [cs, cd] of [[t, 0], [t1, 0], [t, depth], [t1, depth]]) {
            const c = at(cs, cd);
            if (ok && nearStory(c.x, c.z)) ok = false;
          }
          if (ok && nearStory(mid.x, mid.z)) ok = false;
          // The whole plot is open ground...
          for (let s = t; ok && s <= t1 + 0.01; s += 2.5) {
            for (const d of [0, 3, 7, depth * 0.6, depth]) {
              const p = at(s, d);
              if (!clear(p.x, p.z, d === 0 ? 1.0 : 1.4)) { ok = false; break; }
            }
          }
          // ...and nothing stands where its walls would go.
          const lineClear = (s0: number, d0: number, s1: number, d1: number) => {
            const n = Math.ceil(Math.hypot(s1 - s0, d1 - d0));
            for (let k = 0; k <= n; k++) {
              const p = at(s0 + ((s1 - s0) * k) / n, d0 + ((d1 - d0) * k) / n);
              if (footprintAt(p.x, p.z, 0.35)) return false;
            }
            return true;
          };
          if (ok) ok = lineClear(t, 0, t1, 0) && lineClear(t, 0, t, depth) && lineClear(t1, 0, t1, depth) && lineClear(t, depth, t1, depth);
          if (ok) {
            // A few places to look at them from (QA tours): in the road, facing the plot.
            if (plots % 37 === 0) {
              const v = at((t + t1) / 2, -off - 1.5);
              views.push({ x: Math.round(v.x * 10) / 10, z: Math.round(v.z * 10) / 10, heading: Math.round(Math.atan2(nx, nz) * 1000) / 1000 });
            }
            plots++;
            const h = 1.2 + r() * 0.55;
            const colour = colourOf();
            const p0 = at(t, 0), p1 = at(t1, 0);
            // Front wall with a gate opening (a car fits through), the gate swung open into the
            // plot; a few have only the wall started and no gate yet.
            const gw = 2.9 + r() * 0.7;
            const g0 = t + 1.5 + r() * Math.max(0, t1 - t - gw - 3);
            const q0 = at(g0, 0), q1 = at(g0 + gw, 0);
            runs.push({ ax: p0.x, az: p0.z, bx: q0.x, bz: q0.z, h, colour });
            runs.push({ ax: q1.x, az: q1.z, bx: p1.x, bz: p1.z, h, colour });
            const rot = Math.atan2(ux, uz);
            for (const q of [q0, q1]) pillars.push({ x: q.x, z: q.z, h: h + 0.35, rot, colour, s: 0.42 });
            // Hinged on the first pillar, swung 70-105 degrees in towards the plot.
            const swing = (0.39 + r() * 0.19) * Math.PI;
            const dirS = Math.cos(swing), dirD = Math.sin(swing);
            const leaf = gw - 0.25;
            if (r() < 0.7 && lineClear(g0 + 0.2, 0.2, g0 + 0.2 + dirS * leaf, 0.2 + dirD * leaf)) {
              const c = at(g0 + 0.18 + (dirS * leaf) / 2, 0.12 + (dirD * leaf) / 2);
              const gRot = Math.atan2(ux * dirS + nx * dirD, uz * dirS + nz * dirD);
              gates.push({ x: c.x, z: c.z, rot: gRot, colour: new THREE.Color(GATE_PAINT[Math.floor(r() * GATE_PAINT.length)]), w: leaf, h: h + 0.1 });
            }
            // Side walls going back into the plot, and sometimes the back wall.
            const back0 = at(t, depth), back1 = at(t1, depth);
            if (r() < 0.8) runs.push({ ax: p0.x, az: p0.z, bx: back0.x, bz: back0.z, h, colour });
            if (r() < 0.8) runs.push({ ax: p1.x, az: p1.z, bx: back1.x, bz: back1.z, h, colour });
            if (r() < 0.45) runs.push({ ax: back0.x, az: back0.z, bx: back1.x, bz: back1.z, h, colour });
            // Building material waiting inside.
            const inside = at(t + (t1 - t) * (0.3 + r() * 0.4), depth * (0.45 + r() * 0.3));
            const roll = r();
            if (!footprintAt(inside.x, inside.z, 1.6)) {
              if (roll < 0.28) piles.push({ x: inside.x, z: inside.z, rot: r() * Math.PI });
              else if (roll < 0.5) heaps.push({ x: inside.x, z: inside.z, s: 0.8 + r() * 0.6 });
            }
            // Claim the ground so plots along the crossing street don't overlap this one.
            addFootprint(mid.x, mid.z, depth / 2 + 0.3, (t1 - t) / 2 + 0.3, Math.atan2(ux, uz));
          }
          t = t1 + (ok ? 0 : 2 + r() * 6);
        }
      }
    }
  }

  const wallMat = makeWallMaterial();
  const unit = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const pos = new THREE.Vector3(), scl = new THREE.Vector3();

  // Wall runs: pieces of at most 4 m that follow the ground, and pillars along them.
  const pieces: { x: number; z: number; y: number; len: number; h: number; rot: number; colour: THREE.Color }[] = [];
  const T = 0.23;
  for (const run of runs) {
    const dx = run.bx - run.ax, dz = run.bz - run.az, len = Math.hypot(dx, dz);
    if (len < 0.5) continue;
    const rot = Math.atan2(dx, dz);
    const n = Math.max(1, Math.ceil(len / 4));
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < n; k++) {
      const s0 = k / n, s1 = (k + 1) / n, sm = (s0 + s1) / 2;
      const ys = [s0, sm, s1].map((s) => terrainHeight(run.ax + dx * s, run.az + dz * s));
      const base = Math.min(...ys) - 0.15, top = Math.max(...ys) + run.h;
      lo = Math.min(lo, base);
      hi = Math.max(hi, top);
      pieces.push({ x: run.ax + dx * sm, z: run.az + dz * sm, y: base, len: len / n + 0.02, h: top - base, rot, colour: run.colour });
    }
    const np = Math.max(1, Math.round(len / 3.2));
    for (let k = 0; k <= np; k++) {
      const x = run.ax + (dx * k) / np, z = run.az + (dz * k) / np;
      pillars.push({ x, z, h: run.h + 0.12, rot, colour: run.colour, s: 0.34 });
    }
    // One collider per run, tall enough for its highest piece.
    physics.addStaticBox((run.ax + run.bx) / 2, (lo + hi) / 2, (run.az + run.bz) / 2, T / 2 + 0.02, (hi - lo) / 2, len / 2, rot);
  }
  const walls = new THREE.InstancedMesh(unit, wallMat, pieces.length);
  pieces.forEach((p, i) => {
    q.setFromAxisAngle(up, p.rot);
    walls.setMatrixAt(i, m4.compose(pos.set(p.x, p.y, p.z), q, scl.set(T, p.h, p.len)));
    walls.setColorAt(i, p.colour);
  });
  const posts = new THREE.InstancedMesh(unit, wallMat, pillars.length);
  pillars.forEach((p, i) => {
    const y = terrainHeight(p.x, p.z) - 0.15;
    q.setFromAxisAngle(up, p.rot);
    posts.setMatrixAt(i, m4.compose(pos.set(p.x, y, p.z), q, scl.set(p.s, p.h + 0.15, p.s)));
    posts.setColorAt(i, p.colour);
  });
  for (const m of [walls, posts]) {
    m.castShadow = true;
    m.receiveShadow = true;
    m.name = 'plot-walls';
    scene.add(m);
  }

  // Gates: painted steel bars in a frame, shut or a little ajar.
  if (gates.length) {
    const gateMat = new THREE.MeshStandardMaterial({ map: gateTexture(), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.5 });
    const gateGeo = new THREE.BoxGeometry(1, 1, 0.04).translate(0, 0.5, 0);
    const gm = new THREE.InstancedMesh(gateGeo, gateMat, gates.length);
    gates.forEach((g, i) => {
      const y = terrainHeight(g.x, g.z) + 0.04;
      q.setFromAxisAngle(up, g.rot + Math.PI / 2);
      gm.setMatrixAt(i, m4.compose(pos.set(g.x, y, g.z), q, scl.set(g.w, g.h, 1)));
      gm.setColorAt(i, g.colour);
      physics.addStaticBox(g.x, y + g.h / 2, g.z, 0.06, g.h / 2, g.w / 2, g.rot);
    });
    gm.castShadow = true;
    gm.receiveShadow = true;
    gm.name = 'plot-gates';
    scene.add(gm);
  }

  // Stacks of bricks (the wall shader draws their courses) with a collider each.
  if (piles.length) {
    const pile = new THREE.BoxGeometry(1.25, 0.62, 0.95).translate(0, 0.31, 0);
    const top = new THREE.BoxGeometry(0.8, 0.34, 0.95).translate(-0.12, 0.62 + 0.17, 0);
    const geo = mergeBoxes([pile, top]);
    const pm = new THREE.InstancedMesh(geo, wallMat, piles.length);
    const brick = new THREE.Color(0xa65a3c);
    piles.forEach((p, i) => {
      const y = terrainHeight(p.x, p.z) - 0.03;
      q.setFromAxisAngle(up, p.rot);
      pm.setMatrixAt(i, m4.compose(pos.set(p.x, y, p.z), q, scl.set(1, 1, 1)));
      pm.setColorAt(i, brick.clone().multiplyScalar(0.9 + r() * 0.2));
      physics.addStaticBox(p.x, y + 0.48, p.z, 0.62, 0.48, 0.48, p.rot);
    });
    pm.castShadow = true;
    pm.receiveShadow = true;
    pm.name = 'plot-bricks';
    scene.add(pm);
  }
  // Heaps of building sand (Banas sand is pale, almost grey-gold).
  if (heaps.length) {
    const prof = [0, 0.25, 0.5, 0.75, 0.92, 1].map((u) => new THREE.Vector2(Math.max(0.001, 1.5 * (1 - u)), 0.75 * (1 - (1 - u) * (1 - u)) - 0.05));
    const geo = new THREE.LatheGeometry(prof, 18);
    const hm = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 }), heaps.length);
    const sand = new THREE.Color(0xc9b994);
    heaps.forEach((h, i) => {
      const y = terrainHeight(h.x, h.z);
      q.setFromAxisAngle(up, r() * Math.PI);
      hm.setMatrixAt(i, m4.compose(pos.set(h.x, y, h.z), q, scl.set(h.s * (1 + r() * 0.3), h.s, h.s)));
      hm.setColorAt(i, sand.clone().multiplyScalar(0.9 + r() * 0.15));
    });
    hm.castShadow = true;
    hm.receiveShadow = true;
    hm.name = 'plot-sand';
    scene.add(hm);
  }
  scene.userData.plotViews = views;
  return { plots, runs: runs.length, pieces: pieces.length };
}

function mergeBoxes(list: THREE.BufferGeometry[]) {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  let base = 0;
  for (const g of list) {
    const P = g.getAttribute('position'), N = g.getAttribute('normal'), U = g.getAttribute('uv');
    for (let i = 0; i < P.count; i++) {
      pos.push(P.getX(i), P.getY(i), P.getZ(i));
      nor.push(N.getX(i), N.getY(i), N.getZ(i));
      uv.push(U.getX(i), U.getY(i));
    }
    for (let i = 0; i < g.index!.count; i++) idx.push(g.index!.getX(i) + base);
    base += P.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(idx);
  return out;
}

/**
 * Walls and brick stacks: courses of brick and mortar (on the red-brown instances), a faint
 * render texture on the painted ones, splash grime along the foot and streaks from the top.
 * Pattern in world space, so pieces of any length keep the same brick size.
 */
function makeWallMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.93 });
  m.customProgramCacheKey = () => 'plot-wall-1';
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWallP;\nvarying float vWallY;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          vec4 wp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
          #endif
          vWallP = (modelMatrix * wp).xyz;
          vWallY = position.y;
        }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWallP;
        varying float vWallY;
        float wHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
        float wNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float far = smoothstep(18.0, 55.0, length(vWallP - cameraPosition));
          // Bare brick is the only strongly red tint (red channel far above blue); painted and
          // plastered walls (cream, ochre, pink, grey) keep their render.
          float brick = smoothstep(2.8, 4.2, vColor.r / max(vColor.b, 0.01));
          float cy = vWallP.y / 0.085;
          float row = floor(cy);
          float along = (vWallP.x + vWallP.z) / 0.235 + row * 0.5;
          float mortar = max(1.0 - smoothstep(0.0, 0.14, fract(cy)), 1.0 - smoothstep(0.0, 0.07, fract(along)));
          float tone = wHash(vec2(row, floor(along)));
          vec3 bricks = diffuseColor.rgb * (0.82 + 0.3 * tone);
          bricks = mix(bricks, vec3(0.62, 0.6, 0.55), mortar * 0.85);
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(bricks, diffuseColor.rgb * 0.97, far), brick);
          // Render: blotchy, sun-bleached.
          vec2 wq = vec2(vWallP.x + vWallP.z, vWallP.y);
          float blot = wNoise(wq * 0.9) * 0.65 + wNoise(wq * 3.1 + 7.0) * 0.35;
          diffuseColor.rgb *= mix(1.0, 0.88 + 0.18 * blot, (1.0 - brick) * (1.0 - far * 0.6));
          // Splash grime at the foot, rain streaks from the top.
          float foot = 1.0 - smoothstep(0.0, 0.28, vWallY);
          float streak = smoothstep(0.55, 1.0, vWallY) * smoothstep(0.55, 0.9, wHash(vec2(floor(along * 0.5), 3.0)));
          diffuseColor.rgb *= (1.0 - 0.3 * foot) * (1.0 - 0.12 * streak);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.55, 0.5, 0.43), foot * 0.25);
        }`);
  };
  return m;
}

/** Steel gate: vertical bars between top, middle and bottom rails, as a cut-out. */
function gateTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 128, 64);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 128, 5);
  g.fillRect(0, 59, 128, 5);
  g.fillRect(0, 30, 128, 4);
  g.fillRect(0, 0, 5, 64);
  g.fillRect(123, 0, 5, 64);
  g.fillRect(62, 0, 4, 64);
  for (let x = 10; x < 124; x += 8) g.fillRect(x, 0, 2, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
