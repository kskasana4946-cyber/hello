import * as THREE from 'three';
import { pbr, pbrUniforms, pbrDecl, PBR_GLSL } from './pbr';
import { fbm, smoothstep } from '../core/math';
import type { Physics } from '../physics/Physics';
import { TERRAIN_SAMPLES, WORLD_SIZE, terrainHeight } from './CityLayout';
import { makeSoilTexture } from './textures';
import { worldUniforms } from './CityBuilder';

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
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWet = worldUniforms.uWet;
    const usePbr = !!pbr.ground;
    if (usePbr) pbrUniforms(shader, 'uGr', pbr.ground);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
#define TERRAIN_PBR ${usePbr ? 1 : 0}
${usePbr ? pbrDecl('uGr') + '\n' + PBR_GLSL + '\nPbrS pbrS; vec2 pbrUv;' : ''}
uniform float uWet;
float tBump = 0.0;
vec2 tUv = vec2(0.0);
float tHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float tNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(tHash(i), tHash(i + vec2(1.0, 0.0)), f.x), mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), f.x), f.y);
}`)
      .replace(
        '#include <map_fragment>',
        `{
          // Anti-tiling: the same soil at three scales. Large blotches break the 14 m repeat,
          // close-up grit adds detail that fades out before it can shimmer.
          tUv = vMapUv;
          vec4 base = texture2D(map, vMapUv);
          vec4 macro = texture2D(map, vMapUv * 0.161 + vec2(0.37, 0.11));
          vec4 grit = texture2D(map, vMapUv * 3.7 + vec2(0.5, 0.2));
          float gFade = 1.0 - smoothstep(0.02, 0.09, length(fwidth(vMapUv * 3.7)));
          vec3 col = mix(base.rgb, macro.rgb, 0.45);
          float ml = dot(macro.rgb, vec3(0.333));
          col *= 0.82 + 0.4 * smoothstep(0.35, 0.75, ml);
          #if TERRAIN_PBR
          // Photoscanned dry earth with pebbles (about 2.4 m across), anti-tiled.
          pbrUv = vMapUv * 14.0 / 2.4;
          pbrS = pbrFetch(uGrD, uGrN, uGrA, pbrUv);
          col *= mix(vec3(1.0), pbrS.alb / uGrM, 0.85);
          #else
          col *= mix(1.0, 0.8 + 0.4 * dot(grit.rgb, vec3(0.333)), gFade);
          #endif
          // Patches of dry grass and scrub on the open ground (UV is world metres / 14), with
          // trampled bare earth between them, so empty plots are not one flat brown.
          vec2 wp = vMapUv * 14.0;
          float pn = tNoise(wp * 0.045) * 0.6 + tNoise(wp * 0.13 + 17.0) * 0.3 + tNoise(wp * 0.5 + 3.0) * 0.1;
          float grassK = smoothstep(0.5, 0.68, pn);
          float tuft = smoothstep(0.35, 0.8, tNoise(wp * 2.1)) * gFade;
          vec3 dryGrass = vec3(0.66, 0.62, 0.49) * (0.75 + 0.5 * dot(grit.rgb, vec3(0.333)));
          vec3 greenGrass = vec3(0.47, 0.53, 0.33) * (0.75 + 0.5 * dot(grit.rgb, vec3(0.333)));
          vec3 grassCol = mix(dryGrass, greenGrass, smoothstep(0.62, 0.8, tNoise(wp * 0.02 + 40.0)));
          col = mix(col, grassCol * (0.85 + 0.3 * tuft), grassK * 0.75);
          float bare = smoothstep(0.62, 0.8, tNoise(wp * 0.08 + 9.0)) * (1.0 - grassK);
          col *= 1.0 - 0.12 * bare;
          // Aravalli dust: grey-beige and sun-bleached rather than yellow.
          float cl = dot(col, vec3(0.299, 0.587, 0.114));
          col = mix(vec3(cl) * vec3(1.04, 0.99, 0.92), col, 0.72);
          // Rain soaks the dust darker.
          col *= 1.0 - 0.33 * uWet;
          diffuseColor.rgb *= col;
          tBump = dot(base.rgb, vec3(0.333)) * 0.6 + dot(grit.rgb, vec3(0.333)) * 0.4 * gFade;
        }`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n#if TERRAIN_PBR\nroughnessFactor = mix(roughnessFactor, pbrS.arm.g, 0.8);\n#endif\nroughnessFactor = mix(roughnessFactor, 0.55, uWet);')
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        #if TERRAIN_PBR
        { float ao = mix(1.0, pbrS.arm.r, 0.85); reflectedLight.indirectDiffuse *= ao; reflectedLight.directDiffuse *= mix(1.0, ao, 0.4); }
        #endif`)
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          // Small relief from the soil itself (three's perturbNormalArb, derivative bump).
          vec3 dpdx = dFdx(-vViewPosition), dpdy = dFdy(-vViewPosition);
          float hx = dFdx(tBump), hy = dFdy(tBump);
          float fade = 1.0 - smoothstep(0.03, 0.12, length(fwidth(tUv)));
          vec3 r1 = cross(dpdy, normal), r2 = cross(normal, dpdx);
          float det = dot(dpdx, r1);
          vec3 grad = sign(det) * (hx * r1 + hy * r2);
          #if TERRAIN_PBR
          vec3 pn = pbrS.nrm;
          pn.xy *= 1.2 * pbrFade(pbrUv, 2048.0);
          normal = normalize(pbrTBN(normal, -vViewPosition, pbrUv) * pn);
          #else
          normal = normalize(mix(normal, normalize(abs(det) * normal - grad * 0.6), fade));
          #endif
        }`,
      );
  };
  mat.customProgramCacheKey = () => `bhiwadi-terrain-${pbr.ground ? 'pbr' : 'flat'}`;
  // Drawn as tiles that share the vertex data (normals already smooth across the seams), so the
  // ground behind the camera or past the far plane is culled instead of all 520k triangles being
  // drawn every frame.
  const mesh = new THREE.Group();
  mesh.name = 'terrain';
  const T = 8, per = Math.ceil((n - 1) / T);
  for (let tz = 0; tz < T; tz++) {
    for (let tx = 0; tx < T; tx++) {
      const sub: number[] = [];
      let lo = Infinity, hi = -Infinity;
      for (let iz = tz * per; iz < Math.min(n - 1, (tz + 1) * per); iz++) {
        for (let ix = tx * per; ix < Math.min(n - 1, (tx + 1) * per); ix++) {
          const v00 = iz * n + ix, v10 = v00 + 1, v01 = v00 + n, v11 = v01 + 1;
          sub.push(v00, v01, v11, v00, v11, v10);
          for (const v of [v00, v11]) { lo = Math.min(lo, heights[v]); hi = Math.max(hi, heights[v]); }
        }
      }
      if (!sub.length) continue;
      const tg = new THREE.BufferGeometry();
      for (const k of ['position', 'normal', 'color', 'uv']) tg.setAttribute(k, geo.getAttribute(k));
      tg.setIndex(sub);
      const x0 = -half + tx * per * cell, x1 = -half + Math.min(n - 1, (tx + 1) * per) * cell;
      const z0 = -half + tz * per * cell, z1 = -half + Math.min(n - 1, (tz + 1) * per) * cell;
      tg.boundingBox = new THREE.Box3(new THREE.Vector3(x0, lo, z0), new THREE.Vector3(x1, hi, z1));
      tg.boundingSphere = tg.boundingBox.getBoundingSphere(new THREE.Sphere());
      const tile = new THREE.Mesh(tg, mat);
      tile.receiveShadow = true;
      tile.name = 'terrain';
      tile.matrixAutoUpdate = false;
      mesh.add(tile);
    }
  }
  mesh.matrixAutoUpdate = false;
  scene.add(mesh);

  physics.addHeightField(heights, n, WORLD_SIZE);
  return mesh;
}
