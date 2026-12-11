import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { StoleKind } from './Cloth';
import { mergeCrowdLook } from './crowdMerge';

/**
 * Realistic rigged people. Three glTF bodies share one set of locomotion clips (idle / walk / run),
 * which are baked onto each body at load time with a world-space retarget, because the rigs differ
 * in units (metres vs centimetres), rest orientation and bone naming.
 */
export type CrowdId = 'f03' | 'f05' | 'f06' | 'f07' | 'f08' | 'f10' | 'f11' | 'm02' | 'm04' | 'm06' | 'm07' | 'm08' | 'm12' | 'm14' | 'm15' | 'ines' | 'juno' | 'teo';
export type BodyKind = 'woman' | 'man' | 'officer' | 'heroine' | CrowdId;
export type ClipName = 'idle' | 'walk' | 'run';

/**
 * The street crowd: Microsoft Rocketbox adults (MIT), re-rigged to the game's bone names, skin
 * tones warmed, textures prepared for the web. Each wears their own clothes (salwar kameez with a
 * headscarf, an abaya, a kurta-pyjama and cap, shirts, jeans, jackets); the far-LOD figures use the
 * colours listed here so the hand-over is seamless. `stole`: what they may wear over it.
 */
export interface CrowdInfo {
  id: CrowdId;
  sex: 'man' | 'woman';
  height: number;
  top: number;
  bottom: number;
  skin: number;
  /** Relative frequency on the street. */
  weight: number;
  stole?: StoleKind;
  /** Chance a given person of this look wears it. */
  stoleChance?: number;
  /** A named character's own look: never handed out to the street crowd. */
  story?: boolean;
}
export const CROWD: CrowdInfo[] = [
  // The story's people first (they load first): Inspector Ines, Juno at dispatch, Teo.
  { id: 'ines', sex: 'woman', height: 1.62, top: 0xb9b0a0, bottom: 0x1a1e1f, skin: 0xb07a5a, weight: 0, story: true },
  { id: 'juno', sex: 'woman', height: 1.57, top: 0x1e1e1a, bottom: 0x2a3338, skin: 0xa87454, weight: 0, story: true },
  { id: 'teo', sex: 'man', height: 1.71, top: 0x515151, bottom: 0x293236, skin: 0x986646, weight: 0, story: true },
  { id: 'f03', sex: 'woman', height: 1.56, top: 0x83387f, bottom: 0x261e21, skin: 0xaa7656, weight: 1, stole: 'dupatta', stoleChance: 0.75 },
  { id: 'f05', sex: 'woman', height: 1.6, top: 0xc19c95, bottom: 0x2f4c59, skin: 0xac7858, weight: 1, stole: 'dupatta', stoleChance: 0.35 },
  { id: 'f06', sex: 'woman', height: 1.57, top: 0x715f38, bottom: 0x60512e, skin: 0xaa7654, weight: 1.4 },
  { id: 'f07', sex: 'woman', height: 1.62, top: 0x3a2418, bottom: 0x404243, skin: 0xb68260, weight: 0.9, stole: 'dupatta', stoleChance: 0.3 },
  { id: 'f08', sex: 'woman', height: 1.58, top: 0x7b7b74, bottom: 0x25303b, skin: 0x9e6c4c, weight: 1, stole: 'dupatta', stoleChance: 0.75 },
  { id: 'f10', sex: 'woman', height: 1.59, top: 0x1a1a1a, bottom: 0x101010, skin: 0xa57050, weight: 0.6 },
  { id: 'f11', sex: 'woman', height: 1.57, top: 0x4a3020, bottom: 0x20120d, skin: 0x96644a, weight: 1, stole: 'dupatta', stoleChance: 0.6 },
  { id: 'm02', sex: 'man', height: 1.7, top: 0xb59a7a, bottom: 0x2a2520, skin: 0xa67250, weight: 1 },
  { id: 'm04', sex: 'man', height: 1.72, top: 0x2e312d, bottom: 0x362f23, skin: 0x7a503a, weight: 1 },
  { id: 'm06', sex: 'man', height: 1.71, top: 0xa32f2d, bottom: 0x1e2324, skin: 0xb07c58, weight: 1 },
  { id: 'm07', sex: 'man', height: 1.69, top: 0x3b3b36, bottom: 0x1e2a30, skin: 0x966444, weight: 1 },
  { id: 'm08', sex: 'man', height: 1.73, top: 0x8aa1b7, bottom: 0x1f2126, skin: 0xaa7856, weight: 1 },
  { id: 'm12', sex: 'man', height: 1.7, top: 0x3e454d, bottom: 0x626f77, skin: 0x684430, weight: 0.9 },
  { id: 'm14', sex: 'man', height: 1.67, top: 0x6e6e65, bottom: 0x8c7a5b, skin: 0x9e6c4c, weight: 1, stole: 'shawl', stoleChance: 0.4 },
  { id: 'm15', sex: 'man', height: 1.68, top: 0xd0c8bb, bottom: 0xbbb4a7, skin: 0x845638, weight: 1.3, stole: 'gamchha', stoleChance: 0.55 },
];
const crowdById = new Map(CROWD.map((c) => [c.id as BodyKind, c]));
export const crowdInfo = (kind: BodyKind) => crowdById.get(kind);

