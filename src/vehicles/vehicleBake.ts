import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** How one source material maps onto the vehicle shader's vertex channels (see vehicleMaterial). */
export interface Channel {
  /** 0: the vertex colour; 1: the paint; 2, 3: the vehicle's two accent colours. */
  slot: number;
  /** 0 paint, 1 glass, 2 chrome / metal, 3 matte, 4 satin plastic. */
  surf: number;
  /** Lamp glow (head lamps at the front, tail lamps at the back). */
  glow: number;
  /** sRGB hex, or a (linear) colour. */
  colour: number | THREE.Color;
  /** Two-sided part: a reversed copy of its faces is added (the shared material is one-sided). */
  both?: boolean;
}

export interface Part { geometry: THREE.BufferGeometry; material: THREE.Material; matrix?: THREE.Matrix4 }

/** A mesh as a part, with its local transform. */
export function asPart(m: THREE.Mesh): Part {
  m.updateMatrix();
  return { geometry: m.geometry, material: m.material as THREE.Material, matrix: m.matrix };
}

/**
 * Bakes parts (with their transforms) into one geometry carrying the vehicle shader's channels:
 * colour, colour slot, surface and glow. Parts whose material has no channel are skipped.
 * Returns null when nothing was baked.
 */
export function bakeChannels(parts: Part[], channels: Map<THREE.Material, Channel> | ((m: THREE.Material) => Channel | null)) {
  const lookup = typeof channels === 'function' ? channels : (m: THREE.Material) => channels.get(m) ?? null;
  const geos: THREE.BufferGeometry[] = [];
  const c = new THREE.Color();
  for (const p of parts) {
    const ch = lookup(p.material);
    if (!ch) continue;
    let g = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    g.morphAttributes = {};
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (p.matrix) g.applyMatrix4(p.matrix);
    if (ch.both) {
      const back = g.clone();
      const P = back.getAttribute('position') as THREE.BufferAttribute, N = back.getAttribute('normal') as THREE.BufferAttribute;
      for (let i = 0; i + 2 < P.count; i += 3) {
        // Swap the 2nd and 3rd corner of each triangle; flip the normals.
        for (const A of [P, N]) {
          const x = A.getX(i + 1), y = A.getY(i + 1), z = A.getZ(i + 1);
          A.setXYZ(i + 1, A.getX(i + 2), A.getY(i + 2), A.getZ(i + 2));
          A.setXYZ(i + 2, x, y, z);
        }
      }
      for (let i = 0; i < N.count; i++) N.setXYZ(i, -N.getX(i), -N.getY(i), -N.getZ(i));
      g = mergeGeometries([g, back]) ?? g;
    }
    const n = g.getAttribute('position').count;
    if (typeof ch.colour === 'number') c.setHex(ch.colour);
    else c.copy(ch.colour);
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSlot', new THREE.BufferAttribute(new Float32Array(n).fill(ch.slot), 1));
    g.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(n).fill(ch.glow), 1));
    g.setAttribute('aSurf', new THREE.BufferAttribute(new Float32Array(n).fill(ch.surf), 1));
    geos.push(g);
  }
  if (!geos.length) return null;
  const merged = mergeGeometries(geos);
  if (!merged) return null;
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}
