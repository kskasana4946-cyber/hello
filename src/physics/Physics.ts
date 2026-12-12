import initJolt from 'jolt-physics';
import * as THREE from 'three';
import { addFootprint } from '../world/footprints';
import { convexPieces } from './convexPieces';

export type JoltModule = Awaited<ReturnType<typeof initJolt>>;
type J = JoltModule;

/** Object layers. Static world geometry never moves; everything else is MOVING. */
export const LAYER_NON_MOVING = 0;
export const LAYER_MOVING = 1;
/** Ragdoll debris: collides with the world and cars, not with the player capsule. */
export const LAYER_DEBRIS = 2;
const NUM_OBJECT_LAYERS = 3;

export interface RayHit {
  distance: number;
  point: THREE.Vector3;
  bodyId: number;
}

/** What the crash code needs to know about a body that is a road vehicle. */
export interface VehicleBodyInfo {
  /** Real-world mass in kg (for a kinematic street-traffic body too, which has none in the solver). */
  mass: number;
  /**
   * A kinematic stand-in (street traffic) that is swapped for a physics vehicle when something
   * hits it properly. Until then it never shoves a heavier physics vehicle about.
   */
  convertible: boolean;
  /** Whatever owns the body: a Car, or a street-traffic flow. */
  owner: unknown;
}

/** A vehicle-on-vehicle contact that began during the last step. Body `a` is always dynamic. */
export interface VehicleContact {
  a: VehicleBodyInfo;
  b: VehicleBodyInfo;
  /** Contact normal, pointing from a to b. */
  nx: number; ny: number; nz: number;
  /** Closing speed along the normal before the step (m/s; positive = approaching). */
  closing: number;
  /** Both bodies' velocities before the step. */
  vax: number; vay: number; vaz: number;
  vbx: number; vby: number; vbz: number;
  /** World-space contact point (on a). */
  px: number; py: number; pz: number;
  /** The solver ignored this contact (a convertible stand-in was hit): its momentum is the caller's to exchange. */
  sensor: boolean;
}

/** Closing speed at which a convertible stand-in is swapped for a physics vehicle (m/s). */
export const CONVERT_SPEED = 3;
/** Contacts slower than this are pushing, not crashing: not reported. */
const REPORT_SPEED = 3;
/** A heavier vehicle driving into a stand-in at least this fast (m/s) swaps it, however gently. */
const PUSH_SPEED = 0.8;

/**
 * Thin wrapper around Jolt. Owns the physics system, layer filters and a set of
 * scratch Jolt vectors so per-frame code never allocates WASM objects.
 */
export class Physics {
  readonly J: JoltModule;
  readonly jolt: InstanceType<JoltModule['JoltInterface']>;
  readonly system: InstanceType<JoltModule['PhysicsSystem']>;
  readonly bi: InstanceType<JoltModule['BodyInterface']>;
  readonly gravity = new THREE.Vector3(0, -9.81, 0);

  // Scratch objects (reused; never hand these to code that keeps them).
  readonly tmpVec: InstanceType<JoltModule['Vec3']>;
  readonly tmpVec2: InstanceType<JoltModule['Vec3']>;
  readonly tmpRVec: InstanceType<JoltModule['RVec3']>;
  readonly tmpQuat: InstanceType<JoltModule['Quat']>;

  // Filters for queries and characters.
  readonly bpFilterMoving: InstanceType<JoltModule['DefaultBroadPhaseLayerFilter']>;
  readonly objFilterMoving: InstanceType<JoltModule['DefaultObjectLayerFilter']>;
  readonly bpFilterStatic: InstanceType<JoltModule['SpecifiedBroadPhaseLayerFilter']>;
  readonly objFilterStatic: InstanceType<JoltModule['SpecifiedObjectLayerFilter']>;
  readonly bodyFilter: InstanceType<JoltModule['BodyFilter']>;
  readonly shapeFilter: InstanceType<JoltModule['ShapeFilter']>;

  private rayCollector: InstanceType<JoltModule['CastRayClosestHitCollisionCollector']>;
  private raySettings: InstanceType<JoltModule['RayCastSettings']>;
  /** One ray, re-aimed for every cast (a new RRayCast per cast leaked its origin and direction). */
  private ray: InstanceType<JoltModule['RRayCast']>;