interface Template {
  scene: THREE.Object3D;
  clips: Record<ClipName, THREE.AnimationClip>;
  /** Outfit materials (by name) that may be tinted per person. */
  tintable: string[];
}

// heroine: Mara, built with MakeHuman/MPFB (CC0): realistic skin, eyes and lashes, a rigged ponytail.
type CoreKind = 'woman' | 'man' | 'officer' | 'heroine';
const FILES: Record<CoreKind, string> = { woman: 'Woman.glb', man: 'Man.glb', officer: 'Officer.glb', heroine: 'Heroine.glb' };
export const HEIGHTS = {
  woman: 1.68, man: 1.78, officer: 1.8, heroine: 1.65,
  ...Object.fromEntries(CROWD.map((c) => [c.id, c.height])),
} as Record<BodyKind, number>;
const TINTABLE: Partial<Record<BodyKind, string[]>> = {
  man: ['Wolf3D_Outfit_Top', 'Wolf3D_Outfit_Bottom', 'Wolf3D_Outfit_Footwear', 'Wolf3D_Headwear'],
};

const templates = new Map<BodyKind, Template>();

export const humanAssetsReady = () => (Object.keys(FILES) as CoreKind[]).every((k) => templates.has(k));
/** Crowd looks loaded so far (they stream in after the game starts). */
export const crowdReady = () => CROWD.filter((c) => templates.has(c.id));
let crowdDone = false;
/** The crowd has finished streaming in (some looks may have failed). */
export const crowdSettled = () => crowdDone;

export const hasTemplate = (kind: BodyKind) => templates.has(kind);

const templateListeners: ((model: THREE.Object3D) => void)[] = [];
/** Calls `cb` with every person model loaded so far, and with each one that streams in later. */
export function eachTemplate(cb: (model: THREE.Object3D) => void) {
  for (const t of templates.values()) cb(t.scene);
  templateListeners.push(cb);
}

export function getTemplate(kind: BodyKind): Template {
  const t = templates.get(kind);
  if (!t) throw new Error(`Human model "${kind}" is not loaded`);
  return t;
}

const norm = (name: string) => name.replace(/^mixamorig:?/, '');

function bonesByName(root: THREE.Object3D) {
  const map = new Map<string, THREE.Bone>();
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone) map.set(norm(o.name), o as THREE.Bone);
  });
  return map;
}

/** Yaw that turns the character to face +Z (its LeftArm on +X). */
function facingYaw(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const b = bonesByName(root);
  const l = b.get('LeftArm') ?? b.get('LeftShoulder');
  const r = b.get('RightArm') ?? b.get('RightShoulder');
  if (!l || !r) return 0;
  const lp = l.getWorldPosition(new THREE.Vector3()), rp = r.getWorldPosition(new THREE.Vector3());
  // Current "left" direction, projected flat; we want it to be +X.
  return -Math.atan2(-(lp.z - rp.z), lp.x - rp.x);
}

