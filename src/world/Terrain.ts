import * as THREE from 'three';
import { fbm, smoothstep } from '../core/math';
import type { Physics } from '../physics/Physics';
import { TERRAIN_SAMPLES, WORLD_SIZE, terrainHeight } from './CityLayout';
import { makeSoilTexture } from './textures';

/**
 * Terrain mesh and the Jolt heightfield built from the same samples and the same triangle
 * diagonals, so what you see is exactly what you drive on.
 */
export function buildTerrain(scene: THREE.Scene, physics: Physics) {
  const n = TERRAIN_SAMPLES;
  const cell = WORLD_SIZE / (n - 1);
  const half = WORLD_SIZE / 2;
  const heights = new Float32Array(n * n);
  const positions = new Float32Array(n * n * 3);
  const colors = new Float32Array(n * n * 3);
  const uvs = new Float32Array(n * n * 2);

  const cSoil = new THREE.Color(0xd8c3a0);
  const cDryGrass = new THREE.Color(0xc2bc8a);
  const cGreen = new THREE.Color(0x9aa86e);
  const cRock = new THREE.Color(0x9b8f80);
  const cMud = new THREE.Color(0x6e6450);
  const tmp = new THREE.Color();

  for (let iz = 0; iz < n; iz++) {
    for (let ix = 0; ix < n; ix++) {
      const x = -half + ix * cell;
      const z = -half + iz * cell;
      const h = terrainHeight(x, z);
      const i = iz * n + ix;
      heights[i] = h;
      positions[i * 3] = x;
      positions[i * 3 + 1] = h;
      positions[i * 3 + 2] = z;
      uvs[i * 2] = x / 14;
      uvs[i * 2 + 1] = z / 14;
      const n1 = fbm(x / 90, z / 90, 3) * 0.5 + 0.5;
      const n2 = fbm(x / 23 + 7, z / 23 - 3, 2) * 0.5 + 0.5;
      const slope = Math.hypot(terrainHeight(x + 3, z) - h, terrainHeight(x, z + 3) - h) / 3;
      // Dusty soil with patches of dry grass; greener scrub on the hills; mud around ponds.
      tmp.copy(cSoil).lerp(cDryGrass, smoothstep(0.35, 0.75, n1) * 0.8).lerp(cGreen, smoothstep(0.62, 0.9, n2) * 0.35);
      if (h > 4) tmp.lerp(cGreen, 0.35).lerp(cRock, smoothstep(0.25, 0.7, slope));
      if (h < -0.2) tmp.lerp(cMud, smoothstep(-0.2, -1.5, h));
      tmp.multiplyScalar(0.92 + n2 * 0.1);
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }
  }

  const index: number[] = [];
  for (let iz = 0; iz < n - 1; iz++) {
    for (let ix = 0; ix < n - 1; ix++) {
      const v00 = iz * n + ix, v10 = v00 + 1, v01 = v00 + n, v11 = v01 + 1;
      // Same diagonal (v00 -> v11) as Jolt's HeightFieldShape.
      index.push(v00, v01, v11, v00, v11, v10);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: makeSoilTexture(),
    roughness: 0.95,
    metalness: 0,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  mesh.matrixAutoUpdate = false;
  scene.add(mesh);

  physics.addHeightField(heights, n, WORLD_SIZE);
  return mesh;
}
