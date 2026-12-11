import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Layer seen only by the sun's shadow camera (see `enableShadowLayer`). The main camera and the
 * reflection probe render layer 0 only, so a mesh on this layer alone casts a shadow and nothing
 * else.
 */
export const SHADOW_LAYER = 5;

/** Let a light's shadow camera see the shadow-only layer as well as the normal one. */
export function enableShadowLayer(light: THREE.DirectionalLight) {
  light.shadow.camera.layers.enable(0);
  light.shadow.camera.layers.enable(SHADOW_LAYER);
}

const cache = new Map<string, THREE.BufferGeometry>();
const proxyMat = new THREE.MeshBasicMaterial();

/**
 * One draw call for a character's shadow instead of one per part.
 *
 * A skinned character is split by material (body, head, hair; or body, top, trousers, shoes,
 * hair...), and every part is drawn again into the shadow map. In the depth pass the materials
 * don't matter, so the parts that share a skin are merged (position and skin weights only) into a
 * single shadow-only mesh on the same skeleton, and the parts stop casting themselves. Same
 * silhouette, same animation, a third (or less) of the shadow draw calls per person.
 *
 * `key` names the source model so its merged geometry is built once and shared by every copy.
 */
export function addShadowProxy(root: THREE.Object3D, key: string) {
  const parts: THREE.SkinnedMesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh || !m.castShadow || !m.visible || m.morphTargetInfluences?.length) return;
    // Cut-out parts (hair cards) keep their own shadow: merged, they would cast solid rectangles.
    const mt = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.Material;
    if (mt.alphaTest > 0 || mt.transparent || Array.isArray(m.material)) return;
    parts.push(m);
  });
  if (parts.length < 2) return null;
  // Only parts bound the same way to the same bones can share one skin.
  const base = parts[0];
  const same = parts.filter((p) => p.parent === base.parent && p.bindMatrix.equals(base.bindMatrix) && p.skeleton.bones.length === base.skeleton.bones.length && p.skeleton.bones.every((b, i) => b === base.skeleton.bones[i]));
  if (same.length < 2) return null;
  const ck = `${key}|${same.map((p) => p.geometry.uuid).join(',')}`;
  let geo = cache.get(ck);
  if (!geo) {
    const pieces = same.map((p) => {
      const g = new THREE.BufferGeometry();
      for (const a of ['position', 'skinIndex', 'skinWeight'] as const) {
        const src = p.geometry.getAttribute(a);
        if (!src) return null;
        // Normalise attribute types so they merge (glTF may store weights as normalised ints).
        const arr = new Float32Array(src.count * src.itemSize);
        for (let i = 0; i < src.count; i++) for (let c = 0; c < src.itemSize; c++) arr[i * src.itemSize + c] = src.getComponent(i, c);
        g.setAttribute(a, new THREE.BufferAttribute(arr, src.itemSize));
      }
      if (p.geometry.index) g.setIndex(Array.from(p.geometry.index.array));
      else g.setIndex([...Array(p.geometry.getAttribute('position').count).keys()]);
      return g;
    });
    if (pieces.some((p) => !p)) return null;
    geo = mergeGeometries(pieces as THREE.BufferGeometry[]) ?? undefined;
    if (!geo) return null;
    cache.set(ck, geo);
  }
  const proxy = new THREE.SkinnedMesh(geo, proxyMat);
  proxy.name = 'shadow-proxy';
  proxy.bind(base.skeleton, base.bindMatrix);
  proxy.position.copy(base.position);
  proxy.quaternion.copy(base.quaternion);
  proxy.scale.copy(base.scale);
  proxy.layers.set(SHADOW_LAYER);
  proxy.castShadow = true;
  proxy.receiveShadow = false;
  proxy.frustumCulled = false;
  base.parent!.add(proxy);
  for (const p of same) p.castShadow = false;
  return proxy;
}
