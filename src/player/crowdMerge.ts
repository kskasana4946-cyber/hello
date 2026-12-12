import * as THREE from 'three';

/**
 * One draw call per crowd person instead of three.
 *
 * A Rocketbox look is one skin with three materials (body, head, hair), so three.js draws it as
 * three meshes: three draw calls in the main view and two more in the shadow map (a stand-in for
 * the body and head, plus the alpha-tested hair). With thirty people on screen that is the single
 * biggest block of draw calls in a street scene.
 *
 * Here the three parts become one skinned mesh on the same skeleton. The body and head textures
 * (colour, normal and roughness) are laid side by side in one atlas per map, at their own
 * resolution, so nothing is resampled smaller; the hair keeps its own texture, picked per vertex
 * in the same shader. Per-part lighting (reflection strength, hair roughness, flat hair normals)
 * is kept the same way. The merged mesh casts its own alpha-tested shadow: one shadow draw too.
 *
 * Runs once per look at load time; every person wearing that look shares the result.
 */
/** Shadow materials of merged looks, by geometry (clones share it; three's clone drops the material). */
const depthByGeometry = new WeakMap<THREE.BufferGeometry, THREE.Material>();

/** Give a cloned person their look's alpha-tested shadow material back (call after cloning). */
export function restoreCrowdDepth(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    const d = m.isMesh ? depthByGeometry.get(m.geometry) : undefined;
    if (d) m.customDepthMaterial = d;
  });
}

