import * as THREE from 'three';

/**
 * Every person on the street gets their own look: a face (jaw, cheeks, nose, face length, brow,
 * skull, chin), a skin tone, a build (thin to heavy-set, with a belly), head size, hair or
 * headwear (short crop, side parting, grey, balding; a Rajasthani safa, a Gandhi topi, a cap; for
 * women a dupatta over the head, a bun or a long plait) and facial hair (moustache, beard,
 * stubble).
 *
 * The models ship one face each, so the face is reshaped per person in the vertex shader: head
 * vertices are moved in the model's bind space by smooth regional offsets around the skull, before
 * skinning, so the shape follows every animation. Hair and headwear are small procedural meshes
 * bound to the head bone; build and head size are bone scales (the animation clips only drive
 * rotations, so the scales stay put).
 */

export type HeadWear = 'none' | 'safa' | 'topi' | 'cap' | 'dupatta';
export type HairStyle = 'short' | 'side' | 'grey' | 'balding' | 'bun' | 'braid' | 'covered';
export type FacialHair = 'none' | 'moustache' | 'beard' | 'stubble';

export interface Persona {
  /** jaw, cheeks, nose, face length, brow, skull width, chin, eye spacing: each -1..1. */
  face: number[];
  /** 0 = darkest .. 1 = lightest of the local range. */
  tone: number;
  /** -1 thin .. 1 heavy-set. */
  build: number;
  head: number;
  hair: HairStyle;
  hairColor: number;
  wear: HeadWear;
  wearColor: number;
  facial: FacialHair;
}

const SAFA = [0xf39c12, 0xe67e22, 0xc0392b, 0xe84393, 0xf1c40f, 0xf4f4f0, 0xd35400, 0x27ae60, 0xff5e78];
const DUPATTA = [0xc0392b, 0xe91e63, 0xf1c40f, 0x16a085, 0x8e44ad, 0xff7043, 0x2874a6, 0xf4f4f0, 0xd4ac0d, 0x6c3483, 0xfad7a0];

export function randomPersona(body: 'man' | 'woman', r: () => number): Persona {
  const face = Array.from({ length: 8 }, () => (r() + r() - 1) * 1.1);
  const age = r();
  const p: Persona = {
    face,
    tone: Math.pow(r(), 0.9),
    build: Math.max(-1, Math.min(1, (r() + r() - 1) * 1.3 + (age > 0.6 ? 0.3 : 0))),
    head: 0.95 + r() * 0.1,
    hair: 'short',
    hairColor: 0x15110f,
    wear: 'none',
    wearColor: 0xffffff,
    facial: 'none',
  };
  if (body === 'man') {
    const h = r();
    p.hair = age > 0.75 ? (r() < 0.5 ? 'grey' : 'balding') : h < 0.55 ? 'short' : 'side';
    p.hairColor = p.hair === 'grey' ? 0x8e8a84 : r() < 0.85 ? 0x120e0c : 0x2b1d14;
    const w = r();
    // Rajasthan: safas on older men and villagers in from the countryside, white topis, caps.
    if (w < (age > 0.55 ? 0.22 : 0.06)) { p.wear = 'safa'; p.wearColor = SAFA[Math.floor(r() * SAFA.length)]; }
    else if (w < 0.29 && age > 0.5) { p.wear = 'topi'; p.wearColor = 0xf4f4f0; }
    else if (w < 0.34) { p.wear = 'cap'; p.wearColor = [0xf4f4f0, 0x2c3e50, 0x7b241c, 0x1b2631][Math.floor(r() * 4)]; }
    const f = r();
    p.facial = f < 0.42 ? 'moustache' : f < 0.55 ? 'beard' : f < 0.72 ? 'stubble' : 'none';
    if (p.wear === 'safa' && r() < 0.6) p.facial = 'moustache';
  } else {
    p.hairColor = age > 0.8 ? 0x5a5550 : 0x120e0c;
    const w = r();
    if (w < 0.38) { p.wear = 'dupatta'; p.wearColor = DUPATTA[Math.floor(r() * DUPATTA.length)]; p.hair = 'covered'; }
    else p.hair = r() < 0.55 ? 'bun' : 'braid';
    p.face[6] *= 0.5;
  }
  return p;
}