/** Bakes `clip` (animating `source`) onto the rig in `target`, in world space. */
function retarget(source: THREE.Object3D, target: THREE.Object3D, clip: THREE.AnimationClip, name: string, fps = 30) {
  const sBones = bonesByName(source);
  target.updateMatrixWorld(true);
  source.updateMatrixWorld(true);

  // Target bones in parent-first order.
  const tBones: THREE.Bone[] = [];
  target.traverse((o) => {
    if ((o as THREE.Bone).isBone) tBones.push(o as THREE.Bone);
  });
  const tRestWorld = new Map<THREE.Bone, THREE.Quaternion>();
  const tRestLocal = new Map<THREE.Bone, THREE.Quaternion>();
  for (const b of tBones) {
    tRestWorld.set(b, b.getWorldQuaternion(new THREE.Quaternion()));
    tRestLocal.set(b, b.quaternion.clone());
  }
  const sRestWorldInv = new Map<string, THREE.Quaternion>();
  for (const [n, b] of sBones) sRestWorldInv.set(n, b.getWorldQuaternion(new THREE.Quaternion()).invert());

  const sHips = sBones.get('Hips')!;
  const tHips = tBones.find((b) => norm(b.name) === 'Hips')!;
  const sHipsRest = sHips.getWorldPosition(new THREE.Vector3());
  const tHipsRest = tHips.getWorldPosition(new THREE.Vector3());
  const sFloor = new THREE.Box3().setFromObject(source).min.y;
  const tFloor = new THREE.Box3().setFromObject(target).min.y;
  const ratio = (tHipsRest.y - tFloor) / Math.max(1e-6, sHipsRest.y - sFloor);
  const tHipsParent = tHips.parent!;
  tHipsParent.updateMatrixWorld(true);
  const hipsParentInv = tHipsParent.matrixWorld.clone().invert();

  const mixer = new THREE.AnimationMixer(source);
  const action = mixer.clipAction(clip);
  action.play();

  const frames = Math.max(2, Math.round(clip.duration * fps) + 1);
  const times = new Float32Array(frames);
  const rot = new Map<THREE.Bone, Float32Array>();
  for (const b of tBones) rot.set(b, new Float32Array(frames * 4));
  const hipsPos = new Float32Array(frames * 3);

  const world = new Map<THREE.Bone, THREE.Quaternion>();
  const q = new THREE.Quaternion(), parentQ = new THREE.Quaternion(), v = new THREE.Vector3();
  const prev = new Map<THREE.Bone, THREE.Quaternion>();

  for (let f = 0; f < frames; f++) {
    const t = Math.min(clip.duration, (f / (frames - 1)) * clip.duration);
    times[f] = t;
    mixer.setTime(t);
    source.updateMatrixWorld(true);
    for (const b of tBones) {
      const p = b.parent as THREE.Bone;
      if (world.has(p)) parentQ.copy(world.get(p)!);
      else p.getWorldQuaternion(parentQ);
      const s = sBones.get(norm(b.name));
      const w = new THREE.Quaternion();
      if (s) {
        s.getWorldQuaternion(q);
        w.copy(q).multiply(sRestWorldInv.get(norm(b.name))!).multiply(tRestWorld.get(b)!);
      } else {
        w.copy(parentQ).multiply(tRestLocal.get(b)!);
      }
      world.set(b, w);
      const local = parentQ.clone().invert().multiply(w);
      const last = prev.get(b);
      if (last && last.dot(local) < 0) local.set(-local.x, -local.y, -local.z, -local.w);
      prev.set(b, local);
      local.toArray(rot.get(b)!, f * 4);
    }
    // Hips: keep the vertical bob only, scaled to the target's proportions, so the clip stays in place.
    sHips.getWorldPosition(v);
    const dy = (v.y - sHipsRest.y) * ratio;
    v.set(tHipsRest.x, tHipsRest.y + dy, tHipsRest.z).applyMatrix4(hipsParentInv);
    v.toArray(hipsPos, f * 3);
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(source);
  // Restore the source rest pose for the next bake.
  source.traverse((o) => {
    const rest = (o.userData as { rest?: [THREE.Vector3, THREE.Quaternion] }).rest;
    if (rest) {
      o.position.copy(rest[0]);
      o.quaternion.copy(rest[1]);
    }
  });
  source.updateMatrixWorld(true);

  // Bones the clip does not drive keep their rest pose: no track (faces, fingers, hair, extras).
  const driven = new Set(tBones.filter((b) => sBones.has(norm(b.name))));
  const tracks: THREE.KeyframeTrack[] = [];
  for (const b of tBones) if (driven.has(b)) tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, rot.get(b)!));
  tracks.push(new THREE.VectorKeyframeTrack(`${tHips.name}.position`, times, hipsPos));
  return new THREE.AnimationClip(name, clip.duration, tracks);
}

