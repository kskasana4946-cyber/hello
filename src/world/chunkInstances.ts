import * as THREE from 'three';

/**
 * Splits heavy static InstancedMeshes (trees, water tanks, balconies, poles...) into 400 m grid
 * cells. Light ones are left whole: splitting them would only add draw calls.
 *
 * three.js frustum-culls an InstancedMesh as one object, against a bounding sphere around all of
 * its instances. A city-wide InstancedMesh is therefore drawn in full every frame, in every
 * shadow pass and every reflection-probe face, whatever the camera is looking at. Split into
 * cells, each cell is culled on its own against the camera frustum (whose far plane follows the
 * draw distance setting) and the shadow camera.
 *
 * Each cell becomes a child of the original mesh, and the original stops drawing itself
 * (`layers.disableAll()` hides an object but still renders its children). So code that holds the
 * original (to toggle `visible` at night, or to change its material) keeps working.
 * Meshes flagged `userData.dynamic` (instances that move at runtime) are left alone.
 */
export function chunkInstances(root: THREE.Object3D, cellSize = 400, minTriangles = 60000) {
  const targets: THREE.InstancedMesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.InstancedMesh;
    if (!m.isInstancedMesh || m.userData.dynamic || m.userData.chunked) return;
    // Only meshes heavy enough to be worth more draw calls.
    const g = m.geometry;
    const tris = (g.index ? g.index.count : g.attributes.position.count) / 3;
    if (tris * m.count >= minTriangles) targets.push(m);
  });
  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const col = new THREE.Color();
  let made = 0;
  for (const src of targets) {
    const cells = new Map<string, number[]>();
    for (let i = 0; i < src.count; i++) {
      src.getMatrixAt(i, mat);
      pos.setFromMatrixPosition(mat);
      const key = `${Math.floor(pos.x / cellSize)},${Math.floor(pos.z / cellSize)}`;
      let list = cells.get(key);
      if (!list) cells.set(key, (list = []));
      list.push(i);
    }
    if (cells.size < 2) continue;
    for (const idx of cells.values()) {
      const m = new THREE.InstancedMesh(src.geometry, src.material, idx.length);
      idx.forEach((i, j) => {
        src.getMatrixAt(i, mat);
        m.setMatrixAt(j, mat);
        if (src.instanceColor) {
          src.getColorAt(i, col);
          m.setColorAt(j, col);
        }
      });
      m.name = src.name;
      m.castShadow = src.castShadow;
      m.receiveShadow = src.receiveShadow;
      m.renderOrder = src.renderOrder;
      m.customDepthMaterial = src.customDepthMaterial;
      m.customDistanceMaterial = src.customDistanceMaterial;
      m.userData.chunked = true;
      m.computeBoundingSphere();
      src.add(m);
      made++;
    }
    src.layers.disableAll();
    src.userData.chunked = true;
  }
  return { meshes: targets.length, cells: made };
}
