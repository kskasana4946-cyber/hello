import * as THREE from 'three';

export interface HumanoidLook {
  skin: number;
  top: number;
  bottom: number;
  hair: number;
  shoes?: number;
  bag?: boolean;
  hat?: number;
}

// Shared geometry and materials: every pedestrian reuses the same GPU buffers.
const GEO = {
  torso: new THREE.CapsuleGeometry(0.2, 0.42, 4, 8),
  hips: new THREE.BoxGeometry(0.36, 0.16, 0.22),
  head: new THREE.SphereGeometry(0.13, 12, 10),
  hair: new THREE.SphereGeometry(0.14, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
  hat: new THREE.CylinderGeometry(0.15, 0.15, 0.08, 12),
  brim: new THREE.BoxGeometry(0.16, 0.02, 0.14),
  leg: new THREE.CapsuleGeometry(0.075, 0.72, 3, 6).translate(0, -0.72 / 2 - 0.075 * 0.5, 0),
  arm: new THREE.CapsuleGeometry(0.06, 0.5, 3, 6).translate(0, -0.5 / 2 - 0.06 * 0.5, 0),
  shoe: new THREE.BoxGeometry(0.12, 0.08, 0.24),
  hand: new THREE.SphereGeometry(0.055, 8, 6),
  bag: new THREE.BoxGeometry(0.34, 0.3, 0.14),
  carry: new THREE.BoxGeometry(0.42, 0.3, 0.3),
};
const MATS = new Map<string, THREE.MeshStandardMaterial>();
function mat(color: number, roughness = 0.8) {
  const k = `${color}:${roughness}`;
  let m = MATS.get(k);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness });
    MATS.set(k, m);
  }
  return m;
}
const CARRY_MAT = new THREE.MeshStandardMaterial({ color: 0x3b3f46, metalness: 0.6, roughness: 0.35 });

/**
 * A low-poly stylised person (about 1.75 m) with a procedural walk/run cycle. Origin at the feet.
 */
export class Humanoid {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private legL = new THREE.Group();
  private legR = new THREE.Group();
  private armL = new THREE.Group();
  private armR = new THREE.Group();
  private head: THREE.Mesh;
  private phase = 0;
  private carry: THREE.Mesh | null = null;
  /** 0..1, set by the controller. */
  speed01 = 0;
  grounded = true;
  /** Knock-down blend 0..1 (lies the model on its back). */
  down = 0;

  constructor(look: HumanoidLook) {
    const skin = mat(look.skin, 0.6), top = mat(look.top), bottom = mat(look.bottom), hair = mat(look.hair, 0.9);
    const shoes = mat(look.shoes ?? 0x222222);

    const torso = new THREE.Mesh(GEO.torso, top);
    torso.position.y = 1.22;
    torso.scale.set(1.05, 1, 0.75);
    this.body.add(torso);
    const hips = new THREE.Mesh(GEO.hips, bottom);
    hips.position.y = 0.93;
    this.body.add(hips);

    this.head = new THREE.Mesh(GEO.head, skin);
    this.head.position.y = 1.62;
    this.body.add(this.head);
    const hairM = new THREE.Mesh(GEO.hair, hair);
    hairM.position.set(0, 1.64, -0.015);
    this.body.add(hairM);
    if (look.hat !== undefined) {
      const hat = new THREE.Mesh(GEO.hat, mat(look.hat));
      hat.position.y = 1.73;
      const brim = new THREE.Mesh(GEO.brim, mat(look.hat));
      brim.position.set(0, 1.7, 0.14);
      this.body.add(hat, brim);
    }

    for (const [leg, x] of [[this.legL, 0.1], [this.legR, -0.1]] as const) {
      leg.position.set(x, 0.9, 0);
      leg.add(new THREE.Mesh(GEO.leg, bottom));
      const shoe = new THREE.Mesh(GEO.shoe, shoes);
      shoe.position.set(0, -0.86, 0.05);
      leg.add(shoe);
      this.body.add(leg);
    }
    for (const [arm, x] of [[this.armL, 0.27], [this.armR, -0.27]] as const) {
      arm.position.set(x, 1.45, 0);
      arm.add(new THREE.Mesh(GEO.arm, top));
      const hand = new THREE.Mesh(GEO.hand, skin);
      hand.position.y = -0.62;
      arm.add(hand);
      this.body.add(arm);
    }
    if (look.bag) {
      const bag = new THREE.Mesh(GEO.bag, mat(0xf2b544));
      bag.position.set(0, 1.2, -0.2);
      this.body.add(bag);
    }
    this.root.add(this.body);
    this.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = true;
    });
  }

  setCarrying(on: boolean) {
    if (on && !this.carry) {
      this.carry = new THREE.Mesh(GEO.carry, CARRY_MAT);
      this.carry.position.set(0, 1.05, 0.3);
      this.carry.castShadow = true;
      this.body.add(this.carry);
    } else if (!on && this.carry) {
      this.body.remove(this.carry);
      this.carry = null;
    }
  }

  update(dt: number) {
    const s = this.speed01;
    this.phase += dt * (4 + s * 7) * (s > 0.02 ? 1 : 0);
    const swing = Math.sin(this.phase) * (0.25 + s * 0.6) * Math.min(1, s * 4);
    if (this.grounded) {
      this.legL.rotation.x = swing;
      this.legR.rotation.x = -swing;
      this.armL.rotation.x = -swing * 0.8 - (this.carry ? 0.9 : 0);
      this.armR.rotation.x = swing * 0.8 - (this.carry ? 0.9 : 0);
      this.body.position.y = Math.abs(Math.cos(this.phase)) * 0.05 * s;
    } else {
      this.legL.rotation.x = 0.5;
      this.legR.rotation.x = -0.2;
      this.armL.rotation.x = this.armR.rotation.x = -1.2;
    }
    this.armL.rotation.z = 0.08;
    this.armR.rotation.z = -0.08;
    // Lean forward when running; lie back when knocked down.
    this.body.rotation.x = s * 0.12 - this.down * (Math.PI / 2 - 0.1);
    this.body.position.z = -this.down * 0.9;
    this.body.position.y += this.down * 0.15;
  }
}
