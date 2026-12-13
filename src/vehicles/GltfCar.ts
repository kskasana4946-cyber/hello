import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CarShape, CarVisual } from './CarModel';
import { vehicleMaterial } from './DetailCar';
import { bakeChannels, type Channel } from './vehicleBake';
import { loadDetailModels } from './glbDetail';

/**
 * Real 3D vehicle models (glTF). The sports coupe uses "Car Concept" from the Khronos glTF
 * Sample Assets (© 2024 Darmstadt Graphics Group GmbH, CC BY 4.0, based on a public-domain
 * model by Unity Fan). The body is merged per material once at load time to keep draw calls low;
 * wheels stay separate so they can follow the physics wheels.
 */

const WHEEL_NAMES = ['WheelFrontL', 'WheelFrontR', 'WheelRearL', 'WheelRearR'] as const;

interface CarTemplate {
  body: { geo: THREE.BufferGeometry; mat: THREE.Material }[];
  /** The same model baked for the shared vehicle shader (built on first use). */
  baked?: { body: THREE.BufferGeometry; keep: { geo: THREE.BufferGeometry; mat: THREE.Material }[]; wheels: THREE.BufferGeometry[] };
  /** Wheel meshes in wheel space (axle along X, centred on the hub), per wheel. */
  wheels: { parts: { geo: THREE.BufferGeometry; mat: THREE.Material }[]; centre: THREE.Vector3 }[];
  radius: number;
}

let loader: GLTFLoader | null = null;
function getLoader() {
  if (!loader) {
    loader = new GLTFLoader();
    // three bundles its Draco decoder (emitted to dist/assets), so no decoder path is needed.
    loader.setDRACOLoader(new DRACOLoader());
  }
  return loader;
}

const templates = new Map<string, CarTemplate>();

const glass = new THREE.MeshPhysicalMaterial({ color: 0x0c1418, roughness: 0.03, metalness: 0.1, clearcoat: 1, transparent: true, opacity: 0.55, envMapIntensity: 1.6 });

function prepare(scene: THREE.Object3D): CarTemplate {
  scene.updateMatrixWorld(true);
  const wheelRoots = WHEEL_NAMES.map((n) => scene.getObjectByName(n)!);
  const inWheel = (o: THREE.Object3D) => {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (wheelRoots.includes(p)) return p;
    return null;
  };
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const wheelParts = wheelRoots.map(() => [] as { geo: THREE.BufferGeometry; mat: THREE.Material }[]);
  const swap = (m: THREE.Material) => {
    // Transmission forces an extra full-scene render pass; use cheap reflective glass instead.
    const pm = m as THREE.MeshPhysicalMaterial;
    if (pm.transmission > 0 || /glass/i.test(m.name)) return glass;
    return m;
  };
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const wr = inWheel(mesh);
    let geo = mesh.geometry.clone();
    if (wr) {
      // Express in the wheel root's space.
      const rel = new THREE.Matrix4().copy(wr.matrixWorld).invert().multiply(mesh.matrixWorld);
      geo.applyMatrix4(rel);
      wheelParts[wheelRoots.indexOf(wr)].push({ geo, mat: swap(mats[0]) });
      return;
    }
    geo.applyMatrix4(mesh.matrixWorld);
    // Keep only the attributes every body part shares so merging works.
    for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(k)) geo.deleteAttribute(k);
    if (!geo.getAttribute('uv')) geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geo.getAttribute('position').count * 2), 2));
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    if (geo.index) geo = geo.toNonIndexed();
    if (mesh.geometry.groups.length > 1 && mats.length > 1) {
      // Rare: multi-material mesh. Keep it whole under its first material.
    }
    const m = swap(mats[0]);
    if (!byMat.has(m)) byMat.set(m, []);
    byMat.get(m)!.push(geo);
  });
  const body: CarTemplate['body'] = [];
  for (const [mat, geos] of byMat) {
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos);
    if (merged) body.push({ geo: merged, mat });
  }
  const wheels = wheelRoots.map((wr, i) => ({ parts: wheelParts[i], centre: new THREE.Vector3().setFromMatrixPosition(wr.matrixWorld) }));
  const radius = wheels[0].centre.y;
  return { body, wheels, radius };
}

/** Loads the real car models (call during the loading screen). Failures fall back to procedural cars. */
export async function loadCarModels(onProgress?: (f: number) => void) {
  const base = import.meta.env.BASE_URL ?? '/';
  const detail = loadDetailModels();
  // Blender-made cars (public/models/cars/<cabin>.glb); the coupe falls back to Car Concept.
  const files: [string, string][] = [...CAR_GLBS.map((c): [string, string] => [c, `cars/${c}.glb`])];
  if (!CAR_GLBS.includes('coupe')) files.push(['coupe', 'CarConcept.glb']);
  let done = 0;
  await Promise.all(files.map(async ([cabin, file]) => {
    try {
      const gltf = await getLoader().loadAsync(`${base}models/${file}`);
      templates.set(cabin, prepare(gltf.scene));
    } catch (err) {
      console.warn(`Car model ${file} failed to load; using the procedural car.`, err);
    }
    onProgress?.(++done / files.length);
  }));
  await detail;
}

