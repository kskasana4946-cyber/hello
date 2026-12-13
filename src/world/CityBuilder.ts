import * as THREE from 'three';
import { buildPlaces } from './Places';
import { buildLitter } from './Litter';
import { buildRealLandmarks } from './RealLandmarks';
import { pbr, pbrUniforms, pbrDecl, PBR_GLSL, chainShader } from './pbr';
import { chunkInstances } from './chunkInstances';
import { facadeKitLoaded, facadeKitMaterial, facadePart, type FacadePart } from './FacadeKit';
import { collapseGroups } from '../render/meshUtils';
import { buildStreetLife, type StreetLifeHandles } from './StreetLife';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng, smoothstep } from '../core/math';
import type { Physics } from '../physics/Physics';
import {
  AREAS, BUILDINGS, LOCATIONS, PLAY_HALF, ROAD_WAYS, WORLD_LIMIT, insideBuilding, locPoint, onOtherRoad, onRoad, parallelTwin, terrainHeight,
  type AreaKind, type Building, type Location, type RoadWay, type Vec2,
} from './CityLayout';
import { makeGrassTexture, makeKerbTexture, makeRoadTexture, makeSignTexture, makeSoilTexture, type RoadTextureKind } from './textures';
import { buildAirstrip } from './Airstrip';
import { STRIP, inAirfield, stripLocal, stripPoint } from './AirstripLayout';
import { buildPlotWalls } from './PlotWalls';
import { addFootprint, clearFootprints } from './footprints';

/** How many street lamps reflect in the wet roads at once. */
export const LAMP_REFL = 12;
export const CAR_REFL = 8;

/** Uniforms shared by materials that react to time of day / weather. */
export const worldUniforms = {
  uNight: { value: 0 },
  uWet: { value: 0 },
  uTime: { value: 0 },
  /** Outdoor light level, 0 at night to 1 on a clear day (lights the rooms seen through windows). */
  uDaylight: { value: 1 },
  /**
   * The street lamps nearest the camera, for their mirror streaks on wet roads: xyz of each lens,
   * w its strength (0 when unlit or far). See addWetness.
   */
  uLampRefl: { value: new Float32Array(LAMP_REFL * 4) },
  /** Head and tail lamps of the nearest traffic, the same way (w < 0 for a red tail lamp). */
  uCarRefl: { value: new Float32Array(CAR_REFL * 4) },
};

export interface CityHandles {
  roadMaterials: THREE.MeshStandardMaterial[];
  lampMaterial: THREE.MeshStandardMaterial;
  /** Ground light pools under street lamps (shown at night). */
  lampPools: THREE.InstancedMesh;
  lighthouseBeam: THREE.Object3D;
  /** Roadside shop rows, carts and the spots where people stand around them. */
  street: StreetLifeHandles;
  /** The airstrip's own per-frame lights (night, PAPI, windsock). */
  airfield: { update(dt: number, night: number, rain: number, viewer: THREE.Vector3, time: number): void };
  /** Picks the lamps near the eye for the wet-road streaks (see uLampRefl). */
  updateLampReflections(eye: THREE.Vector3, night: number): void;
}

const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);

// ---------------------------------------------------------------------------------------------
// Roads: miter-joined ribbons along real OSM polylines, footpaths on bigger roads, junction pads.
// ---------------------------------------------------------------------------------------------

const ROAD_Y = 0.035, FOOT_Y = 0.02, JUNC_Y = 0.045;

function texKindFor(w: RoadWay): RoadTextureKind {
  if (w.cls <= 1) return 'highway';
  if (w.cls <= 3) return 'main';
  if (w.cls <= 5) return 'street';
  return w.cls === 7 ? 'track' : 'lane';
}

class GeoBuilder {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  idx: number[] = [];
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

function ribbon(b: GeoBuilder, pts: Vec2[], width: number, y: number, tile: number, extend: number, shift = 0) {
  const n = pts.length;
  if (n < 2) return;
  const base = b.pos.length / 3;
  let dist = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(n - 1, i + 1)];
    let tx = next.x - prev.x, tz = next.z - prev.z;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl; tz /= tl;
    // Miter: scale the offset by 1/cos(half the turn), clamped for hairpins.
    let m = 1;
    if (i > 0 && i < n - 1) {
      const ax = p.x - prev.x, az = p.z - prev.z, al = Math.hypot(ax, az) || 1;
      const nx = -az / al, nz = ax / al;
      m = 1 / Math.max(0.45, nx * -tz + nz * tx);
    }
    if (i > 0) dist += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
    let px = p.x, pz = p.z, d = dist;
    if (i === 0) { px -= tx * extend; pz -= tz * extend; d -= extend; }
    if (i === n - 1) { px += tx * extend; pz += tz * extend; d += extend; }
    const ox = -tz * (width / 2) * m, oz = tx * (width / 2) * m;
    const sx = -tz * shift * m, sz = tx * shift * m;
    const lx = px + sx + ox, lz = pz + sz + oz, rx = px + sx - ox, rz = pz + sz - oz;
    b.pos.push(lx, terrainHeight(lx, lz) + y, lz, rx, terrainHeight(rx, rz) + y, rz);
    b.nor.push(0, 1, 0, 0, 1, 0);
    b.uv.push(0, d / tile, 1, d / tile);
    if (i > 0) {
      const k = base + (i - 1) * 2;
      b.idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
  }
}

function disc(b: GeoBuilder, x: number, z: number, r: number, y: number) {
  const base = b.pos.length / 3;
  const seg = 14;
  b.pos.push(x, terrainHeight(x, z) + y, z);
  b.nor.push(0, 1, 0);
  b.uv.push(0.5, 0.5);
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
    b.pos.push(px, terrainHeight(px, pz) + y, pz);
    b.nor.push(0, 1, 0);
    b.uv.push(0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
    if (i > 0) b.idx.push(base, base + i + 1, base + i);
  }
}

/**
 * Rain on paved surfaces: the surface darkens and turns satin, and puddles collect in dips and
 * wheel ruts, where it becomes a near-mirror for the live reflection probe (street lights, signs).
 */
function addWetness(m: THREE.MeshStandardMaterial, puddles: number, wetRough = 0.24) {
  // Programs are cached by onBeforeCompile's source, which is the same for every variant here.
  m.customProgramCacheKey = () => `wet-2-${puddles}-${wetRough}`;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uWet = worldUniforms.uWet;
    shader.uniforms.uLampRefl = worldUniforms.uLampRefl;
    shader.uniforms.uCarRefl = worldUniforms.uCarRefl;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRoadW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoadW = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        #define PUDDLES ${puddles.toFixed(2)}
        #define WET_ROUGH ${wetRough.toFixed(2)}
        uniform float uWet;
        uniform vec4 uLampRefl[${LAMP_REFL}];
        uniform vec4 uCarRefl[${CAR_REFL}];
        // One light's GGX lobe on the road (see the lamp streaks below).
        float streak(vec4 L, vec3 wp, vec3 n, vec3 v, float a2) {
          if (L.w <= 0.0) return 0.0;
          vec3 ld = L.xyz - wp;
          float dd = dot(ld, ld);
          ld *= inversesqrt(dd);
          float nh = max(dot(n, normalize(ld + v)), 0.0);
          float dn = nh * nh * (a2 - 1.0) + 1.0;
          return L.w * a2 / (3.14159265 * dn * dn) * max(dot(n, ld), 0.0) / (1.0 + dd * 0.004);
        }
        varying vec2 vRoadW;
        float rn(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vn(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(rn(i), rn(i + vec2(1, 0)), f.x), mix(rn(i + vec2(0, 1)), rn(i + vec2(1, 1)), f.x), f.y);
        }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        float wetK = smoothstep(0.05, 0.6, uWet);
        float pn = vn(vRoadW * 0.11) * 0.65 + vn(vRoadW * 0.37) * 0.35;
        float puddle = smoothstep(0.6 - wetK * 0.12, 0.66 - wetK * 0.1, pn) * wetK * PUDDLES;
        diffuseColor.rgb *= 1.0 - wetK * 0.35 - puddle * 0.3;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, WET_ROUGH, wetK);
        roughnessFactor = mix(roughnessFactor, 0.04, puddle);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(mix(normal, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz, puddle));`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // Street lamps mirrored in the wet road. On a wet street every lamp throws a long glowing
        // streak down the road toward you: the microfacet lobe of a glossy surface seen at a grazing
        // angle stretches out along the view. The lamps themselves are not lights here (only their
        // pools are), so each of the nearest few adds this lobe directly; puddles sharpen it to a
        // near-mirror image of the lens.
        if (wetK > 0.0) {
          vec3 wpS = cameraPosition + (vec4(-vViewPosition, 0.0) * viewMatrix).xyz;
          vec3 nW = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
          vec3 vW = normalize(cameraPosition - wpS);
          float ra = max(roughnessFactor, 0.12);
          float a2 = ra * ra * ra * ra;
          vec3 acc = vec3(0.0);
          for (int i = 0; i < ${LAMP_REFL}; i++) acc += vec3(1.0, 0.8, 0.55) * streak(uLampRefl[i], wpS, nW, vW, a2);
          for (int i = 0; i < ${CAR_REFL}; i++) {
            vec4 L = uCarRefl[i];
            acc += (L.w > 0.0 ? vec3(1.0, 0.96, 0.86) : vec3(1.0, 0.07, 0.03)) * streak(vec4(L.xyz, abs(L.w)), wpS, nW, vW, a2);
          }
          float fr = 0.04 + 0.96 * pow(1.0 - max(dot(nW, vW), 0.0), 5.0);
          reflectedLight.directSpecular += min(acc * fr, vec3(40.0)) * wetK * (0.5 + 0.5 * puddle + 0.5 * PUDDLES) * 0.2;
        }`);
  };
}

function roadMaterial(kind: RoadTextureKind, offset: number) {
  const m = new THREE.MeshStandardMaterial({
    map: makeRoadTexture(kind),
    roughness: kind === 'track' ? 1 : 0.9,
    polygonOffset: true,
    polygonOffsetFactor: offset,
    polygonOffsetUnits: offset,
  });
  addWetness(m, 1);
  return m;
}

/**
 * Photoscanned surface detail over the painted road textures: cracked grey asphalt on roads,
 * interlocking cement pavers on footpaths, dry earth on dirt tracks. Albedo, normal map,
 * roughness and cavity AO all come from the scan; lane paint and dust stay from the base texture.
 */