// ---------------------------------------------------------------------------------------------

interface RigSpec {
  /** Skull ellipsoid in the model's geometry (bind) space. */
  centre: THREE.Vector3;
  radii: THREE.Vector3;
  /** Materials (by name) that make up the head; `null` = the single body material (head by weight). */
  headMaterials: string[] | null;
  /** Skin materials to tint for skin tone (man), or tint in the shader by colour key (woman). */
  skinMaterials: string[];
}

const RIGS: Record<'man' | 'woman', RigSpec> = {
  man: { centre: new THREE.Vector3(0, 1.722, 0.026), radii: new THREE.Vector3(0.09, 0.112, 0.1), headMaterials: ['Wolf3D_Skin', 'Wolf3D_Eye', 'Wolf3D_Teeth', 'Wolf3D_Beard'], skinMaterials: ['Wolf3D_Skin', 'Wolf3D_Body'] },
  woman: { centre: new THREE.Vector3(0, 1.452, -0.015), radii: new THREE.Vector3(0.084, 0.122, 0.122), headMaterials: null, skinMaterials: [] },
};

const SKIN_DARK = new THREE.Color(0.56, 0.44, 0.36);
const SKIN_LIGHT = new THREE.Color(1.0, 0.92, 0.84);

/** GLSL: reshape the head (bind space) by the person's face parameters. */
const FACE_GLSL = /* glsl */ `
uniform vec3 uHeadC;
uniform vec3 uHeadR;
uniform vec4 uFaceA; // jaw, cheeks, nose, length
uniform vec4 uFaceB; // brow, skull, chin, eye spacing
uniform float uSquash;
attribute float aHead;
varying float vHeadW;
varying vec3 vBind;
vec3 reshapeHead(vec3 p, float w) {
  if (w < 0.01) return p;
  vec3 q = (p - uHeadC) / uHeadR;
  // Women's model: pull the two big hair puffs in to a neat head of hair (tied back).
  if (uSquash > 0.5 && (q.y > -0.35 || abs(p.x - uHeadC.x) > 0.092)) {
    float e = length(q);
    float lim = 1.06;
    if (e > lim) q *= mix(1.0, lim / e, smoothstep(lim, lim + 0.15, e) * 0.92 + 0.08 * step(lim, e));
  }
  float front = smoothstep(0.15, 0.85, q.z);
  vec3 o = q;
  // Jaw width (lower face), cheek fullness, skull width.
  o.x *= 1.0 + uFaceA.x * 0.13 * smoothstep(0.05, -0.65, q.y);
  o.x *= 1.0 + uFaceA.y * 0.09 * exp(-pow(q.y + 0.12, 2.0) / 0.06) * front;
  o.x *= 1.0 + uFaceB.y * 0.07 * smoothstep(0.0, 0.6, q.y);
  // Nose: longer/broader or flatter.
  float nose = exp(-q.x * q.x / 0.035) * exp(-pow(q.y + 0.08, 2.0) / 0.05) * smoothstep(0.6, 0.95, q.z);
  o.z += uFaceA.z * 0.1 * nose;
  o.x *= 1.0 + uFaceA.z * 0.12 * nose;
  // Face length: stretch the lower face down.
  o.y += uFaceA.w * 0.09 * min(q.y, 0.0) * front;
  // Brow ridge and chin.
  o.z += uFaceB.x * 0.05 * exp(-pow(q.y - 0.22, 2.0) / 0.02) * front;
  o.z += uFaceB.z * 0.08 * smoothstep(-0.45, -0.95, q.y) * front;
  o.y -= uFaceB.z * 0.03 * smoothstep(-0.45, -0.95, q.y) * front;
  // Eye spacing: spread the eye region sideways.
  o.x += uFaceB.w * 0.035 * sign(q.x) * exp(-pow(q.y - 0.08, 2.0) / 0.03) * front;
  q = mix(q, o, w);
  return uHeadC + q * uHeadR;
}
`;

