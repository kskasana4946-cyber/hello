import type * as THREE from 'three';
import type { Physics } from '../physics/Physics';

/**
 * Street litter and rubbish where it really collects in Bhiwadi (verges, vacant plots, drains,
 * market lanes, dumping grounds). `loadLitterKit` runs during the loading screen.
 */
export async function loadLitterKit(_onProgress?: (f: number) => void): Promise<void> {
  // Filled in by the litter work.
}

export function buildLitter(_scene: THREE.Scene, _physics: Physics): void {
  // Filled in by the litter work.
}
