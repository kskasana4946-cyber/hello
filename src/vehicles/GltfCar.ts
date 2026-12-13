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
  baked?: { body: THREE.BufferGeometry; keep: { geo: THREE.BufferGeometry; mat: THREE.Material }[]; wheels: THREE.BufferGeometry[]; steering?: THREE.BufferGeometry | null };
  /** Wheel meshes in wheel space (axle along X, centred on the hub), per wheel. */
  wheels: { parts: { geo: THREE.BufferGeometry; mat: THREE.Material }[]; centre: THREE.Vector3 }[];
  radius: number;
  /** Named points in model space (DriverEye, AnchorRoof, AnchorLiveryL/R), when the model has them. */
  anchors: Map<string, THREE.Vector3>;
  /** Steering-wheel parts about its hub (model axes), the hub and the column axis (toward the driver). */
  steering?: { parts: { geo: THREE.BufferGeometry; mat: THREE.Material }[]; hub: THREE.Vector3; axis: THREE.Vector3 };
  /** Model-space bounds of the body. */
  box: THREE.Box3;
}

const ANCHORS = ['DriverEye', 'AnchorRoof', 'AnchorLiveryL', 'AnchorLiveryR'];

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
  const anchors = new Map<string, THREE.Vector3>();
  for (const n of ANCHORS) {
    const o = scene.getObjectByName(n);
    if (o) anchors.set(n, new THREE.Vector3().setFromMatrixPosition(o.matrixWorld));
  }
  const swRoot = scene.getObjectByName('SteeringWheel') ?? null;
  const swAxis = scene.getObjectByName('SteeringAxis') ?? null;
  const steerParts: { geo: THREE.BufferGeometry; mat: THREE.Material }[] = [];
  const hub = swRoot ? new THREE.Vector3().setFromMatrixPosition(swRoot.matrixWorld) : null;
  const underSteering = (o: THREE.Object3D) => {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === swRoot) return true;
    return false;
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
    if (swRoot && hub && underSteering(mesh)) {
      steerParts.push({ geo: geo.translate(-hub.x, -hub.y, -hub.z), mat: swap(mats[0]) });
      return;
    }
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
  let steering: CarTemplate['steering'];
  if (hub && steerParts.length) {
    const tip = swAxis ? new THREE.Vector3().setFromMatrixPosition(swAxis.matrixWorld) : null;
    // Without an axis marker: a column raked back toward the driver.
    const axis = tip && tip.distanceTo(hub) > 1e-3 ? tip.sub(hub).normalize() : new THREE.Vector3(0, 0.45, -0.9).normalize();
    steering = { parts: steerParts, hub, axis };
  }
  const box = new THREE.Box3();
  for (const p of body) { p.geo.computeBoundingBox(); box.union(p.geo.boundingBox!); }
  return { body, wheels, radius, anchors, steering, box };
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
  try {
    policeKit = (await getLoader().loadAsync(`${base}models/cars/police_kit.glb`)).scene;
  } catch {
    policeKit = null; // procedural lightbar instead
  }
  await detail;
}

let policeKit: THREE.Object3D | null = null;

/** Cabins with a Blender-made model in public/models/cars/. */
export const CAR_GLBS: string[] = ['hatch', 'sedan', 'coupe'];

export function hasGltfCar(cabin: CarShape['cabin']) {
  return templates.has(cabin);
}

/**
 * Build a car visual from a loaded model, scaled so its wheelbase matches the physics wheels.
 * Paint ("Paint 1") is recoloured per car; lamps drive the brake/head light materials.
 */
export function buildGltfCar(shape: CarShape, color: number, police = false, livery?: string): CarVisual | null {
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
  // Model space -> root space.
  model.updateMatrix();
  const toRoot = (v: THREE.Vector3) => v.clone().applyMatrix4(model.matrix);

  let steeringWheel: CarVisual['steeringWheel'];
  if (t.steering) {
    const geo = (baked.steering ??= bakeChannels(t.steering.parts.map((p) => ({ geometry: p.geo, material: p.mat })), channelOf));
    if (geo) {
      const obj = new THREE.Group();
      obj.position.copy(t.steering.hub);
      const m = new THREE.Mesh(geo, bodyMat);
      obj.add(m);
      model.add(obj);
      steeringWheel = { obj, axis: t.steering.axis.clone() };
    }
  }

  const box = t.box;
  const side = (sx: number) => t.anchors.get(sx > 0 ? 'AnchorLiveryL' : 'AnchorLiveryR')
    ?? new THREE.Vector3(sx > 0 ? box.max.x + 0.01 : box.min.x - 0.01, box.min.y + (box.max.y - box.min.y) * 0.42, (box.max.z + box.min.z) / 2 - 0.1);
  const roof = t.anchors.get('AnchorRoof') ?? new THREE.Vector3(0, box.max.y, (box.max.z + box.min.z) / 2 - 0.15);
  const len = (box.max.z - box.min.z);

  if (livery || police) {
    // Company name (or POLICE with a band) on both flanks, in model units.
    const c = document.createElement('canvas');
    c.width = 512; c.height = 96;
    const g = c.getContext('2d')!;
    if (police) {
      g.fillStyle = '#f4f4f4'; g.fillRect(0, 24, 512, 48);
      g.fillStyle = '#1b3a8c'; g.fillRect(0, 30, 512, 6); g.fillRect(0, 60, 512, 6);
    }
    g.fillStyle = police ? '#12245e' : '#f2b544';
    g.font = `bold ${police ? 40 : 60}px "Trebuchet MS", sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(police ? 'POLICE' : livery!, 256, police ? 50 : 52);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.35, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const sx of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(len * 0.42, len * 0.08), mat);
      p.position.copy(side(sx));
      p.rotation.y = sx * Math.PI / 2;
      model.add(p);
    }
  }

  let sirens: CarVisual['sirens'];
  if (police) {
    const red = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff1a1a, emissiveIntensity: 0 });
    const blue = new THREE.MeshStandardMaterial({ color: 0x000a55, emissive: 0x1a4dff, emissiveIntensity: 0 });
    sirens = [red, blue];
    const bar = policeKit?.getObjectByName('Lightbar');
    if (bar) {
      const kit = bar.clone(true);
      kit.position.copy(roof);
      kit.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const n = (m.material as THREE.Material).name;
        if (/SirenRed/i.test(n)) m.material = red;
        else if (/SirenBlue/i.test(n)) m.material = blue;
        m.castShadow = true;
      });
      model.add(kit);
      const push = policeKit?.getObjectByName('PushBar');
      if (push) {
        const pb = push.clone(true);
        pb.position.set(0, 0, box.max.z);
        model.add(pb);
      }
    } else {
      const base = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.06, 0.26), new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.5 }));
      base.position.set(roof.x, roof.y + 0.03, roof.z);
      const rm = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.11, 0.24), red);
      rm.position.set(roof.x + 0.29, roof.y + 0.11, roof.z);
      const bm = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.11, 0.24), blue);
      bm.position.set(roof.x - 0.29, roof.y + 0.11, roof.z);
      model.add(base, rm, bm);
    }
  }

  const eyeM = t.anchors.get('DriverEye');
  const eye = eyeM ? toRoot(eyeM) : undefined;
  if (steeringWheel) steeringWheel.axis.normalize();
  return { root, wheels, brakeLights, headLights, bodyMat, spinWheels: true, wheelRadius: t.radius * k, sirens, eye, steeringWheel };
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
  return { body, keep, wheels, steering: undefined as THREE.BufferGeometry | null | undefined };
}