/** Accessory geometry for one body, built in geometry space and cached (shared by everyone). */
type Parts = Record<string, THREE.BufferGeometry>;
const partsCache = new Map<string, Parts>();

function ellipsoidShell(c: THREE.Vector3, r: THREE.Vector3, theta: number, tilt: number, seg = 18) {
  return new THREE.SphereGeometry(1, seg, 10, 0, Math.PI * 2, 0, theta).rotateX(tilt).scale(r.x, r.y, r.z).translate(c.x, c.y, c.z);
}

function buildParts(body: 'man' | 'woman'): Parts {
  const k = RIGS[body];
  const c = k.centre, r = k.radii;
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const P: Parts = {};
  if (body === 'man') {
    const hair = r.clone().multiplyScalar(1.06);
    P.short = ellipsoidShell(c.clone().add(v(0, 0.004, -0.006)), hair, Math.PI * 0.5, -0.5);
    // Side parting: fuller on top, a little volume on one side.
    P.side = ellipsoidShell(c.clone().add(v(0.004, 0.01, -0.004)), hair.clone().multiply(v(1.03, 1.06, 1.04)), Math.PI * 0.52, -0.42);
    P.grey = ellipsoidShell(c.clone().add(v(0, 0.002, -0.006)), hair, Math.PI * 0.48, -0.55);
    // Balding: just a horseshoe round the back and sides.
    P.balding = new THREE.SphereGeometry(1, 18, 8, 0, Math.PI * 2, Math.PI * 0.3, Math.PI * 0.25).rotateX(-0.9).scale(hair.x, hair.y, hair.z).translate(c.x, c.y - 0.01, c.z - 0.006);
    // Safa: a big wrapped dome with layered folds round the head.
    const safa: THREE.BufferGeometry[] = [
      ellipsoidShell(c.clone().add(v(0, 0.045, -0.005)), v(r.x * 1.32, r.y * 0.85, r.z * 1.3), Math.PI * 0.55, -0.12),
    ];
    for (let i = 0; i < 3; i++) safa.push(new THREE.TorusGeometry(1, 0.22, 6, 20).rotateX(Math.PI / 2 - 0.2 + i * 0.06).scale(r.x * 1.18, r.y * 1.0, r.z * 1.22).translate(c.x, c.y + 0.02 + i * 0.026, c.z - 0.004));
    safa.push(new THREE.SphereGeometry(0.03, 8, 6).scale(1, 1.4, 0.8).translate(c.x + 0.02, c.y + 0.02, c.z - r.z * 1.25)); // knot at the back
    P.safa = mergeAll(safa);
    // Gandhi topi: a white boat cap, long front to back.
    P.topi = new THREE.SphereGeometry(1, 14, 6, 0, Math.PI * 2, 0, Math.PI * 0.5).scale(r.x * 0.88, r.y * 0.55, r.z * 1.2).translate(c.x, c.y + r.y * 0.62, c.z - 0.004);
    P.cap = ellipsoidShell(c.clone().add(v(0, 0.012, -0.004)), r.clone().multiplyScalar(1.1), Math.PI * 0.42, -0.2);
    // Moustache on the upper lip, with a fuller "Rajasthani" variant folded into the same mesh
    // (drooping ends).
    const lipY = 1.675, lipZ = 0.137;
    P.moustache = mergeAll([
      new THREE.CapsuleGeometry(0.009, 0.034, 3, 8).rotateZ(Math.PI / 2).translate(0, lipY, lipZ),
      new THREE.CapsuleGeometry(0.007, 0.014, 3, 6).rotateZ(Math.PI / 2 - 0.9).translate(0.026, lipY - 0.006, lipZ - 0.006),
      new THREE.CapsuleGeometry(0.007, 0.014, 3, 6).rotateZ(-Math.PI / 2 + 0.9).translate(-0.026, lipY - 0.006, lipZ - 0.006),
    ]);
  } else {
    const hair = r.clone().multiplyScalar(1.07);
    P.cap = ellipsoidShell(c.clone().add(v(0, 0.006, -0.01)), hair, Math.PI * 0.52, -0.55);
    P.bun = new THREE.SphereGeometry(0.048, 12, 8).scale(1.1, 0.95, 0.9).translate(c.x, c.y - 0.01, c.z - r.z * 1.12);
    const braid: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 8; i++) braid.push(new THREE.SphereGeometry(0.026 - i * 0.0015, 8, 6).scale(1, 1.3, 0.9).translate(c.x, c.y - 0.06 - i * 0.042, c.z - r.z * 1.02 - i * 0.004));
    P.braid = mergeAll(braid);
    // Dupatta drawn over the head and falling down the back.
    P.dupatta = mergeAll([
      // Loosely over the back of the head (the hairline shows at the front), falling behind.
      ellipsoidShell(c.clone().add(v(0, 0.004, -0.022)), r.clone().multiply(v(1.2, 1.12, 1.14)), Math.PI * 0.56, -1.0, 20),
      new THREE.BoxGeometry(r.x * 2.5, 0.42, 0.01).rotateX(0.16).translate(c.x, c.y - 0.24, c.z - r.z * 1.1),
    ]);
  }
  return P;
}

