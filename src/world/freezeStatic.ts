import * as THREE from 'three';

const baseUpdate = THREE.Object3D.prototype.updateMatrixWorld;

/**
 * Bakes the transforms of a subtree that never moves (terrain, roads, buildings, street clutter)
 * and takes it out of the per-frame matrix update.
 *
 * Every frame three.js recomposes the local matrix and multiplies out the world matrix of every
 * object in the scene, moving or not; for the city that was ~8,000 objects (most of them
 * instanced-mesh cells) whose matrices never change. Frozen, the subtree's root answers a routine
 * update without walking its children at all. A forced update (`updateMatrixWorld(true)`, or
 * `matrixWorldNeedsUpdate` set on the root) still goes through, so code that does move one of
 * these on purpose can say so.
 *
 * Needs the scene itself to stop forcing updates down the tree: see `freezeSceneRoot`.
 */
export function freezeStatic(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    o.matrixAutoUpdate = false;
    o.matrixWorldNeedsUpdate = false;
  });
  root.updateMatrixWorld = function (this: THREE.Object3D, force?: boolean) {
    if (force || this.matrixWorldNeedsUpdate) baseUpdate.call(this, true);
  };
}

/**
 * The scene never moves, but with `matrixAutoUpdate` on it marks its own world matrix dirty every
 * frame, which forces a full recompute of every object below it. Off, each object only redoes
 * the work when it (or a parent) actually changed.
 */
export function freezeSceneRoot(scene: THREE.Scene) {
  scene.updateMatrix();
  scene.matrixAutoUpdate = false;
  scene.updateMatrixWorld(true);
}
