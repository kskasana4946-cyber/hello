import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { LAYER_DEBRIS, type Physics } from '../physics/Physics';
import { rng } from '../core/math';
import { LOCATIONS, ROADS, insideBuilding, terrainHeight, DRIVE_SIDE } from './CityLayout';

/**
 * Loose street props with real rigid-body physics: traffic cones around road works and story
 * locations. Each cone is a light Jolt body (low centre of mass, so it wobbles before it tips)
 * drawn with one InstancedMesh. Knocks report back so the game can play a positional sound and
 * kick up dust. Model: "Traffic Cone" from the Khronos glTF Sample Assets (© 2024 hinndia,
 * CC BY 4.0).
 */
export interface PropKnock {
  at: THREE.Vector3;
  strength: number;
}

interface Cone {
  body: InstanceType<Physics['J']['Body']>;
  id: InstanceType<Physics['J']['BodyID']>;
  prev: THREE.Vector3;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  cooldown: number;
}

const HALF_H = 0.36;
const RADIUS = 0.2;

export class StreetProps {
  private cones: Cone[] = [];
  private mesh: THREE.InstancedMesh;
  private m4 = new THREE.Matrix4();
  private scale = new THREE.Vector3(1, 1, 1);
  private v = new THREE.Vector3();

  constructor(scene: THREE.Scene, private physics: Physics) {
    const spots = this.placeSpots();
    // Procedural stand-in until the glTF arrives.
    const geo = new THREE.ConeGeometry(RADIUS, HALF_H * 2, 16).translate(0, HALF_H, 0);
    this.mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0xff5a14, roughness: 0.5 }), spots.length);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.userData.dynamic = true; // cones move: keep them out of chunkInstances
    scene.add(this.mesh);
    const J = physics.J;
    const cyl = new J.CylinderShapeSettings(HALF_H, RADIUS, 0.03);
    // Weighted base: move the centre of mass down so cones rock and settle like real ones.
    const shape = new J.OffsetCenterOfMassShapeSettings(new J.Vec3(0, -HALF_H * 0.6, 0), cyl).Create().Get();
    spots.forEach((s) => {
      const y = terrainHeight(s.x, s.z) + HALF_H + 0.01;
      const bcs = new J.BodyCreationSettings(shape, new J.RVec3(s.x, y, s.z), J.Quat.prototype.sIdentity(), J.EMotionType_Dynamic, LAYER_DEBRIS);
      bcs.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia;
      bcs.mMassPropertiesOverride.mMass = 4;
      bcs.mFriction = 0.8;
      bcs.mRestitution = 0.25;
      bcs.mLinearDamping = 0.15;
      bcs.mAngularDamping = 0.3;
      const body = physics.bi.CreateBody(bcs);
      physics.bi.AddBody(body.GetID(), J.EActivation_DontActivate);
      J.destroy(bcs);
      const pos = new THREE.Vector3(s.x, y, s.z);
      this.cones.push({ body, id: body.GetID(), prev: pos.clone(), pos, quat: new THREE.Quaternion(), cooldown: 0 });
    });
    this.writeAll();
    void this.loadModel();
  }

  private async loadModel() {
    try {
      const gltf = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL ?? '/'}models/TrafficCone.glb`);
      gltf.scene.updateMatrixWorld(true);
      const src = gltf.scene.getObjectByName('Cone Normal') as THREE.Mesh | undefined;
      if (!src) return;
      const geo = src.geometry.clone().applyMatrix4(src.matrixWorld);
      geo.computeBoundingBox();
      const bb = geo.boundingBox!;
      // Fit to the collider: base on y = 0 at the bottom of the body, same height.
      const k = (HALF_H * 2) / (bb.max.y - bb.min.y);
      geo.translate(0, -bb.min.y, 0).scale(k, k, k);
      const old = this.mesh.geometry;
      this.mesh.geometry = geo;
      this.mesh.material = src.material as THREE.Material;
      old.dispose();
    } catch {
      /* keep the procedural cones */
    }
  }

  /** Cones in lines along a few main roads (road works) and around story locations. */
  private placeSpots() {
    const r = rng(9090);
    const out: { x: number; z: number }[] = [];
    const ok = (x: number, z: number) => !insideBuilding(x, z, 0.6);
    const mains = ROADS.filter((s) => s.cls <= 3 && Math.hypot(s.b.x - s.a.x, s.b.z - s.a.z) > 30);
    for (let n = 0; n < 14 && mains.length; n++) {
      const s = mains[Math.floor(r() * mains.length)];
      const dx = s.b.x - s.a.x, dz = s.b.z - s.a.z, len = Math.hypot(dx, dz);
      const ux = dx / len, uz = dz / len;
      // Road works hug the kerb of the travel lane.
      const off = DRIVE_SIDE * (s.width / 2 - 0.9);
      const t0 = 5 + r() * (len - 25);
      for (let i = 0; i < 6; i++) {
        const t = t0 + i * 3;
        const x = s.a.x + ux * t + uz * off, z = s.a.z + uz * t - ux * off;
        if (ok(x, z)) out.push({ x, z });
      }
    }
    for (const id of ['warehouse', 'pier7', 'policeHQ', 'cannery'] as const) {
      const l = LOCATIONS[id];
      if (!l) continue;
      for (let i = 0; i < 4; i++) {
        const x = l.carX + Math.sin(l.heading) * (8 + i * 2.5) + l.nx * 1.5, z = l.carZ + Math.cos(l.heading) * (8 + i * 2.5) + l.nz * 1.5;
        if (ok(x, z)) out.push({ x, z });
      }
    }
    return out;
  }

  private writeAll() {
    this.cones.forEach((c, i) => {
      this.m4.compose(this.v.copy(c.pos).setY(c.pos.y - HALF_H), c.quat, this.scale);
      this.mesh.setMatrixAt(i, this.m4);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Sync moving cones from physics; returns knocks worth a sound this frame. */
  update(dt: number, knocks: PropKnock[]) {
    const bi = this.physics.bi;
    let dirty = false;
    const up = new THREE.Vector3();
    this.cones.forEach((c, i) => {
      c.cooldown -= dt;
      if (!bi.IsActive(c.id)) return;
      // Body position is the cylinder's centre (the centre of mass sits lower).
      const p = bi.GetPosition(c.id);
      const q = bi.GetRotation(c.id);
      c.prev.copy(c.pos);
      c.quat.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());
      up.set(0, 1, 0).applyQuaternion(c.quat);
      c.pos.set(p.GetX(), p.GetY(), p.GetZ());
      const lv = bi.GetLinearVelocity(c.id);
      const speed = Math.hypot(lv.GetX(), lv.GetY(), lv.GetZ());
      if (speed > 2.5 && c.cooldown <= 0) {
        knocks.push({ at: c.pos.clone(), strength: speed });
        c.cooldown = 0.35;
      }
      this.m4.compose(this.v.copy(c.pos).addScaledVector(up, -HALF_H), c.quat, this.scale);
      this.mesh.setMatrixAt(i, this.m4);
      dirty = true;
    });
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }
}
