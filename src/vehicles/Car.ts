import * as THREE from 'three';
import { clamp, lerp } from '../core/math';
import { LAYER_MOVING, type JoltModule, type Physics } from '../physics/Physics';
import { buildCarModel, type CarShape, type CarVisual } from './CarModel';
import { detailShape } from './DetailCar';
import type { Vehicle } from './Vehicle';

export type CarKind = 'courier' | 'sedan' | 'police' | 'van' | 'coupe' | 'hatch' | 'auto' | 'erick' | 'truck' | 'bus' | 'tractor';

export interface CarSpec {
  kind: CarKind;
  name: string;
  shape: CarShape;
  mass: number;
  maxTorque: number;
  maxSpeed: number; // m/s
  maxSteer: number;
  color: number;
  /** Second and third colours for the detailed models (roof / canopy, seat covers, trim). */
  alt?: [number, number];
  livery?: string;
}

export const CAR_SPECS: Record<CarKind, Omit<CarSpec, 'color'>> = {
  courier: { kind: 'courier', name: 'Quinn & Co. Hatch', mass: 1150, maxTorque: 430, maxSpeed: 44, maxSteer: 0.6, livery: 'QUINN & CO.', shape: { halfWidth: 0.88, halfHeight: 0.5, halfLength: 2.0, wheelRadius: 0.34, wheelWidth: 0.24, cabin: 'hatch' } },
  sedan: { kind: 'sedan', name: 'Marlin Sedan', mass: 1400, maxTorque: 470, maxSpeed: 46, maxSteer: 0.55, shape: { halfWidth: 0.92, halfHeight: 0.5, halfLength: 2.3, wheelRadius: 0.36, wheelWidth: 0.25, cabin: 'sedan' } },
  police: { kind: 'police', name: 'Patrol Interceptor', mass: 1500, maxTorque: 620, maxSpeed: 52, maxSteer: 0.55, shape: { halfWidth: 0.95, halfHeight: 0.52, halfLength: 2.4, wheelRadius: 0.37, wheelWidth: 0.26, cabin: 'sedan' } },
  van: { kind: 'van', name: 'Gullwing Cargo Van', mass: 2000, maxTorque: 560, maxSpeed: 36, maxSteer: 0.5, shape: { halfWidth: 1.0, halfHeight: 0.62, halfLength: 2.5, wheelRadius: 0.38, wheelWidth: 0.27, cabin: 'van' } },
  coupe: { kind: 'coupe', name: 'Strand GT Coupe', mass: 1250, maxTorque: 600, maxSpeed: 58, maxSteer: 0.58, shape: { halfWidth: 0.98, halfHeight: 0.42, halfLength: 2.25, wheelRadius: 0.37, wheelWidth: 0.28, cabin: 'coupe', wheelZ: 1.38, wheelX: 0.94 } },
  // Detailed Indian street vehicles (shapes derived from their models on first use).
  hatch: { kind: 'hatch', name: 'Pavan Hatchback', mass: 920, maxTorque: 400, maxSpeed: 40, maxSteer: 0.6, get shape() { return detailShape('hatch'); } },
  auto: { kind: 'auto', name: 'Auto-rickshaw', mass: 430, maxTorque: 190, maxSpeed: 16, maxSteer: 0.62, get shape() { return detailShape('auto'); } },
  erick: { kind: 'erick', name: 'E-rickshaw', mass: 400, maxTorque: 150, maxSpeed: 8, maxSteer: 0.58, get shape() { return detailShape('erick'); } },
  truck: { kind: 'truck', name: 'Goods Truck', mass: 7800, maxTorque: 2600, maxSpeed: 22, maxSteer: 0.5, get shape() { return detailShape('truck'); } },
  bus: { kind: 'bus', name: 'Roadways Bus', mass: 10500, maxTorque: 3300, maxSpeed: 22, maxSteer: 0.5, get shape() { return detailShape('bus'); } },
  tractor: { kind: 'tractor', name: 'Tractor-trolley', mass: 4200, maxTorque: 1700, maxSpeed: 10, maxSteer: 0.55, get shape() { return detailShape('tractor'); } },
};

