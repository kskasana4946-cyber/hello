import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { addShadowProxy } from '../render/shadowProxy';
import { HEIGHTS, crowdInfo, getTemplate, hasTemplate, type BodyKind, type CrowdId } from './HumanAssets';
import { restoreCrowdDepth } from './crowdMerge';
import { PersonaRig, type Persona } from './Persona';
import { HeroineRig } from './Heroine';
import { CourierBag } from './CourierBag';
import { ClothStrip, collidersFromSpecs, drapeStole, fitColliderSpecs, stoleMaterial, stolesOf, type ColliderSpec } from './Cloth';

export interface HumanoidLook {
  /** Which rigged body to use. Defaults from the colours if omitted. */
  body?: BodyKind;
  /** A realistic crowd/story look to use instead, once it has streamed in. */
  crowd?: CrowdId;
  skin: number;
  top: number;
  bottom: number;
  hair: number;
  shoes?: number;
  bag?: boolean;
  hat?: number;
  /** Hide the man body's headwear. */
  bareHead?: boolean;
}

/** Colliders fitted once per body type (bone-local, shared by every copy of that body). */
const fittedSpecs = new Map<BodyKind, ColliderSpec[]>();
function bodyColliders(kind: BodyKind, model: THREE.Object3D) {
  let specs = fittedSpecs.get(kind);
  if (!specs) fittedSpecs.set(kind, (specs = fitColliderSpecs(model)));
  return collidersFromSpecs(model, specs);
}

const CARRY_GEO = new THREE.BoxGeometry(0.42, 0.3, 0.3);
const CARRY_MAT = new THREE.MeshStandardMaterial({ color: 0x3b3f46, metalness: 0.6, roughness: 0.35 });

/** Pick a body for older looks that do not name one. */
function bodyFor(look: HumanoidLook): BodyKind {
  if (look.crowd && hasTemplate(look.crowd)) return look.crowd;
  if (look.body) return look.body;
  return (look.top + look.hair) % 2 === 0 ? 'woman' : 'man';
}

/** Lighten/darken a tint so textured outfits stay readable (pure multiplies go muddy). */
function softTint(hex: number, amount: number) {
  return new THREE.Color(1, 1, 1).lerp(new THREE.Color(hex), amount);
}

/**
 * The woman model has one baked texture (Mara's outfit: yellow trousers, grey top). For everyone
 * else wearing that body, recolour the outfit in the shader by colour key, so skin and hair stay
 * untouched: saturated yellow becomes the trousers colour, mid grey becomes the top colour.
 */
