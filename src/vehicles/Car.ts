import * as THREE from 'three';
import { clamp, lerp } from '../core/math';
import { LAYER_MOVING, type JoltModule, type Physics } from '../physics/Physics';
import { terrainHeight } from '../world/CityLayout';
import { buildCarModel, type CarShape, type CarVisual } from './CarModel';
import { detailShape } from './DetailCar';
import type { Vehicle } from './Vehicle';

export type CarKind = 'courier' | 'sedan' | 'police' | 'van' | 'coupe' | 'hatch' | 'auto' | 'erick' | 'truck' | 'bus' | 'tractor' | 'bike' | 'scooter';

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
  // (Masses are kerb weight plus a driver: no car is under 1,150 kg, so a two-wheeler can't shove one about.)
  hatch: { kind: 'hatch', name: 'Pavan Hatchback', mass: 1150, maxTorque: 440, maxSpeed: 40, maxSteer: 0.6, get shape() { return detailShape('hatch'); } },
  auto: { kind: 'auto', name: 'Auto-rickshaw', mass: 430, maxTorque: 190, maxSpeed: 16, maxSteer: 0.62, get shape() { return detailShape('auto'); } },
  erick: { kind: 'erick', name: 'E-rickshaw', mass: 400, maxTorque: 150, maxSpeed: 8, maxSteer: 0.58, get shape() { return detailShape('erick'); } },
  truck: { kind: 'truck', name: 'Goods Truck', mass: 7800, maxTorque: 2600, maxSpeed: 22, maxSteer: 0.5, get shape() { return detailShape('truck'); } },
  bus: { kind: 'bus', name: 'Roadways Bus', mass: 10500, maxTorque: 3300, maxSpeed: 22, maxSteer: 0.5, get shape() { return detailShape('bus'); } },
  tractor: { kind: 'tractor', name: 'Tractor-trolley', mass: 4200, maxTorque: 1700, maxSpeed: 10, maxSteer: 0.55, get shape() { return detailShape('tractor'); } },
  // Two-wheelers, rider included: a 125 cc commuter motorcycle and an automatic scooter.
  bike: { kind: 'bike', name: 'Commuter Motorcycle', mass: 170, maxTorque: 45, maxSpeed: 28, maxSteer: 0.5, get shape() { return detailShape('bike'); } },
  scooter: { kind: 'scooter', name: 'Scooter', mass: 160, maxTorque: 40, maxSpeed: 24, maxSteer: 0.5, get shape() { return detailShape('scooter'); } },
};

export const isTwoWheeler = (kind: string) => kind === 'bike' || kind === 'scooter';

/** Impact (delta-v, m/s) that throws a rider off a two-wheeler and puts the machine down. */
export const RIDER_THROW_DV = 6.5;
/** Front fork rake: the steering axis leans back, so the front wheel trails and self-centres. */
const CASTER = 0.42;
/** Suspension length with the vehicle at rest on its springs (where the model's hubs are). */
const REST_LENGTH = 0.28;
const G = 9.81;
/** Most a two-wheeler leans in a turn (radians, about 40 degrees). */
const MAX_LEAN = 0.7;
/**
 * The rider's balance, as stiffness and damping per unit of roll inertia (so a scooter and a
 * motorcycle respond alike): about 5 rad/s and 0.6 of critical damping once the tyres' grip and
 * gravity's pull are counted. Damping · step stays well under 1, so it cannot overshoot.
 */
const BALANCE_K = 110;
const BALANCE_C = 16;

const _v = new THREE.Vector3();
const _dv = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _w = new THREE.Vector3();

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
 * the driver asks to reverse while still rolling forward. Two-wheelers use Jolt's motorcycle
 * controller: two wheels in line, a raked fork, and a lean controller that keeps them upright
 * and leans them into turns.
 */