function mergeAll(gs: THREE.BufferGeometry[]) {
  // Minimal merge for position/normal/index geometries of the same layout.
  const ng = gs.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0;
  for (const g of ng) n += g.getAttribute('position').count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  let o = 0;
  for (const g of ng) {
    pos.set(g.getAttribute('position').array as Float32Array, o * 3);
    nor.set(g.getAttribute('normal').array as Float32Array, o * 3);
    o += g.getAttribute('position').count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return out;
}

/** Per-vertex head weight (skin weights on the head bones), computed once per geometry. */
function ensureHeadWeights(mesh: THREE.SkinnedMesh) {
  const g = mesh.geometry;
  if (g.getAttribute('aHead')) return;
  const n = g.getAttribute('position').count;
  const out = new Float32Array(n);
  const si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
  const bones = mesh.skeleton.bones;
  const isHead = bones.map((b) => /(Head|HeadTop_End|Eye)$/i.test(b.name.replace(/^mixamorig:?/, '')) && !/Neck/i.test(b.name));
  if (si && sw) {
    for (let i = 0; i < n; i++) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (isHead[si.getComponent(i, k)]) w += sw.getComponent(i, k);
      out[i] = w;
    }
  } else out.fill(1);
  g.setAttribute('aHead', new THREE.BufferAttribute(out, 1));
}

/**
 * Applies personas to one Humanoid's model. Created lazily (only crowd people need it), it clones
 * the head and skin materials so this person's face and skin are their own.
 */
