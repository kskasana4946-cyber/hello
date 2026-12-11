import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Physics } from '../physics/Physics';
import { ROAD_WAYS, insideBuilding, onRoad, terrainHeight } from './CityLayout';
import { inAirfield } from './AirstripLayout';
import { rng } from '../core/math';
import { chunkInstances } from './chunkInstances';

/**
 * Cars parked under dust sheets along residential lanes, as in every Bhiwadi colony: the
 * "Covered Car" scan from Poly Haven (CC0), drawn as one instanced mesh with box colliders.
 * Loads in the background; nothing shows until it arrives.
 */
export async function addCoveredCars(scene: THREE.Scene, physics: Physics, max = 90) {
  const spots = pickSpots(max);
  if (!spots.length) return;
  let gltf;
  try {
    gltf = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL ?? '/'}models/covered_car/covered_car.gltf`);
  } catch (err) {
    console.warn('Covered car model failed to load.', err);
    return;
  }
  gltf.scene.updateMatrixWorld(true);
  // One geometry per material (the cover and the wheels), in model space.
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  gltf.scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry.clone().applyMatrix4(m.matrixWorld);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    const mat = Array.isArray(m.material) ? m.material[0] : m.material;
    if (!byMat.has(mat)) byMat.set(mat, []);
    byMat.get(mat)!.push(g.index ? g.toNonIndexed() : g);
  });
  const merged: { geometry: THREE.BufferGeometry; material: THREE.Material }[] = [];
  for (const [material, geos] of byMat) {
    const geometry = geos.length === 1 ? geos[0] : mergeGeometries(geos);
    if (geometry) merged.push({ geometry, material });
  }
  // Normalise: base on y = 0, centred, long axis along +Z.
  const box = new THREE.Box3();
  for (const m of merged) { m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox!); }
  const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
  const turn = size.x > size.z;
  for (const m of merged) {
    m.geometry.translate(-centre.x, -box.min.y, -centre.z);
    if (turn) m.geometry.rotateY(Math.PI / 2);
  }
  const len = Math.max(size.x, size.z), wid = Math.min(size.x, size.z);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
  const group = new THREE.Group();
  group.name = 'covered-cars';
  for (const part of merged) {
    const mat = part.material as THREE.MeshStandardMaterial;
    const inst = new THREE.InstancedMesh(part.geometry, mat, spots.length);
    spots.forEach((s, i) => {
      q.setFromAxisAngle(up, s.rot);
      m4.compose(new THREE.Vector3(s.x, terrainHeight(s.x, s.z), s.z), q, one);
      inst.setMatrixAt(i, m4);
    });
    inst.castShadow = true;
    inst.receiveShadow = true;
    inst.computeBoundingSphere();
    group.add(inst);
  }
  scene.add(group);
  // A scan of 12,600 triangles, 90 times over, is 1.1M triangles in every pass: split it into
  // cells so only the cars near the camera are drawn (they load after the city was chunked).
  chunkInstances(group);
  for (const s of spots) physics.addStaticBox(s.x, terrainHeight(s.x, s.z) + size.y / 2, s.z, wid / 2, size.y / 2, len / 2, s.rot);
}

function pickSpots(max: number) {
  const r = rng(4242);
  const spots: { x: number; z: number; rot: number }[] = [];
  for (const w of ROAD_WAYS) {
    if (w.cls < 4 || w.cls > 5 || spots.length >= max) continue;
    for (let i = 0; i < w.pts.length - 1 && spots.length < max; i++) {
      const a = w.pts[i], b = w.pts[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz);
      if (L < 20 || r() > 0.18) continue;
      const ux = dx / L, uz = dz / L;
      const t = 6 + r() * (L - 12);
      const side = r() < 0.5 ? 1 : -1;
      // Just off the carriageway, on the verge in front of the houses.
      const off = w.width / 2 + 1.25;
      const x = a.x + ux * t - uz * off * side, z = a.z + uz * t + ux * off * side;
      if (onRoad(x, z, 0.9) || insideBuilding(x, z, 1.4) || inAirfield(x, z, 10)) continue;
      if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < 25)) continue;
      spots.push({ x, z, rot: Math.atan2(ux, uz) + (r() < 0.5 ? Math.PI : 0) });
    }
  }
  return spots;
}