export function mergeCrowdLook(root: THREE.Object3D): boolean {
  const parts: { mesh: THREE.SkinnedMesh; kind: number }[] = [];
  root.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh || Array.isArray(m.material)) return;
    const n = (m.material as THREE.Material).name;
    const kind = /hair/.test(n) ? 2 : /head/.test(n) ? 1 : /body/.test(n) ? 0 : -1;
    if (kind >= 0) parts.push({ mesh: m, kind });
  });
  const body = parts.find((p) => p.kind === 0);
  const head = parts.find((p) => p.kind === 1);
  const hair = parts.find((p) => p.kind === 2);
  if (!body || !head || parts.length !== (hair ? 3 : 2)) return false;
  const base = body.mesh;
  // One skin: same parent, bind matrix and bones.
  for (const p of parts) {
    const m = p.mesh;
    if (m.parent !== base.parent || !m.bindMatrix.equals(base.bindMatrix) || !m.matrix.equals(base.matrix)) return false;
    if (m.skeleton.bones.length !== base.skeleton.bones.length || m.skeleton.bones.some((b, i) => b !== base.skeleton.bones[i])) return false;
    if (!m.geometry.getAttribute('uv') || !m.geometry.getAttribute('skinIndex') || !m.geometry.getAttribute('normal')) return false;
    if (m.morphTargetInfluences?.length) return false;
  }
  const bm = body.mesh.material as THREE.MeshStandardMaterial;
  const hm = head.mesh.material as THREE.MeshStandardMaterial;
  const am = hair?.mesh.material as THREE.MeshStandardMaterial | undefined;
  if (!bm.map || !hm.map || (am && !am.map)) return false;
  // The atlas only works for UVs inside the texture (no tiling).
  for (const p of [body, head]) {
    const uv = p.mesh.geometry.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      if (u < -0.002 || u > 1.002 || v < -0.002 || v > 1.002) return false;
    }
  }

  const list = [body, head, ...(hair ? [hair] : [])];
  // Rocketbox vertex colours are plain white; a look that really uses them keeps its three meshes.
  for (const p of list) {
    const C = (p.mesh.material as THREE.MeshStandardMaterial).vertexColors ? p.mesh.geometry.getAttribute('color') : undefined;
    if (C) for (let i = 0; i < C.count; i++) for (let c = 0; c < C.itemSize; c++) if (C.getComponent(i, c) < 0.99) return false;
  }

  const colour = atlas(bm.map, hm.map, '#808080', bm.color, hm.color);
  const normal = bm.normalMap || hm.normalMap ? atlas(bm.normalMap, hm.normalMap, 'rgb(128,128,255)') : null;
  const rough = bm.roughnessMap || hm.roughnessMap ? atlas(bm.roughnessMap, hm.roughnessMap, grey(1), null, null, bm.roughness, hm.roughness) : null;
  if (!colour) return false;
  colour.colorSpace = bm.map.colorSpace;

  // ---- Geometry: one buffer, body | head | hair ----
  let verts = 0, indices = 0;
  for (const p of list) {
    const g = p.mesh.geometry;
    verts += g.getAttribute('position').count;
    indices += g.index ? g.index.count : g.getAttribute('position').count;
  }
  const pos = new Float32Array(verts * 3), nor = new Float32Array(verts * 3), uvs = new Float32Array(verts * 2);
  const si = new Uint16Array(verts * 4), sw = new Float32Array(verts * 4), part = new Float32Array(verts);
  const index = new Uint32Array(indices);
  let v0 = 0, i0 = 0;
  for (const p of list) {
    const g = p.mesh.geometry;
    const P = g.getAttribute('position'), N = g.getAttribute('normal'), U = g.getAttribute('uv');
    const SI = g.getAttribute('skinIndex'), SW = g.getAttribute('skinWeight');
    const n = P.count;
    for (let i = 0; i < n; i++) {
      const o = v0 + i;
      pos[o * 3] = P.getX(i); pos[o * 3 + 1] = P.getY(i); pos[o * 3 + 2] = P.getZ(i);
      nor[o * 3] = N.getX(i); nor[o * 3 + 1] = N.getY(i); nor[o * 3 + 2] = N.getZ(i);
      // Body to the left half of the atlas, head to the right; hair keeps its own texture's UVs.
      const u = U.getX(i), v = U.getY(i);
      uvs[o * 2] = p.kind === 2 ? u : (THREE.MathUtils.clamp(u, 0, 1) + p.kind) * 0.5;
      uvs[o * 2 + 1] = p.kind === 2 ? v : THREE.MathUtils.clamp(v, 0, 1);
      for (let c = 0; c < 4; c++) {
        si[o * 4 + c] = SI.getComponent(i, c);
        sw[o * 4 + c] = SW.getComponent(i, c);
      }
      part[o] = p.kind;
    }
    if (g.index) for (let k = 0; k < g.index.count; k++) index[i0 + k] = g.index.getX(k) + v0;
    else for (let k = 0; k < n; k++) index[i0 + k] = k + v0;
    v0 += n;
    i0 += g.index ? g.index.count : n;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  geo.setAttribute('aPart', new THREE.BufferAttribute(part, 1));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  // ---- Material ----
  const hairTex = am?.map ?? colour;
  const uniforms = {
    uHair: { value: hairTex },
    uHairColour: { value: (am?.color ?? new THREE.Color(1, 1, 1)).clone() },
    uHairRough: { value: am?.roughness ?? 0.6 },
    // Reflection strength per part, as the separate materials had it (body, head, hair).
    uEnvK: { value: new THREE.Vector3(bm.envMapIntensity, hm.envMapIntensity, am?.envMapIntensity ?? 0.4) },
  };
  const mat = new THREE.MeshStandardMaterial({
    name: 'rb_merged',
    map: colour,
    normalMap: normal,
    normalScale: bm.normalScale.clone(),
    roughnessMap: rough,
    roughness: rough ? 1 : bm.roughness,
    metalness: 0,
    side: THREE.DoubleSide,
    alphaTest: am ? am.alphaTest || 0.45 : 0,
    alphaToCoverage: !!am?.alphaToCoverage,
    envMapIntensity: 1,
  });
  mat.customProgramCacheKey = () => 'rb-merged-1';
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPart;\nvarying float vPart;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPart = aPart;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uHair;\nuniform vec3 uHairColour;\nuniform float uHairRough;\nuniform vec3 uEnvK;\nvarying float vPart;')
      .replace('#include <map_fragment>', `
        vec4 atlasTexel = texture2D( map, vMapUv );
        vec4 hairTexel = texture2D( uHair, vMapUv );
        diffuseColor *= vPart > 1.5 ? vec4( uHairColour, 1.0 ) * hairTexel : atlasTexel;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nif ( vPart > 1.5 ) roughnessFactor = uHairRough;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nif ( vPart > 1.5 ) normal = nonPerturbedNormal;')
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        float envK = vPart < 0.5 ? uEnvK.x : vPart < 1.5 ? uEnvK.y : uEnvK.z;
        iblIrradiance *= envK;
        radiance *= envK;`);
  };
  // The shadow pass alpha-tests the hair against its own texture too (not the atlas).
  const depth = new THREE.MeshDepthMaterial();
  depth.onBeforeCompile = (sh) => {
    sh.uniforms.uHair = uniforms.uHair;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPart;\nvarying float vPart;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPart = aPart;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uHair;\nvarying float vPart;')
      .replace('#include <map_fragment>', `
        #ifdef USE_MAP
          diffuseColor.a *= vPart > 1.5 ? texture2D( uHair, vMapUv ).a : 1.0;
        #endif`);
  };
  depth.customProgramCacheKey = () => 'rb-merged-depth-1';

  const merged = new THREE.SkinnedMesh(geo, mat);
  merged.name = 'rb_merged';
  merged.customDepthMaterial = depth;
  depthByGeometry.set(geo, depth);
  merged.position.copy(base.position);
  merged.quaternion.copy(base.quaternion);
  merged.scale.copy(base.scale);
  merged.castShadow = true;
  merged.receiveShadow = base.receiveShadow;
  merged.frustumCulled = base.frustumCulled;
  merged.renderOrder = base.renderOrder;
  merged.bind(base.skeleton, base.bindMatrix);
  base.parent!.add(merged);
  for (const p of list) {
    p.mesh.parent!.remove(p.mesh);
    p.mesh.geometry.dispose();
  }
  // The atlases now hold the body and head pixels: free the originals.
  for (const m of [bm, hm]) {
    for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap]) {
      if (!t) continue;
      t.dispose();
      (t.image as ImageBitmap | undefined)?.close?.();
    }
    m.dispose();
  }
  return true;
}