export class PersonaRig {
  private uniforms = {
    uHeadC: { value: new THREE.Vector3() },
    uHeadR: { value: new THREE.Vector3() },
    uFaceA: { value: new THREE.Vector4() },
    uFaceB: { value: new THREE.Vector4() },
    uSquash: { value: 0 },
    uSkinTone: { value: new THREE.Color(1, 1, 1) },
    uKurta: { value: 1 },
  };
  private skin: THREE.Color[] = [];
  private beard: THREE.Mesh[] = [];
  private beardBase: THREE.Color[] = [];
  private parts: Record<string, THREE.Mesh> = {};
  private hairMat = new THREE.MeshStandardMaterial({ color: 0x15110f, roughness: 0.85 });
  private wearMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, side: THREE.DoubleSide });
  private spine: THREE.Bone[] = [];
  private headBone: THREE.Bone | null = null;

  constructor(model: THREE.Object3D, private body: 'man' | 'woman') {
    const rig = RIGS[body];
    this.uniforms.uHeadC.value.copy(rig.centre);
    this.uniforms.uHeadR.value.copy(rig.radii);
    this.uniforms.uSquash.value = body === 'woman' ? 1 : 0;
    let anchor: THREE.SkinnedMesh | null = null;
    model.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isMesh) return;
      const mt = m.material as THREE.MeshStandardMaterial;
      const isHead = rig.headMaterials ? rig.headMaterials.includes(mt.name) : true;
      const isSkin = rig.skinMaterials.includes(mt.name);
      if (!isHead && !isSkin) return;
      if (m.isSkinnedMesh && isHead && (!anchor || mt.name === 'Wolf3D_Skin')) anchor = m;
      // Own copy of the material (the woman's is already per person).
      const nm = body === 'man' ? mt.clone() : mt;
      m.material = nm;
      if (isSkin) this.skin.push(nm.color);
      if (mt.name === 'Wolf3D_Beard') { this.beard.push(m); this.beardBase.push(nm.color); }
      if (isHead && m.isSkinnedMesh) {
        ensureHeadWeights(m);
        this.hook(nm, body === 'woman');
      }
    });
    model.traverse((o) => {
      const b = o as THREE.Bone;
      if (!b.isBone) return;
      const n = b.name.replace(/^mixamorig:?/, '');
      if (n === 'Spine' || n === 'Spine1' || n === 'Spine2' || n === 'Neck') this.spine[['Spine', 'Spine1', 'Spine2', 'Neck'].indexOf(n)] = b;
      if (n === 'Head') this.headBone = b;
    });
    // Hair and headwear meshes, bound rigidly to the head bone.
    const a = anchor as THREE.SkinnedMesh | null;
    if (a && this.headBone) {
      const idx = a.skeleton.bones.indexOf(this.headBone);
      const toBone = a.skeleton.boneInverses[idx].clone().multiply(a.bindMatrix);
      let P = partsCache.get(body);
      if (!P) {
        P = buildParts(body);
        for (const g of Object.values(P)) g.applyMatrix4(toBone);
        partsCache.set(body, P);
      }
      for (const [name, g] of Object.entries(P)) {
        const wear = name === 'safa' || name === 'topi' || name === 'cap' && body === 'man' || name === 'dupatta';
        const mesh = new THREE.Mesh(g, wear ? this.wearMat : this.hairMat);
        mesh.castShadow = true;
        mesh.visible = false;
        this.headBone.add(mesh);
        this.parts[name] = mesh;
      }
    }
  }

  /** Inject the face reshaping (and, for the woman's single texture, a skin-tone tint). */
  private hook(m: THREE.MeshStandardMaterial, keyedSkin: boolean) {
    const prev = m.onBeforeCompile;
    const prevKey = m.customProgramCacheKey();
    const u = this.uniforms;
    m.onBeforeCompile = (shader, renderer) => {
      prev.call(m, shader, renderer);
      Object.assign(shader.uniforms, u);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\n' + FACE_GLSL)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHeadW = aHead;\nvBind = position;\ntransformed = reshapeHead(transformed, aHead);');
      if (keyedSkin) {
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform vec3 uSkinTone;\nuniform vec3 uHeadC;\nuniform float uKurta;\nvarying float vHeadW;\nvarying vec3 vBind;')
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
            {
              vec3 c = diffuseColor.rgb;
              float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
              float sat = mx > 1e-4 ? (mx - mn) / mx : 0.0;
              float skin = step(c.g, c.r * 0.97) * step(c.b, c.g * 1.02) * smoothstep(0.18, 0.3, sat) * (1.0 - smoothstep(0.72, 0.85, sat)) * smoothstep(0.03, 0.08, mx);
              diffuseColor.rgb = mix(c, c * uSkinTone, skin);
              // The model's orange goggles: read as plain dark eyes instead.
              float goggle = step(0.5, vHeadW) * step(0.3, c.r) * step(c.g, c.r * 0.58) * step(c.b, c.r * 0.35) * smoothstep(0.55, 0.7, sat);
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.045, 0.035, 0.03), goggle);
              // Salwar kameez: the top becomes a kurta down to the knee, over the trousers.
              float lum = dot(c, vec3(0.3, 0.59, 0.11));
              float ax = abs(vBind.x - uHeadC.x);
              float body = step(ax, 0.19) * step(0.52, vBind.y) * step(vBind.y, 1.3);
              float sleeve = step(0.17, ax) * step(ax, 0.38) * step(1.17, vBind.y) * step(vBind.y, 1.37);
              float kurta = uKurta * max(body, sleeve) * (1.0 - step(0.5, vHeadW));
              diffuseColor.rgb = mix(diffuseColor.rgb, uOutfitTop * clamp(0.55 + lum * 1.2, 0.55, 1.05), kurta);
            }`,
          );
      }
    };
    m.customProgramCacheKey = () => `${prevKey}|persona-${keyedSkin ? 'w' : 'm'}`;
    m.needsUpdate = true;
  }

  apply(p: Persona) {
    const u = this.uniforms;
    u.uFaceA.value.set(p.face[0], p.face[1], p.face[2], p.face[3]);
    u.uFaceB.value.set(p.face[4], p.face[5], p.face[6], p.face[7]);
    // Skin tone.
    const tone = new THREE.Color().copy(SKIN_DARK).lerp(SKIN_LIGHT, p.tone);
    if (this.body === 'man') for (const c of this.skin) c.copy(tone);
    else u.uSkinTone.value.setRGB(1 + p.tone * 0.55, 1 + p.tone * 0.45, 1 + p.tone * 0.38);
    // Facial hair: the model's beard mesh for beards and stubble.
    for (const [i, b] of this.beard.entries()) {
      b.visible = p.facial === 'beard' || p.facial === 'stubble';
      this.beardBase[i].setHex(p.facial === 'stubble' ? 0x6b5a50 : p.hair === 'grey' ? 0x9a948c : 0x1a1512);
    }
    // Hair and headwear.
    this.hairMat.color.setHex(p.hairColor);
    this.wearMat.color.setHex(p.wearColor);
    const show = new Set<string>();
    if (this.body === 'man') {
      if (p.wear === 'safa') show.add('safa');
      else {
        if (p.wear === 'topi') show.add('topi');
        if (p.wear === 'cap') show.add('cap');
        if (p.wear !== 'cap') show.add(p.hair === 'grey' ? 'grey' : p.hair === 'balding' ? 'balding' : p.hair === 'side' ? 'side' : 'short');
      }
      if (p.facial === 'moustache' || p.facial === 'beard') show.add('moustache');
    } else {
      show.add('cap');
      if (p.wear === 'dupatta') show.add('dupatta');
      else if (p.hair === 'bun') show.add('bun');
      else show.add('braid');
    }
    for (const [name, m] of Object.entries(this.parts)) m.visible = show.has(name);
    // Build: belly and chest through the spine, compensated up the chain so arms and head keep
    // their size; then head size.
    const [s0, s1, s2, neck] = this.spine;
    const belly = 1 + Math.max(0, p.build) * 0.16 + Math.min(0, p.build) * 0.06;
    const width = 1 + p.build * 0.06;
    if (s0 && s1) {
      s0.scale.set(width * belly, 1, belly);
      s1.scale.set(1 / belly, 1, 1 / belly);
    }
    if (s2 && neck) {
      const sh = 1 + p.build * 0.05;
      s2.scale.setScalar(sh);
      neck.scale.setScalar(1 / sh / width);
    }
    if (this.headBone) this.headBone.scale.setScalar(p.head);
  }
}