type J = JoltModule;

const CONTACT_GEO = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
/** A soft contact-shadow pad (1 x 1 m; scale it to the vehicle). */
export function makeContactPad() {
  return new THREE.Mesh(CONTACT_GEO, contactMaterial());
}
let contactMat: THREE.MeshBasicMaterial | null = null;
/** Shared soft rounded-rectangle shadow texture for car contact shadows. */
function contactMaterial() {
  if (contactMat) return contactMat;
  const c = document.createElement('canvas');
  c.width = 64; c.height = 128;
  const g = c.getContext('2d')!;
  const img = g.createImageData(64, 128);
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 64; x++) {
      // Distance outside an inner rounded box, normalised: dark core, smooth falloff to the edge.
      const dx = Math.max(0, Math.abs(x - 31.5) / 32 - 0.55) / 0.45;
      const dy = Math.max(0, Math.abs(y - 63.5) / 64 - 0.72) / 0.28;
      const d = Math.min(1, Math.hypot(dx, dy));
      const a = Math.pow(1 - d, 1.8);
      const i = (y * 64 + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 0;
      img.data[i + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  contactMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6, color: 0x000000 });
  contactMat.toneMapped = false;
  return contactMat;
}

/**
 * A Jolt wheeled vehicle (VehicleConstraint + WheeledVehicleController) with arcade assists:
 * speed-sensitive steering, a soft speed limiter, aero drag, downforce and an auto brake when
 * the driver asks to reverse while still rolling forward.
 */
export class Car implements Vehicle {
  readonly kind = 'car' as const;
  readonly spec: CarSpec;
  readonly visual: CarVisual;
  readonly body: InstanceType<J['Body']>;
  readonly bodyId: InstanceType<J['BodyID']>;
  private constraint: InstanceType<J['VehicleConstraint']>;
  private controller: InstanceType<J['WheeledVehicleController']>;
  private stepListener: InstanceType<J['VehicleConstraintStepListener']>;
  private wheelRight: InstanceType<J['Vec3']>;
  private wheelUp: InstanceType<J['Vec3']>;

  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  readonly velocity = new THREE.Vector3();
  readonly forward = new THREE.Vector3(0, 0, 1);
  private prevVelocity = new THREE.Vector3();
  /** Physics state one fixed step ago, for render interpolation. */
  private prevPosition = new THREE.Vector3();
  private prevQuaternion = new THREE.Quaternion();

  /** Signed forward speed in m/s. */
  speed = 0;
  health = 100;
  occupied = false;
  isPlayerCar = false;
  tag = '';
  /** Driver inputs. */
  throttle = 0;
  brake = 0;
  steer = 0;
  handbrake = 0;
  sirenOn = false;
  headlightsOn = false;
  /** Last impact strength (delta-v, m/s) reported this frame. */
  impact = 0;
  private steerSmoothed = 0;
  private wheelSpin = 0;
  private lastForwardSign = 1;
  private sirenPhase = 0;
  removed = false;

  constructor(private physics: Physics, private scene: THREE.Scene, spec: CarSpec, pos: THREE.Vector3, heading: number) {
    this.spec = spec;
    const P = physics.J;
    const s = spec.shape;
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);

