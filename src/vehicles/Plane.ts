import * as THREE from 'three';
import { clamp, lerp } from '../core/math';
import { LAYER_MOVING, type JoltModule, type Physics } from '../physics/Physics';
import { terrainHeight, WORLD_LIMIT } from '../world/CityLayout';
import type { CarShape } from './CarModel';
import { buildPlaneModel, GEAR, type PlaneLivery, type PlaneVisual } from './PlaneModel';
import type { Vehicle } from './Vehicle';

type J = JoltModule;

export interface PlaneSpec {
  kind: 'plane';
  name: string;
  shape: CarShape;
  mass: number;
  livery: PlaneLivery;
}

/** Footprint for enter/exit and for traffic and pedestrians to steer round (fuselage only). */
const SHAPE: CarShape = { halfWidth: 0.8, halfHeight: 0.7, halfLength: 3.9, wheelRadius: 0.25, wheelWidth: 0.14, cabin: 'van' };

export function planeSpec(livery: PlaneLivery): PlaneSpec {
  return { kind: 'plane', name: `Pankh P4 trainer (${livery.reg})`, shape: SHAPE, mass: 1000, livery };
}

// Airframe and aerodynamics (a light four-seat trainer).
const MASS = 1000;
const INERTIA = new THREE.Vector3(1800, 2700, 1300); // pitch (x), yaw (y), roll (z) axes, kg m^2
const WING_AREA = 16.2;
const RHO = 1.225;
const CL0 = 0.3;
const CL_ALPHA = 4.9;
const ALPHA_STALL = 0.26;
const ALPHA_NEG = -0.21;
const CD0 = 0.029;
const K_INDUCED = 0.052;
const STATIC_THRUST = 3200;
const THRUST_POWER = 100000; // shaft power x propeller efficiency, W
/** Dynamic pressure at which the controls have full authority (about 28 m/s). */
const Q_REF = 0.5 * RHO * 28 * 28;
/** Height above ground where the engine runs out of breath (a soft ceiling). */
const CEILING = 900;
const G = 9.81;
/** Nose-wheel steering lock (radians) and the distance from the nose wheel to the mains. */
const NOSE_STEER = 0.6;
const WHEELBASE = GEAR.nose.z - GEAR.main.z;
/** Steepest bank the stick asks for outside aerobatic mode, radians (about 66 degrees). */
const MAX_BANK = 1.15;
/** Turn back from the edge of the map before reaching the boundary wall (the map size comes with the map data). */
const wall = () => WORLD_LIMIT - 30;

/** Lift coefficient with a stall break and flat-plate lift at high angles. */
export function liftCoefficient(a: number) {
  if (a > ALPHA_STALL) {
    const post = CL0 + CL_ALPHA * ALPHA_STALL - (a - ALPHA_STALL) * 3.2;
    return Math.max(post, 1.05 * Math.sin(2 * a));
  }
  if (a < ALPHA_NEG) {
    const post = CL0 + CL_ALPHA * ALPHA_NEG + (ALPHA_NEG - a) * 3.2;
    return Math.min(post, 1.05 * Math.sin(2 * a));
  }
  return CL0 + CL_ALPHA * a;
}

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const _wb = new THREE.Vector3();
const _vb = new THREE.Vector3();
const _f = new THREE.Vector3();
const _t = new THREE.Vector3();
const _up = new THREE.Vector3();
const _left = new THREE.Vector3();

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * A flyable light aircraft. Jolt simulates the airframe as one rigid body on a tricycle
 * undercarriage (a VehicleConstraint: nose-wheel steering, wheel brakes, sprung legs) and this
 * class adds the air: thrust that fades with airspeed, lift with a real stall, induced and
 * form drag, sideslip force, and control moments that grow with dynamic pressure.
 *
 * Handling is "assisted realistic": the stick commands a roll / pitch rate (so a keyboard is
 * enough), hands-off the aircraft trims for level 1 g flight, rolls wings-level, coordinates its
 * turns and weathervanes into the airflow. Fly too slowly and the nose drops; keep pulling past
 * the stall and a wing drops. Near the edge of the map it banks round towards the city by itself.
 */