export class Car implements Vehicle {
  readonly kind = 'car' as const;
  readonly spec: CarSpec;
  readonly visual: CarVisual;
  readonly body: InstanceType<J['Body']>;
  readonly bodyId: InstanceType<J['BodyID']>;
  /** A motorcycle or scooter (two wheels, balanced by leaning). */
  readonly twoWheeler: boolean;
  private readonly wheelCount: number;
  private constraint: InstanceType<J['VehicleConstraint']>;
  private controller: InstanceType<J['WheeledVehicleController']>;
  /** The same controller, for two-wheelers (lean control on and off). */
  private moto: InstanceType<J['MotorcycleController']> | null = null;
  /** Moment of inertia about the long axis (two-wheelers, for the rider's balance). */
  private rollInertia = 0;
  private stepListener: InstanceType<J['VehicleConstraintStepListener']>;
  private wheelRight: InstanceType<J['Vec3']>;
  private wheelUp: InstanceType<J['Vec3']>;
  /** How far the body may pitch or roll before the constraint holds it (while not crashing). */
  private readonly maxPitchRoll: number;
  /** Two-wheelers: a ground shadow kept flat under the machine (one on the body would lean with it). */
  private pad: THREE.Mesh | null = null;

  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  readonly velocity = new THREE.Vector3();
  readonly forward = new THREE.Vector3(0, 0, 1);
  private prevVelocity = new THREE.Vector3();
  /** Velocity before the last physics step (an impact's "before"). */
  readonly velocityBefore = new THREE.Vector3();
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
  /** Two-wheelers: hide the rider (seen from the rider's own eyes). */
  hideRider = false;
  private steerSmoothed = 0;
  private wheelSpin = 0;
  private lastForwardSign = 1;
  private sirenPhase = 0;
  /** Seconds left of a crash tumble: no upright limit, no lean control, looser velocity caps. */
  private tumbleTime = 0;
  /** Down after a crash, free to lie or roll however it landed until it is reset. */
  private fallen = false;
  removed = false;

