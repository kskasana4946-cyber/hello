import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * three.js issues one draw call per geometry group, so a box with a material per face is six
 * draws (per instanced cell, per shadow pass, per reflection face) even when five of the faces
 * share a material. This reorders the index so faces with the same material are contiguous: one
 * group, and one draw, per distinct material. The triangles and materials are unchanged.
 */
export function collapseGroups<T>(geo: THREE.BufferGeometry, mats: T[]): { geometry: THREE.BufferGeometry; materials: T[] } {
  const index = geo.index;
  if (!index || geo.groups.length < 2) return { geometry: geo, materials: mats };
  const order: T[] = [];
  const runs = new Map<T, number[]>();
  for (const g of geo.groups) {
    const m = mats[g.materialIndex ?? 0];
    let run = runs.get(m);
    if (!run) {
      runs.set(m, (run = []));
      order.push(m);
    }
    const end = Math.min(g.start + g.count, index.count);
    for (let i = g.start; i < end; i++) run.push(index.getX(i));
  }
  const out = geo.clone();
  out.clearGroups();
  const all: number[] = [];
  order.forEach((m, k) => {
    const run = runs.get(m)!;
    out.addGroup(all.length, run.length, k);
    for (const v of run) all.push(v);
  });
  out.setIndex(all);
  return { geometry: out, materials: order };
}

/** Whether any texture on the material (other than the environment map) reads the mesh's UVs. */
function usesUv(mat: THREE.Material) {
  for (const [k, v] of Object.entries(mat)) if (k !== 'envMap' && (v as THREE.Texture | null)?.isTexture) return true;
  return false;
}

/** A copy of the mesh's geometry in its parent's space, ready to merge with others like it. */
function prepared(m: THREE.Mesh) {
  const g = m.geometry.clone();
  g.clearGroups();
  if (!usesUv(m.material as THREE.Material)) for (const k of ['uv', 'uv1', 'uv2', 'uv3']) g.deleteAttribute(k);
  if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i));
  g.applyMatrix4(m.matrix);
  return g;
}

/** Same attribute set (names and sizes) so geometries can be merged. */
function attributeKey(g: THREE.BufferGeometry) {
  return Object.keys(g.attributes)
    .sort()
    .map((k) => `${k}:${g.attributes[k].itemSize}`)
    .join(',');
}

/**
 * Merges the plain mesh children of `parent` that share a material (and shadow settings) into one
 * mesh per material, with their transforms baked in: the same triangles drawn with the same
 * materials, in far fewer draw calls. Groups, lights, skinned and instanced meshes, meshes with
 * children of their own and anything flagged `userData.keep` are left alone.
 */
export function mergeByMaterial(parent: THREE.Object3D) {
  type Bucket = { mat: THREE.Material; cast: boolean; receive: boolean; order: number; meshes: THREE.Mesh[]; geos: THREE.BufferGeometry[] };
  const buckets = new Map<string, Bucket>();
  for (const c of parent.children) {
    const m = c as THREE.Mesh;
    if (!m.isMesh || (m as THREE.SkinnedMesh).isSkinnedMesh || (m as THREE.InstancedMesh).isInstancedMesh) continue;
    if (Array.isArray(m.material) || m.children.length || !m.visible || m.userData.keep || m.morphTargetInfluences) continue;
    m.updateMatrix();
    if (m.matrix.determinant() < 0) continue;
    const g = prepared(m);
    const key = `${m.material.uuid}|${m.castShadow}|${m.receiveShadow}|${m.renderOrder}|${m.frustumCulled}|${attributeKey(g)}`;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { mat: m.material, cast: m.castShadow, receive: m.receiveShadow, order: m.renderOrder, meshes: [], geos: [] }));
    b.meshes.push(m);
    b.geos.push(g);
  }
  let saved = 0;
  for (const b of buckets.values()) {
    if (b.meshes.length < 2) continue;
    const merged = mergeGeometries(b.geos);
    if (!merged) continue;
    merged.computeBoundingSphere();
    merged.computeBoundingBox();
    const mesh = new THREE.Mesh(merged, b.mat);
    mesh.castShadow = b.cast;
    mesh.receiveShadow = b.receive;
    mesh.renderOrder = b.order;
    mesh.frustumCulled = b.meshes[0].frustumCulled;
    for (const m of b.meshes) parent.remove(m);
    parent.add(mesh);
    saved += b.meshes.length - 1;
  }
  return saved;
}