export class Plane implements Vehicle {
  readonly kind = 'plane' as const;
  readonly spec: PlaneSpec;
  readonly visual: PlaneVisual;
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
  readonly angularVelocity = new THREE.Vector3();
  readonly forward = new THREE.Vector3(0, 0, 1);
  private prevVelocity = new THREE.Vector3();
  private prevPosition = new THREE.Vector3();
  private prevQuaternion = new THREE.Quaternion();

  speed = 0;
  health = 100;
  occupied = false;
  isPlayerCar = false;
  tag = '';
  removed = false;
  /** Throttle lever 0..1 (the player moves it up and down; it stays where it is put). */
  throttle = 0;
  /** Wheel brakes 0..1, and nose-wheel steering -1..1 (+ right) for taxiing. */
  brake = 0;
  steer = 0;
  handbrake = 0;
  sirenOn = false;
  headlightsOn = false;
  impact = 0;
  /** Stick and rudder, -1..1: pitch + is nose up, roll + is right wing down, yaw + is nose right. */
  pitchIn = 0;
  rollIn = 0;
  yawIn = 0;
  /** Aerobatic mode: the roll stick rolls continuously instead of setting a bank angle. */
  acro = false;
  private pitchS = 0;
  private rollS = 0;
  private yawS = 0;

  // Flight state, refreshed every physics step.
  airspeed = 0;
  /** Angle of attack and sideslip, radians. */
  alpha = 0;
  beta = 0;
  /** Bank (+ right) and pitch (+ nose up) attitude, radians. */
  bank = 0;
  pitch = 0;
  /** Height of the wheels above the terrain, metres. */
  altitude = 0;
  /** Vertical speed, m/s. */
  climb = 0;
  wheelsDown = 0;
  stalled = false;
  /** Terrain or a building lies ahead within a few seconds at this sink rate. */
  pullUp = false;
  /** Turning back from the edge of the map / pushed down at the ceiling. */
  boundary = false;
  ceiling = false;
  engineRpm = 0;
  private engineOn = false;
  private propAngle = 0;
  private lookAheadTimer = 0;
  private beaconT = Math.random() * 2;
  private stallJitter = 0;
  private turningBack = false;
  private sinkRate = 0;
  /** Sink rate of the last hard landing (m/s); the game reads and clears it for effects. */
  hardLanding = 0;

  constructor(private physics: Physics, private scene: THREE.Scene, spec: PlaneSpec, pos: THREE.Vector3, heading: number, pad?: THREE.Mesh) {
    this.spec = spec;
    const P = physics.J;
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);

    // Airframe collision: cabin, tail cone, wing, tailplane and fin as one compound.
    const comp = new P.StaticCompoundShapeSettings();
    const ident = P.Quat.prototype.sIdentity();
    const box = (cx: number, cy: number, cz: number, hx: number, hy: number, hz: number) =>
      comp.AddShapeShape(new P.Vec3(cx, cy, cz), ident, new P.BoxShape(new P.Vec3(hx, hy, hz), Math.min(0.05, hx * 0.5, hy * 0.5, hz * 0.5)), 0);
    box(0, 0.12, 0.6, 0.55, 0.62, 2.35);
    box(0, 0.28, -3.15, 0.3, 0.3, 1.6);
    box(0, 0.98, -0.37, 5.4, 0.08, 0.7);
    box(0, 0.27, -4.45, 1.65, 0.05, 0.4);
    box(0, 1.02, -4.3, 0.05, 0.66, 0.55);
    const raw = comp.Create().Get();
    const com = raw.GetCenterOfMass();
    // Put the centre of mass at the model origin (the wing's quarter chord).
    const shapeSettings = new P.OffsetCenterOfMassShapeSettings(new P.Vec3(-com.GetX(), -com.GetY(), -com.GetZ()), comp);
    const shape = shapeSettings.Create().Get();
    const bcs = new P.BodyCreationSettings(shape, new P.RVec3(pos.x, pos.y, pos.z), new P.Quat(q.x, q.y, q.z, q.w), P.EMotionType_Dynamic, LAYER_MOVING);
    bcs.mOverrideMassProperties = P.EOverrideMassProperties_MassAndInertiaProvided;
    bcs.mMassPropertiesOverride.mMass = MASS;
    bcs.mMassPropertiesOverride.mInertia = P.Mat44.prototype.sScaleVec3(new P.Vec3(INERTIA.x, INERTIA.y, INERTIA.z));
    bcs.mFriction = 0.45;
    bcs.mRestitution = 0.05;
    // The air does the damping (drag and the control loops); Jolt's default would act as a brake.
    bcs.mLinearDamping = 0;
    bcs.mAngularDamping = 0.08;
    bcs.mMotionQuality = P.EMotionQuality_LinearCast;
    this.body = physics.bi.CreateBody(bcs);
    this.bodyId = this.body.GetID();
    physics.bi.AddBody(this.bodyId, P.EActivation_Activate);
    P.destroy(bcs);

