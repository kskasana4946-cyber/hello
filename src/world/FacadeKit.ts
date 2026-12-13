import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Blender-authored facade detail kit (tools/blender/citykit/facade.py → models/city/facade_kit.glb):
 * split-AC outdoor units, balconies with MS railings, chajjas, projecting window grille cages,
 * rolling-shutter boxes, awnings, washing, DTH dishes and downpipes.
 *
 * Each part is baked to one geometry with its materials' base colours as vertex colours, so a part
 * is one draw call per instance cell whatever it is made of, and every part shares one material.
 * Materials named "Paint..." in the kit take the instance colour (`aPaint` = 1): the building's
 * paint on a balcony or chajja, the fabricator's paint on a grille. Everything else keeps its own
 * colour. Parts are laid out in the wall's frame: +X along the wall, +Y up, +Z out of it.
 *
 * `loadFacadeKit` runs during the loading screen, before the city is built. If the file is
 * missing, CityBuilder falls back to its plain boxes for the AC units, balconies and sunshades.
 */
export type FacadePart = 'ac' | 'balcony' | 'chajja' | 'grille' | 'shutterBox' | 'awning' | 'clothes' | 'dish' | 'pipe';

export interface FacadePartGeometry {
  geometry: THREE.BufferGeometry;
  /** A lighter version for instances only a few pixels across (see chunkInstances). */
  lite?: THREE.BufferGeometry;
}

const NODES: Record<FacadePart, string> = {
  ac: 'ac_unit',
  balcony: 'balcony',
  chajja: 'chajja',
  grille: 'window_grille',
  shutterBox: 'shutter_box',
  awning: 'awning',
  clothes: 'clothes',
  dish: 'dth_dish',
  pipe: 'downpipe',
};

const parts = new Map<FacadePart, FacadePartGeometry>();
let kitLoaded = false;

/** True once the Blender kit loaded (false: the box fallbacks are in use). */
export function facadeKitLoaded() {
  return kitLoaded;
}

/** One geometry for a kit node: its meshes in the node's frame, material colours as vertex colours. */
function bake(node: THREE.Object3D): THREE.BufferGeometry | null {
  node.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(node.matrixWorld).invert();
  const geos: THREE.BufferGeometry[] = [];
  node.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const src = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    const rel = new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld);
    src.applyMatrix4(rel);
    const n = src.getAttribute('position').count;
    const col = new Float32Array(n * 3);
    const paint = new Float32Array(n);
    const groups = src.groups.length ? src.groups : [{ start: 0, count: n, materialIndex: 0 }];
    for (const g of groups) {
      const m = mats[g.materialIndex ?? 0] as THREE.MeshStandardMaterial;
      const p = m.name.startsWith('Paint') ? 1 : 0;
      for (let i = g.start; i < Math.min(n, g.start + g.count); i++) {
        col[i * 3] = m.color.r;
        col[i * 3 + 1] = m.color.g;
        col[i * 3 + 2] = m.color.b;
        paint[i] = p;
      }
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', src.getAttribute('position'));
    if (src.getAttribute('normal')) out.setAttribute('normal', src.getAttribute('normal'));
    else out.computeVertexNormals();
    out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    out.setAttribute('aPaint', new THREE.Float32BufferAttribute(paint, 1));
    geos.push(out);
  });
  if (!geos.length) return null;
  const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos);
  if (!merged) return null;
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}

export async function loadFacadeKit(_onProgress?: (f: number) => void): Promise<void> {
  try {
    const loader = new GLTFLoader();
    loader.setDRACOLoader(new DRACOLoader());
    const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL ?? '/'}models/city/facade_kit.glb`);
    for (const [part, name] of Object.entries(NODES) as [FacadePart, string][]) {
      const node = gltf.scene.getObjectByName(name);
      const geometry = node && bake(node);
      if (!geometry) continue;
      const liteNode = gltf.scene.getObjectByName(`${name}_lite`);
      const lite = (liteNode && bake(liteNode)) || undefined;
      parts.set(part, { geometry, lite });
    }
    kitLoaded = parts.size > 0;
  } catch (err) {
    console.warn('Facade kit could not be loaded; using plain boxes.', err);
    parts.clear();
    kitLoaded = false;
  }
}

/** The geometry for a facade part from the Blender kit, or null (not loaded: CityBuilder uses boxes). */
export function facadePart(part: FacadePart): FacadePartGeometry | null {
  return parts.get(part) ?? null;
}

let material: THREE.MeshStandardMaterial | null = null;

/**
 * The one material every facade part draws with: vertex colours, with the instance colour applied
 * only where the kit says so (`aPaint`). Double-sided, since railings and grilles are flat bars.
 */
export function facadeKitMaterial() {
  if (material) return material;
  material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.05, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPaint;')
      .replace('#include <color_vertex>', '#include <color_vertex>\n#if defined( USE_INSTANCING_COLOR ) && defined( USE_COLOR )\n  vColor.xyz = color.xyz * mix( vec3( 1.0 ), instanceColor.xyz, aPaint );\n#endif');
  };
  material.customProgramCacheKey = () => 'facade-kit';
  return material;
}