  /** Road vehicles by the tag stored in their body's user data (0 = not a vehicle). */
  private vehicles = new Map<number, VehicleBodyInfo>();
  private nextTag = 1;
  /** Vehicle-on-vehicle contacts that began in the last step (see VehicleContact). */
  readonly vehicleContacts: VehicleContact[] = [];
  /** Body pairs (by tag) whose contacts are ignored for a few more steps. */
  private ignored = new Map<string, number>();

  static async create(): Promise<Physics> {
    const J = await initJolt();
    return new Physics(J);
  }

  private constructor(J: JoltModule) {
    this.J = J;
    const objectFilter = new J.ObjectLayerPairFilterTable(NUM_OBJECT_LAYERS);
    objectFilter.EnableCollision(LAYER_NON_MOVING, LAYER_MOVING);
    objectFilter.EnableCollision(LAYER_MOVING, LAYER_MOVING);
    objectFilter.EnableCollision(LAYER_NON_MOVING, LAYER_DEBRIS);
    objectFilter.EnableCollision(LAYER_MOVING, LAYER_DEBRIS);
    objectFilter.EnableCollision(LAYER_DEBRIS, LAYER_DEBRIS);

    const BP_NON_MOVING = new J.BroadPhaseLayer(0);
    const BP_MOVING = new J.BroadPhaseLayer(1);
    const bpInterface = new J.BroadPhaseLayerInterfaceTable(NUM_OBJECT_LAYERS, 2);
    bpInterface.MapObjectToBroadPhaseLayer(LAYER_NON_MOVING, BP_NON_MOVING);
    bpInterface.MapObjectToBroadPhaseLayer(LAYER_MOVING, BP_MOVING);
    bpInterface.MapObjectToBroadPhaseLayer(LAYER_DEBRIS, BP_MOVING);

    const settings = new J.JoltSettings();
    settings.mMaxBodies = 40000;
    settings.mMaxBodyPairs = 32768;
    settings.mMaxContactConstraints = 8192;
    settings.mObjectLayerPairFilter = objectFilter;
    settings.mBroadPhaseLayerInterface = bpInterface;
    settings.mObjectVsBroadPhaseLayerFilter = new J.ObjectVsBroadPhaseLayerFilterTable(
      settings.mBroadPhaseLayerInterface, 2, settings.mObjectLayerPairFilter, NUM_OBJECT_LAYERS,
    );
    this.jolt = new J.JoltInterface(settings);
    J.destroy(settings);
    this.system = this.jolt.GetPhysicsSystem();
    this.bi = this.system.GetBodyInterface();

    this.tmpVec = new J.Vec3();
    this.tmpVec2 = new J.Vec3();
    this.tmpRVec = new J.RVec3();
    this.tmpQuat = new J.Quat();
    this.system.SetGravity(this.vec(0, -9.81, 0));

    this.bpFilterMoving = new J.DefaultBroadPhaseLayerFilter(this.jolt.GetObjectVsBroadPhaseLayerFilter(), LAYER_MOVING);
    this.objFilterMoving = new J.DefaultObjectLayerFilter(this.jolt.GetObjectLayerPairFilter(), LAYER_MOVING);
    // Filters that only see static world geometry (camera collision, ground probes).
    this.bpFilterStatic = new J.SpecifiedBroadPhaseLayerFilter(new J.BroadPhaseLayer(0));
    this.objFilterStatic = new J.SpecifiedObjectLayerFilter(LAYER_NON_MOVING);
    this.bodyFilter = new J.BodyFilter();
    this.shapeFilter = new J.ShapeFilter();

    this.rayCollector = new J.CastRayClosestHitCollisionCollector();
    this.raySettings = new J.RayCastSettings();
    this.ray = new J.RRayCast();

    this.installContactListener();
  }

  vec(x: number, y: number, z: number) {
    this.tmpVec.Set(x, y, z);
    return this.tmpVec;
  }
  rvec(x: number, y: number, z: number) {
    this.tmpRVec.Set(x, y, z);
    return this.tmpRVec;
  }
  quat(q: THREE.Quaternion) {
    this.tmpQuat.Set(q.x, q.y, q.z, q.w);
    return this.tmpQuat;
  }
  /** The scratch quaternion, turned `a` radians about the vertical axis. */
  quatY(a: number) {
    this.tmpQuat.Set(0, Math.sin(a / 2), 0, Math.cos(a / 2));
    return this.tmpQuat;
  }