/**
 * Turns the target's limbs so their rest pose points the same way as the source's (an A-pose body
 * retargeted from a T-pose clip would otherwise swing its arms into its sides). Parents first.
 */
const LIMBS: [string, string][] = [
  ['LeftShoulder', 'LeftArm'], ['RightShoulder', 'RightArm'],
  ['LeftArm', 'LeftForeArm'], ['RightArm', 'RightForeArm'],
  ['LeftForeArm', 'LeftHand'], ['RightForeArm', 'RightHand'],
  ['LeftUpLeg', 'LeftLeg'], ['RightUpLeg', 'RightLeg'],
  ['LeftLeg', 'LeftFoot'], ['RightLeg', 'RightFoot'],
];
function alignRest(source: THREE.Object3D, target: THREE.Object3D) {
  const sb = bonesByName(source), tb = bonesByName(target);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3();
  const q = new THREE.Quaternion(), wq = new THREE.Quaternion(), pq = new THREE.Quaternion();
  for (const [bone, child] of LIMBS) {
    const s0 = sb.get(bone), s1 = sb.get(child), t0 = tb.get(bone), t1 = tb.get(child);
    if (!s0 || !s1 || !t0 || !t1) continue;
    source.updateMatrixWorld(true);
    target.updateMatrixWorld(true);
    const sd = s1.getWorldPosition(a).sub(s0.getWorldPosition(b)).normalize();
    const td = t1.getWorldPosition(c).sub(t0.getWorldPosition(d)).normalize();
    q.setFromUnitVectors(td, sd);
    t0.getWorldQuaternion(wq).premultiply(q);
    t0.parent!.getWorldQuaternion(pq);
    t0.quaternion.copy(pq.invert().multiply(wq));
  }
  target.updateMatrixWorld(true);
}

function remember(root: THREE.Object3D) {
  root.traverse((o) => {
    o.userData.rest = [o.position.clone(), o.quaternion.clone()];
  });
}

/** Normalises a loaded body: faces +Z, stands on y=0, and is `height` metres tall. Returns a wrapper. */
function normalise(gltf: GLTF, height: number) {
  const inner = gltf.scene;
  const wrap = new THREE.Group();
  wrap.add(inner);
  inner.rotation.y = facingYaw(inner);
  wrap.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner);
  const s = height / Math.max(0.1, box.max.y - box.min.y);
  inner.scale.multiplyScalar(s);
  wrap.updateMatrixWorld(true);
  const box2 = new THREE.Box3().setFromObject(inner);
  inner.position.y -= box2.min.y;
  const cx = (box2.min.x + box2.max.x) / 2, cz = (box2.min.z + box2.max.z) / 2;
  inner.position.x -= cx;
  inner.position.z -= cz;
  wrap.updateMatrixWorld(true);
  inner.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (m.isMesh) {
      // Eyes, brows, lashes, teeth and tongue (43k skinned triangles on Mara) are far smaller than
      // a shadow-map texel (~10 cm) or sit inside the head: their shadow never shows, so they stay
      // out of the shadow pass.
      const mn = (Array.isArray(m.material) ? m.material[0] : m.material)?.name ?? '';
      m.castShadow = !/eyebrow|eyelash|high-poly|eye_?(left|right)|teeth|tongue/i.test(`${m.name} ${mn}`);
      m.receiveShadow = false;
      m.frustumCulled = false;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mt of mats) {
        const sm = mt as THREE.MeshStandardMaterial;
        if (sm.isMeshStandardMaterial) {
          sm.envMapIntensity = 0.8;
          if (sm.map) sm.map.anisotropy = 4;
        }
      }
    }
  });
  return wrap;
}

