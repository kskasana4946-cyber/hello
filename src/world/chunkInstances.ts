import * as THREE from 'three';

/**
 * A cell, the world radius of the biggest thing in it (how far away it can still be seen), and
 * optionally a lighter version of the same instances for when they are small on screen.
 */
interface Cell { mesh: THREE.InstancedMesh; lite: THREE.InstancedMesh | null; centre: THREE.Vector3; radius: number; size: number; casts: boolean }
const allCells: Cell[] = [];
const allMeshes: THREE.InstancedMesh[] = [];
let saved: Uint8Array | null = null;

/** Below this many pixels across, a cell with a light version draws that instead. */
const LITE_PX = 48;

/**
 * Hide cells that are past the draw distance or so far away that their biggest object would
 * cover less than `minPixels` on screen. `pixelsPerRadian` is the view's height in pixels over
 * tan(fov / 2): an object of radius r at distance d covers r * pixelsPerRadian / d pixels.
 * A hidden cell skips the pass entirely (main view, shadow map or reflection face).
 * `minSize`: hide props smaller than this (metres) whatever the distance (the low-resolution
 * reflection probe has no use for kerb stones and poles).
 *
 * Nothing is hidden while it could still show: roof tanks, AC units and bushes a few hundred
 * metres out are a pixel or two each, but cost as much to submit as the ones beside the camera.
 */
export function cullInstanceCells(eye: THREE.Vector3, maxDistance: number, pixelsPerRadian: number, minPixels = 1.5, minSize = 0) {
  const k = pixelsPerRadian / minPixels, kLite = pixelsPerRadian / LITE_PX;
  for (const c of allCells) {
    const d = c.centre.distanceTo(eye) - c.radius;
    const shown = d < maxDistance && d < c.size * k && c.size >= minSize;
    // Small props stop casting into the shadow map past ~70 m: their shadows there are a texel or
    // two, but every cell inside the sun's shadow box was being drawn a second time for them.
    const cast = c.casts && (c.size > 1.5 || d < 70);
    if (c.lite) {
      // Every instance in the cell is at least d away: past the switch, all of them are small.
      const lite = d > c.size * kLite;
      c.mesh.visible = shown && !lite;
      c.lite.visible = shown && lite;
      c.lite.castShadow = cast;
    } else c.mesh.visible = shown;
    c.mesh.castShadow = cast;
  }
}

/** Remember the current cell visibility (to cull differently for one pass, then put it back). */
export function saveCellVisibility() {
  if (!saved || saved.length !== allMeshes.length) saved = new Uint8Array(allMeshes.length);
  for (let i = 0; i < allMeshes.length; i++) saved[i] = allMeshes[i].visible ? 1 : 0;
}

export function restoreCellVisibility() {
  if (!saved) return;
  for (let i = 0; i < allMeshes.length; i++) allMeshes[i].visible = saved[i] === 1;
}

/** Triangles a cell should carry, on average, to be worth a draw call of its own. */
const CELL_TRIANGLES = 6000;
/** Cells of heavy props never grow past this: bigger ones cull too coarsely (above all for the shadow map). */
const MAX_CELL = 384;
/**
 * Light props (poles, trunks, kerb stones, weeds, a few hundred signs) may use cells twice as big:
 * a whole 768 m cell of them is a few thousand triangles, far cheaper for the GPU than the extra
 * draw calls are for the CPU.
 */
const MAX_CELL_LIGHT = 768;
const LIGHT_TOTAL = 300000;