    const boxSettings = new P.BoxShapeSettings(new P.Vec3(s.halfWidth, s.halfHeight, s.halfLength), 0.05);
    const placed = s.boxZ ? new P.RotatedTranslatedShapeSettings(new P.Vec3(0, 0, s.boxZ), new P.Quat(0, 0, 0, 1), boxSettings) : boxSettings;
    const shapeSettings = new P.OffsetCenterOfMassShapeSettings(new P.Vec3(0, -s.halfHeight * 0.9, 0.1), placed);
    const shape = shapeSettings.Create().Get();
    const bcs = new P.BodyCreationSettings(shape, new P.RVec3(pos.x, pos.y, pos.z), new P.Quat(q.x, q.y, q.z, q.w), P.EMotionType_Dynamic, LAYER_MOVING);
    bcs.mOverrideMassProperties = P.EOverrideMassProperties_CalculateInertia;
    bcs.mMassPropertiesOverride.mMass = spec.mass;
    bcs.mFriction = 0.5;
    bcs.mAngularDamping = 0.35;
    bcs.mLinearDamping = 0.05;
    bcs.mMotionQuality = P.EMotionQuality_LinearCast;
    this.body = physics.bi.CreateBody(bcs);
    this.bodyId = this.body.GetID();
    physics.bi.AddBody(this.bodyId, P.EActivation_Activate);
    P.destroy(bcs);

    const vcs = new P.VehicleConstraintSettings();
    vcs.mMaxPitchRollAngle = Math.PI / 3.2;
    const wheelY = -s.halfHeight * 0.55;
    const wheelZ = s.wheelZ ?? s.halfLength - s.wheelRadius - 0.22;
    const wheelX = s.wheelX ?? s.halfWidth - s.wheelWidth * 0.5;
    // Front axle: its own track (three-wheelers) and wheel size (tractors); the mount moves so
    // the hub sits where the model's hub is.
    const frontX = s.frontX ?? wheelX, frontR = s.frontRadius ?? s.wheelRadius;
    const frontY = wheelY + (frontR - s.wheelRadius);
    const positions: [number, number, number][] = [
      [frontX, frontY, wheelZ], [-frontX, frontY, wheelZ], // front left, front right (+X is left)
      [wheelX, wheelY, -wheelZ], [-wheelX, wheelY, -wheelZ],
    ];
    const heavy = Math.max(1, spec.mass / 1400);
    vcs.mWheels.clear();
    positions.forEach(([x, y, z], i) => {
      const w = new P.WheelSettingsWV();
      w.mPosition = new P.Vec3(x, y, z);
      w.mRadius = i < 2 ? frontR : s.wheelRadius;
      w.mWidth = s.wheelWidth;
      w.mSuspensionMinLength = 0.12;
      w.mSuspensionMaxLength = 0.38;
      w.mSuspensionSpring.mFrequency = 1.6;
      w.mSuspensionSpring.mDamping = 0.6;
      const front = i < 2;
      w.mMaxSteerAngle = front ? spec.maxSteer : 0;
      w.mMaxHandBrakeTorque = front ? 0 : 5000 * heavy;
      w.mMaxBrakeTorque = 2600 * heavy;
      vcs.mWheels.push_back(w);
    });

    const ctrl = new P.WheeledVehicleControllerSettings();
    ctrl.mEngine.mMaxTorque = spec.maxTorque;
    ctrl.mEngine.mMaxRPM = 6800;
    ctrl.mEngine.mMinRPM = 900;
    ctrl.mTransmission.mClutchStrength = 10;
    ctrl.mTransmission.mShiftUpRPM = 5600;
    ctrl.mTransmission.mShiftDownRPM = 2000;
    ctrl.mDifferentials.clear();
    const front = new P.VehicleDifferentialSettings();
    front.mLeftWheel = 0; front.mRightWheel = 1; front.mEngineTorqueRatio = 0.4;
    const rear = new P.VehicleDifferentialSettings();
    rear.mLeftWheel = 2; rear.mRightWheel = 3; rear.mEngineTorqueRatio = 0.6;
    ctrl.mDifferentials.push_back(front);
    ctrl.mDifferentials.push_back(rear);
    ctrl.mDifferentialLimitedSlipRatio = 1.6;
    vcs.mController = ctrl;