  // ---- Bodies ---------------------------------------------------------------------------------
  // Every Jolt object made with `new` lives in the WASM heap until it is destroyed: the city makes
  // thousands of bodies, so the builders below pass vectors and rotations in the scratch objects
  // (Jolt copies them) and destroy their settings objects once the body exists. A body keeps its
  // own reference to its shape, so the shape outlives the settings it was made from.

  /** Adds a static box. `rotY` rotates around the vertical axis. Returns the body id index. */
  addStaticBox(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, rotY = 0, friction = 0.8) {
    const J = this.J;
    // Street-level solids are remembered so later builders keep clear (not the interiors below ground).
    if (cy + hy > -20) addFootprint(cx, cz, hx, hz, rotY);
    const shape = new J.BoxShape(this.vec(hx, hy, hz), Math.min(0.05, hx * 0.5, hy * 0.5, hz * 0.5));
    const settings = new J.BodyCreationSettings(shape, this.rvec(cx, cy, cz), this.quatY(rotY), J.EMotionType_Static, LAYER_NON_MOVING);
    settings.mFriction = friction;
    const body = this.bi.CreateBody(settings);
    this.bi.AddBody(body.GetID(), J.EActivation_DontActivate);
    J.destroy(settings);
    return body;
  }

  /**
   * A static prism following a footprint polygon from `y0` to `y1`: split into convex pieces, one
   * convex hull each, in one static compound body. A box around an L-, U- or courtyard-shaped
   * building claims the empty ground (often a road) inside its bounding box; this does not.
   * Returns false when the outline cannot be split (self-crossing), so the caller can fall back.
   */
  addStaticPolygon(poly: { x: number; z: number }[], y0: number, y1: number, friction = 0.8): boolean {
    const J = this.J;
    const pieces = convexPieces(poly, 0.2);
    if (!pieces.length) return false;
    let cx = 0, cz = 0, n = 0;
    for (const pc of pieces) for (const p of pc) { cx += p.x; cz += p.z; n++; }
    cx /= n; cz /= n;
    const cy = (y0 + y1) / 2, hy = (y1 - y0) / 2;
    const compound = new J.StaticCompoundShapeSettings();
    const ident = this.tmpQuat;
    ident.Set(0, 0, 0, 1);
    const hulls: InstanceType<JoltModule['ConvexHullShapeSettings']>[] = [];
    let added = 0;
    for (const pc of pieces) {
      const hs = new J.ConvexHullShapeSettings();
      hs.mMaxConvexRadius = 0.02;
      for (const p of pc) {
        hs.mPoints.push_back(this.vec(p.x - cx, -hy, p.z - cz));
        hs.mPoints.push_back(this.vec(p.x - cx, hy, p.z - cz));
      }
      hulls.push(hs);
      const res = hs.Create();
      if (res.HasError()) continue;
      compound.AddShapeShape(this.vec(0, 0, 0), ident, res.Get(), 0);
      added++;
    }
    let ok = false;
    if (added) {
      const res = compound.Create();
      if (!res.HasError()) {
        ident.Set(0, 0, 0, 1);
        const bcs = new J.BodyCreationSettings(res.Get(), this.rvec(cx, cy, cz), ident, J.EMotionType_Static, LAYER_NON_MOVING);
        bcs.mFriction = friction;
        const body = this.bi.CreateBody(bcs);
        this.bi.AddBody(body.GetID(), J.EActivation_DontActivate);
        J.destroy(bcs);
        ok = true;
      }
    }
    // The compound body holds its own references to the hulls.
    J.destroy(compound);
    for (const hs of hulls) J.destroy(hs);
    return ok;
  }

