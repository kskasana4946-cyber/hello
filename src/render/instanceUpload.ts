import type * as THREE from 'three';

/**
 * Marks items [first, first + count) of per-instance (or per-point) buffers for upload.
 *
 * Pools of instances are sized for their capacity: 900 far pedestrians, 160 scooters, 1,400
 * particles. Flagging the whole attribute re-sends the full capacity to the GPU every frame;
 * sending only the part that was written this frame is the same picture for a fraction of the
 * copy (the rest of the buffer is never drawn).
 */
export function uploadRange(first: number, count: number, ...attrs: (THREE.BufferAttribute | null | undefined)[]) {
  if (count <= 0) return;
  for (const a of attrs) {
    if (!a) continue;
    a.clearUpdateRanges();
    a.addUpdateRange(first * a.itemSize, count * a.itemSize);
    a.needsUpdate = true;
  }
}