    vcs.mAntiRollBars.clear();
    for (const [l, r] of [[0, 1], [2, 3]]) {
      const bar = new P.VehicleAntiRollBar();
      bar.mLeftWheel = l; bar.mRightWheel = r; bar.mStiffness = 2500 * Math.sqrt(Math.max(1, spec.mass / 1400));
      vcs.mAntiRollBars.push_back(bar);
    }

    this.constraint = new P.VehicleConstraint(this.body, vcs);
    this.constraint.SetVehicleCollisionTester(new P.VehicleCollisionTesterCastCylinder(LAYER_MOVING, 0.05));
    physics.system.AddConstraint(this.constraint);
    this.stepListener = new P.VehicleConstraintStepListener(this.constraint);
    physics.system.AddStepListener(this.stepListener);
    this.controller = P.castObject(this.constraint.GetController(), P.WheeledVehicleController);

    this.wheelRight = new P.Vec3(0, 1, 0);
    this.wheelUp = new P.Vec3(1, 0, 0);

    this.visual = buildCarModel(s, spec.color, spec.kind === 'police', spec.livery, spec.alt);
    // Contact shadow: a soft occlusion pad where the car meets the road. Sun shadows alone leave
    // cars looking pasted on, especially in shade, overcast weather and at night.
    const pad = new THREE.Mesh(CONTACT_GEO, contactMaterial());
    pad.scale.set(s.halfWidth * 2 + 0.75, 1, s.halfLength * 2 + 0.9);
    pad.position.y = -s.halfHeight * 0.55 - 0.26 - s.wheelRadius + 0.04;
    pad.renderOrder = 3;
    this.visual.root.add(pad);
    scene.add(this.visual.root);
    this.syncFromPhysics();
    this.prevPosition.copy(this.position);
    this.prevQuaternion.copy(this.quaternion);
    this.interpolate(1);
  }

  get isPolice() {
    return this.spec.kind === 'police';
  }

  /** Apply driver inputs and assists. Call before the physics step. */
  prePhysics(dt: number) {
    if (this.removed) return;
    const P = this.physics.J;
    const bi = this.physics.bi;
    const dead = this.health <= 0;

    // Throttle/brake semantics: pressing brake while rolling forward brakes, otherwise reverses.
    let forward = 0, brake = 0;
    if (this.throttle > 0.05) forward = this.throttle;
    if (this.brake > 0.05) {
      if (this.speed > 1.5) brake = this.brake;
      else forward = -this.brake * 0.7;
    }
    if (this.throttle > 0.05 && this.speed < -1.5) { brake = this.throttle; forward = 0; }
    const sign = Math.sign(forward);
    if (sign !== 0 && sign !== this.lastForwardSign) {
      if ((sign > 0 && this.speed < -0.5) || (sign < 0 && this.speed > 0.5)) { forward = 0; brake = 1; }
      else this.lastForwardSign = sign;
    }

    // Soft limiter and a dead engine.
    const absSpeed = Math.abs(this.speed);
    const limit = forward < 0 ? 12 : this.spec.maxSpeed;
    if (absSpeed > limit) forward = 0;
    else forward *= clamp((limit - absSpeed) / 4, 0, 1);
    if (dead) forward = 0;
    if (!this.occupied && Math.abs(forward) < 0.01 && brake < 0.01) brake = 0.15; // parked cars creep less

    // Speed-sensitive steering with smoothing: quick to turn in, quicker to self-centre.
    const steerLimit = lerp(1, 0.32, clamp(absSpeed / 40, 0, 1));
    const target = clamp(this.steer, -1, 1) * steerLimit;
    const rate = Math.abs(target) > Math.abs(this.steerSmoothed) ? 3.2 : 5.5;
    this.steerSmoothed += clamp(target - this.steerSmoothed, -rate * dt, rate * dt);

    this.controller.SetDriverInput(forward, this.steerSmoothed, brake, this.handbrake);
    if (Math.abs(forward) > 0.01 || Math.abs(this.steerSmoothed) > 0.01 || brake > 0 || this.handbrake > 0) bi.ActivateBody(this.bodyId);

    // Aero drag and downforce.
    const v = this.velocity;
    const sp = v.length();
    if (sp > 1) {
      const drag = 0.38 * sp;
      const up = this.physics.tmpVec2;
      const rot = this.body.GetRotation();
      const upAxis = rot.RotateAxisY();
      const df = sp * sp * 1.6;
      up.Set(-v.x * drag - upAxis.GetX() * df, -v.y * drag - upAxis.GetY() * df, -v.z * drag - upAxis.GetZ() * df);
      bi.AddForce(this.bodyId, up, P.EActivation_Activate);
    }
  }

  /** Read back physics state, update visuals and detect impacts. Call after the physics step. */
  postPhysics(dt: number) {
    if (this.removed) return;
    this.prevPosition.copy(this.position);
    this.prevQuaternion.copy(this.quaternion);
    this.syncFromPhysics();
    this.sanitizeVelocity();
    // Impact detection: an unexpected change in velocity beyond what gravity explains.
    const dv = this.velocity.clone().sub(this.prevVelocity);
    dv.y += 9.81 * dt;
    this.impact = dt > 0 ? dv.length() : 0;
    this.prevVelocity.copy(this.velocity);
    if (this.impact > 6) this.health = Math.max(0, this.health - (this.impact - 6) * 3.5);

    // Wheels.
    for (let i = 0; i < 4; i++) {
      const t = this.constraint.GetWheelLocalTransform(i, this.wheelRight, this.wheelUp);
      const p = t.GetTranslation();
      const q = t.GetQuaternion();
      const w = this.visual.wheels[i];
      w.position.set(p.GetX(), p.GetY(), p.GetZ());
      if (this.visual.spinWheels) {
        // Model wheels: steer the pivot about Y, roll the hub about X.
        if (i === 0) this.wheelSpin += (this.speed * dt) / (this.visual.wheelRadius ?? 0.35);
        w.rotation.set(0, this.constraint.GetWheel(i).GetSteerAngle(), 0);
        w.children[0].rotation.x = this.wheelSpin * ((w.children[0].userData.k as number | undefined) ?? 1);
      } else {
        w.quaternion.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());
      }
    }

    for (const e of this.visual.extraWheels ?? []) e.rotation.x = this.wheelSpin * ((e.userData.k as number | undefined) ?? 1);
    if (this.visual.people) this.visual.people.visible = this.occupied && !this.isPlayerCar;

    // Lights.
    this.visual.brakeLights.emissiveIntensity = this.brake > 0.1 && this.speed > 0.5 ? 3 : this.headlightsOn ? 1 : 0.2;
    this.visual.headLights.emissiveIntensity = this.headlightsOn ? 3 : 0.2;
    if (this.visual.sirens) {
      this.sirenPhase += dt * 9;
      const on = this.sirenOn;
      const a = Math.sin(this.sirenPhase) > 0;
      this.visual.sirens[0].emissiveIntensity = on && a ? 6 : 0;
      this.visual.sirens[1].emissiveIntensity = on && !a ? 6 : 0;
    }
  }

  /**
   * Safety net against being launched: a solver push-out (a car spawned or a kinematic scooter
   * pressed into this one, a wedge against a kerb or wall corner) can hand a car a burst of upward
   * speed or spin it would never get from driving. Nothing in a flat city legitimately throws a
   * car up faster than a hard bump, so cap the upward speed and the tumbling rate.
   */
  private sanitizeVelocity() {
    const MAX_UP = 6, MAX_TUMBLE = 3.5;
    const lv = this.body.GetLinearVelocity();
    const av = this.body.GetAngularVelocity();
    const vy = lv.GetY();
    const ax = av.GetX(), ay = av.GetY(), az = av.GetZ();
    // Roll/pitch part of the spin (yaw, a spin about the world up axis, is fine).
    const tumble = Math.hypot(ax, az);
    if (vy <= MAX_UP && tumble <= MAX_TUMBLE) return;
    const k = tumble > MAX_TUMBLE ? MAX_TUMBLE / tumble : 1;
    const bi = this.physics.bi;
    // (physics.vec reuses one scratch vector, so set the two separately.)
    bi.SetLinearVelocity(this.bodyId, this.physics.vec(lv.GetX(), Math.min(vy, MAX_UP), lv.GetZ()));
    bi.SetAngularVelocity(this.bodyId, this.physics.vec(ax * k, ay, az * k));
    this.velocity.y = Math.min(vy, MAX_UP);
  }

  private syncFromPhysics() {
    const p = this.body.GetPosition();
    const q = this.body.GetRotation();
    const v = this.body.GetLinearVelocity();
    this.position.set(p.GetX(), p.GetY(), p.GetZ());
    this.quaternion.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());
    this.velocity.set(v.GetX(), v.GetY(), v.GetZ());
    this.forward.set(0, 0, 1).applyQuaternion(this.quaternion);
    this.speed = this.velocity.dot(this.forward);
  }

  /**
   * Place the visual between the last two fixed physics steps (alpha 0..1), so motion stays smooth
   * whatever the display refresh rate. The chase camera follows this interpolated position.
   */
  interpolate(alpha: number) {
    if (this.removed) return;
    this.visual.root.position.lerpVectors(this.prevPosition, this.position, alpha);
    this.visual.root.quaternion.slerpQuaternions(this.prevQuaternion, this.quaternion, alpha);
  }

  /** Where the car is drawn this frame (interpolated). */
  get renderPosition(): THREE.Vector3 {
    return this.visual.root.position;
  }

  get heading() {
    return Math.atan2(this.forward.x, this.forward.z);
  }

  get rpm() {
    return this.controller.GetEngine().GetCurrentRPM();
  }
  get gear() {
    return this.controller.GetTransmission().GetCurrentGear();
  }

  get upsideDown() {
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.quaternion);
    return up.y < 0.3;
  }

  /** Put the car back on its wheels at its current spot (or a given one). */
  reset(pos?: THREE.Vector3, heading?: number) {
    const P = this.physics.J;
    const p = pos ?? this.position.clone().add(new THREE.Vector3(0, 1.5, 0));
    const h = heading ?? this.heading;
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), h);
    this.physics.bi.SetPositionRotationAndVelocity(
      this.bodyId, new P.RVec3(p.x, p.y, p.z), new P.Quat(q.x, q.y, q.z, q.w), new P.Vec3(0, 0, 0), new P.Vec3(0, 0, 0),
    );
    this.physics.bi.ActivateBody(this.bodyId);
    this.prevVelocity.set(0, 0, 0);
    this.syncFromPhysics();
    this.prevPosition.copy(this.position);
    this.prevQuaternion.copy(this.quaternion);
    this.interpolate(1);
  }

  /** Teleport keeping physics consistent. */
  teleport(pos: THREE.Vector3, heading: number) {
    this.reset(pos, heading);
  }

  addImpulse(impulse: THREE.Vector3) {
    this.physics.bi.AddImpulse(this.bodyId, this.physics.vec(impulse.x, impulse.y, impulse.z));
  }

  dispose() {
    if (this.removed) return;
    this.removed = true;
    const P = this.physics.J;
    this.physics.system.RemoveStepListener(this.stepListener);
    this.physics.system.RemoveConstraint(this.constraint);
    this.physics.bi.RemoveBody(this.bodyId);
    this.physics.bi.DestroyBody(this.bodyId);
    P.destroy(this.wheelRight);
    P.destroy(this.wheelUp);
    this.scene.remove(this.visual.root);
  }
}