/**
 * Splits heavy static InstancedMeshes (trees, water tanks, balconies, poles...) into grid cells.
 * Light ones are left whole: splitting them would only add draw calls.
 *
 * three.js frustum-culls an InstancedMesh as one object, against a bounding sphere around all of
 * its instances. A city-wide InstancedMesh is therefore drawn in full every frame, in every
 * shadow pass and every reflection-probe face, whatever the camera is looking at. Split into
 * cells, each cell is culled on its own against the camera frustum (whose far plane follows the
 * draw distance setting) and the shadow camera.
 *
 * Cells start at 96 m and grow (up to 384 m, 768 m for light props) until each carries ~6,000
 * triangles on average:
 * every draw call costs the CPU about the same whatever it draws, so a cell holding a dozen
 * 12-triangle boxes costs more to submit than it saves the GPU by being culled. Small cells are
 * what make the distance cut work: a cell is kept or dropped as a whole, so a 640 m cell that
 * starts beside the camera drew props 600 m away (the old setting, and most of the frame).
 *
 * Each cell becomes a child of the original mesh, and the original stops drawing itself
 * (`layers.disableAll()` hides an object but still renders its children). So code that holds the
 * original (to toggle `visible` at night, or to change its material) keeps working.
 * Meshes flagged `userData.dynamic` (instances that move at runtime) are left alone. A mesh with
 * a lighter geometry in `userData.lite` gets it as a far version in every cell.
 */
export function chunkInstances(root: THREE.Object3D, minTriangles = 60000) {
  const targets: THREE.InstancedMesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.InstancedMesh;
    if (!m.isInstancedMesh || m.userData.dynamic || m.userData.chunked) return;
    // Only meshes heavy enough to be worth more draw calls.
    if (trianglesOf(m.geometry) * m.count >= minTriangles) targets.push(m);
  });
  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const col = new THREE.Color();
  let made = 0;
  for (const src of targets) {
    const tris = trianglesOf(src.geometry);
    const positions: THREE.Vector3[] = [];
    for (let i = 0; i < src.count; i++) {
      src.getMatrixAt(i, mat);
      positions.push(new THREE.Vector3().setFromMatrixPosition(mat));
    }
    let cellSize = 96;
    let cells = group(positions, cellSize);
    const maxCell = tris * src.count < LIGHT_TOTAL ? MAX_CELL_LIGHT : MAX_CELL;
    while (cellSize < maxCell && cells.size > 1 && (tris * src.count) / cells.size < CELL_TRIANGLES) {
      cellSize *= 2;
      cells = group(positions, cellSize);
    }
    if (cells.size < 2) continue;
    src.geometry.boundingSphere ?? src.geometry.computeBoundingSphere();
    for (const idx of cells.values()) {
      const m = new THREE.InstancedMesh(src.geometry, src.material, idx.length);
      let scale = 0;
      idx.forEach((i, j) => {
        src.getMatrixAt(i, mat);
        m.setMatrixAt(j, mat);
        scale = Math.max(scale, mat.getMaxScaleOnAxis());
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
      allMeshes.push(m);
      made++;
      // A lighter twin drawing the same instances (it shares the instance buffers on the GPU).
      let lite: THREE.InstancedMesh | null = null;
      const liteGeo = src.userData.lite as THREE.BufferGeometry | undefined;
      if (liteGeo) {
        lite = new THREE.InstancedMesh(liteGeo, src.material, idx.length);
        lite.instanceMatrix = m.instanceMatrix;
        lite.instanceColor = m.instanceColor;
        lite.name = src.name;
        lite.castShadow = m.castShadow;
        lite.receiveShadow = m.receiveShadow;
        lite.renderOrder = m.renderOrder;
        lite.userData.chunked = true;
        lite.computeBoundingSphere();
        lite.visible = false;
        src.add(lite);
        allMeshes.push(lite);
      }
      pos.copy(m.boundingSphere!.center);
      allCells.push({ mesh: m, lite, centre: pos.clone(), radius: m.boundingSphere!.radius, size: src.geometry.boundingSphere!.radius * scale, casts: src.castShadow });
    }
    src.layers.disableAll();
    src.userData.chunked = true;
  }
  return { meshes: targets.length, cells: made };
}

function trianglesOf(g: THREE.BufferGeometry) {
  return (g.index ? g.index.count : g.attributes.position.count) / 3;
}

function group(positions: THREE.Vector3[], cellSize: number) {
  const cells = new Map<string, number[]>();
  positions.forEach((p, i) => {
    const key = `${Math.floor(p.x / cellSize)},${Math.floor(p.z / cellSize)}`;
    let list = cells.get(key);
    if (!list) cells.set(key, (list = []));
    list.push(i);
  });
  return cells;
}
