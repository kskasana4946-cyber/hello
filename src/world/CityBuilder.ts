import * as THREE from 'three';
import { rng } from '../core/math';
import type { Physics } from '../physics/Physics';
import {
  ISLAND, LOCATIONS, LOTS, ROADS, SEA_LEVEL, WORLD_LIMIT, nearestRoad, terrainHeight, type Lot, type RoadSegment,
} from './CityLayout';
import { makeRoadTexture, makeRunwayTexture, makeSignTexture } from './textures';

/** Uniforms shared by materials that react to time of day / weather. */
export const worldUniforms = {
  uNight: { value: 0 },
  uWet: { value: 0 },
  uTime: { value: 0 },
};

export interface CityHandles {
  roadMaterials: THREE.MeshStandardMaterial[];
  lampMaterial: THREE.MeshStandardMaterial;
  lighthouseBeam: THREE.Object3D;
}

const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);

// ---------------------------------------------------------------------------------------------
// Roads
// ---------------------------------------------------------------------------------------------

function nodeKey(x: number, z: number) {
  return `${x},${z}`;
}

function buildRoads(scene: THREE.Scene): THREE.MeshStandardMaterial[] {
  const streetMat = new THREE.MeshStandardMaterial({ map: makeRoadTexture('street'), roughness: 0.88, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const highwayMat = new THREE.MeshStandardMaterial({ map: makeRoadTexture('highway'), roughness: 0.88, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const junctionMat = new THREE.MeshStandardMaterial({ color: 0x3d3f42, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });

  // Junction sizes: the widest road meeting at each node.
  const junctions = new Map<string, { x: number; z: number; size: number; count: number }>();
  for (const r of ROADS) {
    if (r.kind === 'pier') continue;
    for (const p of [r.a, r.b]) {
      const k = nodeKey(p.x, p.z);
      const j = junctions.get(k) ?? { x: p.x, z: p.z, size: 0, count: 0 };
      j.size = Math.max(j.size, r.width);
      j.count++;
      junctions.set(k, j);
    }
  }

  const build = (roads: RoadSegment[], mat: THREE.Material) => {
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (const r of roads) {
      const ja = junctions.get(nodeKey(r.a.x, r.a.z))!;
      const jb = junctions.get(nodeKey(r.b.x, r.b.z))!;
      const dx = r.b.x - r.a.x, dz = r.b.z - r.a.z;
      const len = Math.hypot(dx, dz);
      const ux = dx / len, uz = dz / len;
      const rx = -uz, rz = ux;
      const start = ja.count > 1 ? ja.size / 2 : 0;
      const end = len - (jb.count > 1 ? jb.size / 2 : 0);
      const segs = Math.max(1, Math.ceil((end - start) / 6));
      const base = pos.length / 3;
      for (let s = 0; s <= segs; s++) {
        const d = start + ((end - start) * s) / segs;
        const cx = r.a.x + ux * d, cz = r.a.z + uz * d;
        for (const side of [-1, 1]) {
          const x = cx + rx * side * r.width / 2, z = cz + rz * side * r.width / 2;
          pos.push(x, terrainHeight(x, z) + 0.04, z);
          uv.push(side < 0 ? 0 : 1, d / 24);
        }
      }
      for (let s = 0; s < segs; s++) {
        const a = base + s * 2;
        // Winding chosen so the face points up regardless of direction.
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    // Make sure normals point up (flip winding where needed).
    const n = g.getAttribute('normal');
    if (n.getY(0) < 0) {
      const ia = g.getIndex()!;
      for (let i = 0; i < ia.count; i += 3) {
        const t = ia.getX(i + 1);
        ia.setX(i + 1, ia.getX(i + 2));
        ia.setX(i + 2, t);
      }
      g.computeVertexNormals();
    }
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    scene.add(m);
  };

  build(ROADS.filter((r) => r.kind === 'street' || r.kind === 'hill'), streetMat);
  build(ROADS.filter((r) => r.kind === 'highway'), highwayMat);

  // Junction patches.
  const jGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const list = [...junctions.values()].filter((j) => j.count > 1);
  const inst = new THREE.InstancedMesh(jGeo, junctionMat, list.length);
  const m4 = new THREE.Matrix4();
  list.forEach((j, i) => {
    m4.makeScale(j.size, 1, j.size).setPosition(j.x, terrainHeight(j.x, j.z) + 0.05, j.z);
    inst.setMatrixAt(i, m4);
  });
  inst.receiveShadow = true;
  scene.add(inst);
  return [streetMat, highwayMat, junctionMat];
}

// ---------------------------------------------------------------------------------------------
// Buildings: one instanced mesh, windows drawn procedurally in world space.
// ---------------------------------------------------------------------------------------------

function makeBuildingMaterial() {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0.05 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = worldUniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHvWorld;\nvarying vec3 vHvNormal;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 hvW = vec4(transformed, 1.0);
        vec3 hvN = objectNormal;
        #ifdef USE_INSTANCING
          hvW = instanceMatrix * hvW;
          hvN = mat3(instanceMatrix) * hvN;
        #endif
        hvW = modelMatrix * hvW;
        vHvWorld = hvW.xyz;
        vHvNormal = normalize(mat3(modelMatrix) * hvN);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uNight;
        varying vec3 vHvWorld;
        varying vec3 vHvNormal;
        float hvHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 45758.5453); }
        float hvWin = 0.0;
        float hvLit = 0.0;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float wall = 1.0 - step(0.5, abs(vHvNormal.y));
          vec2 tang = normalize(vec2(-vHvNormal.z, vHvNormal.x) + 1e-5);
          vec2 fuv = vec2(dot(vHvWorld.xz, tang), vHvWorld.y);
          vec2 cell = fuv / vec2(3.4, 3.6);
          vec2 f = fract(cell);
          // Anti-aliased window mask; far away (sub-pixel windows) it fades to the average to avoid moire.
          vec2 fw = fwidth(cell);
          float wx = smoothstep(0.2 - fw.x, 0.2 + fw.x, f.x) * (1.0 - smoothstep(0.8 - fw.x, 0.8 + fw.x, f.x));
          float wy = smoothstep(0.28 - fw.y, 0.28 + fw.y, f.y) * (1.0 - smoothstep(0.82 - fw.y, 0.82 + fw.y, f.y));
          float far = smoothstep(0.12, 0.45, max(fw.x, fw.y));
          hvWin = wall * mix(wx * wy, 0.33, far);
          hvWin *= step(2.6, vHvWorld.y - floor(vHvWorld.y / 1000.0));
          vec2 id = floor(cell) + floor(vHvNormal.xz * 3.0) * 17.0;
          hvLit = mix(step(0.68, hvHash(id + diffuseColor.rg * 37.0)), 0.32, far);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.07, 0.1, 0.13), hvWin * 0.88);
          diffuseColor.rgb *= mix(1.0, 0.55, step(0.5, vHvNormal.y));
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.12, hvWin);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += hvWin * hvLit * uNight * vec3(1.0, 0.74, 0.42) * 0.85;`,
      );
  };
  mat.customProgramCacheKey = () => 'hv-building';
  return mat;
}

function buildBuildings(scene: THREE.Scene, physics: Physics) {
  const mat = makeBuildingMaterial();
  const inst = new THREE.InstancedMesh(box, mat, LOTS.length);
  const m4 = new THREE.Matrix4();
  const col = new THREE.Color();
  LOTS.forEach((lot, i) => {
    const gy = Math.min(
      terrainHeight(lot.x - lot.w / 2, lot.z - lot.d / 2), terrainHeight(lot.x + lot.w / 2, lot.z - lot.d / 2),
      terrainHeight(lot.x - lot.w / 2, lot.z + lot.d / 2), terrainHeight(lot.x + lot.w / 2, lot.z + lot.d / 2),
    ) - 1;
    const h = lot.h + 1;
    m4.makeScale(lot.w, h, lot.d).setPosition(lot.x, gy, lot.z);
    inst.setMatrixAt(i, m4);
    inst.setColorAt(i, col.setHex(lot.color));
    physics.addStaticBox(lot.x, gy + h / 2, lot.z, lot.w / 2, h / 2, lot.d / 2);
  });
  inst.castShadow = true;
  inst.receiveShadow = true;
  inst.computeBoundingSphere();
  scene.add(inst);

  // Pitched roofs for Hillcrest houses.
  const houses = LOTS.filter((l) => l.kind === 'house');
  const roofGeo = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1).rotateY(Math.PI / 4).translate(0, 0.5, 0);
  const roofs = new THREE.InstancedMesh(roofGeo, new THREE.MeshStandardMaterial({ color: 0x8a4b3a, roughness: 0.85 }), houses.length);
  houses.forEach((l, i) => {
    m4.makeScale(l.w * 1.12, 3.2, l.d * 1.12).setPosition(l.x, terrainHeight(l.x, l.z) + l.h, l.z);
    roofs.setMatrixAt(i, m4);
  });
  roofs.castShadow = true;
  scene.add(roofs);

  // Hangar roofs (half cylinders).
  const hangars = LOTS.filter((l) => l.kind === 'hangar');
  const hGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 16, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateY(Math.PI / 2);
  const hMat = new THREE.MeshStandardMaterial({ color: 0x8c979e, metalness: 0.5, roughness: 0.5 });
  for (const l of hangars) {
    const m = new THREE.Mesh(hGeo, hMat);
    m.scale.set(l.w, 16, l.d);
    m.rotation.y = Math.PI / 2;
    m.position.set(l.x, l.h, l.z);
    m.castShadow = true;
    scene.add(m);
  }
  return LOTS;
}

// ---------------------------------------------------------------------------------------------
// Landmarks used by the story
// ---------------------------------------------------------------------------------------------

function addSign(scene: THREE.Scene, text: string, sub: string | undefined, x: number, y: number, z: number, rotY: number, w: number, bg: string, fg: string) {
  const tex = makeSignTexture(text, bg, fg, 512, 128, sub);
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.25 });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w / 4), mat);
  m.position.set(x, y, z);
  m.rotation.y = rotY;
  scene.add(m);
}

function landmarkBox(scene: THREE.Scene, physics: Physics, x: number, z: number, w: number, h: number, d: number, color: number, collide = true) {
  const gy = terrainHeight(x, z);
  const m = new THREE.Mesh(box, new THREE.MeshStandardMaterial({ color, roughness: 0.8 }));
  m.scale.set(w, h, d);
  m.position.set(x, gy, z);
  m.castShadow = true;
  m.receiveShadow = true;
  scene.add(m);
  if (collide) physics.addStaticBox(x, gy + h / 2, z, w / 2, h / 2, d / 2);
  return m;
}

function buildLandmarks(scene: THREE.Scene, physics: Physics) {
  const L = LOCATIONS;
  // Courier depot: small brick office + roller door, south-facing onto Union St.
  landmarkBox(scene, physics, L.depot.x, L.depot.z - 22, 30, 9, 16, 0x9b5a45);
  landmarkBox(scene, physics, L.depot.x + 22, L.depot.z - 24, 12, 6, 12, 0x6d7478);
  addSign(scene, 'QUINN & CO.', 'COURIERS · SINCE 1998', L.depot.x, 6.5, L.depot.z - 13.9, 0, 12, '#123047', '#f2b544');

  // Saltmarket Warehouse (pickup).
  landmarkBox(scene, physics, L.warehouse.x, L.warehouse.z + 16, 40, 12, 20, 0x6b7a74);
  addSign(scene, 'SALTMARKET', 'COLD STORAGE · DOCK B', L.warehouse.x, 9, L.warehouse.z + 5.95, Math.PI, 14, '#2a3a38', '#e8e3d0');

  // Old Cannery: rusty shed with a chimney.
  landmarkBox(scene, physics, L.cannery.x, L.cannery.z + 18, 44, 11, 22, 0x8a5a3c);
  landmarkBox(scene, physics, L.cannery.x + 16, L.cannery.z + 22, 3, 26, 3, 0x6b4a36);
  addSign(scene, 'VALE CANNING CO.', 'EST. 1921', L.cannery.x, 8, L.cannery.z + 6.95, Math.PI, 16, '#4a2c1e', '#d9b28a');

  // Hospital and police precinct.
  landmarkBox(scene, physics, L.hospital.x, L.hospital.z - 30, 52, 26, 30, 0xe7ecec);
  addSign(scene, 'VALE GENERAL', 'HOSPITAL · EMERGENCY', L.hospital.x, 20, L.hospital.z - 14.9, 0, 18, '#ffffff', '#c0392b');
  landmarkBox(scene, physics, L.policeHQ.x, L.policeHQ.z + 26, 46, 16, 26, 0x5d6d80);
  addSign(scene, 'HARBOR VALE POLICE', 'CENTRAL PRECINCT', L.policeHQ.x, 12, L.policeHQ.z + 12.9, Math.PI, 18, '#1d3557', '#f1faee');

  // Mara's apartment (two storeys, Hillcrest).
  landmarkBox(scene, physics, L.apartment.x, L.apartment.z + 11, 16, 8, 12, 0xd9c2a0);
  addSign(scene, '14 TERRACE LANE', undefined, L.apartment.x, terrainHeight(L.apartment.x, L.apartment.z) + 3.2, L.apartment.z + 4.9, Math.PI, 5, '#2b2b2b', '#f4f1de');

  // Small businesses used by courier jobs: the shop sits on the far side of the marker from the road.
  for (const [loc, color, bg] of [[L.diner, 0xc94f4f, '#7d1f1f'], [L.market, 0x6aa36f, '#1f4d27'], [L.studio, 0x5b6fa8, '#1c2547'], [L.bistro, 0xe0b25a, '#5c3d0f'], [L.lookout, 0x8d8d8d, '#333333']] as const) {
    const n = nearestRoad(loc.x, loc.z);
    const px = n.road.a.x + (n.road.b.x - n.road.a.x) * n.t, pz = n.road.a.z + (n.road.b.z - n.road.a.z) * n.t;
    const len = Math.hypot(loc.x - px, loc.z - pz) || 1;
    const dx = (loc.x - px) / len, dz = (loc.z - pz) / len;
    landmarkBox(scene, physics, loc.x + dx * 12, loc.z + dz * 12, Math.abs(dx) > 0.5 ? 10 : 18, 6, Math.abs(dx) > 0.5 ? 18 : 10, color);
    addSign(scene, loc.name.toUpperCase(), undefined, loc.x + dx * 6.9, terrainHeight(loc.x, loc.z) + 5, loc.z + dz * 6.9, Math.atan2(-dx, -dz), 9, bg, '#fdf6e3');
  }
}

// ---------------------------------------------------------------------------------------------
// Harbour, airfield, island, props
// ---------------------------------------------------------------------------------------------

function buildHarbor(scene: THREE.Scene, physics: Physics) {
  const concrete = new THREE.MeshStandardMaterial({ color: 0x8d8b85, roughness: 0.9 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x7a5c3e, roughness: 0.85 });
  // Quay wall face.
  const wall = new THREE.Mesh(box, concrete);
  wall.scale.set(1150, 12, 4);
  wall.position.set(215, -12, 299);
  wall.receiveShadow = true;
  scene.add(wall);
  // Piers 5-7: decks the cars can drive on.
  for (const x of [0, 120, 240]) {
    const deck = new THREE.Mesh(box, wood);
    deck.scale.set(14, 0.6, 84);
    deck.position.set(x, -0.35, 338);
    deck.receiveShadow = true;
    deck.castShadow = true;
    scene.add(deck);
    physics.addStaticBox(x, -0.05, 338, 7, 0.3, 42, 0, 0.9);
    // Piles.
    for (let z = 302; z <= 378; z += 8) {
      for (const sx of [-6.5, 6.5]) {
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 12, 6), wood);
        p.position.set(x + sx, -6, z);
        scene.add(p);
      }
    }
    // Kerb rails so cars do not drop straight off.
    for (const sx of [-7.2, 7.2]) {
      const rail = new THREE.Mesh(box, concrete);
      rail.scale.set(0.4, 0.5, 84);
      rail.position.set(x + sx, 0.25, 338);
      scene.add(rail);
      physics.addStaticBox(x + sx, 0.5, 338, 0.2, 0.25, 42);
    }
  }
  // Shipping containers (instanced, static colliders).
  const r = rng(77);
  const palette = [0xb23a2e, 0x2e6fb2, 0x2e9a5b, 0xd9a03a, 0x6b3fa0, 0xcf6b2c];
  const spots: [number, number, number][] = [];
  for (let i = 0; i < 6; i++) for (let s = 0; s < 1 + Math.floor(r() * 3); s++) spots.push([60 + i * 7, 250, s]);
  for (let i = 0; i < 5; i++) for (let s = 0; s < 1 + Math.floor(r() * 2); s++) spots.push([300, 214 + i * 3.2, s]);
  for (let i = 0; i < 6; i++) for (let s = 0; s < 2; s++) spots.push([-190 + i * 7, 250, s]);
  const cont = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.3 }), spots.length);
  const m4 = new THREE.Matrix4();
  const c = new THREE.Color();
  spots.forEach(([x, z, s], i) => {
    const alongZ = x === 300;
    const w = alongZ ? 6 : 2.5, d = alongZ ? 2.5 : 6;
    m4.makeScale(w, 2.6, d).setPosition(x, s * 2.6, z);
    cont.setMatrixAt(i, m4);
    cont.setColorAt(i, c.setHex(palette[Math.floor(r() * palette.length)]));
    physics.addStaticBox(x, s * 2.6 + 1.3, z, w / 2, 1.3, d / 2);
  });
  cont.castShadow = true;
  cont.receiveShadow = true;
  scene.add(cont);

  // Gantry crane at Pier 6.
  const steel = new THREE.MeshStandardMaterial({ color: 0xd9822b, roughness: 0.6, metalness: 0.4 });
  for (const [lx, lz] of [[108, 288], [132, 288], [108, 300], [132, 300]]) {
    const leg = new THREE.Mesh(box, steel);
    leg.scale.set(1.2, 34, 1.2);
    leg.position.set(lx, 0, lz);
    leg.castShadow = true;
    scene.add(leg);
    physics.addStaticBox(lx, 17, lz, 0.6, 17, 0.6);
  }
  const beam = new THREE.Mesh(box, steel);
  beam.scale.set(28, 3, 60);
  beam.position.set(120, 34, 310);
  beam.castShadow = true;
  scene.add(beam);
}

function buildAirfield(scene: THREE.Scene, physics: Physics) {
  const tex = makeRunwayTexture();
  tex.wrapS = THREE.RepeatWrapping;
  tex.repeat.set(4, 1);
  const runway = new THREE.Mesh(
    new THREE.PlaneGeometry(250, 32).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  );
  runway.position.set(650, 0.04, 20);
  runway.receiveShadow = true;
  scene.add(runway);
  const apron = new THREE.Mesh(
    new THREE.PlaneGeometry(200, 60).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x5a5c60, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
  );
  apron.position.set(640, 0.03, -55);
  apron.receiveShadow = true;
  scene.add(apron);
  landmarkBox(scene, physics, 545, -85, 8, 22, 8, 0xd8d8d0);
  const cab = new THREE.Mesh(box, new THREE.MeshStandardMaterial({ color: 0x223344, roughness: 0.15, metalness: 0.6 }));
  cab.scale.set(11, 4, 11);
  cab.position.set(545, 22, -85);
  scene.add(cab);
  addSign(scene, 'VALE AIRFIELD', undefined, 600, 6, -91, 0, 14, '#0d2538', '#f2b544');
}

function buildIsland(scene: THREE.Scene, physics: Physics): THREE.Object3D {
  const gy = terrainHeight(ISLAND.x, ISLAND.z);
  const white = new THREE.MeshStandardMaterial({ color: 0xf2f0ea, roughness: 0.7 });
  const red = new THREE.MeshStandardMaterial({ color: 0xb23a2e, roughness: 0.7 });
  for (let i = 0; i < 5; i++) {
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(3.2 - i * 0.3, 3.5 - i * 0.3, 5, 16), i % 2 ? red : white);
    seg.position.set(ISLAND.x, gy + 2.5 + i * 5, ISLAND.z);
    seg.castShadow = true;
    scene.add(seg);
  }
  physics.addStaticBox(ISLAND.x, gy + 12.5, ISLAND.z, 3, 12.5, 3);
  const lamp = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.8, 3, 12), new THREE.MeshStandardMaterial({ color: 0xffe9a8, emissive: 0xffd36b, emissiveIntensity: 2 }));
  lamp.position.set(ISLAND.x, gy + 26.5, ISLAND.z);
  scene.add(lamp);
  const beamGeo = new THREE.ConeGeometry(6, 120, 16, 1, true).translate(0, -60, 0).rotateZ(Math.PI / 2);
  const beamMat = new THREE.MeshBasicMaterial({ color: 0xfff1c1, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.position.copy(lamp.position);
  scene.add(beam);
  return beam;
}

function buildStreetLights(scene: THREE.Scene): THREE.MeshStandardMaterial {
  const spots: { x: number; z: number; rot: number }[] = [];
  for (const r of ROADS) {
    if (r.kind === 'pier') continue;
    const dx = r.b.x - r.a.x, dz = r.b.z - r.a.z;
    const len = Math.hypot(dx, dz);
    const ux = dx / len, uz = dz / len;
    for (let d = 18; d < len - 12; d += 36) {
      for (const side of [-1, 1]) {
        const off = r.width / 2 + 1.6;
        spots.push({ x: r.a.x + ux * d - uz * off * side, z: r.a.z + uz * d + ux * off * side, rot: Math.atan2(-uz * side, ux * side) });
      }
    }
  }
  const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.09, 0.12, 7, 6).translate(0, 3.5, 0), new THREE.MeshStandardMaterial({ color: 0x3a3f44, metalness: 0.6, roughness: 0.5 }), spots.length);
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff4d6, emissive: 0xffc46b, emissiveIntensity: 0 });
  const head = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.18, 1.1), lampMat, spots.length);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  spots.forEach((s, i) => {
    const gy = terrainHeight(s.x, s.z);
    m4.makeTranslation(s.x, gy, s.z);
    pole.setMatrixAt(i, m4);
    q.setFromAxisAngle(up, s.rot);
    m4.compose(new THREE.Vector3(s.x, gy + 7, s.z), q, new THREE.Vector3(1, 1, 1));
    head.setMatrixAt(i, m4);
  });
  pole.castShadow = true;
  scene.add(pole, head);
  return lampMat;
}

function buildTrees(scene: THREE.Scene) {
  const r = rng(4242);
  const spots: { x: number; z: number; s: number }[] = [];
  let tries = 0;
  while (spots.length < 1100 && tries++ < 30000) {
    const x = (r() * 2 - 1) * 770, z = -780 + r() * 1150;
    const h = terrainHeight(x, z);
    if (h < SEA_LEVEL + 1.5) continue;
    const city = Math.abs(x) < 495 && z > -295 && z < 300;
    if (city) continue;
    if (x > 500 && z > -140 && z < 60) continue; // runway & apron
    if (nearestRoad(x, z).dist < 12) continue;
    if (LOTS.some((l) => Math.abs(l.x - x) < l.w / 2 + 3 && Math.abs(l.z - z) < l.d / 2 + 3)) continue;
    spots.push({ x, z, s: 0.8 + r() * 0.8 });
  }
  // Island palms.
  for (let i = 0; i < 26; i++) {
    const a = r() * Math.PI * 2, d = 20 + r() * 70;
    const x = ISLAND.x + Math.cos(a) * d, z = ISLAND.z + Math.sin(a) * d;
    if (terrainHeight(x, z) > SEA_LEVEL + 1) spots.push({ x, z, s: 0.7 + r() * 0.4 });
  }
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.25, 0.4, 4, 5).translate(0, 2, 0), new THREE.MeshStandardMaterial({ color: 0x5a4330, roughness: 1 }), spots.length);
  const crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(2.6, 0).translate(0, 5.6, 0), new THREE.MeshStandardMaterial({ color: 0x3f6b35, roughness: 0.95, flatShading: true }), spots.length);
  const m4 = new THREE.Matrix4();
  const c = new THREE.Color();
  spots.forEach((t, i) => {
    m4.makeScale(t.s, t.s * (0.9 + (i % 5) * 0.08), t.s).setPosition(t.x, terrainHeight(t.x, t.z) - 0.2, t.z);
    trunk.setMatrixAt(i, m4);
    crown.setMatrixAt(i, m4);
    crown.setColorAt(i, c.setHSL(0.27 + (i % 7) * 0.012, 0.35, 0.28 + (i % 3) * 0.04));
  });
  trunk.castShadow = crown.castShadow = true;
  crown.receiveShadow = true;
  scene.add(trunk, crown);
}

function buildBounds(physics: Physics) {
  const L = WORLD_LIMIT;
  physics.addStaticBox(0, 60, -L - 5, L + 10, 120, 5);
  physics.addStaticBox(0, 60, L + 5, L + 10, 120, 5);
  physics.addStaticBox(-L - 5, 60, 0, 5, 120, L + 10);
  physics.addStaticBox(L + 5, 60, 0, 5, 120, L + 10);
}

export function buildCity(scene: THREE.Scene, physics: Physics): CityHandles {
  const roadMaterials = buildRoads(scene);
  buildBuildings(scene, physics);
  buildLandmarks(scene, physics);
  buildHarbor(scene, physics);
  buildAirfield(scene, physics);
  const lighthouseBeam = buildIsland(scene, physics);
  const lampMaterial = buildStreetLights(scene);
  buildTrees(scene);
  buildBounds(physics);
  return { roadMaterials, lampMaterial, lighthouseBeam };
}

export type { Lot };
