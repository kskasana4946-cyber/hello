import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import type { DetailParts } from '../ai/flowModels';
import { bakeChannels, type Channel, type Part } from './vehicleBake';

/**
 * Blender-made models for the detailed vehicles (autos, trucks, buses, two-wheelers...), loaded
 * from public/models/vehicles/<kind>.glb when present; the procedural model is the fallback.
 *
 * Model contract (metres, ground at y = 0, +Z forward, +X the vehicle's LEFT):
 *  - every wheel is a node whose name starts with "Wheel", origin at the hub, axle along X,
 *    identity rotation; its children are the tyre/rim/hub parts. Radius = hub height.
 *  - materials by name: "Paint 1" (main paint, recoloured), "Paint 2" / "Paint 3" (the two accent
 *    colours), names containing Glass, Headlight, Brakelight, Signallight; anything else keeps
 *    its base colour (metalness > 0.5: metal, roughness > 0.6: matte, else satin plastic).
 *    Textures and vertex colours are ignored.
 *  - an optional node "People" holds the seated riders (shown while it is driven).
 */
export const GLB_DETAIL_KINDS: string[] = ['auto'];

const parts = new Map<string, DetailParts>();

export function glbDetailParts(kind: string): DetailParts | null {
  const p = parts.get(kind);
  if (!p) return null;
  // Callers may modify the geometries; hand out copies.
  return {
    body: p.body.clone(),
    people: p.people ? p.people.clone() : null,
    wheels: p.wheels.map((w) => ({ geo: w.geo.clone(), centre: w.centre.clone(), r: w.r })),
  };
}

export function channelFor(m: THREE.Material): Channel | null {
  const sm = m as THREE.MeshStandardMaterial;
  const n = m.name;
  if (/^Paint 1/.test(n)) return { slot: 1, surf: 0, glow: 0, colour: 0xffffff };
  if (/^Paint 2/.test(n)) return { slot: 2, surf: 0, glow: 0, colour: 0xffffff };
  if (/^Paint 3/.test(n)) return { slot: 3, surf: 4, glow: 0, colour: 0xffffff };
  if (/glass/i.test(n)) return { slot: 0, surf: 1, glow: 0, colour: sm.color ?? 0x0c1418 };
  if (/Headlight/i.test(n)) return { slot: 0, surf: 2, glow: 0.6, colour: 0xfff6e0 };
  if (/Brakelight/i.test(n)) return { slot: 0, surf: 4, glow: 1, colour: 0xc81e14 };
  if (/Signallight/i.test(n)) return { slot: 0, surf: 4, glow: 0, colour: 0xffa23a };
  const colour = (sm.color ?? new THREE.Color(0x808080)).clone();
  const surf = (sm.metalness ?? 0) > 0.5 ? 2 : (sm.roughness ?? 1) > 0.6 ? 3 : 4;
  return { slot: 0, surf, glow: 0, colour, both: m.side === THREE.DoubleSide };
}

function convert(scene: THREE.Object3D): DetailParts {
  scene.updateMatrixWorld(true);
  const wheelRoots: THREE.Object3D[] = [];
  scene.traverse((o) => { if (/^Wheel/.test(o.name) && !wheelRoots.some((w) => isUnder(o, w))) wheelRoots.push(o); });
  const peopleRoot = scene.getObjectByName('People') ?? null;
  const body: Part[] = [], people: Part[] = [];
  const wheels = wheelRoots.map(() => [] as Part[]);
  const inv = wheelRoots.map((w) => new THREE.Matrix4().copy(w.matrixWorld).invert());
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const wi = wheelRoots.findIndex((w) => isUnder(mesh, w));
    // Multi-material meshes: one part per group.
    const geos = splitGroups(mesh.geometry, mats);
    for (const [geo, mat] of geos) {
      if (wi >= 0) wheels[wi].push({ geometry: geo, material: mat, matrix: inv[wi].clone().multiply(mesh.matrixWorld) });
      else (peopleRoot && isUnder(mesh, peopleRoot) ? people : body).push({ geometry: geo, material: mat, matrix: mesh.matrixWorld.clone() });
    }
  });
  const bodyGeo = bakeChannels(body, channelFor) ?? new THREE.BufferGeometry();
  return {
    body: bodyGeo,
    people: people.length ? bakeChannels(people, channelFor) : null,
    wheels: wheelRoots.map((w, i) => {
      const centre = new THREE.Vector3().setFromMatrixPosition(w.matrixWorld);
      return { geo: bakeChannels(wheels[i], channelFor) ?? new THREE.BufferGeometry(), centre, r: centre.y };
    }),
  };
}

function isUnder(o: THREE.Object3D, root: THREE.Object3D) {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === root) return true;
  return false;
}

function splitGroups(g: THREE.BufferGeometry, mats: THREE.Material[]): [THREE.BufferGeometry, THREE.Material][] {
  if (g.groups.length <= 1 || mats.length <= 1) return [[g, mats[0]]];
  const src = g.index ? g.toNonIndexed() : g;
  return g.groups.map((gr) => {
    const out = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(src.attributes)) {
      const A = a as THREE.BufferAttribute;
      out.setAttribute(k, new THREE.BufferAttribute((A.array as Float32Array).slice(gr.start * A.itemSize, (gr.start + gr.count) * A.itemSize), A.itemSize));
    }
    return [out, mats[gr.materialIndex ?? 0]] as [THREE.BufferGeometry, THREE.Material];
  });
}

/** Loads the Blender-made detailed vehicles (during the loading screen). Missing ones fall back. */
export async function loadDetailModels() {
  const base = import.meta.env.BASE_URL ?? '/';
  const loader = new GLTFLoader();
  loader.setDRACOLoader(new DRACOLoader());
  await Promise.all(GLB_DETAIL_KINDS.map(async (kind) => {
    try {
      const gltf = await loader.loadAsync(`${base}models/vehicles/${kind}.glb`);
      parts.set(kind, convert(gltf.scene));
    } catch (err) {
      console.warn(`Vehicle model ${kind} failed to load; using the procedural one.`, err);
    }
  }));
}
