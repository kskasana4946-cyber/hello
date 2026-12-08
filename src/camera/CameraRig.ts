import * as THREE from 'three';
import { clamp, damp, dampAngle, lerp } from '../core/math';
import type { Physics } from '../physics/Physics';

/**
 * Third-person orbit camera with: manual orbit (mouse / right stick / touch drag), auto-follow
 * behind a vehicle after a short idle, spring-arm collision against world geometry, speed-based
 * FOV and distance, look-behind, and trauma-based screen shake.
 */
export class CameraRig {
  yaw = Math.PI;
  pitch = 0.28;
  private distance = 5;
  private idle = 0;
  private trauma = 0;
  private shakeT = 0;
  private pivot = new THREE.Vector3();
  private currentPos = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private initialised = false;
  mode: 'foot' | 'vehicle' | 'cinematic' = 'foot';
  /** Inside a building: a closer, lower camera that stays inside the room. */
  indoor = false;
  /** For cinematic mode (title screen / cutscenes). */
  cinematicTarget = new THREE.Vector3();
  cinematicPos = new THREE.Vector3();

  constructor(readonly camera: THREE.PerspectiveCamera, private physics: Physics) {}

  addTrauma(amount: number) {
    this.trauma = clamp(this.trauma + amount, 0, 1);
  }

  /** Snap behind a heading (radians, rotation about +Y of the thing we follow). */
  snapBehind(heading: number) {
    this.yaw = heading + Math.PI;
    this.idle = 0;
  }

  update(
    dt: number,
    target: THREE.Vector3,
    lookX: number,
    lookY: number,
    opts: { heading?: number; speed?: number; lookBehind?: boolean; reset?: boolean } = {},
  ) {
    const cam = this.camera;
    if (this.mode === 'cinematic') {
      this.currentPos.lerp(this.cinematicPos, damp(1.5, dt));
      cam.position.copy(this.currentPos);
      cam.lookAt(this.cinematicTarget);
      return;
    }
    const vehicle = this.mode === 'vehicle';
    const speed = Math.abs(opts.speed ?? 0);

    // Manual input.
    if (Math.abs(lookX) + Math.abs(lookY) > 0.0001) this.idle = 0;
    else this.idle += dt;
    this.yaw -= lookX;
    this.pitch = clamp(this.pitch + lookY, -0.35, this.indoor ? 0.75 : 1.2);

    // Auto-follow: drift behind the vehicle once the player stops steering the camera.
    if (opts.reset) this.idle = 99;
    if (vehicle && opts.heading !== undefined && (this.idle > 1.2 || opts.reset)) {
      const behind = opts.heading + Math.PI;
      const rate = opts.reset ? 20 : clamp(speed / 6, 0.4, 3.5);
      this.yaw = dampAngle(this.yaw, behind, rate, dt);
      this.pitch = lerp(this.pitch, 0.22, damp(1.5, dt));
    }
    let yaw = this.yaw;
    if (opts.lookBehind && opts.heading !== undefined) yaw = opts.heading;

    const wantDist = vehicle ? 7.2 + clamp(speed / 40, 0, 1) * 2.5 : this.indoor ? 2.9 : 4.2;
    this.distance = lerp(this.distance, wantDist, damp(3, dt));
    const pivotHeight = vehicle ? 1.7 : this.indoor ? 1.5 : 1.55;
    const targetPivot = new THREE.Vector3(target.x, target.y + pivotHeight, target.z);
    if (!this.initialised) {
      this.pivot.copy(targetPivot);
      this.initialised = true;
    }
    // Soft follow vertically, tight horizontally.
    this.pivot.x = targetPivot.x;
    this.pivot.z = targetPivot.z;
    this.pivot.y = lerp(this.pivot.y, targetPivot.y, damp(vehicle ? 8 : 12, dt));

    // Offset over the shoulder when on foot.
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    this.dir.set(Math.sin(yaw) * cp, sp, Math.cos(yaw) * cp);
    let dist = this.distance;
    const hit = this.physics.raycast(this.pivot, this.dir, dist + 0.3, true);
    if (hit) dist = Math.max(this.indoor ? 0.45 : 0.8, hit.distance - (this.indoor ? 0.22 : 0.3));
    const desired = this.pivot.clone().addScaledVector(this.dir, dist);
    // Never below the ground right under the camera.
    if (desired.y < this.pivot.y - 1.2) desired.y = this.pivot.y - 1.2;

    cam.position.copy(desired);
    const look = this.pivot.clone();
    if (!vehicle) {
      const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
      // Shoulder offset, pulled in when a wall is close on that side.
      let sh = this.indoor ? 0.32 : 0.45;
      if (this.indoor) {
        const side = this.physics.raycast(cam.position, right, sh + 0.25, true);
        if (side) sh = Math.max(0, side.distance - 0.25);
      }
      cam.position.addScaledVector(right, sh);
      look.addScaledVector(right, sh);
    }
    cam.lookAt(look);

    // Shake.
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
    if (this.trauma > 0) {
      this.shakeT += dt * 30;
      const s = this.trauma * this.trauma;
      cam.rotation.z += Math.sin(this.shakeT * 1.3) * 0.03 * s;
      cam.position.x += Math.sin(this.shakeT * 2.1) * 0.25 * s;
      cam.position.y += Math.sin(this.shakeT * 1.7 + 1) * 0.2 * s;
    }

    const fov = vehicle ? 62 + clamp(speed / 45, 0, 1) * 14 : this.indoor ? 66 : 60;
    cam.fov = lerp(cam.fov, fov, damp(4, dt));
    cam.updateProjectionMatrix();
    this.currentPos.copy(cam.position);
  }

  /** Yaw expressed as the direction the camera is looking (for camera-relative movement). */
  get lookYaw() {
    return this.yaw;
  }
}