function surfacePBR(m: THREE.MeshStandardMaterial, mode: 'road' | 'foot' | 'track') {
  const set = mode === 'road' ? pbr.asphalt : mode === 'foot' ? pbr.pavers : pbr.ground;
  if (!set) return;
  chainShader(m, `pbr-${mode}`, (shader) => {
    pbrUniforms(shader, 'uP', set);
    const uv = mode === 'foot' ? 'vec2(vMapUv.x * 2.6, vMapUv.y * 4.4) / 2.1' : mode === 'road' ? 'vRoadW / 3.4' : 'vRoadW / 2.6';
    const albedo = mode === 'road'
      ? 'diffuseColor.rgb *= mix(vec3(1.0), pbrS.alb / uPM, 0.85);'
      : mode === 'track'
        ? 'diffuseColor.rgb *= mix(vec3(1.0), pbrS.alb / uPM, 0.8);'
        : `{
            // Cement pavers: mostly grey, some stretches laid in red or ochre ones.
            float l = dot(pbrS.alb, vec3(0.2126, 0.7152, 0.0722));
            // Stretches change along the path (never in a diagonal across it), and differ per street.
            float pick = pbrHash(vec2(floor(vMapUv.y * 4.4 / 17.0), floor(vRoadW.x / 160.0) + floor(vRoadW.y / 160.0) * 7.0) + 0.5);
            vec3 tint = pick < 0.62 ? vec3(1.0, 0.97, 0.92) : pick < 0.86 ? vec3(1.18, 0.66, 0.55) : vec3(1.18, 1.0, 0.66);
            // The painted texture carries the dust, sand drifts and edge grime: keep its light and dark.
            float cl = dot(diffuseColor.rgb, vec3(0.333));
            diffuseColor.rgb = vec3(l) * 2.0 * tint * (0.5 + 1.0 * cl);
          }`;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${pbrDecl('uP')}\n${PBR_GLSL}\nPbrS pbrS; vec2 pbrUv;`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        pbrUv = ${uv};
        pbrS = pbrFetch(uPD, uPN, uPA, pbrUv);
        ${albedo}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, pbrS.arm.g, 0.9);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 n = pbrS.nrm;
          n.xy *= ${mode === 'foot' ? '1.3' : '1.0'} * pbrFade(pbrUv, 2048.0);
          normal = normalize(pbrTBN(normal, -vViewPosition, pbrUv) * n);
        }`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        {
          float ao = mix(1.0, pbrS.arm.r, 0.85);
          reflectedLight.indirectDiffuse *= ao;
          reflectedLight.directDiffuse *= mix(1.0, ao, 0.4);
        }`);
  });
}

function buildRoads(scene: THREE.Scene): THREE.MeshStandardMaterial[] {
  const kinds: RoadTextureKind[] = ['highway', 'main', 'street', 'lane', 'track'];
  const builders = new Map<RoadTextureKind, GeoBuilder>(kinds.map((k) => [k, new GeoBuilder()]));
  const foot = new GeoBuilder();
  const kerb = new GeoBuilder();
  const junc = new GeoBuilder();

  // Incidence count per vertex position, to find junctions.
  const deg = new Map<string, { x: number; z: number; n: number; w: number }>();
  for (const w of ROAD_WAYS) {
    w.pts.forEach((p, i) => {
      const k = `${p.x},${p.z}`;
      const d = deg.get(k) ?? { x: p.x, z: p.z, n: 0, w: 0 };
      d.n += (i > 0 ? 1 : 0) + (i < w.pts.length - 1 ? 1 : 0);
      d.w = Math.max(d.w, w.width);
      deg.set(k, d);
    });
  }
  // Draw lanes first so bigger roads cover them where they meet.
  const order = [...ROAD_WAYS].sort((a, b) => b.cls - a.cls);
  for (const w of order) {
    const tk = texKindFor(w);
    ribbon(builders.get(tk)!, w.pts, w.width, ROAD_Y + (7 - w.cls) * 0.002, w.width * 2, w.width * 0.3);
    if (w.cls <= 4) {
      for (const side of [-1, 1]) {
        ribbon(foot, w.pts, 2.6, FOOT_Y, 4.4, 0, side * (w.width / 2 + 1.25));
        ribbon(kerb, w.pts, 0.32, FOOT_Y + 0.012, 2, 0, side * (w.width / 2 + 0.05));
      }
    }
  }
  for (const d of deg.values()) if (d.n >= 3) disc(junc, d.x, d.z, d.w * 0.56, JUNC_Y);

  const mats: THREE.MeshStandardMaterial[] = [];
  kinds.forEach((k, i) => {
    const mat = roadMaterial(k, -2 - i * 0.2);
    surfacePBR(mat, k === 'track' ? 'track' : 'road');
    mats.push(mat);
    const mesh = new THREE.Mesh(builders.get(k)!.build(), mat);
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    scene.add(mesh);
  });
  const footMat = roadMaterial('footpath', -1);
  surfacePBR(footMat, 'foot');
  const fm = new THREE.Mesh(foot.build(), footMat);
  fm.receiveShadow = true;
  scene.add(fm);
  const kerbMat = new THREE.MeshStandardMaterial({ map: makeKerbTexture(), roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  addWetness(kerbMat, 0, 0.4);
  const km = new THREE.Mesh(kerb.build(), kerbMat);
  km.renderOrder = 2;
  scene.add(km);
  const jMat = roadMaterial('junction', -4);
  jMat.map!.wrapS = THREE.RepeatWrapping;
  surfacePBR(jMat, 'road');
  const jm = new THREE.Mesh(junc.build(), jMat);
  jm.receiveShadow = true;
  jm.renderOrder = 2;
  scene.add(jm);
  mats.push(jMat);
  return mats;
}

// ---------------------------------------------------------------------------------------------
// Land use patches (parks, industrial yards, pitches)
// ---------------------------------------------------------------------------------------------

/** Area kind -> [look, texture ('grass' | 'soil' | none), tint, layer]. Kinds not listed are not drawn. */
const AREA_LOOK: Partial<Record<AreaKind, [string, 'grass' | 'soil' | null, number, number]>> = {
  // Broad satellite land cover first...
  farmland: ['farmland', 'soil', 0xc2cb92, 0],
  scrub: ['scrub', 'soil', 0xcdc19a, 0],
  wood: ['wood', 'soil', 0x92a878, 0],
  grass: ['grass', 'soil', 0xd4e0a6, 1], // open grassland around Bhiwadi is dry for most of the year
  brownfield: ['bare', 'soil', 0xffffff, 1],
  // ...then specific places on top.
  construction: ['bare', 'soil', 0xffffff, 2],
  landfill: ['landfill', 'soil', 0x9d978c, 2],
  park: ['park', 'grass', 0xffffff, 2],
  pitch: ['park', 'grass', 0xffffff, 2],
  playground: ['park', 'grass', 0xffffff, 2],
  cemetery: ['cemetery', 'grass', 0xd9d2b4, 2],
  lot: ['yard', null, 0x8f8a80, 2],
};

/** The parts of a ground patch outside the airfield (the airstrip draws its own grass and paving). */
function outsideAirfield(pts: Vec2[]): Vec2[][] {
  type P = [number, number];
  const half = (poly: P[], f: (q: P) => number): P[] => {
    const out: P[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[(i + poly.length - 1) % poly.length], b = poly[i], fa = f(a), fb = f(b);
      if (fb >= 0 !== fa >= 0) { const t = fa / (fa - fb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
      if (fb >= 0) out.push(b);
    }
    return out;
  };
  let pieces: P[][] = [pts.map((p) => { const l = stripLocal(p.x, p.z); return [l.along, l.across] as P; })];
  for (const r of [STRIP.cleared, STRIP.apron, STRIP.access, STRIP.taxiway]) {
    const a0 = r.a0 - 2, a1 = r.a1 + 2, c0 = r.c0 - 2, c1 = r.c1 + 2;
    pieces = pieces.flatMap((poly) => {
      if (poly.every((q) => q[0] < a0) || poly.every((q) => q[0] > a1) || poly.every((q) => q[1] < c0) || poly.every((q) => q[1] > c1)) return [poly];
      // The outside of the rectangle in four convex parts: both sides, then both ends between them.
      const mid = half(half(poly, (q) => q[1] - c0), (q) => c1 - q[1]);
      return [half(poly, (q) => q[1] - c1), half(poly, (q) => c0 - q[1]), half(mid, (q) => a0 - q[0]), half(mid, (q) => q[0] - a1)].filter((q) => q.length >= 3);
    });
  }
  return pieces.map((poly) => poly.map(([a, c]) => stripPoint(a, c)));
}

function buildAreas(scene: THREE.Scene) {
  // Land use from OpenStreetMap and satellite land cover (tools/bhiwadi/bake-places.mjs), one merged
  // mesh per look. The patches do not write depth and are drawn in layers (renderOrder): broad cover
  // first, specific places (parks, yards, tips) last, so overlaps never z-fight; anything that writes
  // depth on or above the ground (roads, kerbs, buildings, weeds) still shows over them.
  const tex = { grass: makeGrassTexture(), soil: makeSoilTexture() };
  const looks = new Map<string, { mat: THREE.MeshStandardMaterial; layer: number; scale: number; pos: number[]; uv: number[] }>();
  for (const a of AREAS) {
    const spec = AREA_LOOK[a.kind];
    if (!spec) continue;
    const [name, map, color, layer] = spec;
    let look = looks.get(name);
    if (!look) {
      const mat = new THREE.MeshStandardMaterial({
        map: map ? tex[map] : null, color, roughness: map ? 1 : 0.95, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -0.5, polygonOffsetUnits: -0.5,
      });
      look = { mat, layer, scale: map === 'soil' ? 9 : 6, pos: [], uv: [] };
      looks.set(name, look);
    }
    for (const piece of outsideAirfield(a.pts)) {
      const tris = THREE.ShapeUtils.triangulateShape(piece.map((p) => new THREE.Vector2(p.x, p.z)), []);
      for (const t of tris) {
        const [p0, p1, p2] = [piece[t[0]], piece[t[2]], piece[t[1]]];
        // Face up (+Y) whatever the ring's winding.
        const up = (p1.z - p0.z) * (p2.x - p0.x) - (p1.x - p0.x) * (p2.z - p0.z) >= 0;
        for (const p of up ? [p0, p1, p2] : [p0, p2, p1]) {
          look.pos.push(p.x, terrainHeight(p.x, p.z) + 0.012, p.z);
          look.uv.push(p.x / look.scale, p.z / look.scale);
        }
      }
    }
  }
  for (const look of looks.values()) {
    if (!look.pos.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(look.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(look.uv, 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(look.pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    const m = new THREE.Mesh(g, look.mat);
    m.receiveShadow = true;
    m.renderOrder = 1 + look.layer * 0.1;
    scene.add(m);
  }
}

// ---------------------------------------------------------------------------------------------
// Buildings: extruded real footprints, merged per 400 m chunk, with a procedural facade shader
// (Indian houses: painted walls, windows with sunshades, shop shutters and signboards; towers with
// balcony bands; corrugated industrial sheds).
// ---------------------------------------------------------------------------------------------

const KIND_ID: Record<Building['kind'], number> = { house: 0, block: 1, tower: 2, shed: 3, shops: 4 };
const PAINT: Record<Building['kind'], number[]> = {
  house: [0xeadcc0, 0xe8b996, 0xdcb0a4, 0xeed79a, 0xbfcdd4, 0xc9d1b4, 0xefeee6, 0xc98a6c, 0xd6c4c0, 0xb98468, 0xf0e2c8, 0xd9c7a6, 0xe4e0d6, 0xcfc8bb],
  block: [0xe6dccb, 0xcfcac0, 0xe2cda8, 0xd8b9a0, 0xe9e4da],
  tower: [0xefe9dd, 0xe4ddd0, 0xd6d4cf, 0xeadbc4, 0xd9c9b5],
  shed: [0x9aa2a8, 0x6f8fae, 0xd4d4ce, 0x9b6e4e, 0xb9bdbf],
  shops: [0xeadcc0, 0xe8b996, 0xefeee6, 0xeed79a, 0xbfcdd4, 0xd9c7a6, 0xc9c3b8],
};

function makeFacadeMaterial() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.02 });
  const grime = makeGrimeTexture();
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = worldUniforms.uNight;
    shader.uniforms.uWet = worldUniforms.uWet;
    shader.uniforms.uDaylight = worldUniforms.uDaylight;
    shader.uniforms.uGrime = { value: grime };
    const usePbr = !!pbr.plaster;
    if (usePbr) {
      pbrUniforms(shader, 'uPl', pbr.plaster);
      pbrUniforms(shader, 'uDm', pbr.damaged);
      pbrUniforms(shader, 'uCo', pbr.concrete);
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aFacade;\nattribute vec4 aInfo;\nattribute float aWall;\nvarying vec2 vFacade;\nflat varying vec4 vInfo;\nflat varying float vWall;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFacade = aFacade;\nvInfo = aInfo;\nvWall = aWall;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uNight;
        uniform float uWet;
        uniform float uDaylight;
        uniform sampler2D uGrime;
        float fBump = 1.0;
        vec2 fGrimeUv = vec2(0.0);
        varying vec2 vFacade;
        flat varying vec4 vInfo;
        flat varying float vWall;
        // Sin-free hash (stable for large inputs; a sin() hash flickers per pixel on some GPUs).
        float fh(vec3 p) { p = fract(p * 0.1031 + 0.0001 * p.zxy); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
        float box1(float a, float b, float x, float w) { return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }
        float fGlass = 0.0;
        float fLit = 0.0;
        vec3 fGlow = vec3(0.0);
        ${usePbr ? `${pbrDecl('uPl')}\n${pbrDecl('uDm')}\n${pbrDecl('uCo')}\n${PBR_GLSL}` : ''}
        #define FACADE_PBR ${usePbr ? 1 : 0}
        #if FACADE_PBR
        PbrS pbrS = PbrS(vec3(1.0), vec3(0.0, 0.0, 1.0), vec3(1.0, 0.9, 0.0));
        #endif
        vec2 pbrUv = vec2(0.0);
        float pbrK = 0.0;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float kind = vInfo.x, seed = vInfo.y, height = vInfo.z, roof = vInfo.w;
          vec2 f = vFacade;
          // Weathering from a tiling texture: R = blotchy stains, G = rain streaks, B = plaster relief.
          fGrimeUv = f * vec2(0.083, 0.071) + vec2(fract(seed * 0.137), fract(seed * 0.291));
          vec4 gt = texture2D(uGrime, fGrimeUv);
          vec4 gs = texture2D(uGrime, vec2(fGrimeUv.x * 1.7, f.y * 0.018 + seed * 0.05));
          diffuseColor.rgb *= mix(0.84, 1.04, gt.r) * mix(0.86, 1.0, gs.g);
          if (roof > 0.5) {
            // Roof slab: concrete with stains; sheds get corrugated sheet metal.
            float n = fh(vec3(floor(f * 0.7), seed));
            #if FACADE_PBR
            if (!(kind > 2.5 && kind < 3.5)) {
              pbrUv = f / 3.0 + seed * 7.0;
              pbrS = pbrFetch(uCoD, uCoN, uCoA, pbrUv);
              pbrK = 1.0;
            }
            #endif
            if (kind > 2.5 && kind < 3.5) {
              diffuseColor.rgb *= 0.82 + 0.18 * sin(f.x * 6.0 + f.y * 0.0);
            } else {
              diffuseColor.rgb = mix(vec3(0.58, 0.56, 0.52), diffuseColor.rgb, 0.18) * (0.85 + n * 0.12);
              #if FACADE_PBR
              diffuseColor.rgb *= mix(vec3(1.0), pbrS.alb / uCoM, 0.9);
              #endif
            }
          } else {
            float fw = max(fwidth(f.x), fwidth(f.y));
            float far = smoothstep(0.35, 1.4, fw);
            float aa = clamp(fw * 0.6, 0.002, 0.25);
            // Storeys fitted to the building's height above a raised plinth, and bays whose width
            // varies a little from building to building. facadePlan() in JS uses the same numbers
            // for the sunshades, balconies and AC units.
            float g0 = kind > 3.5 ? 0.3 : (kind > 1.5 && kind < 2.5 ? 0.9 : 0.75);
            float floors = max(1.0, floor((height - g0) / 3.0 + 0.3));
            float floorH = min(3.6, (height - g0) / floors);
            float lv = floor((f.y - g0) / floorH);
            float fy = fract((f.y - g0) / floorH);
            float inStorey = step(0.0, lv) * step(lv, floors - 1.0);
            float bayW = (kind < 0.5 ? 3.3 : (kind < 1.5 ? 3.0 : (kind < 2.5 ? 2.7 : (kind < 3.5 ? 6.0 : 3.6)))) * (0.88 + 0.24 * fh(vec3(seed, 4.0, 1.0)));
            float bay = floor(f.x / bayW);
            // The view ray in the wall's own frame (x along the facade, y up, z out of the wall)
            // for the windows' depth. Derivatives here, outside any per-pixel branch.
            vec3 fNrm = normalize(vNormal);
            vec3 fUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
            vec3 fTan = normalize(cross(fUp, fNrm));
            vec3 fvp = -vViewPosition;
            fTan *= sign(dot(dFdx(fvp) * dFdx(f.x) + dFdy(fvp) * dFdy(f.x), fTan) + 1e-9);
            vec3 fRay = normalize(fvp);
            float fx = fract(f.x / bayW);
            float hBay = fh(vec3(bay, lv, seed));
            // Roof parapet above the roof line: plain wall, no windows, with a coping on top.
            float paraH = kind > 1.5 && kind < 2.5 ? 1.1 : 0.95;
            float onPara = step(height + 0.02, f.y);
            float top = height + paraH - f.y;
            vec3 col = diffuseColor.rgb;
            // Paint out here is sun-bleached and filmed with Rajasthan dust: much less saturated
            // than it went on, warmer, and greyer still on older buildings.
            {
              float wl = dot(col, vec3(0.2126, 0.7152, 0.0722));
              float fade = 0.55 - 0.15 * fract(seed * 5.31);
              col = mix(vec3(wl), col, fade) * vec3(1.04, 1.0, 0.93);
            }
            // Two-tone paint, as on most Indian houses: an accent colour on the floor bands, the
            // parapet and the plinth (terracotta, maroon, cement grey or a deeper wall tint).
            float ak = fract(seed * 3.71);
            vec3 accent = ak < 0.25 ? vec3(0.42, 0.16, 0.1) : ak < 0.45 ? vec3(0.3, 0.09, 0.08) : ak < 0.7 ? vec3(0.36, 0.35, 0.33) : col * 0.62;
            // Weathering: darker streaks near the ground and under ledges.
            col *= 0.86 + 0.14 * smoothstep(0.0, 2.2, f.y);
            col *= 0.95 + 0.05 * fh(vec3(floor(f.x * 0.5), floor(f.y * 0.25), seed));
            #if FACADE_PBR
            if (!(kind > 2.5 && kind < 3.5)) {
              // Photoscanned painted plaster under the paint colour. On older houses and shop
              // rows it has fallen away in patches, mostly low down, to the brick underneath.
              pbrUv = f / 1.0 + vec2(fract(seed * 0.37) * 17.0, fract(seed * 0.71) * 9.0);
              pbrK = 1.0 - far;
              // Far walls weigh the scan at zero: skip its six texture reads altogether (pbrS keeps
              // its neutral default). Most of a street view's wall pixels are far ones.
              if (pbrK > 0.002) pbrS = pbrFetch(uPlD, uPlN, uPlA, pbrUv);
              col *= mix(vec3(1.0), pbrS.alb / uPlM, 0.3 * pbrK);
              if (kind < 0.5 || kind > 3.5) {
                // About a third of them are old enough to show it, in a few small patches.
                float old = step(0.68, fract(seed * 7.13));
                float dn = pbrNoise(f * vec2(0.75, 0.95) + seed * 13.0) * 0.7 + pbrNoise(f * 2.3 + 5.0) * 0.3;
                float low = 1.0 - smoothstep(0.3, 2.2, f.y);
                float dmg = smoothstep(0.8, 0.84, dn + low * 0.14 - (1.0 - old) * 0.4) * pbrK;
                if (dmg > 0.001) {
                  PbrS d = pbrFetch(uDmD, uDmN, uDmA, f / 2.2 + seed * 3.0);
                  col = mix(col, d.alb * 1.05, dmg);
                  pbrS.nrm = normalize(mix(pbrS.nrm, d.nrm, dmg));
                  pbrS.arm = mix(pbrS.arm, d.arm, dmg);
                }
              }
            }
            #endif
            if (kind > 2.5 && kind < 3.5) {
              // Industrial shed: corrugated cladding, a band of high windows, big roller doors.
              col *= 0.84 + 0.16 * smoothstep(-0.2, 0.9, sin(f.x * 9.0));
              float band = box1(height - 2.6, height - 1.6, f.y, aa) * box1(0.1, 0.9, fx, aa) * (1.0 - far * 0.6);
              fGlass = band * 0.8;
              float door = step(0.7, fh(vec3(bay, 7.0, seed))) * box1(0.2, 0.8, fx, aa) * box1(0.0, 5.0, f.y, aa);
              col = mix(col, vec3(0.42, 0.44, 0.45) * (0.9 + 0.1 * sin(f.y * 18.0)), door);
              fLit = band * step(0.6, hBay);
            } else {
              float shopFloor = kind > 3.5 ? 1.0 : 0.0;
              float isGround = 1.0 - step(0.5, lv);
              // Side and back walls nobody finished: bare cement plaster, or brick infill between
              // the concrete columns and floor beams of the frame (aWall, see sideFinish()).
              float bare = step(0.5, vWall) * step(vWall, 2.5);
              float streetW = 1.0 - step(0.5, vWall);
              if (bare > 0.5) {
                float cem = 0.5 + 0.08 * gt.r;
                vec3 cement = vec3(cem, cem * 0.98, cem * 0.93) * (0.9 + 0.1 * gs.g);
                col = cement;
                if (vWall > 1.5) {
                  float cy = f.y / 0.085;
                  float row = floor(cy);
                  float along = f.x / 0.235 + row * 0.5;
                  float mortar = max(1.0 - smoothstep(0.0, 0.16, fract(cy)), 1.0 - smoothstep(0.0, 0.07, fract(along)));
                  float tone = fh(vec3(row, floor(along), seed));
                  vec3 brk = mix(vec3(0.4, 0.17, 0.1) * (0.8 + 0.35 * tone), vec3(0.34, 0.2, 0.14), far);
                  vec3 brick = mix(brk, vec3(0.55, 0.53, 0.49), mortar * 0.75 * (1.0 - far));
                  float beam = box1(-0.05, 0.32, fract((f.y - g0 + 0.16) / floorH) * floorH, aa);
                  float colm = box1(-0.02, 0.32, fract(f.x / (bayW * 2.0)) * bayW * 2.0, aa);
                  col = mix(brick, cement * 0.92, clamp(beam + colm, 0.0, 1.0));
                }
                // Raw cement is smoother than sand-faced paint, and brick has its own relief.
                pbrK *= vWall > 1.5 ? 0.15 : 0.6;
              }
              // Window shape, one per building: classic casements, wide sliding windows, tall
              // narrow ones, or casements with a fanlight; towers get wide strips.
              float st = fh(vec3(seed, 21.0, 3.0));
              vec4 wr = kind > 1.5 && kind < 2.5 ? vec4(0.10, 0.90, 0.30, 0.76)
                : st < 0.4 ? vec4(0.24, 0.76, 0.30, 0.76)
                : st < 0.65 ? vec4(0.14, 0.86, 0.32, 0.74)
                : st < 0.85 ? vec4(0.31, 0.69, 0.22, 0.80)
                : vec4(0.20, 0.80, 0.28, 0.79);
              // Houses skip some bays; towers and blocks are regular.
              float present = (kind < 0.5 ? step(0.28, hBay) : (kind < 1.5 ? step(0.08, hBay) : 1.0)) * inStorey * (bare > 0.5 ? step(0.5, hBay) : 1.0);
              // Front doors and garage shutters in a few ground-floor bays of a house's street face.
              // At most one bay in four, and only some of those (see doorBay() in JS).
              float dk = fh(vec3(bay, 77.0, seed));
              float dslot = step(abs(mod(bay + floor(fh(vec3(seed, 77.0, 1.0)) * 4.0), 4.0)), 0.5);
              float doorBay = kind < 0.5 ? streetW * step(-0.5, lv) * step(lv, 0.5) * dslot * step(dk, 0.75) : 0.0;
              present *= 1.0 - doorBay;
              float wx = box1(wr.x, wr.y, fx, aa / bayW);
              float wy = box1(wr.z, wr.w, fy, aa / floorH);
              float win = wx * wy * present * (1.0 - shopFloor * isGround);
              // Sunshade ledge (chajja) above each window and floor slab lines.
              float ledge = box1(wr.w + 0.02, wr.w + 0.08, fy, aa / floorH) * box1(wr.x - 0.06, wr.y + 0.06, fx, aa / bayW) * present;
              float slab = kind > 1.5 && kind < 2.5 ? box1(0.0, 0.07, fy, aa / floorH) : 0.0;
              // Shops: rolling shutters or lit glass fronts, with bright signboards above.
              float shutter = 0.0, sign = 0.0, front = 0.0;
              if (shopFloor > 0.5) {
                float g0 = box1(0.0, 2.6, f.y, aa);
                float sh = fh(vec3(bay, 3.0, seed));
                shutter = g0 * box1(0.06, 0.94, fx, aa / bayW) * step(0.45, sh);
                front = g0 * box1(0.06, 0.94, fx, aa / bayW) * (1.0 - step(0.45, sh));
                sign = box1(2.7, 3.55, f.y, aa);
                float sc = fh(vec3(floor(f.x / (bayW * 2.0)), 9.0, seed));
                vec3 signCol = sc < 0.2 ? vec3(0.85, 0.15, 0.12) : sc < 0.4 ? vec3(0.1, 0.35, 0.75) : sc < 0.6 ? vec3(0.95, 0.75, 0.1) : sc < 0.8 ? vec3(0.1, 0.55, 0.3) : vec3(0.92, 0.92, 0.9);
                col = mix(col, signCol, sign);
                // Corrugated steel shutter: rounded ribs every 8 cm, darker toward the foot where it
                // is scuffed, a bottom rail with the padlock hasps; some painted the shop's colour.
                float rib = fract(f.y * 12.5);
                float ribS = 0.78 + 0.22 * smoothstep(0.0, 0.5, rib) * (1.0 - smoothstep(0.7, 1.0, rib)) * (1.0 - far);
                vec3 shCol = fh(vec3(bay, 4.0, seed)) < 0.3 ? signCol * 0.75 + 0.08 : vec3(0.55, 0.57, 0.58);
                vec3 shutterCol = shCol * ribS * mix(0.72, 1.0, smoothstep(0.0, 0.9, f.y));
                shutterCol = mix(shutterCol, vec3(0.2, 0.2, 0.21), box1(0.0, 0.14, f.y, aa));
                shutterCol = mix(shutterCol, vec3(0.12), box1(0.05, 0.11, f.y, aa) * (box1(0.3, 0.36, fx, aa / bayW) + box1(0.64, 0.7, fx, aa / bayW)));
                col = mix(col, shutterCol, shutter);
                col = mix(col, vec3(0.16, 0.14, 0.12), front);
                // An open shop at night reads as a lit room, not a light box: a tube light under
                // the lintel, shelves stacked with goods in silhouette, the floor dimmer, and every
                // shop a little different (warm bulbs or cool tube lights, brighter or dimmer).
                float sk = fh(vec3(bay, 5.0, seed));
                vec3 roomCol = mix(vec3(1.0, 0.8, 0.5), vec3(0.85, 0.92, 1.0), step(0.6, sk));
                float shelves = 0.55 + 0.45 * smoothstep(0.35, 0.5, fract(f.y * 2.4)) * (0.6 + 0.4 * step(0.12, fract(fx * 3.0)));
                float depth = 0.35 + 0.65 * smoothstep(0.2, 2.3, f.y);
                float tube = box1(2.28, 2.4, f.y, aa) * box1(0.2, 0.8, fx, aa / bayW);
                fGlow += front * roomCol * ((0.12 + uNight * 0.42) * (0.6 + 0.8 * sk) * shelves * depth + tube * uNight * 2.2);
                fGlow += sign * signCol * uNight * 0.35;
                pbrK *= 1.0 - clamp(shutter + front + sign, 0.0, 1.0);
              }
              // Floor bands (the slab edge shows as a projecting band) and the parapet coping in the
              // accent colour; a cement plinth along the base.
              float band = (kind < 1.5 || kind > 3.5) ? box1(-0.02, 0.06, fy, aa / floorH) * step(0.5, lv) : 0.0;
              float coping = box1(-0.1, 0.12, top, aa) + onPara * box1(0.12, 0.3, top, aa) * 0.6;
              float accentK = ((kind < 1.5 || kind > 3.5) ? 1.0 : 0.35) * (1.0 - bare);
              col = mix(col, accent, clamp(band * 0.85 + coping * 0.7, 0.0, 1.0) * accentK);
              col = mix(col, col * 1.12 + 0.04, box1(-0.1, 0.06, top, aa));
              col = mix(col, vec3(0.42, 0.41, 0.39), box1(-1.0, g0, f.y, aa) * (1.0 - shopFloor));
              if (doorBay > 0.5) {
                float garage = step(0.5, dk);
                float dw = garage > 0.5 ? min(2.7, bayW - 0.5) : 1.1;
                float dh = garage > 0.5 ? 2.5 : 2.2;
                float lx = (fx - 0.5) * bayW, ly = f.y - g0;
                float dm = box1(-dw * 0.5, dw * 0.5, lx, aa) * box1(-0.6, dh, ly, aa);
                float jamb = dm - box1(-dw * 0.5 + 0.07, dw * 0.5 - 0.07, lx, aa) * box1(-0.6, dh - 0.07, ly, aa);
                float dc = fh(vec3(seed, 31.0, 7.0));
                vec3 doorCol = dc < 0.35 ? vec3(0.26, 0.15, 0.08) : dc < 0.6 ? vec3(0.1, 0.22, 0.16) : dc < 0.8 ? vec3(0.12, 0.16, 0.3) : vec3(0.45, 0.12, 0.08);
                vec3 dcol;
                if (garage > 0.5) {
                  // Rolling shutter: grey or painted ribs, a lock bar at the foot.
                  vec3 sc = mix(vec3(0.5, 0.52, 0.53), doorCol * 1.6, step(0.5, dc));
                  dcol = sc * (0.82 + 0.18 * smoothstep(0.2, 0.8, fract(ly * 7.0))) * mix(0.75, 1.0, smoothstep(0.0, 0.4, ly));
                  dcol = mix(dcol, vec3(0.2), box1(0.12, 0.2, ly, aa));
                } else {
                  // Panelled door in two leaves, with a brass handle.
                  float panel = box1(-0.46, -0.06, lx, aa) + box1(0.06, 0.46, lx, aa);
                  panel *= box1(0.15, 0.95, ly, aa) + box1(1.1, 2.0, ly, aa);
                  dcol = doorCol * (0.85 + 0.25 * clamp(panel, 0.0, 1.0));
                  dcol = mix(dcol, doorCol * 0.6, box1(-0.025, 0.025, lx, aa));
                  dcol = mix(dcol, vec3(0.7, 0.55, 0.25), box1(0.08, 0.13, lx, aa) * box1(1.0, 1.07, ly, aa));
                }
                dcol = mix(dcol, vec3(0.78, 0.76, 0.72), clamp(jamb, 0.0, 1.0) * 0.8);
                col = mix(col, dcol, dm * (1.0 - far * 0.5));
                pbrK *= 1.0 - dm; // painted steel and timber, not plaster
                // A step up from the street.
                col = mix(col, vec3(0.6, 0.58, 0.54), box1(-dw * 0.5 - 0.15, dw * 0.5 + 0.15, lx, aa) * box1(0.1, g0, f.y, aa) * (1.0 - garage));
              }
              col *= 1.0 - ledge * 0.25 - slab * -0.15;
              // Rain streaks: dirt washed down from each sill and sunshade, fading below.
              float sx = box1(wr.x - 0.02, wr.y + 0.02, fx, aa / bayW) * present;
              float drip = (1.0 - smoothstep(0.0, 0.32, fy)) * sx;
              float streakN = fh(vec3(floor(f.x * 4.0), lv, seed));
              col *= 1.0 - drip * (0.08 + 0.12 * streakN) * (1.0 - win) * (1.0 - far) * (1.0 - onPara);
              win *= (1.0 - far) * (1.0 - onPara);
              ledge *= 1.0 - onPara;
              // Sill below each window.
              col = mix(col, col * 1.18 + 0.05, box1(wr.z - 0.045, wr.z, fy, aa / floorH) * box1(wr.x - 0.04, wr.y + 0.04, fx, aa / bayW) * present * (1.0 - far) * (1.0 - onPara));
              // A painted surround round the opening on some buildings.
              float sk2 = fh(vec3(seed, 13.0, 5.0));
              float surround = step(0.6, sk2) * (1.0 - bare) * present * (1.0 - shopFloor * isGround) * (1.0 - onPara) * (1.0 - far)
                * box1(wr.x - 0.035, wr.y + 0.035, fx, aa / bayW) * box1(wr.z - 0.03, wr.w + 0.03, fy, aa / floorH) * (1.0 - wx * wy);
              col = mix(col, sk2 < 0.8 ? vec3(0.86, 0.84, 0.8) : accent, surround * 0.9);
              // Fabricator's paint for grilles and some frames: green, blue, brown or black.
              float gk = fh(vec3(seed, 2.0, 9.0));
              vec3 grilleCol = gk < 0.3 ? vec3(0.08, 0.2, 0.12) : gk < 0.55 ? vec3(0.08, 0.13, 0.25) : gk < 0.8 ? vec3(0.22, 0.12, 0.07) : vec3(0.06, 0.06, 0.06);
              // Lights on in some rooms at night: a warm bulb or a cool tube light.
              float litK = step(0.55, fh(vec3(bay, lv, seed + 3.1))) * (0.45 + 0.55 * fh(vec3(bay, lv, seed + 5.7)));
              vec3 lamp = mix(vec3(1.0, 0.72, 0.42), vec3(0.8, 0.9, 1.0), step(0.5, fh(vec3(bay, lv, seed + 9.9))));
              // Far away a window is dark glass with a flat glow; close up it opens into a room.
              vec3 winCol = vec3(0.035, 0.04, 0.045);
              vec3 winGlow = lamp * uNight * litK * 0.42 + vec3(0.022, 0.024, 0.026) * uDaylight;
              float glassK = 1.0;
              float nearK = (1.0 - smoothstep(0.06, 0.2, fw)) * step(0.002, win);
              if (nearK > 0.0) {
                float lx = fx * bayW, ly = fy * floorH;
                float x0 = wr.x * bayW, x1 = wr.y * bayW, y0 = wr.z * floorH, y1 = wr.w * floorH;
                vec3 rt = vec3(dot(fRay, fTan), dot(fRay, fUp), dot(fRay, fNrm));
                rt.z = min(rt.z, -0.05);
                rt.x = rt.x >= 0.0 ? max(rt.x, 1e-4) : min(rt.x, -1e-4);
                rt.y = rt.y >= 0.0 ? max(rt.y, 1e-4) : min(rt.y, -1e-4);
                // Reveal: the glass sits R into the wall. At an angle you see the plastered jamb on
                // one side, the shadowed soffit above or the sill below.
                float R = kind > 1.5 && kind < 2.5 ? 0.12 : 0.2;
                float tg = R / -rt.z;
                vec2 g = vec2(lx, ly) + rt.xy * tg;
                float gk2 = box1(x0, x1, g.x, aa) * box1(y0, y1, g.y, aa);
                float txr = ((rt.x > 0.0 ? x1 : x0) - lx) / rt.x;
                float tyr = ((rt.y > 0.0 ? y1 : y0) - ly) / rt.y;
                vec3 reveal = col * (txr < tyr ? 0.68 : (rt.y > 0.0 ? 0.4 : 1.0));
                // The room behind (interior mapping): a box from the glass back to a wall 3-5.5 m
                // in, floor to ceiling of this storey, one or two bays wide.
                float pairK = fh(vec3(floor(bay * 0.5), lv, seed + 2.3));
                float rx0 = (pairK < 0.45 ? (floor(bay * 0.5) * 2.0 - bay) * bayW : 0.0) + 0.1;
                float rx1 = rx0 - 0.2 + (pairK < 0.45 ? 2.0 : 1.0) * bayW;
                float Dp = 3.0 + 2.5 * fh(vec3(bay, lv, seed + 4.1));
                float CH = floorH - 0.15;
                vec3 o = vec3(g, -R);
                float tX = ((rt.x > 0.0 ? rx1 : rx0) - o.x) / rt.x;
                float tY = ((rt.y > 0.0 ? CH : 0.0) - o.y) / rt.y;
                float tZ = (-R - Dp - o.z) / rt.z;
                float t = min(min(tX, tY), tZ);
                vec3 h = o + rt * t;
                float depthK = clamp((-h.z - R) / Dp, 0.0, 1.0);
                float rk = fh(vec3(bay, lv, seed + 6.6));
                vec3 alb = rk < 0.22 ? vec3(0.8, 0.78, 0.72) : rk < 0.42 ? vec3(0.6, 0.72, 0.8) : rk < 0.56 ? vec3(0.64, 0.77, 0.6) : rk < 0.7 ? vec3(0.86, 0.66, 0.62) : rk < 0.86 ? vec3(0.86, 0.8, 0.6) : vec3(0.72, 0.68, 0.8);
                float tube = 0.0;
                if (t == tZ) {
                  // Back wall: a doorway into the next room, a steel almirah or a picture.
                  vec2 bw = vec2((h.x - rx0) / (rx1 - rx0), h.y / CH);
                  float k2 = fh(vec3(bay, lv, seed + 8.2));
                  alb = mix(alb, vec3(0.04), box1(0.6, 0.85, bw.x, 0.01) * box1(-1.0, 0.72, bw.y, 0.01) * step(k2, 0.4));
                  alb = mix(alb, vec3(0.34, 0.37, 0.35), box1(0.1, 0.4, bw.x, 0.01) * box1(-1.0, 0.66, bw.y, 0.01) * step(0.4, k2) * step(k2, 0.78));
                  alb = mix(alb, vec3(0.55, 0.22, 0.18), box1(0.22, 0.36, bw.x, 0.005) * box1(0.52, 0.7, bw.y, 0.005) * step(0.78, k2));
                  tube = box1(0.32, 0.62, bw.x, 0.01) * box1(0.84, 0.87, bw.y, 0.004);
                } else if (t == tX) {
                  alb *= 0.86;
                } else if (rt.y > 0.0) {
                  alb = vec3(0.84, 0.83, 0.8);
                } else {
                  alb = vec3(0.45, 0.4, 0.34) * (0.88 + 0.12 * fh(vec3(floor(h.x * 1.6), floor(h.z * 1.6), seed)));
                }
                float edge = min(min(h.x - rx0, rx1 - h.x), min(h.y, CH - h.y));
                float ao = 0.6 + 0.4 * smoothstep(0.0, 0.45, edge);
                // Daylight falls in through the window and dies away into the room.
                float nearW = 1.0 - depthK;
                vec3 room = alb * ao * (vec3(uDaylight * (0.06 + 0.17 * nearW * nearW)) + lamp * (uNight * litK * (0.32 + 0.2 * nearW)));
                room += lamp * tube * uNight * litK * 2.5;
                // Curtains just behind the glass: drawn to the sides, or shut.
                vec2 wp = vec2((g.x - x0) / (x1 - x0), (g.y - y0) / (y1 - y0));
                float ck = fh(vec3(bay, lv, seed + 7.7));
                vec3 curtain = ck < 0.3 ? vec3(0.55, 0.42, 0.3) : ck < 0.5 ? vec3(0.62, 0.6, 0.55) : ck < 0.68 ? vec3(0.5, 0.2, 0.18) : ck < 0.84 ? vec3(0.25, 0.32, 0.5) : vec3(0.7, 0.62, 0.4);
                float side = 0.12 + 0.22 * fract(ck * 7.3);
                float cm = ck < 0.62 ? (1.0 - smoothstep(side - 0.03, side, wp.x)) + smoothstep(1.0 - side, 1.03 - side, wp.x) : (ck < 0.8 ? 1.0 : 0.0);
                cm = clamp(cm, 0.0, 1.0) * step(0.3, fract(ck * 3.1 + seed));
                float folds = 0.78 + 0.22 * sin(wp.x * 55.0 + ck * 10.0);
                room = mix(room, curtain * folds * (vec3(uDaylight * 0.24) + lamp * uNight * litK * 0.6), cm);
                // Frame on the glass plane: border, the meeting rail of the sashes or sliding
                // panes, and a fanlight transom on some.
                float fwm = 0.05;
                float frameM = 1.0 - box1(x0 + fwm, x1 - fwm, g.x, aa) * box1(y0 + fwm, y1 - fwm, g.y, aa);
                frameM += box1((x0 + x1) * 0.5 - fwm * 0.5, (x0 + x1) * 0.5 + fwm * 0.5, g.x, aa);
                frameM += step(0.65, st) * box1(y0 + (y1 - y0) * 0.74, y0 + (y1 - y0) * 0.74 + fwm, g.y, aa);
                frameM = clamp(frameM, 0.0, 1.0);
                vec3 frameCol = st < 0.4 ? grilleCol * 1.3 + 0.05 : st < 0.65 ? vec3(0.66, 0.68, 0.7) : st < 0.85 ? vec3(0.32, 0.2, 0.11) : vec3(0.82, 0.82, 0.8);
                vec3 nearCol = mix(reveal, mix(vec3(0.012), frameCol, frameM), gk2);
                vec3 nearGlow = room * (1.0 - frameM) * gk2;
                winCol = mix(winCol, nearCol, nearK);
                winGlow = mix(winGlow, nearGlow, nearK);
                glassK = mix(1.0, gk2 * (1.0 - frameM), nearK);
              }
              // Steel grille in the outer face of the opening (houses, blocks, shop rows), on most.
              float gm = 0.0;
              if (kind < 1.5 || kind > 3.5) {
                vec2 wf = vec2((fx - wr.x) / (wr.y - wr.x), (fy - wr.z) / (wr.w - wr.z));
                float gt = fh(vec3(seed, 5.0, 2.0));
                float bars = gt < 0.22 ? 0.0 : gt < 0.72
                  ? box1(0.42, 0.58, fract(wf.x * 7.0), 0.06) + box1(0.45, 0.55, fract(wf.y * 3.0), 0.08)
                  : box1(0.44, 0.56, fract(wf.x * 6.0), 0.06) + box1(0.44, 0.56, fract(wf.y * 5.0), 0.06);
                gm = clamp(bars, 0.0, 1.0) * 0.9 * (1.0 - far);
              }
              winCol = mix(winCol, grilleCol, gm);
              col = mix(col, winCol, win);
              pbrK *= 1.0 - win;
              fGlass = win * glassK * (1.0 - gm);
              fGlow += winGlow * win * (1.0 - gm);
              fBump = 1.0 - win;
              fLit = 0.0;
              col = mix(col, col * 0.78, far * 0.5);
              fLit = mix(fLit, 0.3, far * step(0.5, kind) * 0.0);
            }
            diffuseColor.rgb = col;
          }
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          // Plaster relief: derivative bump from the grime texture's B channel (three's perturbNormalArb).
          vec3 dpdx = dFdx(-vViewPosition), dpdy = dFdy(-vViewPosition);
          vec2 buv = fGrimeUv * 1.5;
          // Slope from neighbouring texels (central differences), carried to screen space by the
          // UV derivatives. Differentiating the sampled height itself (dFdx(texture)) is constant
          // across each magnified texel, which up close shades the wall into blocky steps.
          const float BE = 1.0 / 256.0;
          vec2 hg = vec2(
            texture2D(uGrime, buv + vec2(BE, 0.0)).b - texture2D(uGrime, buv - vec2(BE, 0.0)).b,
            texture2D(uGrime, buv + vec2(0.0, BE)).b - texture2D(uGrime, buv - vec2(0.0, BE)).b) / (2.0 * BE);
          float hx = dot(hg, dFdx(buv)), hy = dot(hg, dFdy(buv));
          // Fade out once a texel shrinks below ~2 pixels, before it can shimmer.
          float bfade = 1.0 - smoothstep(0.0025, 0.007, length(fwidth(buv)));
          vec3 r1 = cross(dpdy, normal), r2 = cross(normal, dpdx);
          float det = dot(dpdx, r1);
          vec3 grad = sign(det) * (hx * r1 + hy * r2);
          normal = normalize(mix(normal, normalize(abs(det) * normal - grad * 0.12), fBump * bfade * (1.0 - vInfo.w * 0.5)));
          #if FACADE_PBR
          vec3 pn = pbrS.nrm;
          // Sand-faced plaster is fine-grained: a gentle relief on walls, the full scan on roof slabs.
          pn.xy *= (vInfo.w > 0.5 ? 1.4 : 0.1) * pbrK * fBump * pbrFade(pbrUv, 2048.0);
          normal = normalize(pbrTBN(normal, -vViewPosition, pbrUv) * pn);
          #endif
        }`,
      )
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        #if FACADE_PBR
        {
          float ao = mix(1.0, pbrS.arm.r, (vInfo.w > 0.5 ? 0.8 : 0.2) * pbrK * fBump);
          reflectedLight.indirectDiffuse *= ao;
          reflectedLight.directDiffuse *= mix(1.0, ao, 0.35);
        }
        #endif`)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.3, fGlass);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n#if FACADE_PBR\nroughnessFactor = mix(roughnessFactor, pbrS.arm.g, 0.8 * pbrK);\n#endif\nroughnessFactor = mix(roughnessFactor, 0.06, fGlass);\nroughnessFactor = mix(roughnessFactor, 0.3, uWet * 0.5);')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += fGlass * fLit * uNight * vec3(1.0, 0.72, 0.4) * 0.62;
        totalEmissiveRadiance += fGlow;`,
      );
  };
  mat.customProgramCacheKey = () => `bhiwadi-facade-3-${pbr.plaster ? 'pbr' : 'flat'}`;
  return mat;
}

/** Tiling weathering texture: R stains, G vertical rain streaks, B fine plaster relief. */
function makeGrimeTexture() {
  const N = 256;
  const data = new Uint8Array(N * N * 4);
  const r = rng(1717);
  const lattice = (n: number) => { const a = new Float32Array(n * n); for (let i = 0; i < a.length; i++) a[i] = r(); return a; };
  const noise = (lat: Float32Array, n: number, x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const at = (i: number, j: number) => lat[(((j % n) + n) % n) * n + (((i % n) + n) % n)];
    const sx = xf * xf * (3 - 2 * xf), sy = yf * yf * (3 - 2 * yf);
    return (at(xi, yi) * (1 - sx) + at(xi + 1, yi) * sx) * (1 - sy) + (at(xi, yi + 1) * (1 - sx) + at(xi + 1, yi + 1) * sx) * sy;
  };
  const L = [4, 8, 16, 32, 64].map((n) => ({ n, lat: lattice(n) }));
  const streakCols = new Float32Array(N);
  for (let i = 0; i < N; i++) streakCols[i] = r() < 0.12 ? 0.4 + r() * 0.6 : 0;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = x / N, v = y / N;
      // Broad, soft stains (only the low octaves, so nothing reads as blocks up close).
      const st = noise(L[0].lat, L[0].n, u * 4, v * 4) * 0.62 + noise(L[1].lat, L[1].n, u * 8, v * 8) * 0.28 + noise(L[2].lat, L[2].n, u * 16, v * 16) * 0.1;
      const stain = Math.min(1, Math.max(0, (st - 0.2) * 1.5));
      // Streaks: columns that fade downwards with noise.
      let streak = 0;
      for (let k = -1; k <= 1; k++) streak = Math.max(streak, streakCols[(x + k + N) % N] * (k === 0 ? 1 : 0.5));
      streak *= 0.5 + 0.5 * noise(L[2].lat, L[2].n, u * 16, v * 3);
      const fine = noise(L[4].lat, L[4].n, u * 64, v * 64) * 0.6 + noise(L[3].lat, L[3].n, u * 32, v * 32) * 0.4;
      const i = (y * N + x) * 4;
      data[i] = stain * 255;
      data[i + 1] = (1 - streak) * 255;
      data[i + 2] = fine * 255;
      data[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

function hash01(x: number, z: number) {
  let h = Math.imul(Math.round(x * 10) | 0, 374761393) ^ Math.imul(Math.round(z * 10) | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

interface Chunk { pos: number[]; nor: number[]; col: number[]; fac: number[]; info: number[]; wall: number[] }
const newChunk = (): Chunk => ({ pos: [], nor: [], col: [], fac: [], info: [], wall: [] });

function chunkGeometry(c: Chunk) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(c.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(c.nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(c.col, 3));
  g.setAttribute('aFacade', new THREE.Float32BufferAttribute(c.fac, 2));
  g.setAttribute('aInfo', new THREE.Float32BufferAttribute(c.info, 4));
  g.setAttribute('aWall', new THREE.Float32BufferAttribute(c.wall, 1));
  g.computeBoundingSphere();
  return g;
}

/**
 * Wall finish codes (aWall): 0 the street face, painted; 1 a side or back wall in bare cement
 * plaster; 2 a side wall of exposed brick in a concrete frame; 3 a side wall painted like the front.
 * Most houses and shop rows only finish the face the street sees.
 */
function sideFinish(kind: number, r: number) {
  if (kind === 0 || kind === 4) return r < 0.42 ? 1 : r < 0.68 ? 2 : 3;
  if (kind === 1) return r < 0.25 ? 1 : 3;
  return 3;
}
/** True if a road lies within ~25 m in front of a wall (midpoint m, outward normal n). */
function facesStreet(mx: number, mz: number, nx: number, nz: number) {
  for (const d of [2.5, 7, 13, 20, 26]) if (onRoad(mx + nx * d, mz + nz * d, 0.5)) return true;
  return false;
}

/** Matches the facade shader's fh() hash so details line up with the painted windows. */
function fhJs(x: number, y: number, z: number) {
  const fr = (v: number) => v - Math.floor(v);
  let px = fr(x * 0.1031 + 0.0001 * z), py = fr(y * 0.1031 + 0.0001 * x), pz = fr(z * 0.1031 + 0.0001 * y);
  const d = px * (pz + 31.32) + py * (py + 31.32) + pz * (px + 31.32);
  px += d; py += d; pz += d;
  return fr((px + py) * pz);
}

/**
 * Facade props collected while building walls (the parts are in FacadeKit / the Blender kit):
 * AC units under windows, balconies, chajjas, grille cages, shutter boxes, awnings, washing,
 * dishes and downpipes. Colours, where a list has them, are the instance colours of the part's
 * painted surfaces.
 */
interface FacadeDetails {
  ac: THREE.Matrix4[];
  balcony: THREE.Matrix4[];
  /** Balcony colours (the building's paint). */
  balcCol: THREE.Color[];
  /** Projecting concrete sunshades (chajjas) over windows, and their colours. */
  chajja: THREE.Matrix4[];
  chajjaCol: THREE.Color[];
  /** Projecting MS grille cages over windows, in the building's grille paint (as the shader's). */
  grille: THREE.Matrix4[];
  grilleCol: THREE.Color[];
  /** Rolling-shutter housings over shop fronts and garage doors, in the shutter's colour. */
  shutterBox: THREE.Matrix4[];
  shutterCol: THREE.Color[];
  /** Fibreglass or tin awnings over open shop fronts and over some houses' windows. */
  awning: THREE.Matrix4[];
  awningCol: THREE.Color[];
  /** Washing hung out on balconies (in the balcony's frame). */
  clothes: THREE.Matrix4[];
  /** DTH dishes on balcony rails and beside upper windows. */
  dish: THREE.Matrix4[];
  /** Rainwater downpipes down street faces, and their colours. */
  pipe: THREE.Matrix4[];
  pipeCol: THREE.Color[];
}
const newFacadeDetails = (): FacadeDetails => ({
  ac: [], balcony: [], balcCol: [], chajja: [], chajjaCol: [], grille: [], grilleCol: [], shutterBox: [], shutterCol: [],
  awning: [], awningCol: [], clothes: [], dish: [], pipe: [], pipeCol: [],
});
const BAY_W = [3.3, 3.0, 2.7, 6.0, 3.6];

/**
 * The facade shader's layout, in JS: storeys fitted to the wall height (`wallH` = building height
 * + 0.3, from the sunk base) above a plinth, the bay width and the window opening (fractions of the
 * bay and storey). Must match makeFacadeMaterial() so sunshades and balconies line up with windows.
 */
/** The facade shader's door bays on a house's street face (ground floor). */
function doorBay(bay: number, seed: number) {
  const slot = ((bay + Math.floor(fhJs(Math.fround(seed), 77, 1) * 4)) % 4 + 4) % 4 === 0;
  return slot && fhJs(bay, 77, seed) < 0.75;
}

function facadePlan(kind: number, seed: number, wallH: number) {
  const s = Math.fround(seed);
  const g0 = kind === 4 ? 0.3 : kind === 2 ? 0.9 : 0.75;
  const floors = Math.max(1, Math.floor((wallH - g0) / 3.0 + 0.3));
  const floorH = Math.min(3.6, (wallH - g0) / floors);
  const bayW = BAY_W[kind] * (0.88 + 0.24 * fhJs(s, 4, 1));
  const st = fhJs(s, 21, 3);
  const wr = kind === 2 ? [0.1, 0.9, 0.3, 0.76] : st < 0.4 ? [0.24, 0.76, 0.3, 0.76] : st < 0.65 ? [0.14, 0.86, 0.32, 0.74] : st < 0.85 ? [0.31, 0.69, 0.22, 0.8] : [0.2, 0.8, 0.28, 0.79];
  return { g0, floors, floorH, bayW, wr };
}

function addBuildingGeometry(c: Chunk, b: Building, color: THREE.Color, seed: number, details?: FacadeDetails, allStreet = false) {
  const base = Math.min(...b.pts.map((p) => terrainHeight(p.x, p.z))) - 0.3;
  const top = base + 0.3 + b.height;
  const kind = KIND_ID[b.kind];
  // Flat roofs have a parapet wall round the edge (sheds have pitched sheet roofs, no parapet).
  const para = kind === 3 ? 0 : kind === 2 ? 1.1 : 0.95;
  const wallTop = top + para;
  const info = [kind, seed, b.height + 0.3, 0];
  const finish = allStreet ? 0 : sideFinish(kind, fhJs(Math.fround(seed), 17, 29));
  const n = b.pts.length;
  let u = 0;
  let wallCode = 0;
  const push = (x: number, y: number, z: number, nx: number, nz: number, fu: number, fv: number, roof: number, ny = roof ? 1 : 0) => {
    c.pos.push(x, y, z);
    c.nor.push(nx, ny, nz);
    c.col.push(color.r, color.g, color.b);
    c.fac.push(fu, fv);
    c.info.push(info[0], info[1], info[2], roof);
    c.wall.push(roof ? 0 : wallCode);
  };
  /** A vertical wall quad from a to b, facing (nx, nz), facade coordinates u fu0..fu1 and v from y - base. */
  const wallQuad = (ax: number, az: number, bx: number, bz: number, y0: number, y1: number, nx: number, nz: number, fu0: number, fu1: number) => {
    const A = [ax, y0, az, fu0, y0 - base], B = [bx, y0, bz, fu1, y0 - base], C = [bx, y1, bz, fu1, y1 - base], D = [ax, y1, az, fu0, y1 - base];
    const cx = (B[1] - A[1]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[1] - A[1]);
    const cz = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
    const tri = cx * nx + cz * nz > 0 ? [A, B, C, A, C, D] : [A, C, B, A, D, C];
    for (const v of tri) push(v[0], v[1], v[2], nx, nz, v[3], v[4], 0);
  };
  /** A horizontal quad (corners in order), facing up (+1) or down (-1), drawn as roof concrete. */
  const flatQuad = (q: Vec2[], y: number, facing: 1 | -1) => {
    const cy = (q[2].x - q[0].x) * (q[1].z - q[0].z) - (q[1].x - q[0].x) * (q[2].z - q[0].z);
    const order = cy * facing > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
    for (const k of order) push(q[k].x, y, q[k].z, 0, 0, q[k].x, q[k].z, 1, facing);
  };
  // Many houses push their upper storeys out over the street (a cantilevered projection).
  const plan = facadePlan(kind, seed, b.height + 0.3);
  const PROJ = 0.75;
  const projects = kind === 0 && !allStreet && plan.floors >= 2 && fhJs(Math.fround(seed), 41, 3) < 0.4;
  for (let i = 0; i < n; i++) {
    const p0 = b.pts[i], p1 = b.pts[(i + 1) % n];
    const dx = p1.x - p0.x, dz = p1.z - p0.z, len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    // Outward normal for a counter-clockwise footprint in (x, z).
    let nx = dz / len, nz = -dx / len;
    // Verify with a point just outside the edge.
    const mx = (p0.x + p1.x) / 2 + nx * 0.05, mz = (p0.z + p1.z) / 2 + nz * 0.05;
    if (inside(b.pts, mx, mz)) { nx = -nx; nz = -nz; }
    const u0 = u, u1 = u + len;
    u = u1;
    const street = allStreet || facesStreet((p0.x + p1.x) / 2, (p0.z + p1.z) / 2, nx, nz);
    wallCode = street ? 0 : finish;
    // Two triangles; winding chosen so the face points along (nx, nz).
    const A = [p0.x, base, p0.z, u0, 0], B = [p1.x, base, p1.z, u1, 0], C = [p1.x, wallTop, p1.z, u1, b.height + 0.3 + para], D = [p0.x, wallTop, p0.z, u0, b.height + 0.3 + para];
    // Face normal of (A,B,C) = (B-A) x (C-A), with A/B/C stored as [x, y, z]. The visible
    // (counter-clockwise) side must face out along (nx, nz).
    const ex = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], ey = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const cx = ex[1] * ey[2] - ex[2] * ey[1];
    const cz = ex[0] * ey[1] - ex[1] * ey[0];
    const ok = cx * nx + cz * nz > 0;
    const tri = ok ? [A, B, C, A, C, D] : [A, C, B, A, D, C];
    for (const v of tri) push(v[0], v[1], v[2], nx, nz, v[3], v[4] + (v[1] === base ? 0 : 0), 0);
    if (para > 0) {
      // Inner face of the parapet (seen from the roof and from above), facing inward.
      const E = [p0.x, top, p0.z, u0, b.height + 0.3], F = [p1.x, top, p1.z, u1, b.height + 0.3];
      const inner = ok ? [E, C, F, E, D, C] : [E, F, C, E, C, D];
      for (const v of inner) push(v[0], v[1], v[2], -nx, -nz, v[3], v[4], 0);
    }
    const proj = projects && street && len > 6 ? PROJ : 0;
    if (proj) {
      // The upper storeys stand `proj` proud of the ground floor: front, both returns, the
      // soffit under it and a cap at roof level (the front's parapet rises above it).
      const y0 = base + plan.g0 + plan.floorH - 0.15;
      const q0 = { x: p0.x + nx * proj, z: p0.z + nz * proj }, q1 = { x: p1.x + nx * proj, z: p1.z + nz * proj };
      wallQuad(q0.x, q0.z, q1.x, q1.z, y0, wallTop, nx, nz, u0, u1);
      const ux = dx / len, uz = dz / len;
      wallQuad(p0.x, p0.z, q0.x, q0.z, y0, wallTop, -ux, -uz, u0 - proj, u0);
      wallQuad(p1.x, p1.z, q1.x, q1.z, y0, wallTop, ux, uz, u1, u1 + proj);
      flatQuad([p0, p1, q1, q0], y0, -1);
      flatQuad([p0, p1, q1, q0], top, 1);
    }
    if (details && len > 3 && kind !== 3 && (street || finish === 3)) addFacadeDetails(details, kind, seed, base, b.height, p0, dx / len, dz / len, nx, nz, u0, u1, color, street, proj);
  }
  // Roof.
  const contour = b.pts.map((p) => new THREE.Vector2(p.x, p.z));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  for (const t of tris) {
    const [a, bb, cc] = t.map((i) => b.pts[i]);
    // Upward facing: (b-a) x (c-a) must have +y.
    const cy = (cc.x - a.x) * (bb.z - a.z) - (bb.x - a.x) * (cc.z - a.z);
    const order = cy > 0 ? [a, bb, cc] : [a, cc, bb];
    for (const p of order) push(p.x, top, p.z, 0, 0, p.x, p.z, 1);
  }
}

const _q = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _paint = new THREE.Color();
const _at = new THREE.Vector3();
const _sc = new THREE.Vector3();
const lin = (r: number, g: number, b: number) => new THREE.Color(r, g, b);
/** The facade shader's grille paints (linear), picked by fh(seed, 2, 9). */
const GRILLE_COL = [lin(0.08, 0.2, 0.12), lin(0.08, 0.13, 0.25), lin(0.22, 0.12, 0.07), lin(0.06, 0.06, 0.06)];
/** The shader's shop sign colours; a painted shutter is the sign's colour * 0.75 + 0.08. */
const SIGN_COL = [lin(0.85, 0.15, 0.12), lin(0.1, 0.35, 0.75), lin(0.95, 0.75, 0.1), lin(0.1, 0.55, 0.3), lin(0.92, 0.92, 0.9)];
const SHUTTER_GREY = lin(0.55, 0.57, 0.58);
/** The shader's house door colours (a garage shutter is grey or the door colour * 1.6). */
const DOOR_COL = [lin(0.26, 0.15, 0.08), lin(0.1, 0.22, 0.16), lin(0.12, 0.16, 0.3), lin(0.45, 0.12, 0.08)];
const GARAGE_GREY = lin(0.5, 0.52, 0.53);
/** Green and blue fibreglass, a faded white sheet, galvanised tin, an orange tarp. */
const AWNING_COL = [lin(0.1, 0.32, 0.16), lin(0.06, 0.2, 0.45), lin(0.55, 0.55, 0.5), lin(0.36, 0.37, 0.37), lin(0.6, 0.2, 0.05), lin(0.12, 0.36, 0.3)];
/** Grey and black PVC, an old off-white pipe. */
const PIPE_COL = [lin(0.3, 0.31, 0.32), lin(0.035, 0.035, 0.035), lin(0.6, 0.58, 0.52)];
/** The kit's balcony is 3 m wide. */
const BALCONY_W = 3;

function addFacadeDetails(d: FacadeDetails, kind: number, seed: number, base: number, height: number, p0: Vec2, ux: number, uz: number, nx: number, nz: number, u0: number, u1: number, paint: THREE.Color, street = true, proj = 0) {
  const { g0, floors, floorH, bayW, wr } = facadePlan(kind, seed, height + 0.3);
  const s = Math.fround(seed);
  // Sunshades are cast with the slab: the wall colour, a touch lighter and greyer.
  const shade = _paint.copy(paint).lerp(new THREE.Color(0.62, 0.6, 0.56), 0.25).clone();
  // A street-facing house wall often has balconies on the upper floors (one in a few bays).
  const balconyWall = (kind === 0 || kind === 1 || kind === 4) && fhJs(Math.floor(u0), 11, seed) < 0.45;
  _q.setFromAxisAngle(_up, Math.atan2(nx, nz));
  /** Adds a part `along` metres along the wall from p0, at height y, `out` metres in front of it. */
  const at = (list: THREE.Matrix4[], along: number, y: number, out: number, sx = 1, sy = 1, sz = 1) =>
    list.push(new THREE.Matrix4().compose(_at.set(p0.x + ux * along + nx * out, y, p0.z + uz * along + nz * out), _q, _sc.set(sx, sy, sz)));
  // Choices made once for the whole front, as an owner or a builder makes them.
  const winW = (wr[1] - wr[0]) * bayW, winH = (wr[3] - wr[2]) * floorH;
  const caged = kind !== 2 && fhJs(s, 61, 7) < 0.5;
  const gk = fhJs(s, 2, 9);
  const grilleCol = GRILLE_COL[gk < 0.3 ? 0 : gk < 0.55 ? 1 : gk < 0.8 ? 2 : 3];
  const awnHouse = kind === 0 && fhJs(s, 63, 5) < 0.2;
  const awnCol = AWNING_COL[Math.floor(fhJs(s, 64, 2) * AWNING_COL.length)];
  /** Washing on some balconies and a dish clamped to the rail of a few (balcony frame: along, floor y, out). */
  const balconyExtras = (along: number, y: number, out: number, sx: number, h: number) => {
    if (h < 0.35 && d.clothes.length < 12000) at(d.clothes, along, y, 0.62 + out, sx);
    if (h > 0.86 && d.dish.length < 6000) at(d.dish, along + (h > 0.93 ? 1.2 : -1.2) * sx, y + 0.95, 1.18 + out);
  };
  // A rainwater downpipe at one end of a street wall.
  if (street && kind !== 2 && !proj && u1 - u0 > 5 && fhJs(Math.floor(u0), 23, s) < 0.6 && d.pipe.length < 12000) {
    at(d.pipe, fhJs(Math.floor(u0), 24, s) < 0.5 ? u1 - u0 - 0.3 : 0.3, base, 0, 1, height + 0.3, 1);
    const pk = fhJs(Math.floor(u0), 25, s);
    d.pipeCol.push(pk < 0.35 ? PIPE_COL[0] : pk < 0.6 ? PIPE_COL[1] : pk < 0.8 ? PIPE_COL[2] : shade);
  }
  for (let bay = Math.ceil(u0 / bayW); (bay + 1) * bayW <= u1; bay++) {
    const uc = (bay + 0.5) * bayW;
    const along = uc - u0;
    if (street && kind === 4 && d.shutterBox.length < 12000) {
      // Shop fronts: the rolling shutter's box over every opening (open shops have it rolled up
      // inside), in the shutter's colour as the shader paints it; an awning over some open ones.
      const sc = fhJs(Math.floor(bay / 2), 9, s);
      const sign = SIGN_COL[sc < 0.2 ? 0 : sc < 0.4 ? 1 : sc < 0.6 ? 2 : sc < 0.8 ? 3 : 4];
      at(d.shutterBox, along, base + 2.6, 0, bayW * 0.88 + 0.04);
      d.shutterCol.push(fhJs(bay, 4, s) < 0.3 ? sign.clone().multiplyScalar(0.75).addScalar(0.08) : SHUTTER_GREY);
      const ak = fhJs(bay, 6, s);
      if (fhJs(bay, 3, s) < 0.45 && ak < 0.6 && d.awning.length < 10000) {
        at(d.awning, along, base + 2.58, 0, bayW * 0.96, 1, 1.5);
        d.awningCol.push(AWNING_COL[Math.floor(ak * 10) % AWNING_COL.length]);
      }
    }
    if (kind === 0 && street && doorBay(bay, seed) && fhJs(bay, 77, seed) >= 0.5 && d.shutterBox.length < 12000) {
      // A garage's rolling shutter (see the shader's door bays).
      const dc = fhJs(s, 31, 7);
      at(d.shutterBox, along, base + g0 + 2.5, 0, Math.min(2.7, bayW - 0.5) + 0.06);
      d.shutterCol.push(dc < 0.5 ? GARAGE_GREY : DOOR_COL[dc < 0.6 ? 1 : dc < 0.8 ? 2 : 3].clone().multiplyScalar(1.6));
    }
    for (let lv = 0; lv < floors; lv++) {
      if (kind === 4 && lv === 0) continue; // shop fronts
      if (kind === 0 && street && lv === 0 && doorBay(bay, seed)) continue; // doors
      const hBay = fhJs(bay, lv, seed);
      const present = kind === 0 ? hBay >= 0.28 : kind === 1 ? hBay >= 0.08 : true;
      if (!present) continue;
      const yWin = base + g0 + lv * floorH;
      const out = lv >= 1 ? proj : 0; // upper storeys of a projecting house stand proud
      const pick = fhJs(bay, lv, seed + 5.3);
      let cage = false;
      if (kind === 2) {
        // Towers: balconies on alternating bays.
        if (bay % 2 === 0 && lv > 0 && d.balcony.length < 14000) {
          const sx = (bayW * 0.92) / BALCONY_W;
          at(d.balcony, along, yWin, 0.62 + out, sx);
          d.balcCol.push(shade);
          balconyExtras(along, yWin, out, sx, fhJs(bay, lv + 80, s));
        }
        if (pick < 0.12 && d.ac.length < 16000) {
          const off = (pick < 0.06 ? 0.32 : -0.32) * bayW;
          at(d.ac, along + off, yWin + 0.25, 0.18 + out);
        }
      } else {
        const balc = balconyWall && lv > 0 && fhJs(bay, lv + 40, seed) < 0.35 && d.balcony.length < 24000;
        if (balc) {
          const sx = (bayW * 0.92) / BALCONY_W;
          at(d.balcony, along, yWin, 0.62 + out, sx);
          d.balcCol.push(shade);
          balconyExtras(along, yWin, out, sx, fhJs(bay, lv + 80, s));
        } else {
          // A projecting grille cage on the windows of many houses, nearly all on the lower floors.
          cage = caged && fhJs(bay, lv + 60, s) < (lv === 0 ? 0.9 : lv === 1 ? 0.7 : 0.4) && d.grille.length < 30000;
          if (cage) {
            at(d.grille, along, yWin + (wr[2] + wr[3]) * 0.5 * floorH, out, winW + 0.12, winH + 0.12, 1);
            d.grilleCol.push(grilleCol);
          }
          if (awnHouse && d.awning.length < 10000) {
            // Some owners fit fibreglass awnings instead of casting chajjas.
            at(d.awning, along, yWin + (wr[3] + 0.1) * floorH, out, winW + 0.4);
            d.awningCol.push(awnCol);
          } else if (d.chajja.length < 70000) {
            // Chajja: a thin slab over the window, sticking out ~45 cm, with a drip lip.
            at(d.chajja, along, yWin + (wr[3] + 0.08) * floorH - 0.02, 0.0 + out, bayW * (wr[1] - wr[0] + 0.12));
            d.chajjaCol.push(shade);
          }
          // Now and then a dish on the wall beside an upper window.
          if (lv >= 1 && fhJs(bay, lv + 70, s) < 0.035 && d.dish.length < 6000) at(d.dish, along + winW / 2 + 0.4, yWin + wr[3] * floorH - 0.25, out);
        }
      }
      if (kind !== 2 && pick < 0.16 && d.ac.length < 16000) {
        // Split-AC outdoor unit under the window, or one hung in front of its lower half (under a
        // grille cage it has to go below the sill).
        const low = pick < 0.09 || cage;
        at(d.ac, along, yWin + (low ? 0.2 : wr[2] * floorH + 0.04), 0.18 + out);
      }
    }
  }
}

function inside(p: Vec2[], x: number, z: number) {
  let ins = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[i], b = p[j];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) ins = !ins;
  }
  return ins;
}

let facadeMat: THREE.MeshStandardMaterial | null = null;
const getFacadeMat = () => (facadeMat ??= makeFacadeMaterial());

function buildBuildings(scene: THREE.Scene, physics: Physics) {
  const mat = getFacadeMat();
  const CH = 400;
  const chunks = new Map<string, Chunk>();
  const color = new THREE.Color();
  const tanks: THREE.Matrix4[] = [];
  const stairs: THREE.Matrix4[] = [];
  const details = newFacadeDetails();
  const m4 = new THREE.Matrix4();
  for (const b of BUILDINGS) {
    if (b.cleared || b.generated) continue;
    const r = hash01(b.obb.x, b.obb.z);
    const pal = PAINT[b.kind];
    color.setHex(pal[Math.floor(r * pal.length) % pal.length]).convertSRGBToLinear();
    const key = `${Math.floor(b.obb.x / CH)},${Math.floor(b.obb.z / CH)}`;
    let c = chunks.get(key);
    if (!c) chunks.set(key, (c = newChunk()));
    addBuildingGeometry(c, b, color, r * 97.3, details);
    // Collider: the oriented bounding box when the footprint (nearly) fills it, else the real
    // outline. A box round an L-shaped or courtyard block covers the road beside it, and cars hit
    // nothing visible there.
    const base = terrainHeight(b.obb.x, b.obb.z) - 0.3;
    if (footprintFill(b) > 0.92 || !physics.addStaticPolygon(b.pts, base, base + b.height + 0.3)) {
      physics.addStaticBox(b.obb.x, base + (b.height + 0.3) / 2, b.obb.z, Math.max(0.3, b.obb.w / 2), (b.height + 0.3) / 2, Math.max(0.3, b.obb.d / 2), -b.obb.angle);
    } else {
      addFootprint(b.obb.x, b.obb.z, Math.max(0.3, b.obb.w / 2), Math.max(0.3, b.obb.d / 2), -b.obb.angle);
    }
    // Rooftop details: black water tanks and stair cabins.
    if (b.kind !== 'shed' && b.obb.w > 4 && b.obb.d > 4) {
      const top = base + b.height + 0.3;
      const ca = Math.cos(b.obb.angle), sa = Math.sin(b.obb.angle);
      const place = (u: number, v: number) => ({ x: b.obb.x + ca * u - sa * v, z: b.obb.z + sa * u + ca * v });
      const r2 = hash01(b.obb.z, b.obb.x);
      if (r < 0.7) {
        const p = place((r2 - 0.5) * b.obb.w * 0.5, (r - 0.5) * b.obb.d * 0.5);
        const s = b.kind === 'tower' ? 1.6 : 1;
        if (inside(b.pts, p.x, p.z)) tanks.push(new THREE.Matrix4().makeScale(s, s, s).setPosition(p.x, top, p.z));
      }
      if (r2 < 0.45 && b.kind !== 'tower') {
        const p = place(-(r - 0.5) * b.obb.w * 0.4, (r2 - 0.5) * b.obb.d * 0.4);
        if (inside(b.pts, p.x, p.z)) {
          m4.compose(new THREE.Vector3(p.x, top, p.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -b.obb.angle), new THREE.Vector3(2.6, 2.4, 3));
          stairs.push(m4.clone());
        }
      } else if (b.kind === 'tower') {
        m4.compose(new THREE.Vector3(b.obb.x, top, b.obb.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -b.obb.angle), new THREE.Vector3(Math.min(8, b.obb.w * 0.4), 3.2, Math.min(6, b.obb.d * 0.4)));
        stairs.push(m4.clone());
      }
    }
  }
  for (const c of chunks.values()) {
    const mesh = new THREE.Mesh(chunkGeometry(c), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    scene.add(mesh);
  }
  const tankGeo = new THREE.CylinderGeometry(0.55, 0.55, 1.15, 10).translate(0, 0.58, 0);
  const tankMesh = new THREE.InstancedMesh(tankGeo, new THREE.MeshStandardMaterial({ color: 0x1d1d1f, roughness: 0.55 }), tanks.length);
  tanks.forEach((t, i) => tankMesh.setMatrixAt(i, t));
  tankMesh.castShadow = true;
  const stairMesh = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ color: 0xbdb5a6, roughness: 0.9 }), stairs.length);
  stairs.forEach((t, i) => stairMesh.setMatrixAt(i, t));
  stairMesh.castShadow = true;
  stairMesh.receiveShadow = true;
  scene.add(tankMesh, stairMesh);
  buildFacadeDetails(scene, details);
}

function buildFacadeDetails(scene: THREE.Scene, d: FacadeDetails) {
  if (!facadeKitLoaded()) {
    buildFacadeBoxes(scene, d);
    return;
  }
  // One shared vertex-coloured material: each part is one draw per instance cell. Parts that hug
  // the wall or are small skip the shadow map (fewer draws there).
  const mat = facadeKitMaterial();
  const add = (part: FacadePart, list: THREE.Matrix4[], cols?: THREE.Color[], shadow = true) => {
    const kit = facadePart(part);
    if (!kit || !list.length) return;
    const m = new THREE.InstancedMesh(kit.geometry, mat, list.length);
    list.forEach((x, i) => m.setMatrixAt(i, x));
    cols?.forEach((c, i) => m.setColorAt(i, c));
    // The far version for cells whose instances are a few pixels big (see chunkInstances).
    if (kit.lite) m.userData.lite = kit.lite;
    m.name = `facade-${part}`;
    m.castShadow = shadow;
    m.receiveShadow = true;
    scene.add(m);
  };
  add('ac', d.ac);
  add('balcony', d.balcony, d.balcCol);
  add('chajja', d.chajja, d.chajjaCol);
  add('grille', d.grille, d.grilleCol);
  add('shutterBox', d.shutterBox, d.shutterCol, false);
  add('awning', d.awning, d.awningCol);
  add('clothes', d.clothes, undefined, false);
  add('dish', d.dish, undefined, false);
  add('pipe', d.pipe, d.pipeCol, false);
}

/** Without the Blender kit (it failed to load): plain boxes for the AC units, balconies and chajjas. */
function buildFacadeBoxes(scene: THREE.Scene, d: FacadeDetails) {
  // AC unit: body with a fan-grille front (+Z faces out from the wall).
  const acGeo = new THREE.BoxGeometry(0.82, 0.55, 0.3);
  const grille = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    g.fillStyle = '#d9d8d2'; g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#3a3c3e';
    g.beginPath(); g.arc(78, 64, 40, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#8a8c8e'; g.lineWidth = 2;
    for (let r = 10; r < 40; r += 7) { g.beginPath(); g.arc(78, 64, r, 0, Math.PI * 2); g.stroke(); }
    for (let i = 0; i < 6; i++) { g.beginPath(); g.moveTo(78, 64); g.lineTo(78 + Math.cos(i) * 40, 64 + Math.sin(i) * 40); g.stroke(); }
    g.fillStyle = '#b9b8b2'; g.fillRect(8, 20, 22, 88);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const body = new THREE.MeshStandardMaterial({ color: 0xd4d3cd, roughness: 0.55, metalness: 0.2 });
  const front = new THREE.MeshStandardMaterial({ map: grille, roughness: 0.5, metalness: 0.2 });
  // Five faces share the body material: two draws per cell (body, grille) rather than six.
  const acParts = collapseGroups(acGeo, [body, body, body, body, front, body]);
  const ac = new THREE.InstancedMesh(acParts.geometry, acParts.materials, d.ac.length);
  d.ac.forEach((m, i) => ac.setMatrixAt(i, m));
  ac.castShadow = true;
  ac.receiveShadow = true;
  // Balcony (the kit's 3 m width): slab with a solid parapet and a steel rail.
  const slab = new THREE.BoxGeometry(BALCONY_W, 0.16, 1.2).translate(0, 0.08, 0);
  const wall = new THREE.BoxGeometry(BALCONY_W, 0.85, 0.1).translate(0, 0.58, 0.56);
  const rail = new THREE.BoxGeometry(BALCONY_W, 0.05, 0.06).translate(0, 1.08, 0.56);
  const balGeo = mergeGeometries([slab, wall, rail])!;
  const bal = new THREE.InstancedMesh(balGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), d.balcony.length);
  d.balcony.forEach((m, i) => { bal.setMatrixAt(i, m); bal.setColorAt(i, d.balcCol[i]); });
  // Chajjas: 8 cm slab, 45 cm deep.
  const chGeo = new THREE.BoxGeometry(1, 0.08, 0.45).translate(0, 0, 0.225);
  const ch = new THREE.InstancedMesh(chGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 }), d.chajja.length);
  d.chajja.forEach((m, i) => { ch.setMatrixAt(i, m); ch.setColorAt(i, d.chajjaCol[i]); });
  ch.castShadow = true;
  ch.receiveShadow = true;
  bal.castShadow = true;
  bal.receiveShadow = true;
  scene.add(ch, ac, bal);
}

// ---------------------------------------------------------------------------------------------
// Story landmarks in the cleared lots
// ---------------------------------------------------------------------------------------------

function addSign(scene: THREE.Scene, text: string, sub: string | undefined, x: number, y: number, z: number, rotY: number, w: number, bg: string, fg: string) {
  const tex = makeSignTexture(text, bg, fg, 1024, 256, sub);
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.3 });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w / 4), mat);
  m.position.set(x, y, z);
  m.rotation.y = rotY;
  scene.add(m);
}

const matCache = new Map<number, THREE.MeshStandardMaterial>();
function solid(color: number, roughness = 0.85, metalness = 0) {
  const k = color * 7 + roughness * 1000 + metalness;
  let m = matCache.get(k);
  if (!m) matCache.set(k, (m = new THREE.MeshStandardMaterial({ color, roughness, metalness })));
  return m;
}

/** A box in the lot's frame: `along` the road, `out` from the road, sizes along/out/up. */
function lotBox(scene: THREE.Scene, physics: Physics | null, l: Location, along: number, out: number, y: number, w: number, d: number, h: number, color: number | THREE.Material, facade?: Building['kind']) {
  const p = locPoint(l, along, out);
  const gy = terrainHeight(p.x, p.z) + y;
  let m: THREE.Mesh;
  if (facade && typeof color === 'number') {
    // Same facade shader as the city: windows, shutters, sheds.
    const ux = Math.sin(l.heading), uz = Math.cos(l.heading);
    const corner = (a: number, o: number) => ({ x: p.x + ux * a + l.nx * o, z: p.z + uz * a + l.nz * o });
    const pts = [corner(-w / 2, -d / 2), corner(w / 2, -d / 2), corner(w / 2, d / 2), corner(-w / 2, d / 2)];
    const b: Building = { kind: facade, height: h, levels: Math.round(h / 3.1), osm: false, obb: { x: p.x, z: p.z, w, d, angle: 0 }, pts };
    const c = newChunk();
    addBuildingGeometry(c, b, new THREE.Color(color).convertSRGBToLinear(), (Math.abs(p.x * 7.3 + p.z) % 97), undefined, true);
    m = new THREE.Mesh(chunkGeometry(c), getFacadeMat());
  } else {
    m = new THREE.Mesh(box, typeof color === 'number' ? solid(color) : color);
    m.scale.set(w, h, d);
    m.position.set(p.x, gy, p.z);
    m.rotation.y = l.heading + Math.PI / 2;
  }
  m.castShadow = true;
  m.receiveShadow = true;
  scene.add(m);
  if (physics) physics.addStaticBox(p.x, gy + h / 2, p.z, w / 2, h / 2, d / 2, l.heading + Math.PI / 2);
  return m;
}

/** Sign on the road-facing side of a lot structure whose front is `out` metres from the spot. */
function lotSign(scene: THREE.Scene, l: Location, along: number, out: number, y: number, w: number, text: string, sub: string | undefined, bg: string, fg: string) {
  const p = locPoint(l, along, out - 0.06);
  // Face back toward the road.
  addSign(scene, text, sub, p.x, terrainHeight(p.x, p.z) + y, p.z, Math.atan2(-l.nx, -l.nz), w, bg, fg);
}

function buildLandmarks(scene: THREE.Scene, physics: Physics) {
  const L = LOCATIONS;
  // The courier depot: two-storey office with a roller-door garage and a sign.
  {
    const l = L.depot;
    lotBox(scene, physics, l, 0, 13, 0, 16, 10, 7.2, 0xb7684c, 'block');
    lotBox(scene, physics, l, 13, 12, 0, 9, 10, 5, 0x7c8388);
    lotBox(scene, null, l, 13, 6.98, 0, 7, 0.1, 4, solid(0x5d6266, 0.5, 0.6));
    lotSign(scene, l, 0, 7.9, 5.4, 11, 'QUINN & CO.', 'COURIERS · BHIWADI', '#123047', '#f2b544');
    lotBox(scene, physics, l, -11, 6, 0, 0.3, 14, 1.4, 0xd9cfc0); // boundary wall (it was drawn but had no collider)
  }
  // Saltmarket warehouse in the industrial area: big shed with a loading dock.
  {
    const l = L.warehouse;
    lotBox(scene, physics, l, 0, 22, 0, 36, 22, 11, 0x7e8a86, 'shed');
    lotBox(scene, physics, l, 0, 9.5, 0, 14, 3, 1.2, 0x9a958c); // dock platform
    lotBox(scene, null, l, 0, 10.98, 1.2, 8, 0.12, 4.6, solid(0x4d5458, 0.5, 0.6));
    lotSign(scene, l, 0, 10.9, 8.8, 14, 'SALTMARKET', 'LOGISTICS · DOCK B · RIICO PHASE I', '#2a3a38', '#e8e3d0');
  }
  // Bay 7 freight yard: walls, containers and a gate cabin.
  {
    const l = L.pier7;
    const cols = [0xb03a2e, 0x1f618d, 0x229954, 0xd68910, 0x7d3c98];
    for (let i = 0; i < 8; i++) lotBox(scene, physics, l, -14 + (i % 4) * 9, 18 + Math.floor(i / 4) * 4, 0, 6.1, 2.5, 2.6, cols[i % cols.length]);
    lotBox(scene, physics, l, -14, 18, 2.6, 6.1, 2.5, 2.6, cols[2]);
    lotBox(scene, physics, l, 14, 7, 0, 3.4, 3, 3, 0xe0d8c8);
    lotSign(scene, l, 0, 4.5, 3.6, 9, 'BAY 7', 'FREIGHT YARD · RIICO PHASE II', '#f2b544', '#1a1a1a');
    lotBox(scene, physics, l, -20, 4, 0, 0.4, 0.4, 3.8, 0x333333); // gate posts
    lotBox(scene, physics, l, 20, 4, 0, 0.4, 0.4, 3.8, 0x333333);
  }
  // Old dye works: brick sheds and a tall chimney.
  {
    const l = L.cannery;
    lotBox(scene, physics, l, 0, 20, 0, 40, 20, 10, 0x8a5a3c, 'shed');
    lotBox(scene, physics, l, 15, 24, 0, 3, 3, 30, 0x6b4a36);
    lotSign(scene, l, 0, 9.9, 7.4, 15, 'OLD DYE WORKS', 'EST. 1974 · RIICO PHASE III', '#4a2c1e', '#d9b28a');
  }
  // Mara's tower block.
  {
    const l = L.apartment;
    lotBox(scene, physics, l, 0, 16, 0, 18, 14, 38, 0xe7dccb, 'tower');
    lotBox(scene, physics, l, 0, 8.4, 0, 5, 2.4, 3.2, 0xbdb5a6); // entrance porch
    lotSign(scene, l, 0, 7.15, 3.45, 6, 'GREENVIEW TOWERS', 'BLOCK C · UIT SECTOR 9', '#1d4d3a', '#f4f1de');
  }
  // Police station.
  {
    const l = L.policeHQ;
    lotBox(scene, physics, l, 0, 15, 0, 26, 14, 8, 0xe8e0d2, 'block');
    lotBox(scene, null, l, 0, 8.05, 6.2, 26.2, 0.2, 0.8, 0x1d3557);
    lotSign(scene, l, 0, 7.9, 4.6, 12, 'POLICE STATION', 'THANA BHIWADI', '#1d3557', '#f1faee');
  }
  // Bus stand canopy.
  {
    const l = L.airfield;
    lotBox(scene, null, l, 0, 6, 4, 22, 8, 0.4, 0x2b6f9e);
    for (const a of [-10, 10]) for (const o of [2.5, 9.5]) lotBox(scene, physics, l, a, o, 0, 0.3, 0.3, 4, 0x666666);
    lotSign(scene, l, 0, 2.1, 4.9, 10, 'BHIWADI BUS STAND', 'RAJASTHAN ROADWAYS', '#2b6f9e', '#ffffff');
  }
  // Highway dhaba.
  {
    const l = L.diner;
    lotBox(scene, physics, l, 0, 12, 0, 14, 8, 4, 0xe6b84f, 'house');
    // Veranda roof on posts, with the board standing on its front edge.
    lotBox(scene, null, l, 0, 6.5, 3.4, 14, 3, 0.2, 0xb03a2e);
    for (const al of [-6.7, -4.8, 4.8, 6.7]) lotBox(scene, physics, l, al, 5.15, 0, 0.18, 0.18, 3.4, 0x6b4a2b);
    lotSign(scene, l, 0, 5.05, 4.6, 8, 'HIGHWAY DHABA', 'PURE VEG · 24 HRS · NH-919', '#b03a2e', '#fff3d6');
  }
  // Hanuman temple, Nagara style (as in most Rajasthan neighbourhood temples): a white plinth with
  // steps, a saffron sanctum with a pillared porch, and a curved, ribbed shikhara topped by an
  // amalaka disc, a golden kalash and a saffron pennant.
  {
    const l = L.lookout;
    const marble = solid(0xeee8dc, 0.45);
    const saffron = solid(0xe2702a, 0.7);
    // Plinth (jagati) and the sanctum, both solid.
    lotBox(scene, physics, l, 0, 10, 0, 11, 11, 1.0, marble);
    // Steps up to it (0.33 m each, within Mara's 0.4 m step), the tallest against the plinth's
    // front face at 4.5 m. They used to rise towards the road, and had no colliders.
    for (let i = 0; i < 3; i++) lotBox(scene, physics, l, 0, 4.325 - (2 - i) * 0.35, 0, 3.2, 0.35, 0.33 * (i + 1), marble);
    lotBox(scene, physics, l, 0, 11.2, 1.0, 5.4, 5.4, 3.8, 0xf3e3c8, 'house');
    // Doorway: dark recess with a saffron frame, facing the road.
    lotBox(scene, null, l, 0, 8.47, 1.0, 1.5, 0.05, 2.3, solid(0x1c140e, 0.9));
    lotBox(scene, null, l, 0, 8.44, 3.3, 1.9, 0.08, 0.22, saffron);
    for (const a of [-0.85, 0.85]) lotBox(scene, null, l, a, 8.44, 1.0, 0.2, 0.08, 2.5, saffron);
    // Porch (mandapa): four pillars and a flat roof with a parapet band.
    for (const a of [-2.1, 2.1]) for (const o of [5.6, 7.9]) lotBox(scene, physics, l, a, o, 1.0, 0.36, 0.36, 3.0, marble);
    lotBox(scene, null, l, 0, 6.75, 4.0, 5.0, 3.0, 0.28, marble);
    lotBox(scene, null, l, 0, 6.75, 4.28, 5.0, 3.0, 0.22, saffron);
    // Shikhara: a curved, ribbed tower (lathe profile), square-ish in plan (8 sides, rotated).
    const p = locPoint(l, 0, 11.2);
    const gy = terrainHeight(p.x, p.z) + 4.8;
    const H = 8.2;
    const prof: THREE.Vector2[] = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      prof.push(new THREE.Vector2(3.0 * Math.pow(1 - t, 0.75) * (1 - 0.12 * Math.sin(t * Math.PI)) + 0.45 * t, t * H));
    }
    const shikhara = new THREE.Mesh(new THREE.LatheGeometry(prof, 8), new THREE.MeshStandardMaterial({ map: makeShikharaTexture(), roughness: 0.75 }));
    shikhara.rotation.y = Math.PI / 8 + l.heading;
    shikhara.position.set(p.x, gy, p.z);
    shikhara.castShadow = true;
    shikhara.receiveShadow = true;
    scene.add(shikhara);
    // Amalaka (ribbed stone disc), kalash and flag.
    const amalaka = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.5, 20), solid(0xd8cbb0, 0.8));
    amalaka.scale.set(1, 1, 1);
    amalaka.position.set(p.x, gy + H + 0.2, p.z);
    amalaka.castShadow = true;
    scene.add(amalaka);
    const gold = solid(0xd4a537, 0.3, 0.9);
    const pot = new THREE.Mesh(new THREE.SphereGeometry(0.38, 16, 12), gold);
    pot.position.set(p.x, gy + H + 0.8, p.z);
    scene.add(pot);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.7, 12), gold);
    tip.position.set(p.x, gy + H + 1.4, p.z);
    scene.add(tip);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.6, 6), solid(0x6e4b2e, 0.8));
    pole.position.set(p.x + 0.5, gy + H + 1.6, p.z);
    scene.add(pole);
    const flagShape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(1.5, -0.35), new THREE.Vector2(0, -0.8)]);
    const flag = new THREE.Mesh(new THREE.ShapeGeometry(flagShape), new THREE.MeshStandardMaterial({ color: 0xff7a1a, side: THREE.DoubleSide, roughness: 0.9 }));
    flag.position.set(p.x + 0.5, gy + H + 2.85, p.z);
    flag.rotation.y = l.heading;
    scene.add(flag);
  }
  // Shops used by courier jobs.
  const shopColors: Record<string, [number, string]> = {
    market: [0x6aa36f, '#1f4d27'], studio: [0x5b6fa8, '#1c2547'], bistro: [0xe0b25a, '#5c3d0f'], tower: [0x8e9aa6, '#22313f'], boatyard: [0x5fb6b0, '#0e4a46'],
  };
  for (const [id, [color, bg]] of Object.entries(shopColors)) {
    const l = L[id];
    lotBox(scene, physics, l, 0, 8, 0, 9, 8, 6.4, color, 'shops');
    lotSign(scene, l, 0, 3.6, 3.45, 8, l.short.toUpperCase(), l.area?.toUpperCase(), bg, '#fdf6e3');
  }
}

// ---------------------------------------------------------------------------------------------
// Street lights, trees, power poles, bounds
// ---------------------------------------------------------------------------------------------

/**
 * Street lights laid out the way Indian municipal lighting actually is:
 * - Divided arterials (trunk/primary, with a painted central divider): tall double-arm masts on
 *   the median, one luminaire reaching over each carriageway, every ~35 m.
 * - Other main roads: single-arm poles at the kerb on the footpath, staggered side to side every
 *   ~32 m, the arm reaching out over the road (never back over the shops).
 * - Residential lanes: shorter poles with a short bracket, on one side only, every ~40 m.
 * Poles keep out of junctions and other roads' carriageways, away from buildings, and never
 * stand closer than 14 m to another pole. The arm rises slightly and ends in a flat LED head.
 */
function buildStreetLights(scene: THREE.Scene, physics: Physics, poleLamps: { x: number; z: number; rot: number; cls: number; way: number }[]) {
  /**
   * One luminaire per arm; a median mast has two arms (rot and rot + PI). `bare` lamps hang off an
   * electricity pole (as on most Indian residential streets), so they get no pole of their own.
   */
  interface Spot { x: number; z: number; h: number; reach: number; arms: number[]; bare?: boolean }
  const spots: Spot[] = [];
  const grid = new Map<number, Spot[]>();
  const key = (x: number, z: number) => Math.floor(x / 14) * 100003 + Math.floor(z / 14);
  const tooClose = (x: number, z: number) => {
    for (let gx = -1; gx <= 1; gx++) for (let gz = -1; gz <= 1; gz++) {
      for (const o of grid.get(key(x + gx * 14, z + gz * 14)) ?? []) if (Math.hypot(o.x - x, o.z - z) < 14) return true;
    }
    return false;
  };
  ROAD_WAYS.forEach((w, wi) => {
    // Smaller roads are lit from lamps on their electricity poles (added below).
    if (w.cls > 2) return;
    const median = w.cls <= 1;
    const minor = w.cls >= 4;
    const step = median ? 35 : minor ? 40 : 32;
    const h = median ? 10 : minor ? 6.5 : 8.5;
    // Lamps sit just behind the kerb (lanes have no footpath: right at the edge).
    const off = median ? 0 : w.width / 2 + (minor ? 0.45 : 0.9);
    // Reach over the road: a quarter of a carriageway on the median, ~1.5-2.5 m from the kerb.
    const reach = median ? Math.min(3.2, Math.max(1.6, w.width / 4 - 0.4)) : minor ? 1.2 : Math.min(2.6, 1.2 + w.width * 0.1);
    let carry = step * 0.5;
    let n = 0;
    for (let i = 0; i < w.pts.length - 1; i++) {
      const a = w.pts[i], b = w.pts[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
      if (len < 1) continue;
      const ux = dx / len, uz = dz / len;
      let d = carry;
      for (; d < len; d += step, n++) {
        // Main roads stagger; lanes keep to the left-hand side (the side traffic drives on).
        let side = median ? 0 : minor ? 1 : n % 2 ? 1 : -1;
        let lampOff = off;
        if (median) {
          // Mapped as two carriageways side by side (traffic uses both, right up to the middle):
          // no mast in the middle, a kerbside pole on this carriageway's outer edge instead.
          const twin = parallelTwin(a.x + ux * d, a.z + uz * d, wi, ux, uz, w.width + 14);
          if (twin !== null) { side = twin > 0 ? -1 : 1; lampOff = w.width / 2 + 0.9; }
        }
        const nx = -uz * side, nz = ux * side; // outward from the centreline toward this lamp
        const x = a.x + ux * d + nx * lampOff, z = a.z + uz * d + nz * lampOff;
        if (!median && parallelTwin(x, z, wi, ux, uz, 4) !== null) continue; // overlaps a parallel road
        // Junction and crossing clearance, buildings, other poles.
        if (onOtherRoad(x, z, wi, side === 0 ? 6 : 3, ux, uz)) continue;
        // A kerbside pole never stands in any carriageway (a service road alongside, a bend).
        if (side !== 0 && onRoad(x, z, 0.5)) continue;
        if (insideBuilding(x, z, 0.6) || inAirfield(x, z, 4)) continue;
        if (tooClose(x, z)) continue;
        // Arms point back over the road: from the lamp toward the centreline (or both ways on a median).
        const arms = side === 0 ? [Math.atan2(-uz, ux), Math.atan2(uz, -ux)] : [Math.atan2(-nx, -nz)];
        const sp: Spot = { x, z, h, reach: side === 0 ? reach : Math.min(reach, 2.6), arms };
        spots.push(sp);
        const k = key(x, z);
        let l = grid.get(k);
        if (!l) grid.set(k, (l = []));
        l.push(sp);
      }
      carry = d - len;
    }
  });

  // Lamps on the electricity poles: a short bracket under the wires, most poles but not all.
  poleLamps.forEach((p, i) => {
    if (i % 5 === 4) return;
    if (onOtherRoad(p.x, p.z, p.way, 2.5, Math.cos(p.rot), -Math.sin(p.rot)) || inAirfield(p.x, p.z, 4) || tooClose(p.x, p.z)) return;
    const sp: Spot = { x: p.x, z: p.z, h: p.cls >= 4 ? 6.4 : 7, reach: 1.1, arms: [p.rot], bare: true };
    spots.push(sp);
    const k = key(p.x, p.z);
    let l = grid.get(k);
    if (!l) grid.set(k, (l = []));
    l.push(sp);
  });
  const posts = spots.filter((s) => !s.bare);

  const metal = solid(0x8d9297, 0.45, 0.7);
  // Tapered octagonal pole on a concrete plinth (unit height, scaled per lamp).
  const poleGeo = mergeGeometries([
    new THREE.CylinderGeometry(0.065, 0.12, 1, 8).translate(0, 0.5, 0),
    new THREE.CylinderGeometry(0.16, 0.18, 0.06, 8).translate(0, 0.03, 0).scale(1, 1, 1),
  ])!;
  const plinthGeo = new THREE.BoxGeometry(0.5, 0.5, 0.5).translate(0, 0.2, 0);
  // Arm: rises from the pole top in a gentle curve, then runs level to the luminaire (unit reach).
  const curve = new THREE.CubicBezierCurve3(new THREE.Vector3(0, -0.35, 0), new THREE.Vector3(0, 0.05, 0.12), new THREE.Vector3(0, 0.16, 0.45), new THREE.Vector3(0, 0.18, 1));
  const armGeo = new THREE.TubeGeometry(curve, 8, 0.04, 5, false);
  // Flat LED luminaire, tilted 5 degrees up: a housing with a glowing lens underneath.
  const housingGeo = new THREE.BoxGeometry(0.32, 0.09, 0.72).translate(0, 0.02, 0.3);
  const lensGeo = new THREE.PlaneGeometry(0.26, 0.6).rotateX(Math.PI / 2).translate(0, -0.026, 0.32);
  const nArms = spots.reduce((s, p) => s + p.arms.length, 0);
  const pole = new THREE.InstancedMesh(poleGeo, metal, posts.length);
  const plinth = new THREE.InstancedMesh(plinthGeo, solid(0xa9a59b, 0.9), posts.length);
  const arm = new THREE.InstancedMesh(armGeo, metal, nArms);
  const head = new THREE.InstancedMesh(housingGeo, solid(0x5d6166, 0.5, 0.5), nArms);
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff6e2, emissive: 0xffd9a0, emissiveIntensity: 0, side: THREE.DoubleSide });
  const lens = new THREE.InstancedMesh(lensGeo, lampMat, nArms);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.09);
  const up = new THREE.Vector3(0, 1, 0);
  const one = new THREE.Vector3(1, 1, 1);
  // Warm light pools on the ground under each lamp (additive, faded in at night).
  const poolMat = new THREE.MeshBasicMaterial({
    map: makePoolTexture(), color: 0xffd7a0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
    depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, fog: false,
  });
  const pool = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), poolMat, nArms);
  pool.renderOrder = 2;
  const heads: number[] = [];
  let ai = 0;
  posts.forEach((s, i) => {
    const gy = terrainHeight(s.x, s.z);
    m4.compose(new THREE.Vector3(s.x, gy, s.z), q.identity(), new THREE.Vector3(1, s.h, 1));
    pole.setMatrixAt(i, m4);
    m4.compose(new THREE.Vector3(s.x, gy - 0.05, s.z), q.identity(), one);
    plinth.setMatrixAt(i, m4);
  });
  spots.forEach((s) => {
    const gy = terrainHeight(s.x, s.z);
    for (const rot of s.arms) {
      q.setFromAxisAngle(up, rot);
      m4.compose(new THREE.Vector3(s.x, gy + s.h, s.z), q, new THREE.Vector3(1, 1, s.reach));
      arm.setMatrixAt(ai, m4);
      // Luminaire at the arm's end.
      const ex = s.x + Math.sin(rot) * s.reach, ez = s.z + Math.cos(rot) * s.reach;
      m4.compose(new THREE.Vector3(ex, gy + s.h + 0.18, ez), q.clone().multiply(tilt), one);
      head.setMatrixAt(ai, m4);
      lens.setMatrixAt(ai, m4);
      heads.push(ex + Math.sin(rot) * 0.32, gy + s.h + 0.12, ez + Math.cos(rot) * 0.32);
      const r = s.h * 1.8;
      const px = ex + Math.sin(rot) * 0.3, pz = ez + Math.cos(rot) * 0.3;
      m4.compose(new THREE.Vector3(px, terrainHeight(px, pz) + 0.04, pz), q.identity(), new THREE.Vector3(r * 2, 1, r * 2));
      pool.setMatrixAt(ai, m4);
      ai++;
    }
  });
  pole.castShadow = arm.castShadow = head.castShadow = true;
  plinth.receiveShadow = true;
  pool.visible = false;
  // Solid poles: thin static colliders so cars and people can't pass through them.
  for (const sp of posts) physics.addStaticBox(sp.x, terrainHeight(sp.x, sp.z) + sp.h / 2, sp.z, 0.14, sp.h / 2, 0.14);
  pole.name = 'lamp-pole'; plinth.name = 'lamp-plinth'; arm.name = 'lamp-arm'; head.name = 'lamp-head'; lens.name = 'lamp-lens'; pool.name = 'lamp-pool';
  scene.add(pole, plinth, arm, head, lens, pool);
  return { lampMat, poolMat, pool, heads: new Float32Array(heads) };
}

/** Shikhara surface: saffron with horizontal courses and lighter vertical ribs. */
function makeShikharaTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#e2702a';
  g.fillRect(0, 0, 256, 512);
  // Courses of carved stone.
  for (let y = 0; y < 512; y += 24) {
    g.fillStyle = 'rgba(80,30,5,0.35)';
    g.fillRect(0, y, 256, 3);
    g.fillStyle = 'rgba(255,220,170,0.25)';
    g.fillRect(0, y + 3, 256, 2);
  }
  // Ribs: a light band at the middle of each face and at its edges.
  for (let x = 0; x < 256; x += 32) {
    g.fillStyle = 'rgba(255,235,200,0.45)';
    g.fillRect(x + 14, 0, 4, 512);
    g.fillStyle = 'rgba(70,25,5,0.25)';
    g.fillRect(x, 0, 2, 512);
  }
  // Weathering.
  for (let i = 0; i < 1500; i++) {
    g.fillStyle = `rgba(60,30,10,${Math.random() * 0.08})`;
    g.fillRect(Math.random() * 256, Math.random() * 512, 2 + Math.random() * 6, 2 + Math.random() * 10);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function makePoolTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  grd.addColorStop(0.7, 'rgba(255,255,255,0.15)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function buildTrees(scene: THREE.Scene, physics: Physics) {
  const r = rng(4242);
  const spots: { x: number; z: number; s: number; kind: number }[] = [];
  // Roadside trees along residential and main streets.
  for (const w of ROAD_WAYS) {
    if (w.cls > 5) continue;
    for (let i = 0; i < w.pts.length - 1; i++) {
      const a = w.pts[i], b = w.pts[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
      if (len < 4) continue;
      const ux = dx / len, uz = dz / len;
      for (let d = r() * 14; d < len; d += 9 + r() * 16) {
        if (r() < 0.45) continue;
        const side = r() < 0.5 ? 1 : -1;
        const off = w.width / 2 + (w.cls <= 4 ? 3.4 : 1.6) + r() * 1.2;
        const x = a.x + ux * d - uz * off * side, z = a.z + uz * d + ux * off * side;
        if (onRoad(x, z, 1.2) || insideBuilding(x, z, 1.8)) continue;
        spots.push({ x, z, s: 0.75 + r() * 0.6, kind: r() < 0.7 ? 0 : 1 });
      }
    }
  }
  // Scattered trees on open ground.
  let tries = 0;
  while (spots.length < 9000 && tries++ < 60000) {
    const x = (r() * 2 - 1) * (PLAY_HALF + 150), z = (r() * 2 - 1) * (PLAY_HALF + 150);
    if (onRoad(x, z, 3) || insideBuilding(x, z, 2.5)) continue;
    spots.push({ x, z, s: 0.7 + r() * 0.8, kind: r() < 0.55 ? 0 : r() < 0.8 ? 1 : 2 });
  }
  // Nothing grows on the airfield.
  const clearSpots = spots.filter((t) => !inAirfield(t.x, t.z, 4));
  spots.length = 0;
  spots.push(...clearSpots);
  // Solid trunks: cars stop against them (one static compound per 200 m cell).
  physics.addStaticCylinders(spots.map((t) => ({ x: t.x, y: terrainHeight(t.x, t.z) - 0.1 + 1.7 * t.s, z: t.z, halfHeight: 1.7 * t.s, radius: 0.26 * t.s })));
  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.32, 3.4, 5).translate(0, 1.7, 0);
  // Leafy crowns: a dark inner volume wrapped in alpha-tested leaf cards whose normals point out
  // from the crown centre, so the foliage shades softly like a real canopy instead of facets.
  const crownGeos = [
    leafCrown(new THREE.Vector3(2.9, 1.9, 2.9), 4.7, 15, 1.9, 11), // neem: broad and spreading
    leafCrown(new THREE.Vector3(1.8, 3.0, 1.8), 5.4, 12, 1.6, 23), // tall and narrow (ashoka / eucalyptus)
    leafCrown(new THREE.Vector3(2.2, 1.2, 2.2), 3.5, 9, 1.4, 37), // babool scrub
  ];
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5a4636, roughness: 1 });
  const crownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, map: makeLeafTexture(), alphaTest: 0.42, side: THREE.DoubleSide });
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, spots.length);
  const m4 = new THREE.Matrix4();
  const c = new THREE.Color();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const byKind = [0, 1, 2].map((k) => spots.filter((s) => s.kind === k));
  spots.forEach((t, i) => {
    q.setFromAxisAngle(up, (t.x * 13.1 + t.z) % 6.28);
    m4.compose(new THREE.Vector3(t.x, terrainHeight(t.x, t.z) - 0.1, t.z), q, new THREE.Vector3(t.s, t.s * (0.9 + (i % 5) * 0.06), t.s));
    trunks.setMatrixAt(i, m4);
  });
  trunks.castShadow = true;
  scene.add(trunks);
  byKind.forEach((list, k) => {
    const crowns = new THREE.InstancedMesh(crownGeos[k], crownMat, list.length);
    list.forEach((t, i) => {
      q.setFromAxisAngle(up, (t.x * 13.1 + t.z) % 6.28);
      m4.compose(new THREE.Vector3(t.x, terrainHeight(t.x, t.z) - 0.1, t.z), q, new THREE.Vector3(t.s, t.s * (0.9 + (i % 5) * 0.06), t.s));
      crowns.setMatrixAt(i, m4);
      const dusty = k === 2 ? 0.08 : 0;
      crowns.setColorAt(i, c.setHSL(0.21 + (i % 7) * 0.014 - dusty * 0.3, 0.46 - dusty, 0.3 + (i % 3) * 0.04 + dusty));
    });
    crowns.castShadow = true;
    crowns.receiveShadow = true;
    scene.add(crowns);
  });
}

/** Canopy geometry for one tree type: inner blob + leaf cards (uv-mapped to the leaf texture). */
function leafCrown(radii: THREE.Vector3, cy: number, clumps: number, card: number, seed: number, detail = 1) {
  const r = rng(seed);
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  const centre = new THREE.Vector3(0, cy, 0);
  const tmp = new THREE.Vector3(), n = new THREE.Vector3();
  const addQuad = (c: THREE.Vector3, ax: THREE.Vector3, ay: THREE.Vector3) => {
    const base = pos.length / 3;
    for (const [sx, sy, u, v] of [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]]) {
      tmp.copy(c).addScaledVector(ax, sx).addScaledVector(ay, sy);
      pos.push(tmp.x, tmp.y, tmp.z);
      n.copy(tmp).sub(centre).divide(radii).normalize();
      nor.push(n.x, n.y + 0.25, n.z);
      uv.push(u, v);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  for (let i = 0; i < clumps; i++) {
    // Clumps spread over the upper part of an ellipsoid shell.
    const th = r() * Math.PI * 2, ph = Math.acos(1 - r() * 1.55);
    const d = new THREE.Vector3(Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th));
    const c = d.clone().multiply(radii).multiplyScalar(0.55 + r() * 0.3).add(centre);
    const size = card * (0.85 + r() * 0.4);
    const yaw = r() * Math.PI;
    for (let k = 0; k < 2; k++) {
      const a = yaw + k * Math.PI / 2;
      const ax = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(size);
      const tilt = (r() - 0.5) * 0.9;
      const ay = new THREE.Vector3(-Math.sin(a) * tilt, 1, Math.cos(a) * tilt).normalize().multiplyScalar(size * 0.8);
      addQuad(c, ax, ay);
    }
    // A roughly horizontal card on top clumps fills the crown from above.
    if (d.y > 0.45) addQuad(c, new THREE.Vector3(size, 0, 0), new THREE.Vector3(0, 0.25 * size, size));
  }
  const cards = new THREE.BufferGeometry();
  cards.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  cards.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  cards.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  cards.setIndex(idx);
  cards.normalizeNormals();
  // Inner volume: uv sits in the solid centre of the leaf texture, so it renders as dense leaves.
  const blob = new THREE.IcosahedronGeometry(1, detail).scale(radii.x * 0.72, radii.y * 0.68, radii.z * 0.72).translate(0, cy - radii.y * 0.05, 0);
  const bp = blob.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < bp.count; i++) {
    const k = 0.88 + 0.24 * Math.abs(Math.sin(bp.getX(i) * 2.1 + bp.getZ(i) * 1.7 + bp.getY(i) * 1.3));
    bp.setXYZ(i, bp.getX(i) * k, cy + (bp.getY(i) - cy) * k, bp.getZ(i) * k);
  }
  blob.computeVertexNormals();
  const buv = new Float32Array(bp.count * 2);
  for (let i = 0; i < bp.count; i++) { buv[i * 2] = 0.5 + Math.sin(i * 1.7) * 0.08; buv[i * 2 + 1] = 0.5 + Math.cos(i * 2.3) * 0.08; }
  blob.setAttribute('uv', new THREE.BufferAttribute(buv, 2));
  return mergeGeometries([blob.index ? blob.toNonIndexed() : blob, cards.toNonIndexed()])!;
}

/** Procedural foliage texture: hundreds of small leaves, dense in the middle, ragged at the edge. */
function makeLeafTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const r = rng(808);
  // Solid core so the inner volume's uv patch is fully opaque.
  g.fillStyle = 'rgb(150,150,150)';
  g.beginPath(); g.arc(128, 128, 40, 0, Math.PI * 2); g.fill();
  for (let i = 0; i < 900; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.pow(r(), 0.7) * 118;
    const x = 128 + Math.cos(a) * d, y = 128 + Math.sin(a) * d;
    const l = 110 + r() * 145;
    g.fillStyle = `rgb(${l * (0.92 + r() * 0.08)},${l},${l * (0.85 + r() * 0.1)})`;
    g.save();
    g.translate(x, y);
    g.rotate(r() * Math.PI * 2);
    g.beginPath();
    g.ellipse(0, 0, 3 + r() * 4, 1.6 + r() * 2, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  // A few twigs for structure.
  g.strokeStyle = 'rgba(80,64,48,0.9)';
  g.lineWidth = 1.5;
  for (let i = 0; i < 10; i++) {
    const a = r() * Math.PI * 2;
    g.beginPath(); g.moveTo(128, 128); g.lineTo(128 + Math.cos(a) * 90, 128 + Math.sin(a) * 90); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Low scrub (dry Aravalli bush: kikar and ber) on open ground, built from leaf cards like the trees. */
function buildScrub(scene: THREE.Scene) {
  const r = rng(515);
  const spots: { x: number; z: number; s: number }[] = [];
  let tries = 0;
  while (spots.length < 9000 && tries++ < 60000) {
    const x = (r() * 2 - 1) * (PLAY_HALF + 120), z = (r() * 2 - 1) * (PLAY_HALF + 120);
    if (onRoad(x, z, 1.5) || insideBuilding(x, z, 1.2)) continue;
    spots.push({ x, z, s: 0.45 + r() * 0.85 });
  }
  const scrubSpots = spots.filter((t) => !inAirfield(t.x, t.z, 4));
  spots.length = 0;
  spots.push(...scrubSpots);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, map: makeLeafTexture(), alphaTest: 0.45, side: THREE.DoubleSide });
  const geos = [0, 1].map((k) => leafCrown(new THREE.Vector3(1.05 + k * 0.25, 0.55 + k * 0.1, 0.95), 0.42, 6 + k, 0.55, 600 + k, 0));
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const c = new THREE.Color();
  [0, 1].forEach((k) => {
    const list = spots.filter((_, i) => i % 2 === k);
    const mesh = new THREE.InstancedMesh(geos[k], mat, list.length);
    list.forEach((t, i) => {
      q.setFromAxisAngle(up, (t.x * 7.3 + t.z * 3.1) % 6.28);
      m4.compose(new THREE.Vector3(t.x, terrainHeight(t.x, t.z) - 0.08, t.z), q, new THREE.Vector3(t.s, t.s * (0.75 + (i % 4) * 0.12), t.s));
      mesh.setMatrixAt(i, m4);
      // Dusty olive to dry khaki: summer scrub, not lawn green.
      const dry = (i % 5) / 4;
      mesh.setColorAt(i, c.setHSL(0.2 - dry * 0.06, 0.34 - dry * 0.1, 0.26 + dry * 0.07));
    });
    mesh.receiveShadow = true;
    mesh.castShadow = k === 1;
    scene.add(mesh);
  });
}

/**
 * Clumps of wild grass and weeds on road verges and empty plots: the dry khaki and dusty green
 * that edge every unpaved strip in Bhiwadi. Two crossed alpha-tested quads per tuft (4 triangles),
 * clustered so open ground reads as patchy rather than evenly dotted.
 */
function buildWeeds(scene: THREE.Scene) {
  const r = rng(9191);
  const ways = ROAD_WAYS.filter((w) => w.cls >= 2 && w.cls <= 6);
  const lens = ways.map((w) => w.pts.reduce((s, p, i) => (i ? s + Math.hypot(p.x - w.pts[i - 1].x, p.z - w.pts[i - 1].z) : 0), 0));
  const total = lens.reduce((a, b) => a + b, 0);
  const tufts: { x: number; z: number; s: number; rot: number; tone: number }[] = [];
  let tries = 0;
  while (tufts.length < 48000 && tries++ < 20000) {
    // A random point along a random road (by length), then out to one side of it.
    let t = r() * total, wi = 0;
    while (wi < ways.length - 1 && t > lens[wi]) t -= lens[wi++];
    const w = ways[wi];
    let a = w.pts[0], b = w.pts[1];
    for (let i = 1; i < w.pts.length; i++) {
      const l = Math.hypot(w.pts[i].x - w.pts[i - 1].x, w.pts[i].z - w.pts[i - 1].z);
      a = w.pts[i - 1]; b = w.pts[i];
      if (t <= l) break;
      t -= l;
    }
    const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
    const u = Math.min(1, t / l), side = r() < 0.5 ? -1 : 1;
    const out = w.width / 2 + 1.6 + Math.pow(r(), 1.6) * 28;
    const cx = a.x + dx * u + (dz / l) * out * side, cz = a.z + dz * u - (dx / l) * out * side;
    // A clump: 5-14 tufts within ~2.5 m, one tone with small variations.
    const n = 5 + Math.floor(r() * 10), tone = r();
    for (let k = 0; k < n; k++) {
      const ang = r() * Math.PI * 2, rad = Math.sqrt(r()) * 2.6;
      const x = cx + Math.cos(ang) * rad, z = cz + Math.sin(ang) * rad;
      if (onRoad(x, z, 0.6) || insideBuilding(x, z, 0.4) || inAirfield(x, z, 2)) continue;
      tufts.push({ x, z, s: 0.5 + r() * 0.7, rot: r() * Math.PI, tone: Math.min(1, Math.max(0, tone + (r() - 0.5) * 0.25)) });
    }
  }
  const quad = new THREE.PlaneGeometry(1.1, 0.7).translate(0, 0.35, 0);
  const geo = mergeGeometries([quad, quad.clone().rotateY(Math.PI / 2)])!;
  const mat = new THREE.MeshStandardMaterial({ map: makeWeedTexture(), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.95 });
  const mesh = new THREE.InstancedMesh(geo, mat, tufts.length);
  mesh.name = 'weeds';
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
  tufts.forEach((t, i) => {
    q.setFromAxisAngle(up, t.rot);
    m4.compose(new THREE.Vector3(t.x, terrainHeight(t.x, t.z) - 0.04, t.z), q, new THREE.Vector3(t.s, t.s * (0.8 + (i % 3) * 0.2), t.s));
    mesh.setMatrixAt(i, m4);
    // Straw khaki through dusty olive to a fresher green near drains.
    c.setHSL(0.13 + t.tone * 0.09, 0.3 + t.tone * 0.12, 0.5 - t.tone * 0.16);
    mesh.setColorAt(i, c);
  });
  mesh.receiveShadow = true;
  scene.add(mesh);
}

/** Grass blades on transparent ground, near-white so instance colours tint them. */
function makeWeedTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 96;
  const g = c.getContext('2d')!;
  const r = rng(77);
  for (let i = 0; i < 46; i++) {
    const x0 = 20 + r() * 88, h = 30 + r() * 62, lean = (r() - 0.5) * 50;
    const l = 150 + r() * 105;
    g.strokeStyle = `rgb(${l},${l * (0.95 + r() * 0.05)},${l * (0.78 + r() * 0.1)})`;
    g.lineWidth = 1.2 + r() * 1.8;
    g.beginPath();
    g.moveTo(x0, 96);
    g.quadraticCurveTo(x0 + lean * 0.3, 96 - h * 0.6, x0 + lean, 96 - h);
    g.stroke();
  }
  // A few seed heads.
  for (let i = 0; i < 8; i++) {
    g.fillStyle = 'rgb(225,210,170)';
    g.beginPath();
    g.ellipse(20 + r() * 88, 10 + r() * 30, 1.5, 4, (r() - 0.5) * 0.8, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Concrete electricity poles with sagging wires along residential streets — very Bhiwadi. */
function buildPowerLines(scene: THREE.Scene, physics: Physics) {
  const poles: THREE.Vector3[] = [];
  /** Where a street lamp can hang off the pole: its position and the direction over the road. */
  const lampSpots: { x: number; z: number; rot: number; cls: number; way: number }[] = [];
  const wire: number[] = [];
  for (const [wi, w] of ROAD_WAYS.entries()) {
    if (w.cls < 3 || w.cls > 5) continue;
    let prev: THREE.Vector3 | null = null;
    let carry = 0;
    for (let i = 0; i < w.pts.length - 1; i++) {
      const a = w.pts[i], b = w.pts[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
      if (len < 1) continue;
      const ux = dx / len, uz = dz / len;
      let d = carry;
      for (; d < len; d += 32) {
        const off = w.width / 2 + 0.9;
        const x = a.x + ux * d + uz * off, z = a.z + uz * d - ux * off;
        // Not in a building, and not in any carriageway: at a junction, or beside a main road this
        // lane runs along, 0.9 m past our own kerb is the middle of the other road's lane (582 poles
        // stood in traffic lanes, where flow traffic, which ignores statics, drove straight through).
        if (insideBuilding(x, z, 0.3) || onRoad(x, z, 0.6)) { prev = null; continue; }
        const p = new THREE.Vector3(x, terrainHeight(x, z), z);
        poles.push(p);
        lampSpots.push({ x, z, rot: Math.atan2(-uz, ux), cls: w.cls, way: wi });
        physics.addStaticBox(x, p.y + 4.3, z, 0.15, 4.3, 0.15);
        if (prev && prev.distanceTo(p) < 45) {
          for (const h of [8.3, 7.7]) {
            const segs = 6;
            for (let s = 0; s < segs; s++) {
              const t0 = s / segs, t1 = (s + 1) / segs;
              const sag = (t: number) => -Math.sin(t * Math.PI) * 0.7;
              wire.push(prev.x + (p.x - prev.x) * t0, prev.y + h + sag(t0), prev.z + (p.z - prev.z) * t0);
              wire.push(prev.x + (p.x - prev.x) * t1, prev.y + h + sag(t1), prev.z + (p.z - prev.z) * t1);
            }
          }
        }
        prev = p;
      }
      carry = d - len;
    }
  }
  const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.1, 0.15, 8.6, 7).translate(0, 4.3, 0), solid(0x857c70, 0.95), poles.length);
  const cross = new THREE.InstancedMesh(new THREE.BoxGeometry(1.4, 0.08, 0.08).translate(0, 8.2, 0), solid(0x444444, 0.6, 0.4), poles.length);
  const m4 = new THREE.Matrix4();
  poles.forEach((p, i) => {
    m4.makeTranslation(p.x, p.y, p.z);
    pole.setMatrixAt(i, m4);
    cross.setMatrixAt(i, m4);
  });
  pole.castShadow = true;
  const lines = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(wire, 3)), new THREE.LineBasicMaterial({ color: 0x1a1a1a, transparent: true, opacity: 0.75 }));
  scene.add(pole, cross, lines);
  return lampSpots;
}

function buildBounds(physics: Physics) {
  const L = WORLD_LIMIT;
  physics.addStaticBox(0, 60, -L - 5, L + 10, 120, 5);
  physics.addStaticBox(0, 60, L + 5, L + 10, 120, 5);
  physics.addStaticBox(-L - 5, 60, 0, 5, 120, L + 10);
  physics.addStaticBox(L + 5, 60, 0, 5, 120, L + 10);
}

/** The flying club: asphalt and concrete on the same PBR scans as the roads, then the airstrip itself. */
function buildAirfield(scene: THREE.Scene, physics: Physics) {
  const asphalt = roadMaterial('junction', -4);
  asphalt.map!.wrapS = asphalt.map!.wrapT = THREE.RepeatWrapping;
  surfacePBR(asphalt, 'road');
  const concrete = roadMaterial('lane', -4);
  concrete.map!.wrapS = concrete.map!.wrapT = THREE.RepeatWrapping;
  surfacePBR(concrete, 'road');
  const grass = new THREE.MeshStandardMaterial({ map: makeGrassTexture(), roughness: 1, polygonOffset: true, polygonOffsetFactor: -0.5, polygonOffsetUnits: -0.5 });
  return buildAirstrip(scene, physics, { asphalt, concrete, grass });
}

/**
 * Keeps uLampRefl filled with the lamps nearest the eye. The list is re-sorted when the eye has
 * moved a few metres; strengths fade with distance so lamps never pop in or out of the set.
 */
function lampReflector(heads: Float32Array) {
  const n = heads.length / 3;
  const order: number[] = [];
  const at = new THREE.Vector3(1e9, 0, 0);
  const RANGE = 70;
  return (eye: THREE.Vector3, night: number) => {
    const out = worldUniforms.uLampRefl.value;
    if (at.distanceToSquared(eye) > 4) {
      at.copy(eye);
      order.length = 0;
      const d2: number[] = [];
      for (let i = 0; i < n; i++) {
        const dx = heads[i * 3] - eye.x, dz = heads[i * 3 + 2] - eye.z;
        const d = dx * dx + dz * dz;
        if (d > RANGE * RANGE) continue;
        let k = order.length;
        if (k === LAMP_REFL && d >= d2[k - 1]) continue;
        while (k > 0 && d2[k - 1] > d) k--;
        order.splice(k, 0, i);
        d2.splice(k, 0, d);
        if (order.length > LAMP_REFL) { order.pop(); d2.pop(); }
      }
    }
    for (let k = 0; k < LAMP_REFL; k++) {
      const i = order[k];
      if (i === undefined || night <= 0.01) { out[k * 4 + 3] = 0; continue; }
      const x = heads[i * 3], y = heads[i * 3 + 1], z = heads[i * 3 + 2];
      const d = Math.hypot(x - eye.x, z - eye.z);
      out[k * 4] = x; out[k * 4 + 1] = y; out[k * 4 + 2] = z;
      // The farthest of the set fades out, so swapping it for another is never seen.
      const edge = order.length === LAMP_REFL ? Math.hypot(heads[order[LAMP_REFL - 1] * 3] - at.x, heads[order[LAMP_REFL - 1] * 3 + 2] - at.z) : RANGE;
      out[k * 4 + 3] = night * smoothstep(edge + 2, edge * 0.75, d);
    }
  };
}

export function buildCity(scene: THREE.Scene, physics: Physics) {
  const roadMaterials = buildRoads(scene);
  buildAreas(scene);
  buildBuildings(scene, physics);
  buildLandmarks(scene, physics);
  const street = buildStreetLife(scene, physics, worldUniforms.uNight);
  const poleLamps = buildPowerLines(scene, physics);
  const lights = buildStreetLights(scene, physics, poleLamps);
  buildTrees(scene, physics);
  buildScrub(scene);
  buildWeeds(scene);
  // Last of the ground clutter: walled plots go where nothing else stands (see footprints).
  buildRealLandmarks(scene, physics);
  buildPlaces(scene, physics);
  buildLitter(scene, physics);
  const plots = buildPlotWalls(scene, physics);
  console.info(`Plot walls: ${plots.plots} plots, ${plots.pieces} wall pieces`);
  clearFootprints();
  buildBounds(physics);
  const airfield = buildAirfield(scene, physics);
  // Per-cell frustum culling for the city-wide instanced meshes (see chunkInstances).
  chunkInstances(scene);
  return {
    roadMaterials, lampMaterial: lights.lampMat, lampPools: lights.pool, lighthouseBeam: new THREE.Object3D(), street, airfield,
    updateLampReflections: lampReflector(lights.heads),
  };
}

/** How much of its bounding box a building's footprint covers (1 for a rectangle). */
function footprintFill(b: Building) {
  const p = b.pts;
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j].x + p[i].x) * (p[j].z - p[i].z);
  return Math.abs(a / 2) / Math.max(0.01, b.obb.w * b.obb.d);
}