export async function loadHumanAssets(onProgress?: (f: number) => void) {
  if (humanAssetsReady()) return;
  const loader = new GLTFLoader();
  const base = `${import.meta.env.BASE_URL}models/`;
  const kinds = Object.keys(FILES) as CoreKind[];
  let done = 0;
  const loaded = await Promise.all(
    kinds.map((k: CoreKind) =>
      loader.loadAsync(base + FILES[k]).then((g) => {
        onProgress?.(++done / kinds.length);
        return g;
      }),
    ),
  );
  const byKind = new Map(kinds.map((k, i) => [k, loaded[i]]));
  const officer = byKind.get('officer')!;
  const srcClips = new Map(officer.animations.map((c) => [c.name.toLowerCase(), c]));
  const wraps = new Map<CoreKind, THREE.Object3D>();
  for (const k of kinds) wraps.set(k, normalise(byKind.get(k)!, HEIGHTS[k]));
  const source = wraps.get('officer')!;
  remember(source);
  const hero = wraps.get('heroine');
  if (hero) alignRest(source, hero);
  for (const k of kinds) {
    const target = wraps.get(k)!;
    const clips = {} as Record<ClipName, THREE.AnimationClip>;
    for (const name of ['idle', 'walk', 'run'] as ClipName[]) {
      const src = srcClips.get(name);
      if (!src) throw new Error(`Animation "${name}" missing`);
      clips[name] = retarget(source, target, src, name);
    }
    templates.set(k, { scene: target, clips, tintable: TINTABLE[k] ?? [] });
  }
  // The crowd streams in afterwards, one look at a time, without holding up the start.
  void loadCrowd(loader, base, source, srcClips);
}

/** Rocketbox materials: hair cards alpha-tested both sides; skin and cloth tuned for the street light. */
function crowdMaterials(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mt = m.material as THREE.MeshStandardMaterial;
    if (/hair/.test(mt.name)) {
      mt.transparent = false;
      mt.alphaTest = 0.45;
      mt.side = THREE.DoubleSide;
      mt.alphaToCoverage = true;
      mt.envMapIntensity = 0.4;
      m.castShadow = true;
    } else {
      mt.envMapIntensity = /head/.test(mt.name) ? 0.55 : 0.7;
      mt.metalness = 0;
    }
  });
}

async function loadCrowd(loader: GLTFLoader, base: string, source: THREE.Object3D, srcClips: Map<string, THREE.AnimationClip>) {
  const yieldFrame = () => new Promise((r) => setTimeout(r, 0));
  // Fetch and decode in parallel; rig them one at a time between frames.
  const pending = CROWD.map((c) => loader.loadAsync(`${base}people/${c.id}.glb`).then((g) => g, (e: unknown) => e));
  for (const [i, c] of CROWD.entries()) {
    try {
      const g = await pending[i];
      if (!(g as GLTF).scene) throw g;
      await yieldFrame();
      const target = normalise(g as GLTF, c.height);
      crowdMaterials(target);
      // Body, head and hair in one draw call (see crowdMerge).
      if (!mergeCrowdLook(target)) console.info(`Crowd look ${c.id} kept as separate parts`);
      alignRest(source, target);
      const clips = {} as Record<ClipName, THREE.AnimationClip>;
      for (const name of ['idle', 'walk', 'run'] as ClipName[]) clips[name] = retarget(source, target, srcClips.get(name)!, name);
      templates.set(c.id, { scene: target, clips, tintable: [] });
      for (const cb of templateListeners) cb(target);
    } catch (e) {
      console.warn(`Crowd look ${c.id} failed to load`, e);
    }
    await yieldFrame();
  }
  crowdDone = true;
}
