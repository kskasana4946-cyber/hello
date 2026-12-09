import * as THREE from 'three';
import { hasTemplate } from '../player/HumanAssets';
import { Humanoid, type HumanoidLook } from '../player/Humanoid';

/** Objective beacon (light column + spinning diamond) and story NPCs. */
export class Markers {
  private beacon: THREE.Group;
  private diamond: THREE.Mesh;
  private ring: THREE.Mesh;
  private npcs = new Map<string, Humanoid>();
  private t = 0;
  readonly target = new THREE.Vector3();
  active = false;

  constructor(private scene: THREE.Scene) {
    this.beacon = new THREE.Group();
    const colMat = new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    const col = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 60, 20, 1, true).translate(0, 30, 0), colMat);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(2.2, 2.8, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.7, depthWrite: false }));
    this.ring.position.y = 0.15;
    this.diamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.6), new THREE.MeshStandardMaterial({ color: 0xffd23f, emissive: 0xffb000, emissiveIntensity: 1.5 }));
    this.diamond.position.y = 3;
    this.beacon.add(col, this.ring, this.diamond);
    this.beacon.visible = false;
    scene.add(this.beacon);
  }

  show(x: number, y: number, z: number) {
    this.active = true;
    this.target.set(x, y, z);
    this.beacon.position.set(x, y, z);
    this.beacon.visible = true;
    // Indoors (rooms sit underground) the light column stops under the ceiling.
    this.beacon.children[0].scale.y = y < -20 ? 0.045 : 1;
    this.diamond.position.y = 3;
  }

  hide() {
    this.active = false;
    this.beacon.visible = false;
  }

  /** Smaller beacon height when following a car. */
  follow(p: THREE.Vector3) {
    this.target.copy(p);
    this.beacon.position.set(p.x, p.y + 0.6, p.z);
  }

  setNpc(id: string, pos: THREE.Vector3, heading: number, look: HumanoidLook) {
    let h = this.npcs.get(id);
    // Placed before their realistic look had streamed in: swap it in now.
    if (h && look.crowd && h.body !== look.crowd && hasTemplate(look.crowd)) {
      this.removeNpc(id);
      h = undefined;
    }
    if (!h) {
      h = new Humanoid(look);
      this.npcs.set(id, h);
      this.scene.add(h.root);
    }
    h.root.position.copy(pos);
    h.root.rotation.y = heading;
  }

  removeNpc(id: string) {
    const h = this.npcs.get(id);
    if (h) {
      this.scene.remove(h.root);
      this.npcs.delete(id);
    }
  }

  clearNpcs() {
    for (const id of [...this.npcs.keys()]) this.removeNpc(id);
  }

  update(dt: number, camPos: THREE.Vector3) {
    this.t += dt;
    this.diamond.rotation.y += dt * 2;
    this.diamond.position.y = (this.beacon.position.y < -20 ? 1.9 : 3) + Math.sin(this.t * 2.5) * (this.beacon.position.y < -20 ? 0.12 : 0.3);
    this.ring.scale.setScalar(1 + Math.sin(this.t * 3) * 0.08);
    // Shrink the column when close so it does not fill the screen.
    const d = this.beacon.position.distanceTo(camPos);
    const sy = this.beacon.children[0].scale.y;
    this.beacon.children[0].scale.set(Math.max(0.4, Math.min(2.5, d / 60)), sy, Math.max(0.4, Math.min(2.5, d / 60)));
    // Fade the column and diamond out up close, so the people and the place stay visible.
    const near = THREE.MathUtils.smoothstep(d, 6, 22);
    ((this.beacon.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.22 * near;
    this.diamond.visible = near > 0.25;
    ((this.ring as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.35 * near;
    for (const h of this.npcs.values()) {
      h.speed01 = 0;
      h.update(dt);
    }
  }
}