  /**
   * A loose object (chair, parcel, crate) that can be knocked about: a dynamic box on the debris
   * layer, asleep until something touches it. Mara's character controller pushes it with up to
   * its `mMaxStrength`, so light things slide and topple and heavy ones barely budge.
   */
  addDynamicBox(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, rotY: number, mass: number, opts: { friction?: number; restitution?: number; comY?: number } = {}) {
    const J = this.J;
    const box = new J.BoxShapeSettings(this.vec(hx, hy, hz), Math.min(0.03, hx * 0.5, hy * 0.5, hz * 0.5));
    // An offset centre of mass holds its own reference to the box settings: destroying it releases
    // (and so frees) the box, which must then not be destroyed a second time.
    const outer = opts.comY ? new J.OffsetCenterOfMassShapeSettings(this.vec(0, opts.comY, 0), box) : null;
    const shape = (outer ?? box).Create().Get();
    const bcs = new J.BodyCreationSettings(shape, this.rvec(cx, cy, cz), this.quatY(rotY), J.EMotionType_Dynamic, LAYER_DEBRIS);
    bcs.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia;
    bcs.mMassPropertiesOverride.mMass = mass;
    bcs.mFriction = opts.friction ?? 0.7;
    bcs.mRestitution = opts.restitution ?? 0.15;
    bcs.mLinearDamping = 0.2;
    bcs.mAngularDamping = 0.35;
    const body = this.bi.CreateBody(bcs);
    this.bi.AddBody(body.GetID(), J.EActivation_DontActivate);
    J.destroy(bcs);
    J.destroy(outer ?? box);
    return body.GetID();
  }