  constructor(private physics: Physics, private scene: THREE.Scene, spec: CarSpec, pos: THREE.Vector3, heading: number) {
    this.spec = spec;
    const P = physics.J;
    const s = spec.shape;
    const two = (this.twoWheeler = !!s.twoWheeler);
    this.wheelCount = two ? 2 : 4;

    // Jolt copies vectors and rotations it is given, so the builders below pass physics' scratch
    // objects, and every settings object is destroyed once what it describes exists.
    const boxSettings = new P.BoxShapeSettings(physics.vec(s.halfWidth, s.halfHeight, s.halfLength), 0.05);
    const placed = s.boxZ ? new P.RotatedTranslatedShapeSettings(physics.vec(0, 0, s.boxZ), physics.quatY(0), boxSettings) : boxSettings;
    // The weight sits low: a car's in its floor, engine and passengers, a bike's in its engine.
    const shapeSettings = new P.OffsetCenterOfMassShapeSettings(physics.vec(0, -s.halfHeight * (two ? 0.6 : 0.9), two ? 0 : 0.1), placed);
    const shape = shapeSettings.Create().Get();
    const bcs = new P.BodyCreationSettings(shape, physics.rvec(pos.x, pos.y, pos.z), physics.quatY(heading), P.EMotionType_Dynamic, LAYER_MOVING);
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
    // The body holds its shape; the outermost settings hold the inner ones, and free them.
    P.destroy(shapeSettings);
    // Contacts with other road vehicles are reported to the crash code with this real mass.
    physics.tagVehicle(this.body, { mass: spec.mass, convertible: false, owner: this });

    const vcs = new P.VehicleConstraintSettings();
    this.maxPitchRoll = vcs.mMaxPitchRollAngle = two ? Math.PI / 3 : Math.PI / 3.2;
    const wheelY = -s.halfHeight * 0.55;
    const wheelZ = s.wheelZ ?? s.halfLength - s.wheelRadius - 0.22;
    vcs.mWheels.clear();
    if (two) this.twoWheelerWheels(vcs, wheelY, wheelZ);
    else this.carWheels(vcs, wheelY, wheelZ);

    this.constraint = new P.VehicleConstraint(this.body, vcs);
    // The constraint made its own controller and wheels from the settings (the wheels keep a
    // reference to their settings): the rest can go.
    P.destroy(vcs);
    // Round wheels for a two-wheeler (it rides on the tyre's curve as it leans).
    this.constraint.SetVehicleCollisionTester(new P.VehicleCollisionTesterCastCylinder(LAYER_MOVING, two ? 1.0 : 0.05));
    physics.system.AddConstraint(this.constraint);
    this.stepListener = new P.VehicleConstraintStepListener(this.constraint);
    physics.system.AddStepListener(this.stepListener);
    if (two) {
      this.controller = this.moto = P.castObject(this.constraint.GetController(), P.MotorcycleController);
      this.moto.EnableLeanController(false);
      // Roll is about the body's long axis, its smallest moment of inertia.
      const inv = this.body.GetMotionProperties().GetInverseInertiaDiagonal();
      this.rollInertia = 1 / Math.max(inv.GetX(), inv.GetY(), inv.GetZ());
    } else this.controller = P.castObject(this.constraint.GetController(), P.WheeledVehicleController);

    this.wheelRight = new P.Vec3(0, 1, 0);
    this.wheelUp = new P.Vec3(1, 0, 0);

    this.visual = buildCarModel(s, spec.color, spec.kind === 'police', spec.livery, spec.alt);
    // Contact shadow: a soft occlusion pad where the car meets the road. Sun shadows alone leave
    // cars looking pasted on, especially in shade, overcast weather and at night.
    const pad = new THREE.Mesh(CONTACT_GEO, contactMaterial());
    pad.renderOrder = 3;
    if (two) {
      pad.scale.set(0.95, 1, s.halfLength * 2 + 0.5);
      this.pad = pad;
      scene.add(pad);
    } else {
      pad.scale.set(s.halfWidth * 2 + 0.75, 1, s.halfLength * 2 + 0.9);
      pad.position.y = -s.halfHeight * 0.55 - 0.26 - s.wheelRadius + 0.04;
      this.visual.root.add(pad);
    }
    scene.add(this.visual.root);
    this.syncFromPhysics();
    this.prevPosition.copy(this.position);
    this.prevQuaternion.copy(this.quaternion);
    this.interpolate(1);
  }