    // Tricycle gear: steerable nose wheel, braked mains. No drive: the propeller pulls.
    const vcs = new P.VehicleConstraintSettings();
    vcs.mMaxPitchRollAngle = Math.PI; // no tipping limit: loops and rolls are allowed
    vcs.mWheels.clear();
    const wheels: [number, number, number, number, boolean][] = [
      [GEAR.nose.x, GEAR.nose.y, GEAR.nose.z, GEAR.nose.radius, true],
      [GEAR.main.x, GEAR.main.y, GEAR.main.z, GEAR.main.radius, false],
      [-GEAR.main.x, GEAR.main.y, GEAR.main.z, GEAR.main.radius, false],
    ];
    for (const [x, y, z, r, nose] of wheels) {
      const w = new P.WheelSettingsWV();
      w.mPosition = new P.Vec3(x, y, z);
      w.mRadius = r;
      w.mWidth = nose ? 0.12 : 0.14;
      w.mSuspensionMinLength = 0.04;
      w.mSuspensionMaxLength = nose ? GEAR.nose.travel : GEAR.main.travel;
      w.mSuspensionSpring.mFrequency = nose ? 2.4 : 2.0;
      w.mSuspensionSpring.mDamping = 0.7;
      w.mMaxSteerAngle = nose ? NOSE_STEER : 0;
      w.mMaxBrakeTorque = nose ? 0 : 1600;
      w.mMaxHandBrakeTorque = nose ? 0 : 2600;
      vcs.mWheels.push_back(w);
    }
    const ctrl = new P.WheeledVehicleControllerSettings();
    ctrl.mDifferentials.clear();
    vcs.mController = ctrl;
    vcs.mAntiRollBars.clear();
    this.constraint = new P.VehicleConstraint(this.body, vcs);
    this.constraint.SetVehicleCollisionTester(new P.VehicleCollisionTesterCastCylinder(LAYER_MOVING, 0.05));
    physics.system.AddConstraint(this.constraint);
    this.stepListener = new P.VehicleConstraintStepListener(this.constraint);
    physics.system.AddStepListener(this.stepListener);
    this.controller = P.castObject(this.constraint.GetController(), P.WheeledVehicleController);
    this.wheelRight = new P.Vec3(0, 1, 0);
    this.wheelUp = new P.Vec3(1, 0, 0);

