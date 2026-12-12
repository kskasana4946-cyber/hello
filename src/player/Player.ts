import * as THREE from 'three';
import { clamp, damp, dampAngle } from '../core/math';
import type { JoltModule, Physics } from '../physics/Physics';
import { Humanoid } from './Humanoid';
import { SEA_LEVEL, isWater } from '../world/CityLayout';

type J = JoltModule;

const RADIUS = 0.32;
const UP = new THREE.Vector3(0, 1, 0);
const HALF_HEIGHT = 0.58; // cylinder half height; total height = 2*(HALF+RADIUS) = 1.8 m

/**
 * Mara on foot. Movement runs on a Jolt CharacterVirtual (slopes, steps, stick-to-floor), with
 * camera-relative controls, acceleration curves, coyote time and jump buffering.
 */
export class Player {
  readonly model: Humanoid;
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  facing = 0;
  health = 100;
  stamina = 100;
  grounded = true;
  /** Seconds remaining of a knock-down (no control). */
  knockdown = 0;
  /** Jump was pressed again in mid-air: the jetpack may fire while it stays held. */
  private jetArmed = false;
  sprinting = false;
  inWater = false;
  /** Inside a building (its room sits underground: not water, not a safe respawn spot). */
  indoor = false;
  waterTime = 0;
  carrying = false;
  /** Jetpack: fitted, fuel (0..100) and the flame level for the model and effects. */
  hasJetpack = true;
  jetFuel = 100;
  jetFlame = 0;
  /** True while the jetpack is firing this frame. */
  jetting = false;
  /** Last position that was safe ground (not water), for respawning after a swim. */
  readonly lastSafe = new THREE.Vector3();
  private safeTimer = 0;
  private sinceDamage = 10;
  private sinceStamina = 10;
  private coyote = 0;
  private jumpBuffer = 0;
  /** Jump height multiplier (cheat). */
  jumpBoost = 1;

  private character: InstanceType<J['CharacterVirtual']>;
  private updateSettings: InstanceType<J['ExtendedUpdateSettings']>;
  private desired = new THREE.Vector3();
  private facingQ = new THREE.Quaternion();
  private P: J;
  /** For a moment after being thrown off a vehicle, Mara passes through it (see ignoreBody). */
  private ignoreFilter: InstanceType<J['IgnoreSingleBodyFilter']> | null = null;
  private ignoreTime = 0;

  constructor(private physics: Physics, scene: THREE.Scene, spawn: THREE.Vector3) {
    const P = (this.P = physics.J);
    const settings = new P.CharacterVirtualSettings();
    settings.mMass = 70;
    settings.mMaxSlopeAngle = THREE.MathUtils.degToRad(50);
    settings.mMaxStrength = 120;
    // Her capsule, plus the courier bag on her back as a solid box: walls, cars and doorways stop
    // the bag itself instead of letting it slide through them. The character turns with her.
    const body = new P.StaticCompoundShapeSettings();
    const ident = P.Quat.prototype.sIdentity();
    body.AddShapeShape(new P.Vec3(0, HALF_HEIGHT + RADIUS, 0), ident, new P.CapsuleShape(HALF_HEIGHT, RADIUS), 0);
    body.AddShapeShape(new P.Vec3(0, 1.11, -0.27), ident, new P.BoxShape(new P.Vec3(0.18, 0.19, 0.115), 0.03), 0);
    settings.mShape = body.Create().Get();
    settings.mBackFaceMode = P.EBackFaceMode_CollideWithBackFaces;
    settings.mCharacterPadding = 0.02;
    settings.mPenetrationRecoverySpeed = 1;
    settings.mPredictiveContactDistance = 0.1;
    settings.mSupportingVolume = new P.Plane(P.Vec3.prototype.sAxisY(), -RADIUS);
    this.character = new P.CharacterVirtual(settings, new P.RVec3(spawn.x, spawn.y, spawn.z), P.Quat.prototype.sIdentity(), physics.system);
    P.destroy(settings);

    this.updateSettings = new P.ExtendedUpdateSettings();
    this.updateSettings.mStickToFloorStepDown = new P.Vec3(0, -0.5, 0);
    this.updateSettings.mWalkStairsStepUp = new P.Vec3(0, 0.4, 0);

    this.model = new Humanoid({ body: 'heroine', skin: 0xc68a63, top: 0x2c6a66, bottom: 0x2b2f3a, hair: 0x15100d, shoes: 0xe8e6e0, bag: true });
    scene.add(this.model.root);
    this.position.copy(spawn);
    this.lastSafe.copy(spawn);
  }