  /** Four wheels, all-wheel drive with a limited-slip split, anti-roll bars front and rear. */
  private carWheels(vcs: InstanceType<J['VehicleConstraintSettings']>, wheelY: number, wheelZ: number) {
    const P = this.physics.J;
    const spec = this.spec;
    const s = spec.shape;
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
    positions.forEach(([x, y, z], i) => {
      const w = new P.WheelSettingsWV();
      w.mPosition = this.physics.vec(x, y, z);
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
    for (const [l, r, share] of [[0, 1, 0.4], [2, 3, 0.6]]) {
      const d = new P.VehicleDifferentialSettings();
      d.mLeftWheel = l; d.mRightWheel = r; d.mEngineTorqueRatio = share;
      ctrl.mDifferentials.push_back(d); // (copied)
      P.destroy(d);
    }
    ctrl.mDifferentialLimitedSlipRatio = 1.6;
    vcs.mController = ctrl;

    vcs.mAntiRollBars.clear();
    for (const [l, r] of [[0, 1], [2, 3]]) {
      const bar = new P.VehicleAntiRollBar();
      bar.mLeftWheel = l; bar.mRightWheel = r; bar.mStiffness = 2500 * Math.sqrt(Math.max(1, spec.mass / 1400));
      vcs.mAntiRollBars.push_back(bar); // (copied)
      P.destroy(bar);
    }
  }

  /**
   * Two wheels in line and a single-cylinder engine driving the rear one. The front fork is raked
   * back (its suspension runs along the steering axis), mounted so the loaded hub sits where the
   * model's hub is. The lean controller balances it, even at a standstill, and leans it into
   * turns; the motorcycle controller also limits the steering to what that lean can hold.
   */
  private twoWheelerWheels(vcs: InstanceType<J['VehicleConstraintSettings']>, wheelY: number, wheelZ: number) {
    const P = this.physics.J;
    const spec = this.spec;
    const s = spec.shape;
    const fr = s.frontRadius ?? s.wheelRadius;
    const dy = -Math.cos(CASTER), dz = Math.sin(CASTER);
    const hubY = wheelY - REST_LENGTH + (fr - s.wheelRadius);
    const front = new P.WheelSettingsWV();
    front.mPosition = this.physics.vec(0, hubY - dy * REST_LENGTH, wheelZ - dz * REST_LENGTH);
    front.mSuspensionDirection = this.physics.vec(0, dy, dz);
    front.mSteeringAxis = this.physics.vec(0, -dy, -dz);
    front.mRadius = fr;
    front.mMaxSteerAngle = spec.maxSteer;
    // Full brake (a key press) stops at about 0.85 g, which is what ABS lets a real bike do: any
    // harder locks the front or lifts the rear. Two thirds of it at the front.
    const brakeForce = 0.85 * G * spec.mass;
    front.mMaxBrakeTorque = brakeForce * 0.66 * fr;
    front.mMaxHandBrakeTorque = 0;
    front.mSuspensionSpring.mFrequency = 1.8;
    const rear = new P.WheelSettingsWV();
    rear.mPosition = this.physics.vec(0, wheelY, -wheelZ);
    rear.mRadius = s.wheelRadius;
    rear.mMaxSteerAngle = 0;
    rear.mMaxBrakeTorque = brakeForce * 0.34 * s.wheelRadius;
    // The rear brake stamped on: the back wheel locks and slides.
    rear.mMaxHandBrakeTorque = 350;
    rear.mSuspensionSpring.mFrequency = 2.1;
    for (const w of [front, rear]) {
      w.mWidth = s.wheelWidth;
      w.mSuspensionMinLength = 0.12;
      w.mSuspensionMaxLength = 0.36;
      w.mSuspensionSpring.mDamping = 0.6;
      vcs.mWheels.push_back(w);
    }

    const ctrl = new P.MotorcycleControllerSettings();
    ctrl.mEngine.mMaxTorque = spec.maxTorque;
    ctrl.mEngine.mMinRPM = 1000;
    ctrl.mEngine.mMaxRPM = 9000;
    // A small single: a light flywheel and little friction (a car engine's defaults choke it).
    ctrl.mEngine.mInertia = 0.05;
    ctrl.mEngine.mAngularDamping = 0.01;
    ctrl.mTransmission.mShiftUpRPM = 7500;
    ctrl.mTransmission.mShiftDownRPM = 2500;
    ctrl.mTransmission.mClutchStrength = 4;
    ctrl.mDifferentials.clear();
    const d = new P.VehicleDifferentialSettings();
    d.mLeftWheel = -1; d.mRightWheel = 1; d.mDifferentialRatio = 4.8; // chain to the rear wheel
    ctrl.mDifferentials.push_back(d);
    P.destroy(d);
    // Steering is limited at speed so the turn never needs more lean than this. The leaning itself
    // is the rider's balance (see balance()): Jolt's lean controller is switched off.
    ctrl.mMaxLeanAngle = MAX_LEAN;
    vcs.mController = ctrl;
    vcs.mAntiRollBars.clear();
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

    // Soft limiter and a dead engine (a two-wheeler only paddles backwards at walking pace).
    const absSpeed = Math.abs(this.speed);
    const limit = forward < 0 ? (this.twoWheeler ? 2.5 : 12) : this.spec.maxSpeed;
    if (absSpeed > limit) forward = 0;
    else forward *= clamp((limit - absSpeed) / 4, 0, 1);
    if (dead || this.fallen) forward = 0;
    if (Math.abs(forward) < 0.01 && brake < 0.01) {
      // Parked vehicles have their brake on (light, so a hard shove still rolls them). A driver
      // at a standstill holds the brake too: a scooter nudging the bumper can't roll the car away.
      if (!this.occupied) brake = 0.15;
      else if (absSpeed < 0.4 && this.handbrake < 0.01) brake = 0.25;
    }

    // Speed-sensitive steering with smoothing: quick to turn in, quicker to self-centre.
    const steerLimit = lerp(1, 0.32, clamp(absSpeed / 40, 0, 1));
    const target = clamp(this.steer, -1, 1) * steerLimit;
    const rate = Math.abs(target) > Math.abs(this.steerSmoothed) ? 3.2 : 5.5;
    this.steerSmoothed += clamp(target - this.steerSmoothed, -rate * dt, rate * dt);

    this.controller.SetDriverInput(forward, this.steerSmoothed, brake, this.handbrake);
    // Driver input wakes the body. The parking brake alone doesn't, so a parked vehicle can sleep
    // (a hit wakes it, and the brake is still set when it does).
    if (Math.abs(forward) > 0.01 || Math.abs(this.steerSmoothed) > 0.01 || this.brake > 0.05 || this.handbrake > 0) bi.ActivateBody(this.bodyId);
    if (this.twoWheeler && !this.fallen) this.balance(dt);

    // Aero drag, and downforce on four wheels (it would pin a two-wheeler's light front down).
    const v = this.velocity;
    const sp = v.length();
    if (sp > 1) {
      const drag = (this.twoWheeler ? 0.3 : 0.38) * sp;
      const df = this.twoWheeler ? 0 : sp * sp * 1.6;
      const f = this.physics.tmpVec2;
      const upAxis = this.body.GetRotation().RotateAxisY();
      f.Set(-v.x * drag - upAxis.GetX() * df, -v.y * drag - upAxis.GetY() * df, -v.z * drag - upAxis.GetZ() * df);
      bi.AddForce(this.bodyId, f, P.EActivation_Activate);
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
    const dv = _dv.copy(this.velocity).sub(this.prevVelocity);
    dv.y += 9.81 * dt;
    this.impact = dt > 0 ? dv.length() : 0;
    this.velocityBefore.copy(this.prevVelocity);
    this.prevVelocity.copy(this.velocity);
    if (this.impact > 6) this.health = Math.max(0, this.health - (this.impact - 6) * 3.5);
    // A hard knock puts a two-wheeler down. Running into something (a car's side, a wall, a pole;
    // the front tyre meets it first, through the suspension, so no body contact reports it), the
    // front stops dead and the rest carries on over it.
    if (this.twoWheeler && !this.fallen && this.impact >= RIDER_THROW_DV) {
      const lost = -(dv.x * this.forward.x + dv.z * this.forward.z);
      if (lost > 0.6 * this.impact) this.pitchOver(lost);
      this.startTumble(1.5);
    }
    if (this.tumbleTime > 0) this.tumbleTime -= dt;
    // A tumbling car that comes to rest on its wheels gets its usual limits back. (Upside down,
    // or a two-wheeler on its side, it stays down until someone rights it: see reset.)
    else if (this.fallen && !this.twoWheeler && this.upY > 0.6 && this.velocity.lengthSq() < 4) this.recover();

    // Wheels.
    for (let i = 0; i < this.wheelCount; i++) {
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

    const sw = this.visual.steeringWheel;
    // About 1.4 turns lock to lock; turning right is clockwise from the driver's seat.
    if (sw) sw.obj.quaternion.setFromAxisAngle(sw.axis, -this.steerSmoothed * 2.4);
    for (const e of this.visual.extraWheels ?? []) e.rotation.x = this.wheelSpin * ((e.userData.k as number | undefined) ?? 1);
    // Riders show whoever is aboard (the player's own rider too, except from the rider's eyes).
    if (this.visual.people) this.visual.people.visible = this.occupied && (!this.isPlayerCar || (this.twoWheeler && !this.hideRider));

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
   * car up faster than a hard bump, so cap the upward speed and the tumbling rate, except during
   * a crash tumble, when the crash code has thrown it on purpose.
   */
  private sanitizeVelocity() {
    const crashing = this.tumbleTime > 0;
    const MAX_UP = crashing ? 16 : 6, MAX_TUMBLE = crashing ? 16 : this.fallen ? 8 : 3.5;
    const lv = this.body.GetLinearVelocity();
    const vx = lv.GetX(), vy = lv.GetY(), vz = lv.GetZ();
    const av = this.body.GetAngularVelocity();
    const ax = av.GetX(), ay = av.GetY(), az = av.GetZ();
    // Roll/pitch part of the spin (yaw, a spin about the world up axis, is fine).
    const tumble = Math.hypot(ax, az);
    if (vy <= MAX_UP && tumble <= MAX_TUMBLE) return;
    const k = tumble > MAX_TUMBLE ? MAX_TUMBLE / tumble : 1;
    const bi = this.physics.bi;
    // (physics.vec reuses one scratch vector, so set the two separately.)
    bi.SetLinearVelocity(this.bodyId, this.physics.vec(vx, Math.min(vy, MAX_UP), vz));
    bi.SetAngularVelocity(this.bodyId, this.physics.vec(ax * k, ay, az * k));
    this.velocity.y = Math.min(vy, MAX_UP);
  }

  private syncFromPhysics() {
    const p = this.body.GetPosition();
    this.position.set(p.GetX(), p.GetY(), p.GetZ());
    const q = this.body.GetRotation();
    this.quaternion.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());
    const v = this.body.GetLinearVelocity();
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
    const root = this.visual.root;
    root.position.lerpVectors(this.prevPosition, this.position, alpha);
    root.quaternion.slerpQuaternions(this.prevQuaternion, this.quaternion, alpha);
    const pad = this.pad;
    if (pad) {
      // Flat on the road under the machine, turned with it; gone once it is well off the ground.
      const g = terrainHeight(root.position.x, root.position.z);
      pad.visible = root.position.y - g < 2.2;
      pad.position.set(root.position.x, g + 0.03, root.position.z);
      pad.rotation.set(0, this.heading, 0);
    }
  }

  /** Where the car is drawn this frame (interpolated). */
  get renderPosition(): THREE.Vector3 {
    return this.visual.root.position;
  }

  get heading() {
    return Math.atan2(this.forward.x, this.forward.z);
  }

  get rpm() {
    return this.removed ? 0 : this.controller.GetEngine().GetCurrentRPM();
  }
  get gear() {
    return this.removed ? 0 : this.controller.GetTransmission().GetCurrentGear();
  }

  /** World-space height of the body's up axis: 1 upright, 0 on its side, -1 upside down. */
  get upY() {
    const q = this.quaternion;
    return 1 - 2 * (q.x * q.x + q.z * q.z);
  }

  get upsideDown() {
    return this.upY < 0.3;
  }

  /** Down after a crash (or still tumbling from one). */
  get tumbling() {
    return this.fallen;
  }

  /**
   * The rider's balance on a two-wheeler: lean into the turn the bike is making, as far as that
   * turn needs (up to MAX_LEAN), and sit straight up when stopped. A parked one stands on its
   * stand; one rolling along with nobody on it falls over, and stays down until picked up.
   *
   * Jolt's own lean controller applies its damping inside the solver's velocity iterations: a
   * fixed-point loop that diverges once damping · dt exceeds the roll inertia (a scooter shook
   * itself over standing still), and it lets go whenever a wheel is light. This runs once a step.
   */
  private balance(dt: number) {
    if (!this.body.IsActive()) return; // asleep on its stand
    const riderless = !this.occupied || this.health <= 0;
    if (riderless && Math.abs(this.speed) > 1.5) return;
    const q = this.body.GetRotation();
    const qx = q.GetX(), qy = q.GetY(), qz = q.GetZ(), qw = q.GetW();
    // The body's forward (+Z) and up (+Y) in the world.
    const fx = 2 * (qx * qz + qw * qy), fy = 2 * (qy * qz - qw * qx), fz = 1 - 2 * (qx * qx + qy * qy);
    const ux = 2 * (qx * qy - qw * qz), uy = 1 - 2 * (qx * qx + qz * qz), uz = 2 * (qy * qz + qw * qx);
    const w = this.body.GetAngularVelocity();
    const wx = w.GetX(), wy = w.GetY(), wz = w.GetZ();
    const v = this.body.GetLinearVelocity();
    const vx = v.GetX(), vz = v.GetZ();
    // The turn's centripetal acceleration (yaw rate × velocity), capped at what the lean limit allows.
    let ax = wy * vz, az = -wy * vx;
    const a = Math.hypot(ax, az), aMax = G * Math.tan(MAX_LEAN);
    if (a > aMax) { ax *= aMax / a; az *= aMax / a; }
    // 'Up' should point against gravity plus the turn's outward pull: that is, along (a, g).
    // Compare the two as seen along the bike (lean is about its long axis).
    const fu = fx * ux + fy * uy + fz * uz, fd = fx * ax + fy * G + fz * az;
    const pux = ux - fx * fu, puy = uy - fy * fu, puz = uz - fz * fu;
    const pdx = ax - fx * fd, pdy = G - fy * fd, pdz = az - fz * fd;
    const cx = puy * pdz - puz * pdy, cy = puz * pdx - pux * pdz, cz = pux * pdy - puy * pdx;
    const err = Math.atan2(cx * fx + cy * fy + cz * fz, pux * pdx + puy * pdy + puz * pdz);
    if (riderless && Math.abs(err) > 0.6) { this.startTumble(1.5); return; } // knocked off its stand
    const rollRate = wx * fx + wy * fy + wz * fz;
    if (Math.abs(err) < 0.003 && Math.abs(rollRate) < 0.01) return; // balanced: nothing to do (and it can sleep)
    // Little to push against with both wheels in the air.
    let grip = 0;
    for (let i = 0; i < this.wheelCount; i++) if (this.constraint.GetWheel(i).HasContact()) grip++;
    const k = grip ? 1 : 0.25;
    const impulse = k * (BALANCE_K * err - BALANCE_C * rollRate) * this.rollInertia * dt;
    this.physics.bi.AddAngularImpulse(this.bodyId, this.physics.vec(fx * impulse, fy * impulse, fz * impulse));
  }

  /**
   * A hard crash: for `seconds` the vehicle tumbles freely (no upright limit, and nobody keeps a
   * two-wheeler balanced), and it stays free to lie however it lands until it is reset.
   */
  startTumble(seconds: number) {
    this.tumbleTime = Math.max(this.tumbleTime, seconds);
    if (this.fallen || this.removed) return;
    this.fallen = true;
    this.constraint.SetMaxPitchRollAngle(Math.PI);
  }

  private recover() {
    this.fallen = false;
    this.tumbleTime = 0;
    this.constraint.SetMaxPitchRollAngle(this.maxPitchRoll);
  }

  /** Put the car back on its wheels at its current spot (or a given one). */
  reset(pos?: THREE.Vector3, heading?: number) {
    const ph = this.physics;
    const p = pos ?? _v.copy(this.position).setY(this.position.y + (this.twoWheeler ? 0.8 : 1.5));
    const h = heading ?? this.heading;
    ph.tmpVec2.Set(0, 0, 0);
    ph.bi.SetPositionRotationAndVelocity(this.bodyId, ph.rvec(p.x, p.y, p.z), ph.quatY(h), ph.vec(0, 0, 0), ph.tmpVec2);
    ph.bi.ActivateBody(this.bodyId);
    this.recover();
    this.prevVelocity.set(0, 0, 0);
    this.velocityBefore.set(0, 0, 0);
    this.syncFromPhysics();
    this.prevPosition.copy(this.position);
    this.prevQuaternion.copy(this.quaternion);
    this.interpolate(1);
  }

  /** Teleport keeping physics consistent. */
  teleport(pos: THREE.Vector3, heading: number) {
    this.reset(pos, heading);
  }

  /**
   * Start out already moving at `v` (a street-traffic vehicle swapped for this one mid-stride):
   * the wheels roll at road speed and no impact is felt for it.
   */
  setMotion(v: THREE.Vector3) {
    this.physics.bi.SetLinearVelocity(this.bodyId, this.physics.vec(v.x, v.y, v.z));
    this.velocity.copy(v);
    this.prevVelocity.copy(v);
    this.velocityBefore.copy(v);
    this.speed = v.dot(this.forward);
    const r = this.spec.shape.wheelRadius;
    for (let i = 0; i < this.wheelCount; i++) this.constraint.GetWheel(i).SetAngularVelocity(this.speed / r);
  }

  addImpulse(impulse: THREE.Vector3) {
    this.physics.bi.AddImpulse(this.bodyId, this.physics.vec(impulse.x, impulse.y, impulse.z));
  }

  /**
   * The nose stops dead against something and the rest carries on over it: a turn over the front
   * about the front tyre's footprint (so the back rises and the body is carried on as it turns),
   * never quite straight, so it comes down on one side. A bike goes right over; a car noses down.
   * `lost` is the speed lost (m/s), (dx, dz) the way it was going (default: the way it faces).
   */
  pitchOver(lost: number, dx = this.forward.x, dz = this.forward.z) {
    let k = Math.hypot(dx, dz);
    if (k < 0.5) { dx = this.forward.x; dz = this.forward.z; k = Math.hypot(dx, dz) || 1; }
    dx /= k; dz /= k;
    const lift = clamp(1 - (this.spec.mass - 160) / 1400, 0.2, 1);
    const w = Math.min(7, 0.5 * lost) * lift;
    const r = (Math.random() < 0.5 ? -1 : 1) * (0.25 + 0.2 * Math.random()) * w;
    this.addSpin(_w.set(dz * w + dx * r, 0, -dx * w + dz * r));
    // Turning about the front footprint, the centre of mass (behind and above it) rises and goes on.
    const m = this.spec.mass;
    this.addImpulse(_w.set(dx * 0.5 * w * m, 0.6 * w * m, dz * 0.5 * w * m));
  }

  /**
   * Change the spin by `dw` (rad/s about world axes) with the angular impulse that takes for this
   * body: its own inertia (a long bike pitches more slowly than it rolls) shapes the tumble.
   */
  addSpin(dw: THREE.Vector3) {
    const mp = this.body.GetMotionProperties();
    const d = mp.GetInverseInertiaDiagonal();
    const ix = d.GetX(), iy = d.GetY(), iz = d.GetZ();
    const r = mp.GetInertiaRotation();
    _q.set(r.GetX(), r.GetY(), r.GetZ(), r.GetW());
    const b = this.body.GetRotation();
    // Inertia frame to world, and back.
    _q2.set(b.GetX(), b.GetY(), b.GetZ(), b.GetW()).multiply(_q);
    _q.copy(_q2).invert();
    const L = _v.copy(dw).applyQuaternion(_q);
    L.set(ix > 0 ? L.x / ix : 0, iy > 0 ? L.y / iy : 0, iz > 0 ? L.z / iz : 0).applyQuaternion(_q2);
    this.physics.bi.AddAngularImpulse(this.bodyId, this.physics.vec(L.x, L.y, L.z));
  }

  dispose() {
    if (this.removed) return;
    this.removed = true;
    const P = this.physics.J;
    this.physics.untagVehicle(this.body);
    // The step listener goes before its constraint, or the next step calls into freed memory.
    this.physics.system.RemoveStepListener(this.stepListener);
    P.destroy(this.stepListener);
    // The physics system holds the only reference to the constraint: removing it frees it, with
    // the wheels, controller and collision tester it owns.
    this.physics.system.RemoveConstraint(this.constraint);
    this.physics.bi.RemoveBody(this.bodyId);
    this.physics.bi.DestroyBody(this.bodyId);
    P.destroy(this.wheelRight);
    P.destroy(this.wheelUp);
    this.scene.remove(this.visual.root);
    if (this.pad) this.scene.remove(this.pad);
  }
}