    this.visual = buildPlaneModel(spec.livery, pad);
    scene.add(this.visual.root);
    this.syncFromPhysics();
    this.prevPosition.copy(this.position);
    this.prevQuaternion.copy(this.quaternion);
    this.prevVelocity.copy(this.velocity);
    this.interpolate(1);
  }

  get isPolice() {
    return false;
  }
  get heading() {
    return Math.atan2(this.forward.x, this.forward.z);
  }
  /** Engine speed in rpm (the HUD and the engine note). */
  get rpm() {
    return this.engineRpm;
  }
  get gear() {
    return 0;
  }
  get upsideDown() {
    return _up.set(0, 1, 0).applyQuaternion(this.quaternion).y < 0.3;
  }
  get onGround() {
    return this.wheelsDown > 0;
  }
  get renderPosition(): THREE.Vector3 {
    return this.visual.root.position;
  }
  get dead() {
    return this.health <= 0;
  }

  /** Start or stop the engine (it starts when someone climbs in). */
  setEngine(on: boolean) {
    this.engineOn = on && !this.dead;
  }
  get engineRunning() {
    return this.engineOn;
  }

  prePhysics(dt: number) {
    if (this.removed) return;
    const P = this.physics.J;
    const bi = this.physics.bi;
    const dead = this.dead;
    if (dead) this.engineOn = false;

    // Smooth the stick (keys are all-or-nothing): quick to deflect, quicker to centre.
    const ease = (cur: number, target: number) => {
      const rate = Math.abs(target) > Math.abs(cur) ? 3.2 : 5;
      return cur + clamp(target - cur, -rate * dt, rate * dt);
    };
    const live = this.occupied && !dead;
    this.pitchS = ease(this.pitchS, live ? clamp(this.pitchIn, -1, 1) : 0);
    this.rollS = ease(this.rollS, live ? clamp(this.rollIn, -1, 1) : 0);
    this.yawS = ease(this.yawS, live ? clamp(this.yawIn, -1, 1) : 0);

    // Engine: rpm follows the throttle; a windmilling propeller still turns in a dive.
    const rpmTarget = this.engineOn ? 700 + this.throttle * 1950 + this.airspeed * 6 : this.airspeed * 18;
    this.engineRpm += (rpmTarget - this.engineRpm) * (1 - Math.exp(-dt * (this.engineOn ? 1.6 : 0.8)));

    const q = this.quaternion;
    const v = this.velocity;
    const V = v.length();
    _qi.copy(q).invert();
    _vb.copy(v).applyQuaternion(_qi);
    _wb.copy(this.angularVelocity).applyQuaternion(_qi);
    const fwd = this.forward;
    _left.set(1, 0, 0).applyQuaternion(q);
    _up.set(0, 1, 0).applyQuaternion(q);

    const airborne = this.wheelsDown === 0;
    // Parked and still: no forces at all, so Jolt can let the body sleep.
    if (!this.engineOn && !this.occupied && V < 0.4 && this.wheelsDown >= 3) {
      this.controller.SetDriverInput(0, 0, 0, 1);
      return;
    }
    const h = Math.max(0, this.position.y);
    const sigma = Math.exp(-h / 9000);
    const qbar = 0.5 * RHO * sigma * V * V;
    const alpha = V > 2 && _vb.z > 0.5 ? Math.atan2(-_vb.y, _vb.z) : 0;
    const beta = V > 2 ? Math.asin(clamp(_vb.x / V, -1, 1)) : 0;
    this.alpha = alpha;
    this.beta = beta;
    this.stalled = airborne && V > 5 && alpha > ALPHA_STALL;

    // --- Forces ----------------------------------------------------------------------------
    _f.set(0, 0, 0);
    let liftY = _up.y;
    if (V > 0.5) {
      const vhat = _v.copy(v).divideScalar(V);
      const cl = liftCoefficient(alpha);
      const clLin = Math.min(Math.abs(CL0 + CL_ALPHA * alpha), 1.6);
      const deep = THREE.MathUtils.smoothstep(Math.abs(alpha), 0.22, 0.6);
      const cd = CD0 + K_INDUCED * clLin * clLin + 1.15 * Math.sin(alpha) ** 2 * deep + 0.004 + (dead ? 0.03 : 0);
      // Lift: perpendicular to the airflow, in the plane of symmetry.
      const liftDir = _v2.crossVectors(vhat, _left);
      const ll = liftDir.length();
      if (ll > 1e-3) {
        _f.addScaledVector(liftDir, (qbar * WING_AREA * cl) / ll);
        liftY = liftDir.y / ll;
      }
      _f.addScaledVector(vhat, -qbar * WING_AREA * cd);
      // Sideslip pushes the fuselage and fin back into line.
      _f.addScaledVector(_left, -qbar * WING_AREA * 0.42 * Math.sin(beta));
    }
    // Propeller thrust: static thrust at low speed, constant power above; fades near the ceiling.
    const agl = this.altitude;
    this.ceiling = agl > CEILING - 80;
    const ceilingK = clamp((CEILING + 150 - agl) / 230, 0, 1);
    if (this.engineOn) {
      const thrust = this.throttle * Math.min(STATIC_THRUST, THRUST_POWER / Math.max(V, 5)) * sigma * ceilingK;
      _f.addScaledVector(fwd, thrust);
    }
    bi.AddForce(this.bodyId, this.physics.vec(_f.x, _f.y, _f.z), P.EActivation_Activate);

    // --- Moments: the stick commands rates; stability and assists fill in ------------------------
    // Attitude.
    this.bank = Math.atan2(_left.y, _up.y);
    this.pitch = Math.asin(clamp(fwd.y, -1, 1));
    const aR = clamp(V / 26, 0, 1);
    const aS = clamp((V - 6) / 14, 0, 1);
    let pitchCmd = this.pitchS, rollCmd = this.rollS;
    const yawCmd = this.yawS;
    let pitchUp: number, yawRight: number, rollRight: number;
    this.boundary = false;
    if (airborne) {
      // The stick asks for a load factor; the elevator finds the angle of attack that gives it.
      // Centred, that is level flight (also round a banked turn) with the flight path easing
      // back towards level, so a climb or a dive flattens out in a few seconds hands off.
      const gamma = V > 1 ? Math.asin(clamp(v.y / V, -1, 1)) : 0;
      const cb = Math.cos(this.bank);
      const absBank = Math.abs(this.bank);
      // Edge of the map: bank round towards the middle before the boundary wall.
      const boundary = this.boundaryTurn(V);
      if (boundary) {
        this.boundary = true;
        rollCmd = lerp(rollCmd, 0, boundary.urgency);
        pitchCmd = Math.max(pitchCmd, 0.2 * boundary.urgency);
      }
      if (this.ceiling && agl > CEILING) pitchCmd = Math.min(pitchCmd, -0.25);
      const held = Math.abs(pitchCmd);
      const restore = 0.26 * clamp(1 - absBank / 1.3, 0, 1) * (1 - held) * (1 - held);
      const nPath = Math.cos(gamma) - restore * gamma * V / G;
      const turnW = THREE.MathUtils.smoothstep(absBank, 1.2, 1.55);
      const nNeutral = lerp(nPath / Math.max(cb, 0.36), liftY, turnW);
      const wingN = qbar * WING_AREA / (MASS * G); // load factor per unit of lift coefficient
      const nStall = (CL0 + CL_ALPHA * ALPHA_STALL) * wingN;
      const nCmd = pitchCmd >= 0
        ? lerp(nNeutral, Math.max(nNeutral, Math.min(4.2, nStall)), pitchCmd)
        : lerp(nNeutral, Math.max(-1.5, -0.6 * nStall), -pitchCmd);
      // Full back stick flies right at the edge of the stall (the buffet); hands off keeps a margin.
      const alphaMax = held > 0.05 ? ALPHA_STALL - 0.012 : ALPHA_STALL - 0.06;
      const alphaWant = wingN > 0.01 ? clamp((nCmd / wingN - CL0) / CL_ALPHA, ALPHA_NEG - 0.02, alphaMax) : alphaMax;
      // The flight path bends at (n - its share of gravity) g / V: the nose leads it round.
      const pathRate = V > 8 ? clamp(((CL0 + CL_ALPHA * alphaWant) * wingN - liftY) * G / V, -1.2, 1.4) : 0;
      // Coordinated turn: the nose follows the turn the bank makes.
      const ffYaw = absBank < 1.4 && V > 10 ? clamp((G * Math.sin(this.bank)) / V, -0.6, 0.6) : 0;
      pitchUp = pathRate * aS + 5 * (alphaWant - alpha) * aS;
      yawRight = yawCmd * 0.5 * aR + ffYaw - 3.2 * beta * aS;
      // The stick sets a bank angle (hold it to keep turning, let go and the wings come level);
      // in aerobatic mode, pointing straight up or down, or pulling through a loop, it rolls at a rate.
      if (this.acro || Math.abs(fwd.y) > 0.9 || (held > 0.6 && Math.abs(this.bank) > 1.6)) {
        rollRight = rollCmd * 1.9 * aR;
      } else {
        const want = rollCmd * MAX_BANK;
        rollRight = clamp(wrapAngle(want - this.bank) * 2.6, -1.8, 1.8) * Math.max(aR, 0.4);
      }
      if (boundary) {
        const want = -clamp(boundary.headingError * 1.6, -1.05, 1.05); // bank into the turn
        rollRight = lerp(rollRight, clamp((want - this.bank) * 2.2, -1.6, 1.6), boundary.urgency);
      }
      // Stall: buffet and a wing that drops.
      if (this.stalled) {
        this.stallJitter += (Math.random() - 0.5) * dt * 8;
        this.stallJitter = clamp(this.stallJitter, -1, 1);
        rollRight += this.stallJitter * (alpha - ALPHA_STALL) * 9;
      } else this.stallJitter *= 0.9;
    } else {
      // On the wheels: the elevator lifts the nose, the rudder and nose wheel steer, the gear holds the wings level.
      pitchUp = pitchCmd * 0.7 * aR;
      yawRight = yawCmd * 0.45 * aR;
      rollRight = -this.bank * 3 + rollCmd * 0.3 * aR;
    }
    // Body rates: +x pitches the nose down, +y yaws left, +z rolls right.
    const tx = -pitchUp, ty = -yawRight, tz = rollRight;
    const propwash = this.engineOn ? this.throttle * 0.35 * (1 - clamp(V / 30, 0, 1)) : 0;
    const eff = clamp(qbar / Q_REF, 0, 1.2);
    const effPY = eff + propwash;
    _t.set(
      INERTIA.x * 3.5 * (tx - _wb.x) * effPY,
      INERTIA.y * 2.5 * (ty - _wb.y) * effPY * (airborne ? 1 : 0.4),
      INERTIA.z * 4.5 * (tz - _wb.z) * (airborne ? eff : Math.max(eff, 0.3)),
    ).applyQuaternion(q);
    if (_t.lengthSq() > 0) bi.AddTorque(this.bodyId, this.physics.vec(_t.x, _t.y, _t.z), P.EActivation_Activate);

    // Wheels: nose-wheel steering narrows with speed so a turn never pulls more than about a
    // third of a g sideways (a tricycle on a narrow track tips onto a wing tip beyond that).
    const steerMax = Math.min(1, Math.atan((WHEELBASE * 0.34 * G) / Math.max(V * V, 1)) / NOSE_STEER);
    const steer = clamp(this.steer + this.yawS, -1, 1) * steerMax;
    const brake = dead ? 1 : clamp(this.brake, 0, 1);
    this.controller.SetDriverInput(0, steer, brake, clamp(this.handbrake, 0, 1));
    if (!this.occupied && this.brake < 0.01 && this.handbrake < 0.01 && V < 2) this.controller.SetDriverInput(0, 0, 0, 1);
    if (this.engineOn || V > 0.2 || this.occupied) bi.ActivateBody(this.bodyId);

    // Look ahead for terrain and buildings (ground proximity warning).
    this.lookAheadTimer -= dt;
    if (this.lookAheadTimer <= 0 && this.occupied) {
      this.lookAheadTimer = 0.25;
      this.pullUp = false;
      if (airborne && V > 15) {
        // Something within four and a half seconds along the flight path: a building or a hill
        // always counts; the ground only when coming down far steeper than an approach.
        const reach = V * 4.5;
        const hit = this.physics.raycast(_v.copy(this.position), _v2.copy(v).divideScalar(V), reach, true);
        if (hit && hit.distance < reach) {
          const obstacle = hit.point.y > terrainHeight(hit.point.x, hit.point.z) + 1.5;
          this.pullUp = obstacle || this.climb < -7 || this.climb < -0.2 * V;
        }
      }
    }
  }

  /** How hard to turn back from the edge of the map (null while there is room). */
  private boundaryTurn(V: number) {
    const p = this.position;
    const v = this.velocity;
    const r = (V * V) / (G * Math.tan(0.95)); // turn radius at ~55 degrees of bank
    let urgency = 0;
    for (const [pos, vel] of [[p.x, v.x], [p.z, v.z]] as const) {
      const out = Math.sign(pos) * vel; // speed towards the nearer wall
      if (out <= 0) continue;
      const room = wall() - Math.abs(pos);
      const need = r * (out / Math.max(V, 1)) + 70;
      if (room < need) urgency = Math.max(urgency, clamp(1 - room / need + 0.35, 0, 1));
    }
    const want = Math.atan2(-p.x, -p.z);
    const have = Math.atan2(v.x, v.z);
    const headingError = wrapAngle(want - have);
    // Once turning back, keep turning until pointed at the middle of the map.
    if (urgency > 0) this.turningBack = true;
    else if (this.turningBack && Math.abs(headingError) > 0.45 && Math.max(Math.abs(p.x), Math.abs(p.z)) > wall() - 900) urgency = 0.55;
    else this.turningBack = false;
    if (urgency <= 0) return null;
    return { urgency, headingError };
  }

  postPhysics(dt: number) {
    if (this.removed) return;
    this.prevPosition.copy(this.position);
    this.prevQuaternion.copy(this.quaternion);
    this.syncFromPhysics();
    // Impacts: velocity change that the air, gravity and the engine cannot explain.
    const dv = _v.copy(this.velocity).sub(this.prevVelocity);
    dv.y += G * dt;
    this.impact = dt > 0 ? dv.length() : 0;
    this.prevVelocity.copy(this.velocity);
    if (this.impact > 7 && this.health > 0) this.health = Math.max(0, this.health - (this.impact - 7) * 6);
    // Scraping along on the wings or upside down.
    if (this.upsideDown && this.altitude < 2.5 && Math.abs(this.speed) > 4 && this.health > 0) this.health = Math.max(0, this.health - Math.abs(this.speed) * dt * 3);

    let down = 0;
    for (let i = 0; i < 3; i++) if (this.constraint.GetWheel(i).HasContact()) down++;
    // A touchdown much harder than about 4.5 m/s down strains the undercarriage.
    if (this.wheelsDown === 0 && down > 0 && this.sinkRate > 4.5 && this.health > 0) {
      this.health = Math.max(0, this.health - (this.sinkRate - 4.5) * 10);
      this.hardLanding = this.sinkRate;
    }
    this.sinkRate = Math.max(0, -this.velocity.y);
    this.wheelsDown = down;
    this.climb = this.velocity.y;
    this.airspeed = this.velocity.length();
    this.altitude = this.position.y - 1.22 - terrainHeight(this.position.x, this.position.z);

    // Wheels: steer the pivot, spin the hub.
    for (let i = 0; i < 3; i++) {
      const t = this.constraint.GetWheelLocalTransform(i, this.wheelRight, this.wheelUp);
      const p = t.GetTranslation();
      const w = this.visual.wheels[i];
      w.position.set(p.GetX(), p.GetY(), p.GetZ());
      const wheel = this.constraint.GetWheel(i);
      w.rotation.set(0, i === 0 ? wheel.GetSteerAngle() : 0, 0);
      w.children[0].rotation.x = wheel.GetRotationAngle();
    }

    // Control surfaces follow the stick.
    const V = this.airspeed;
    this.visual.ailerons[0].rotation.x = -this.rollS * 0.32;
    this.visual.ailerons[1].rotation.x = this.rollS * 0.32;
    this.visual.elevator.rotation.x = this.pitchS * 0.38;
    this.visual.rudder.rotation.x = this.yawS * 0.42;
    // Flaps: a notch for take-off and landing at low speed.
    const flap = this.occupied && V < 34 && (this.throttle < 0.5 || !this.onGround) ? 0.26 : 0;
    for (const f of this.visual.flaps) f.rotation.x += (-flap - f.rotation.x) * Math.min(1, dt * 1.5);

    // Propeller: real blades when turning slowly, a blurred disc once it is a blur.
    this.propAngle += (this.engineRpm / 60) * Math.PI * 2 * dt;
    const blur = clamp((this.engineRpm - 350) / 650, 0, 1);
    this.propAngle %= Math.PI * 2;
    this.visual.prop.rotation.z = this.propAngle;
    this.visual.prop.visible = blur < 0.98;
    this.visual.disc.visible = blur > 0.02;
    this.visual.discMat.opacity = blur;
    this.visual.disc.rotation.z += dt * 0.7;

    // Lights: nav lights with the engine on, beacon pulse, double-flash strobes in the air.
    this.beaconT += dt;
    const L = this.visual.lights;
    const on = this.engineOn ? 1 : 0;
    const bright = this.headlightsOn ? 4 : 1.6;
    L.navRed.emissiveIntensity = on * bright;
    L.navGreen.emissiveIntensity = on * bright;
    L.tail.emissiveIntensity = on * bright * 0.8;
    L.beacon.emissiveIntensity = on * (this.beaconT % 1.1 < 0.12 ? 9 : 0.15);
    const st = this.beaconT % 1.3;
    L.strobe.emissiveIntensity = on && !this.onGround ? (st < 0.05 || (st > 0.13 && st < 0.18) ? 14 : 0) : 0;
    L.landing.emissiveIntensity = on && (this.headlightsOn || this.altitude < 150) ? (this.headlightsOn ? 6 : 2) : 0;
    if (this.visual.pad) this.visual.pad.visible = this.altitude < 1.5;
  }

  private syncFromPhysics() {
    const p = this.body.GetPosition();
    const q = this.body.GetRotation();
    const v = this.body.GetLinearVelocity();
    const w = this.body.GetAngularVelocity();
    this.position.set(p.GetX(), p.GetY(), p.GetZ());
    this.quaternion.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());
    this.velocity.set(v.GetX(), v.GetY(), v.GetZ());
    this.angularVelocity.set(w.GetX(), w.GetY(), w.GetZ());
    this.forward.set(0, 0, 1).applyQuaternion(this.quaternion);
    this.speed = this.velocity.dot(this.forward);
  }

  private farShown = false;
  /**
   * A plane standing on its stand, engine off, more than ~90 m from the camera draws as its baked
   * far version (two draws instead of ~38; the parts it hides are a few pixels at that range).
   */
  updateLod(eye: THREE.Vector3) {
    const far = !this.occupied && !this.engineOn && this.engineRpm < 1 && this.altitude < 1.5 && this.visual.root.position.distanceToSquared(eye) > 90 * 90;
    if (far === this.farShown) return;
    this.farShown = far;
    this.visual.far.visible = far;
    this.visual.near.visible = !far;
  }

  interpolate(alpha: number) {
    if (this.removed) return;
    this.visual.root.position.lerpVectors(this.prevPosition, this.position, alpha);
    this.visual.root.quaternion.slerpQuaternions(this.prevQuaternion, this.quaternion, alpha);
  }

  /** Back on its wheels, at rest (at its current spot, or a given one). */
  reset(pos?: THREE.Vector3, heading?: number) {
    const p = pos ?? this.position.clone().add(new THREE.Vector3(0, 1.5, 0));
    this.place(p, heading ?? this.heading, 0);
  }

  teleport(pos: THREE.Vector3, heading: number) {
    this.reset(pos, heading);
  }

  /** Put the aircraft at `pos`, level, flying (or rolling) at `speed` along `heading`. */
  place(pos: THREE.Vector3, heading: number, speed: number) {
    const P = this.physics.J;
    _q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    const vx = Math.sin(heading) * speed, vz = Math.cos(heading) * speed;
    this.physics.bi.SetPositionRotationAndVelocity(
      this.bodyId, new P.RVec3(pos.x, pos.y, pos.z), new P.Quat(_q.x, _q.y, _q.z, _q.w), new P.Vec3(vx, 0, vz), new P.Vec3(0, 0, 0),
    );
    this.physics.bi.ActivateBody(this.bodyId);
    this.syncFromPhysics();
    this.prevVelocity.copy(this.velocity);
    this.prevPosition.copy(this.position);
    this.prevQuaternion.copy(this.quaternion);
    this.airspeed = speed;
    this.altitude = pos.y - 1.22 - terrainHeight(pos.x, pos.z);
    this.wheelsDown = this.altitude < 0.3 ? 3 : 0;
    this.interpolate(1);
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
