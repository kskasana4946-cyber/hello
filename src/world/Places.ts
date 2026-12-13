import type * as THREE from 'three';
import type { Physics } from '../physics/Physics';

/**
 * Real Bhiwadi places from OpenStreetMap (shops, temples, schools, banks, fuel stations...) and
 * street litter where it really collects. `loadPlaceAssets` runs during the loading screen;
 * `buildPlaces` runs while the city is built.
 */
export async function loadPlaceAssets(_onProgress?: (f: number) => void): Promise<void> {
  // Filled in by the places and litter work.
}

export function buildPlaces(_scene: THREE.Scene, _physics: Physics): void {
  // Filled in by the places and litter work.
}