  /**
   * Many small static colliders (tree trunks, bollards) as one static compound body per grid
   * cell: thousands of obstacles for the price of a few dozen bodies in the broad phase.
   */
  addStaticCylinders(parts: { x: number; y: number; z: number; halfHeight: number; radius: number }[], cell = 200) {
    const J = this.J;
    const cells = new Map<string, typeof parts>();
    for (const p of parts) {
      addFootprint(p.x, p.z, p.radius, p.radius);
      const k = `${Math.floor(p.x / cell)},${Math.floor(p.z / cell)}`;
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k)!.push(p);
    }
    const shapes = new Map<string, InstanceType<JoltModule['CylinderShape']>>();
    const shapeFor = (h: number, r: number) => {
      const k = `${h.toFixed(1)}:${r.toFixed(2)}`;
      let sh = shapes.get(k);
      if (!sh) {
        sh = new J.CylinderShape(Math.round(h * 10) / 10, Math.round(r * 100) / 100, 0.02);
        sh.AddRef(); // shared by many compounds
        shapes.set(k, sh);
      }
      return sh;
    };
    for (const list of cells.values()) {
      const cx = list.reduce((a, p) => a + p.x, 0) / list.length;
      const cz = list.reduce((a, p) => a + p.z, 0) / list.length;
      const cy = list.reduce((a, p) => a + p.y, 0) / list.length;
      const settings = new J.StaticCompoundShapeSettings();
      const ident = this.tmpQuat;
      ident.Set(0, 0, 0, 1);
      for (const p of list) settings.AddShapeShape(this.vec(p.x - cx, p.y - cy, p.z - cz), ident, shapeFor(p.halfHeight, p.radius), 0);
      const res = settings.Create();
      if (res.HasError()) {
        J.destroy(settings);
        continue;
      }
      const bcs = new J.BodyCreationSettings(res.Get(), this.rvec(cx, cy, cz), ident, J.EMotionType_Static, LAYER_NON_MOVING);
      bcs.mFriction = 0.7;
      const body = this.bi.CreateBody(bcs);
      this.bi.AddBody(body.GetID(), J.EActivation_DontActivate);
      J.destroy(bcs);
      J.destroy(settings);
    }
  }

  /**
   * Heightfield terrain. `heights` is row-major (z rows, x columns) with `count` samples per
   * side, covering `size` metres centred on the origin.
   */
  addHeightField(heights: Float32Array, count: number, size: number) {
    const J = this.J;
    const cell = size / (count - 1);
    const settings = new J.HeightFieldShapeSettings();
    settings.mOffset = this.vec(-size / 2, 0, -size / 2);
    settings.mScale = this.vec(cell, 1, cell);
    settings.mSampleCount = count;
    settings.mBlockSize = 4;
    settings.mBitsPerSample = 8;
    settings.mHeightSamples.resize(count * count);
    const ptr = J.getPointer(settings.mHeightSamples.data());
    const dst = new Float32Array(J.HEAPF32.buffer, ptr, count * count);
    dst.set(heights);
    const result = settings.Create();
    if (result.HasError()) throw new Error('Heightfield failed: ' + result.GetError().c_str());
    const shape = result.Get();
    this.tmpQuat.Set(0, 0, 0, 1);
    const body = new J.BodyCreationSettings(shape, this.rvec(0, 0, 0), this.tmpQuat, J.EMotionType_Static, LAYER_NON_MOVING);
    body.mFriction = 0.9;
    const b = this.bi.CreateBody(body);
    this.bi.AddBody(b.GetID(), J.EActivation_DontActivate);
    J.destroy(body);
    // The settings hold a full copy of every height sample (megabytes): the shape has its own.
    J.destroy(settings);
    return b;
  }

  /** Ray cast. `staticOnly` restricts hits to world geometry (camera collision, spawning). */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, staticOnly = true): RayHit | null {
    const ray = this.ray;
    ray.mOrigin = this.rvec(origin.x, origin.y, origin.z);
    ray.mDirection = this.vec(dir.x * maxDist, dir.y * maxDist, dir.z * maxDist);
    this.rayCollector.Reset();
    this.system.GetNarrowPhaseQuery().CastRay(
      ray, this.raySettings, this.rayCollector,
      staticOnly ? this.bpFilterStatic : this.bpFilterMoving,
      staticOnly ? this.objFilterStatic : this.objFilterMoving,
      this.bodyFilter, this.shapeFilter,
    );
    if (!this.rayCollector.HadHit()) return null;
    const f = this.rayCollector.mHit.mFraction;
    return {
      distance: f * maxDist,
      point: origin.clone().addScaledVector(dir, f * maxDist),
      bodyId: this.rayCollector.mHit.mBodyID.GetIndexAndSequenceNumber(),
    };
  }

  // ---- Vehicle contacts -----------------------------------------------------------------------

  /** The road-vehicle info a body was tagged with, if any. */
  vehicleInfo(body: InstanceType<J['Body']>) {
    const t = body.GetUserData();
    return t ? this.vehicles.get(t) : undefined;
  }

  /** Mark a body as a road vehicle, so contacts with other vehicles are reported (see vehicleContacts). */
  tagVehicle(body: InstanceType<J['Body']>, info: VehicleBodyInfo) {
    this.vehicles.set(this.tagOf(body), info);
  }

  /** A body's tag (a number kept in its user data), given one now if it has none. */
  private tagOf(body: InstanceType<J['Body']>) {
    let tag = body.GetUserData();
    if (!tag) {
      tag = this.nextTag++;
      body.SetUserData(tag);
    }
    return tag;
  }

  /** Forget a vehicle body (before it is destroyed). */
  untagVehicle(body: InstanceType<J['Body']>) {
    const tag = body.GetUserData();
    if (!tag) return;
    this.vehicles.delete(tag);
    body.SetUserData(0);
    for (const k of this.ignored.keys()) if (k.startsWith(`${tag}:`) || k.endsWith(`:${tag}`)) this.ignored.delete(k);
  }

  /**
   * Let two bodies pass through each other for a few steps: a vehicle thrown clear of the one that
   * hit it, a rider clear of the bike they came off (any bodies, not only vehicles).
   */
  ignoreContacts(a: InstanceType<J['Body']>, b: InstanceType<J['Body']>, steps: number) {
    const ta = this.tagOf(a), tb = this.tagOf(b);
    this.ignored.set(ta < tb ? `${ta}:${tb}` : `${tb}:${ta}`, steps);
  }

  /**
   * The contact listener sees every new contact during the step, while every body is locked:
   * it only reads velocities, adjusts the contact's settings and queues a report. What a crash
   * does about it (impulses, swapping a stand-in for a physics vehicle) happens after the step.
   */
  private installContactListener() {
    const J = this.J;
    const ACCEPT = J.ValidateResult_AcceptAllContactsForThisBodyPair;
    const REJECT = J.ValidateResult_RejectAllContactsForThisBodyPair;
    const listener = new J.ContactListenerJS();
    const tagOf = (ptr: number) => J.wrapPointer(ptr, J.Body).GetUserData();
    listener.OnContactValidate = (b1: number, b2: number) => {
      if (!this.ignored.size) return ACCEPT;
      const t1 = tagOf(b1), t2 = tagOf(b2);
      if (!t1 || !t2) return ACCEPT;
      return this.ignored.has(t1 < t2 ? `${t1}:${t2}` : `${t2}:${t1}`) ? REJECT : ACCEPT;
    };
    listener.OnContactAdded = (b1: number, b2: number, manifold: number, settings: number) => this.onVehicleContact(b1, b2, manifold, settings, true);
    listener.OnContactPersisted = (b1: number, b2: number, manifold: number, settings: number) => this.onVehicleContact(b1, b2, manifold, settings, false);
    listener.OnContactRemoved = () => {};
    this.system.SetContactListener(listener);
  }

  private onVehicleContact(b1: number, b2: number, manifoldPtr: number, settingsPtr: number, added: boolean) {
    const J = this.J;
    const body1 = J.wrapPointer(b1, J.Body);
    const t1 = body1.GetUserData();
    if (!t1) return;
    const body2 = J.wrapPointer(b2, J.Body);
    const t2 = body2.GetUserData();
    if (!t2) return;
    let a = this.vehicles.get(t1), b = this.vehicles.get(t2);
    if (!a || !b) return;
    // Jolt hands added and persisted contacts over ordered by body ID (only OnContactValidate puts
    // the dynamic body first), so a stand-in can come first. Put the physics vehicle first: 'a'
    // is always the dynamic body, and the normal (body 1 towards body 2) is flipped to match.
    const flip = a.convertible && !b.convertible;
    if (flip) [a, b] = [b, a];
    const sign = flip ? -1 : 1;
    const manifold = J.wrapPointer(manifoldPtr, J.ContactManifold);
    const n = manifold.mWorldSpaceNormal;
    const nx = n.GetX() * sign, ny = n.GetY() * sign, nz = n.GetZ() * sign;
    // (Values returned by Jolt live in one shared slot per method: read each before the next call.)
    const v1 = body1.GetLinearVelocity();
    const v1x = v1.GetX(), v1y = v1.GetY(), v1z = v1.GetZ();
    const v2 = body2.GetLinearVelocity();
    const v2x = v2.GetX(), v2y = v2.GetY(), v2z = v2.GetZ();
    const [vax, vay, vaz, vbx, vby, vbz] = flip ? [v2x, v2y, v2z, v1x, v1y, v1z] : [v1x, v1y, v1z, v2x, v2y, v2z];
    const closing = (vax - vbx) * nx + (vay - vby) * ny + (vaz - vbz) * nz;
    const cs = J.wrapPointer(settingsPtr, J.ContactSettings);
    // A kinematic stand-in has infinite mass to the solver: a scooter would stop a lorry dead, or
    // shove a parked car aside as it weaved past. So it never pushes anything heavier than itself,
    // and a real hit makes it a sensor for this step: the crash code swaps it for a physics
    // vehicle and exchanges the momentum with real masses.
    const sensor = b.convertible && !a.convertible && (closing >= CONVERT_SPEED || a.mass > b.mass * 1.2);
    if (sensor) cs.mIsSensor = true;
    // Metal on metal: a little bounce instead of the solver's default dead stop.
    else cs.mCombinedRestitution = Math.max(cs.mCombinedRestitution, 0.2);
    // Reported: a crash as it begins, and any stand-in the solver is letting through that has to
    // be swapped (a real hit, or a heavier vehicle driving into it). A stand-in that merely drifts
    // against something heavier passes, rather than shoving it.
    const pushing = vax * nx + vay * ny + vaz * nz;
    if (sensor ? closing < CONVERT_SPEED && pushing < PUSH_SPEED : !added || closing < REPORT_SPEED) return;
    const p = flip ? manifold.GetWorldSpaceContactPointOn2(0) : manifold.GetWorldSpaceContactPointOn1(0);
    this.vehicleContacts.push({
      a, b, nx, ny, nz, closing, vax, vay, vaz, vbx, vby, vbz,
      px: p.GetX(), py: p.GetY(), pz: p.GetZ(), sensor,
    });
  }

  step(dt: number) {
    // Reports are for the step just taken: the caller handles them before the next one.
    this.vehicleContacts.length = 0;
    for (const [k, n] of this.ignored) {
      if (n <= 1) this.ignored.delete(k);
      else this.ignored.set(k, n - 1);
    }
    // Jolt wants at least one collision step per 1/60 s for stable vehicles.
    const steps = dt > 1 / 55 ? 2 : 1;
    this.jolt.Step(dt, steps);
  }
}
