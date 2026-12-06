import * as THREE from 'three';
import { fbm, smoothstep } from '../core/math';
import type { Physics } from '../physics/Physics';
import { SEA_LEVEL, TERRAIN_SAMPLES, WORLD_SIZE, terrainHeight } from './CityLayout';
import { makeGroundDetailTexture } from './textures';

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

  const cGrass = new THREE.Color(0x6f8f4e);
  const cGrassDry = new THREE.Color(0x9c9a5c);
  const cRock = new THREE.Color(0x7d756c);
  const cSand = new THREE.Color(0xd9c79a);
  const cWetSand = new THREE.Color(0x8f8262);
  const cConcrete = new THREE.Color(0xa3a29c);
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
      uvs[i * 2] = x / 6;
      uvs[i * 2 + 1] = z / 6;

      // Slope estimate from neighbouring analytic heights.
      const slope = Math.hypot(terrainHeight(x + 2, z) - h, terrainHeight(x, z + 2) - h) / 2;
      const city = Math.abs(x) < 492 && z > -292 && z < 299 && Math.abs(h) < 0.4;
      const plateau = z < -470 && z > -560 && Math.abs(x) < 250;
      const n1 = fbm(x / 60, z / 60, 3) * 0.5 + 0.5;
      if (h < SEA_LEVEL - 0.3) tmp.copy(cWetSand).multiplyScalar(0.8 + n1 * 0.2);
      else if (city) tmp.copy(cConcrete).multiplyScalar(0.95 + n1 * 0.08);
      else if (h < SEA_LEVEL + 1.6) tmp.copy(cSand).lerp(cWetSand, smoothstep(SEA_LEVEL + 1.6, SEA_LEVEL - 0.3, h));
      else if (slope > 0.55 && !plateau) tmp.copy(cRock).multiplyScalar(0.9 + n1 * 0.2);
      else tmp.copy(cGrass).lerp(cGrassDry, n1 * 0.8).lerp(cRock, smoothstep(0.3, 0.55, slope));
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
    map: makeGroundDetailTexture(),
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