  get visible() {
    return this.model.root.visible;
  }
  set visible(v: boolean) {
    this.model.root.visible = v;
  }

  teleport(p: THREE.Vector3, facing?: number) {
    this.character.SetPosition(this.physics.rvec(p.x, p.y, p.z));
    this.character.SetLinearVelocity(this.physics.vec(0, 0, 0));
    this.position.copy(p);
    this.velocity.set(0, 0, 0);
    if (facing !== undefined) this.facing = facing;
    this.syncModel();
  }

  damage(amount: number) {
    this.health = Math.max(0, this.health - amount);
    this.sinceDamage = 0;
  }

  /** Don't collide with one body for `seconds` (the bike she was just thrown from). */
  ignoreBody(id: InstanceType<J['BodyID']>, seconds: number) {
    if (this.ignoreFilter) this.P.destroy(this.ignoreFilter);
    this.ignoreFilter = new this.P.IgnoreSingleBodyFilter(id);
    this.ignoreTime = seconds;
  }

  /** Thrown by a car or a fall: brief uncontrollable tumble. */
  knockBack(impulse: THREE.Vector3, seconds = 1.6) {
    this.velocity.add(impulse);
    this.character.SetLinearVelocity(this.physics.vec(this.velocity.x, this.velocity.y, this.velocity.z));
    this.knockdown = Math.max(this.knockdown, seconds);
  }