/** Cabins with a Blender-made model in public/models/cars/. */
export const CAR_GLBS: string[] = [];

export function hasGltfCar(cabin: CarShape['cabin']) {
  return templates.has(cabin);
}

/**
 * Build a car visual from a loaded model, scaled so its wheelbase matches the physics wheels.
 * Paint ("Paint 1") is recoloured per car; lamps drive the brake/head light materials.
 */
export function buildGltfCar(shape: CarShape, color: number): CarVisual | null {
  const t = templates.get(shape.cabin);
  if (!t) return null;
  const root = new THREE.Group();
  const model = new THREE.Group();
  root.add(model);
  // Physics wheel centre at rest is about 0.26 m of suspension below its mount point.
  const wheelZ = shape.wheelZ ?? shape.halfLength - shape.wheelRadius - 0.22;
  const modelBase = Math.abs(t.wheels[0].centre.z - t.wheels[2].centre.z) / 2;
  const k = wheelZ / modelBase;
  const restY = -shape.halfHeight * 0.55 - 0.26;
  model.scale.setScalar(k);
  model.position.set(0, restY - t.radius * k, -((t.wheels[0].centre.z + t.wheels[2].centre.z) / 2) * k);

  // One draw for the body (paint, trim, lamps, interior) plus the glass and the number plate, and
  // one per wheel: every other part is baked into the shared vehicle shader's vertex channels.
  const baked = (t.baked ??= bake(t));
  const headLights = new THREE.MeshStandardMaterial({ emissive: 0xfff1c8 });
  const brakeLights = new THREE.MeshStandardMaterial({ emissive: 0xff2a1a });
  const bodyMat = vehicleMaterial(color, 0x17181a, 0x17181a, headLights, brakeLights);
  // The model has single-sided panels (door shuts, arches) meant to be seen from both sides.
  bodyMat.side = THREE.DoubleSide;
  const body = new THREE.Mesh(baked.body, bodyMat);
  body.castShadow = true;
  body.receiveShadow = true;
  model.add(body);
  for (const part of baked.keep) {
    const m = new THREE.Mesh(part.geo, part.mat);
    m.castShadow = part.mat !== glass;
    m.receiveShadow = true;
    model.add(m);
  }

  const wheels: THREE.Object3D[] = t.wheels.map((_w, i) => {
    const pivot = new THREE.Group();
    const spin = new THREE.Group(); // spins about X; the pivot steers about Y
    spin.scale.setScalar(k);
    const m = new THREE.Mesh(baked.wheels[i], bodyMat);
    m.castShadow = true;
    m.receiveShadow = true;
    spin.add(m);
    pivot.add(spin);
    root.add(pivot);
    return pivot;
  });
  return { root, wheels, brakeLights, headLights, bodyMat, spinWheels: true, wheelRadius: t.radius * k };
}

/** Where each of the model's materials goes in the shared vehicle shader (null: keep it as is). */
function channelOf(m: THREE.Material): Channel | null {
  const sm = m as THREE.MeshStandardMaterial;
  const n = m.name;
  if (m === glass || sm.transparent) return null;
  if (/License/i.test(n) && sm.map) return null;
  if (/^Paint 1/.test(n)) return { slot: 1, surf: 0, glow: 0, colour: 0xffffff };
  // The model's lamp units are large: a lower glow keeps the bloom tight.
  if (/Headlight/i.test(n)) return { slot: 0, surf: 2, glow: 0.15, colour: 0xfff6e0 };
  if (/Brakelight/i.test(n)) return { slot: 0, surf: 4, glow: 1, colour: 0xc81e14 };
  if (/Signallight/i.test(n)) return { slot: 0, surf: 4, glow: 0, colour: 0xffa23a };
  // Textured rubber and brake discs: their average colour (the fine print and brushing are lost).
  const colour = /Tire/i.test(n) && sm.map ? 0x161616 : /Disc/i.test(n) && sm.map ? 0x5a5c5e : (sm.color ?? new THREE.Color(0x808080)).clone();
  const surf = /^Paint/.test(n) ? 0 : (sm.metalness ?? 0) > 0.5 ? 2 : (sm.roughness ?? 1) > 0.6 ? 3 : 4;
  return { slot: 0, surf, glow: 0, colour };
}

function bake(t: CarTemplate) {
  const parts = t.body.map((p) => ({ geometry: p.geo, material: p.mat }));
  const body = bakeChannels(parts, channelOf)!;
  const keep = t.body.filter((p) => !channelOf(p.mat));
  const wheels = t.wheels.map((w) => bakeChannels(w.parts.map((p) => ({ geometry: p.geo, material: p.mat })), channelOf) ?? new THREE.BufferGeometry());
  return { body, keep, wheels };
}