function recolourOutfit(m: THREE.MeshStandardMaterial, top: number, bottom: number) {
  const uTop = { value: softTint(top, 0.85) };
  const uBottom = { value: softTint(bottom, 0.85) };
  m.userData.outfit = { uTop, uBottom };
  m.customProgramCacheKey = () => 'outfit-recolour';
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uOutfitTop = uTop;
    shader.uniforms.uOutfitBottom = uBottom;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uOutfitTop;\nuniform vec3 uOutfitBottom;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec3 c = diffuseColor.rgb;
          float mx = max(c.r, max(c.g, c.b));
          float mn = min(c.r, min(c.g, c.b));
          float sat = mx > 1e-4 ? (mx - mn) / mx : 0.0;
          float yellow = smoothstep(0.5, 0.65, c.g / max(c.r, 1e-4)) * smoothstep(0.55, 0.75, sat) * step(c.b, 0.6 * c.g);
          float grey = (1.0 - smoothstep(0.15, 0.22, sat)) * smoothstep(0.1, 0.16, mx) * (1.0 - smoothstep(0.6, 0.72, mx));
          diffuseColor.rgb = mix(diffuseColor.rgb, uOutfitBottom * min(mx * 1.15, 1.0), yellow);
          diffuseColor.rgb = mix(diffuseColor.rgb, uOutfitTop * min(mx * 2.4, 1.0), grey);
        }`,
      );
  };
}

/**
 * A realistic rigged person (glTF, skinned) with blended idle/walk/run. Origin at the feet,
 * facing +Z. The interface (speed01, grounded, down, setCarrying, update) is shared by the player,
 * pedestrians and story characters.
 */
export class Humanoid {
  readonly root = new THREE.Group();
  readonly body: BodyKind;
  private inner = new THREE.Group();
  private mixer: THREE.AnimationMixer;
  private actions: Record<'idle' | 'walk' | 'run', THREE.AnimationAction>;
  private carry: THREE.Mesh | null = null;
  private airTime = 0;
  /** 0..1, set by the controller (1 = 8.2 m/s). */
  speed01 = 0;
  grounded = true;
  /** Knock-down blend 0..1 (lies the model on its back). */
  down = 0;
  /** Skip animation updates (set by managers for distant people). */
  lodSkip = 0;
  private lodClock = 0;
  /** Materials whose colours carry the outfit, so pooled crowd people can change clothes. */
  private outfit: { top: THREE.Color[]; bottom: THREE.Color[]; hat: { mesh: THREE.Mesh; color: THREE.Color }[] } = { top: [], bottom: [], hat: [] };

  /** Re-dress this person (crowd pooling): top and bottom colours, optional headwear. */
  /**
   * Crowd clothes: the man body's baked outfit is a wedding suit (lapels, bow tie, buttonhole
   * rose). Street people wear plain shirts, kurtas and trousers, so drop the printed detail and
   * keep only the cloth folds.
   */
  plainClothes() {
    if (this.plain || this.body !== 'man') return;
    this.plain = true;
    this.inner.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mt = m.material as THREE.MeshStandardMaterial;
      if (mt.name === 'Wolf3D_Outfit_Top' || mt.name === 'Wolf3D_Outfit_Bottom') {
        mt.map = null;
        mt.metalnessMap = null;
        mt.metalness = 0;
        mt.roughness = 0.9;
        mt.needsUpdate = true;
      }
    });
  }
  private plain = false;

  setOutfit(top: number, bottom: number, hat?: number) {
    const man = this.body !== 'woman';
    for (const c of this.outfit.top) c.copy(softTint(top, man ? 0.75 : 0.85));
    for (const c of this.outfit.bottom) c.copy(softTint(bottom, man ? 0.7 : 0.85));
    for (const h of this.outfit.hat) {
      h.mesh.visible = hat !== undefined;
      if (hat !== undefined) h.color.copy(softTint(hat, 0.7));
    }
  }

  private personaRig: PersonaRig | null = null;
  /** Mara only: shoes, blinks, ponytail spring bones and dupatta cloth. */
  private hero: HeroineRig | null = null;
  private courier: CourierBag | null = null;
  /** Crowd people: a dupatta, shawl or gamchha (prepared for their body, shown when worn). */
  private stole: ClothStrip | null = null;
  private stoleOn = false;
  /** Stole detail: 2 simulated, 1 carried rigidly (a little way off), 0 not updated. */
  clothLevel: 0 | 1 | 2 = 1;

  /** Secondary motion (bag, hair, cloth). Call after the animation and after placing the root this frame. */
  private tiny: { mesh: THREE.Mesh; far: number }[] = [];
  private tinyShown = true;
  /** Distance LOD for eyes, teeth and lashes (call with the distance from the camera). */
  setDetailDistance(d: number) {
    const near = d < 20;
    if (!near && !this.tinyShown) return;
    this.tinyShown = near;
    for (const t of this.tiny) t.mesh.visible = d < t.far;
  }

  lateUpdate(dt: number) {
    if (!this.root.visible) return;
    this.courier?.update(dt);
    this.hero?.update(dt);
    if (this.stole && this.stoleOn && this.clothLevel > 0) {
      this.root.updateMatrixWorld(true);
      if (this.clothLevel === 2) this.stole.update(dt);
      else this.stole.follow();
    }
  }

  /** Which stole kind this body can wear ('none' if it has none prepared). */
  get stoleKind() {
    return this.stole ? crowdInfo(this.body)?.stole ?? 'none' : 'none';
  }

  /** Wear stole `style` (an index into the stole styles of this body's kind), or none. */
  setStole(style: number | null) {
    this.stoleOn = !!this.stole && style !== null;
    if (!this.stole) return;
    this.stole.mesh.visible = this.stoleOn;
    if (this.stoleOn) this.stole.mesh.material = stoleMaterial(style!);
  }

  /** Free GPU resources of this copy (crowd pooling). Shared geometry and materials stay. */
  dispose() {
    this.root.removeFromParent();
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.model);
    this.model.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (m.isSkinnedMesh) m.skeleton.dispose();
    });
    this.stole?.mesh.geometry.dispose();
  }
  private model!: THREE.Object3D;

  /** Give this person their own face, skin tone, build, hair/headwear and facial hair. */
  setPersona(p: Persona) {
    if (this.body !== 'man' && this.body !== 'woman') return;
    if (!this.personaRig) this.personaRig = new PersonaRig(this.model, this.body);
    this.personaRig.apply(p);
  }

  constructor(look: HumanoidLook) {
    this.body = bodyFor(look);
    const tpl = getTemplate(this.body);
    const model = SkeletonUtils.clone(tpl.scene);
    restoreCrowdDepth(model);
    this.model = model;
    // Per-person outfit colours on the bodies that have separate outfit materials.
    if (tpl.tintable.length) {
      const tints: Record<string, THREE.Color> = {
        Wolf3D_Outfit_Top: softTint(look.top, 0.75),
        Wolf3D_Outfit_Bottom: softTint(look.bottom, 0.7),
        Wolf3D_Outfit_Footwear: softTint(look.shoes ?? 0x333333, 0.5),
        Wolf3D_Headwear: softTint(look.hat ?? look.top, 0.7),
      };
      model.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const mt = m.material as THREE.MeshStandardMaterial;
        if (mt.name === 'Wolf3D_Headwear' && (look.bareHead || look.hat === undefined)) m.visible = false;
        if (tints[mt.name]) {
          const nm = mt.clone();
          nm.color.copy(tints[mt.name]);
          m.material = nm;
          if (mt.name === 'Wolf3D_Outfit_Top') this.outfit.top.push(nm.color);
          else if (mt.name === 'Wolf3D_Outfit_Bottom') this.outfit.bottom.push(nm.color);
          else if (mt.name === 'Wolf3D_Headwear') this.outfit.hat.push({ mesh: m, color: nm.color });
        }
      });
    } else if (this.body === 'woman') {
      // One combined texture. Mara (the one with the courier bag) keeps her outfit; everyone else
      // gets their own top and trousers colours.
      const tint = softTint(look.top, 0.18);
      model.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const mt = (m.material as THREE.MeshStandardMaterial).clone();
        if (look.bag) mt.color.copy(tint);
        else {
          recolourOutfit(mt, look.top, look.bottom || 0x34495e);
          const o = mt.userData.outfit as { uTop: { value: THREE.Color }; uBottom: { value: THREE.Color } };
          this.outfit.top.push(o.uTop.value);
          this.outfit.bottom.push(o.uBottom.value);
        }
        m.material = mt;
      });
    }
    this.inner.add(model);
    this.root.add(this.inner);

    let spine: THREE.Object3D | undefined;
    model.traverse((o) => { if (!spine && /Spine2$/i.test(o.name)) spine = o; });
    if (!spine) model.traverse((o) => { if (!spine && /Spine1?$/i.test(o.name) && (o as THREE.Bone).isBone) spine = o; });
    const k = HEIGHTS[this.body] / 1.68;
    if (this.body === 'heroine') {
      // Mara: hand-placed colliders; the bag is seated on them before her hair and dupatta are built.
      this.hero = new HeroineRig(model, this.root, look.bag && spine ? (body) => {
        this.courier = new CourierBag(this.inner, spine!, k, body);
        return this.courier.collider;
      } : null);
    } else if (look.bag && spine) {
      this.courier = new CourierBag(this.inner, spine, k, bodyColliders(this.body, model));
    }
    // One shadow draw call for the body parts that share a skin (instead of one per part).
    addShadowProxy(model, this.body);
    // Tiny separate parts, each a draw call of its own: hidden once they would be a pixel or two.
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const n = `${m.name} ${(Array.isArray(m.material) ? m.material[0] : m.material)?.name ?? ''}`;
      if (/teeth|tongue/i.test(n)) this.tiny.push({ mesh: m, far: 8 });
      else if (/eyelash/i.test(n)) this.tiny.push({ mesh: m, far: 10 });
      else if (/eye_?(left|right)|high-poly/i.test(n)) this.tiny.push({ mesh: m, far: 20 });
    });
    // Crowd people with a stole: drape it at rest now (each pooled copy keeps its own).
    const info = crowdInfo(this.body);
    if (info?.stole) {
      this.root.updateMatrixWorld(true);
      const style = stolesOf(info.stole)[0];
      this.stole = drapeStole(model, this.root, bodyColliders(this.body, model), style, 'Spine2', this.body);
      if (this.stole) {
        this.root.add(this.stole.mesh);
        this.stole.mesh.visible = false;
      }
    }

    this.mixer = new THREE.AnimationMixer(model);
    this.actions = {
      idle: this.mixer.clipAction(tpl.clips.idle),
      walk: this.mixer.clipAction(tpl.clips.walk),
      run: this.mixer.clipAction(tpl.clips.run),
    };
    const phase = Math.random();
    for (const a of Object.values(this.actions)) {
      a.play();
      a.time = phase * a.getClip().duration;
      a.setEffectiveWeight(0);
    }
    this.actions.idle.setEffectiveWeight(1);
  }

  /** Jetpack on her back (in place of the courier bag) and its flame, 0..1. */
  setJetpack(on: boolean, flame: number) {
    if (!this.courier) return;
    if (this.courier.jet.visible !== on) this.courier.setJetpack(on);
    if (on) this.courier.setFlame(flame);
  }

  setCarrying(on: boolean) {
    if (on && !this.carry) {
      this.carry = new THREE.Mesh(CARRY_GEO, CARRY_MAT);
      this.carry.position.set(0, 1.08, 0.3);
      this.carry.castShadow = true;
      this.inner.add(this.carry);
    } else if (!on && this.carry) {
      this.inner.remove(this.carry);
      this.carry = null;
    }
  }

  update(dt: number) {
    const v = this.speed01 * 8.2; // m/s
    this.airTime = this.grounded ? 0 : this.airTime + dt;
    let wi = 0, ww = 0, wr = 0;
    if (this.down > 0.5) wi = 1;
    else if (this.airTime > 0.15) wr = 1;
    else if (v < 0.15) wi = 1;
    else if (v < 1.2) { ww = (v - 0.15) / 1.05; wi = 1 - ww; }
    else if (v < 3.2) { wr = (v - 1.2) / 2; ww = 1 - wr; }
    else wr = 1;
    const { idle, walk, run } = this.actions;
    idle.setEffectiveWeight(wi);
    walk.setEffectiveWeight(ww);
    run.setEffectiveWeight(wr);
    walk.setEffectiveTimeScale(THREE.MathUtils.clamp(v / 1.35, 0.55, 1.7));
    run.setEffectiveTimeScale(this.airTime > 0.15 ? 0.25 : THREE.MathUtils.clamp(v / 5.2, 0.75, 1.35));

    // Distant people animate at a lower rate.
    this.lodClock += dt;
    if (this.lodSkip > 0 && this.lodClock < this.lodSkip) return this.pose();
    this.mixer.update(this.lodClock);
    this.lodClock = 0;
    this.pose();
  }

  private pose() {
    // Lie back when knocked down.
    this.inner.rotation.x = -this.down * (Math.PI / 2 - 0.1);
    this.inner.position.z = -this.down * 0.9;
    this.inner.position.y = this.down * 0.15;
  }
}