  /**
   * @param moveX,moveY  stick input, camera relative
   * @param camYaw       camera yaw (radians)
   */
  update(dt: number, moveX: number, moveY: number, camYaw: number, wantSprint: boolean, wantJump: boolean, wantJet = false) {
    const inWater = (this.inWater = !this.indoor && this.position.y < SEA_LEVEL - 0.9);
    this.waterTime = inWater ? this.waterTime + dt : 0;
    const P = this.P;
    const ph = this.physics;

    const ground = this.character.GetGroundState();
    this.grounded = ground === P.EGroundState_OnGround;
    if (this.grounded) this.coyote = 0.12; else this.coyote -= dt;
    if (wantJump) this.jumpBuffer = 0.15; else this.jumpBuffer -= dt;

    // Stamina and sprint.
    const moving = Math.hypot(moveX, moveY) > 0.2;
    this.sprinting = wantSprint && moving && this.stamina > 1 && this.knockdown <= 0;
    if (this.sprinting) {
      this.stamina = Math.max(0, this.stamina - 16 * dt);
      this.sinceStamina = 0;
    } else {
      this.sinceStamina += dt;
      if (this.sinceStamina > 0.8) this.stamina = Math.min(100, this.stamina + 22 * dt);
    }
    // Health regenerates slowly after a while out of danger.
    this.sinceDamage += dt;
    if (this.sinceDamage > 7 && this.health > 0) this.health = Math.min(100, this.health + 2.5 * dt);

    // Camera-relative desired velocity.
    const sin = Math.sin(camYaw), cos = Math.cos(camYaw);
    // Camera looks along -Z rotated by yaw; "forward" on the stick moves away from the camera.
    const fx = -sin, fz = -cos, rx = cos, rz = -sin;
    // Jetpack: after a quarter-second in the air, holding jump fires it (climb and hover), sprint boosts.
    // It needs a fresh press of jump while already airborne (a "double jump"): holding jump
    // through an ordinary jump, or a long fall, used to fire it by surprise and throw Mara skyward.
    const airtime = this.coyote < -0.1 && !this.grounded && !inWater && !this.indoor;
    if (!wantJet || this.grounded || inWater) this.jetArmed = false;
    else if (wantJump && airtime) this.jetArmed = true;
    this.jetting = this.hasJetpack && wantJet && this.jetArmed && airtime && this.jetFuel > 0 && this.knockdown <= 0 && this.position.y < 300;
    let speed = inWater ? 2.2 : this.sprinting ? 8.2 : 5.0;
    if (this.jetting && wantSprint && moving) speed = 13;
    // Analog sticks walk slowly at small deflection; keys give full speed.
    this.desired.set(fx * moveY + rx * moveX, 0, fz * moveY + rz * moveX);
    if (this.desired.lengthSq() > 1) this.desired.normalize();
    this.desired.multiplyScalar(this.knockdown > 0 ? 0 : speed);

    // Accelerate horizontally toward the desired velocity (snappier on the ground).
    const accel = this.grounded ? 14 : 3;
    const k = damp(accel, dt);
    this.velocity.x += (this.desired.x - this.velocity.x) * (this.knockdown > 0 && !this.grounded ? 0.02 : k);
    this.velocity.z += (this.desired.z - this.velocity.z) * (this.knockdown > 0 && !this.grounded ? 0.02 : k);

    if (this.grounded) {
      // Follow moving platforms and clear accumulated fall speed.
      this.character.UpdateGroundVelocity();
      const gv = this.character.GetGroundVelocity();
      // Capped: the edge of a bouncing car's bonnet must not fling her upward.
      const gy = Math.min(gv.GetY(), 2);
      if (this.velocity.y < gy) this.velocity.y = gy;
    }
    if (this.jetting) {
      // Climb towards 8.5 m/s against gravity, and burn fuel (faster when boosting).
      this.velocity.y += (8.5 - this.velocity.y) * Math.min(1, dt * 4);
      this.jetFuel = Math.max(0, this.jetFuel - (speed > 9 ? 20 : 12) * dt);
      this.jetFlame += (1 - this.jetFlame) * Math.min(1, dt * 10);
    } else {
      this.jetFlame += (0 - this.jetFlame) * Math.min(1, dt * 8);
      if (this.grounded) this.jetFuel = Math.min(100, this.jetFuel + 30 * dt);
    }
    if (inWater) {
      // Float with the head above the surface.
      const targetVy = clamp((SEA_LEVEL - 1.25 - this.position.y) * 3, -3, 2);
      this.velocity.y += (targetVy - this.velocity.y) * damp(4, dt);
    } else {
      this.velocity.y += ph.gravity.y * dt;
    }

    if (this.jumpBuffer > 0 && this.coyote > 0 && this.knockdown <= 0 && this.stamina > 5 && !inWater) {
      this.velocity.y = 5.4 * this.jumpBoost;
      this.stamina -= 6;
      this.jumpBuffer = 0;
      this.coyote = 0;
    }

    const prevVy = this.velocity.y;
    this.character.SetRotation(ph.quat(this.facingQ.setFromAxisAngle(UP, this.facing)));
    this.character.SetLinearVelocity(ph.vec(this.velocity.x, this.velocity.y, this.velocity.z));
    this.character.ExtendedUpdate(
      dt, ph.vec(0, ph.gravity.y, 0), this.updateSettings,
      ph.bpFilterMoving, ph.objFilterMoving, this.ignoreFilter ?? ph.bodyFilter, ph.shapeFilter, ph.jolt.GetTempAllocator(),
    );
    if (this.ignoreFilter && (this.ignoreTime -= dt) <= 0) {
      P.destroy(this.ignoreFilter);
      this.ignoreFilter = null;
    }
    const v = this.character.GetLinearVelocity();
    this.velocity.set(v.GetX(), v.GetY(), v.GetZ());
    const p = this.character.GetPosition();
    this.position.set(p.GetX(), p.GetY(), p.GetZ());

    // Landing damage from long falls.
    const nowGrounded = this.character.GetGroundState() === P.EGroundState_OnGround;
    if (nowGrounded && !this.grounded && prevVy < -13) {
      this.damage((-prevVy - 13) * 9);
      this.knockdown = Math.max(this.knockdown, 1);
    }

    if (this.knockdown > 0) this.knockdown -= dt;

    // Face the direction of travel.
    const hs = Math.hypot(this.velocity.x, this.velocity.z);
    if (hs > 0.5 && this.knockdown <= 0) this.facing = dampAngle(this.facing, Math.atan2(this.velocity.x, this.velocity.z), 12, dt);

    this.safeTimer += dt;
    if (this.safeTimer > 1 && nowGrounded && !inWater && !this.indoor && !isWater(this.position.x, this.position.z)) {
      this.safeTimer = 0;
      this.lastSafe.copy(this.position);
    }

    this.model.speed01 = clamp(hs / 8.2, 0, 1);
    this.model.grounded = nowGrounded || inWater;
    this.model.down += ((this.knockdown > 0 ? 1 : 0) - this.model.down) * damp(10, dt);
    this.model.setCarrying(this.carrying);
    this.model.setJetpack(this.hasJetpack, this.jetFlame);
    this.model.update(dt);
    this.syncModel();
    this.model.lateUpdate(dt);
  }

  private syncModel() {
    this.model.root.position.copy(this.position);
    this.model.root.rotation.y = this.facing;
  }

  /** Disable collisions while driving by parking the capsule far away. */
  park() {
    this.character.SetPosition(this.physics.rvec(this.position.x, -500, this.position.z));
    this.character.SetLinearVelocity(this.physics.vec(0, 0, 0));
  }
}

