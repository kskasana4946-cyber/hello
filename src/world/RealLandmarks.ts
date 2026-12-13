import type * as THREE from 'three';
import type { Physics } from '../physics/Physics';

/**
 * Recognisable real Bhiwadi landmarks, modelled in Blender and placed at their real positions.
 * `loadRealLandmarks` runs during the loading screen.
 */
export async function loadRealLandmarks(_onProgress?: (f: number) => void): Promise<void> {
  // Filled in by the real-landmarks work.
}

export function buildRealLandmarks(_scene: THREE.Scene, _physics: Physics): void {
  // Filled in by the real-landmarks work.
}