const grey = (k: number) => {
  const c = Math.round(THREE.MathUtils.clamp(k, 0, 1) * 255);
  return `rgb(${c},${c},${c})`;
};

/**
 * Two textures side by side in one canvas (left, right), each at the larger of the two sizes.
 * A missing texture is filled with `fill`; colour factors and roughness factors are multiplied in
 * so one material can stand for both. The canvas is released once the texture is on the GPU.
 */
function atlas(a: THREE.Texture | null, b: THREE.Texture | null, fill: string, ca?: THREE.Color | null, cb?: THREE.Color | null, ka = 1, kb = 1) {
  const size = (t: THREE.Texture | null) => {
    const im = t?.image as { width?: number; height?: number } | undefined;
    return [im?.width ?? 0, im?.height ?? 0];
  };
  const [wa, ha] = size(a), [wb, hb] = size(b);
  const w = Math.max(wa, wb, 4), h = Math.max(ha, hb, 4);
  const canvas = document.createElement('canvas');
  canvas.width = w * 2;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) return null;
  const slot = (t: THREE.Texture | null, x: number, tint?: THREE.Color | null, k = 1) => {
    if (t?.image) g.drawImage(t.image as CanvasImageSource, x, 0, w, h);
    else {
      g.fillStyle = fill;
      g.fillRect(x, 0, w, h);
    }
    // Colour factors multiply the sRGB texels (as the shader would, near enough); data factors
    // (roughness) multiply the raw values.
    const style = tint && tint.getHex() !== 0xffffff ? `#${tint.getHexString(THREE.SRGBColorSpace)}` : k !== 1 ? grey(k) : null;
    if (style) {
      g.globalCompositeOperation = 'multiply';
      g.fillStyle = style;
      g.fillRect(x, 0, w, h);
      g.globalCompositeOperation = 'source-over';
    }
  };
  slot(a, 0, ca, ka);
  slot(b, w, cb, kb);
  const tex = new THREE.CanvasTexture(canvas);
  const src = a ?? b!;
  tex.flipY = src.flipY;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = Math.max(4, src.anisotropy);
  tex.colorSpace = src.colorSpace;
  tex.onUpdate = () => {
    // Uploaded: drop the full canvas (several MB per look) but keep a quarter-size copy (1/16 the
    // memory). It is never drawn from again unless the WebGL context is lost: then three uploads
    // every texture afresh, and this copy is what it has (a little softer until the next reload).
    const small = document.createElement('canvas');
    small.width = Math.max(4, Math.round(canvas.width / 4));
    small.height = Math.max(4, Math.round(canvas.height / 4));
    small.getContext('2d')?.drawImage(canvas, 0, 0, small.width, small.height);
    canvas.width = canvas.height = 1;
    tex.image = small;
    tex.onUpdate = null;
  };
  return tex;
}
